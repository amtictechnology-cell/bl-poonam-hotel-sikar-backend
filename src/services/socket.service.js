const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const env = require('../config/env');
const User = require('../models/User');
const Branch = require('../models/Branch');
const Driver = require('../models/Driver');
const StaffProfile = require('../models/StaffProfile');
const { ROLES, DRIVER_ROLE, SOCKET_EVENTS } = require('../constants/hotel');
const { isTokenRevoked } = require('./tokenBlacklist.service');

let io = null;

const ROOMS = {
  HOTEL_ALL: 'hotel:all',
  ROLE_OWNER: 'role:OWNER',
  branch: (branchId) => `branch:${String(branchId)}`,
  driverProfile: (driverId) => `driver:${String(driverId)}`,
  staff: (staffMobile) => `staff:${String(staffMobile)}`,
};

const initSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: env.corsOrigins.includes('*') ? true : env.corsOrigins,
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      credentials: true,
    },
    pingInterval: 25000,
    pingTimeout: 20000,
    transports: ['websocket', 'polling'],
  });

  // Authenticate every Socket.IO connection using JWT
  io.use(async (socket, next) => {
    try {
      const authHeader = socket.handshake.headers?.authorization || '';
      const rawToken =
        socket.handshake.auth?.token ||
        (authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null);

      if (!rawToken) {
        return next(new Error('Authentication error: Token missing'));
      }

      const decoded = jwt.verify(rawToken, env.jwtSecret);

      if (await isTokenRevoked(decoded.jti)) {
        return next(new Error('Authentication error: Session has been logged out'));
      }

      if (decoded.role === DRIVER_ROLE) {
        if (!decoded.driverId || !mongoose.Types.ObjectId.isValid(String(decoded.driverId))) {
          return next(new Error('Authentication error: Invalid driver session'));
        }
        const driver = await Driver.findById(decoded.driverId)
          .select('_id serialNumber name mobile')
          .lean();
        if (!driver) {
          return next(new Error('Authentication error: Driver not found'));
        }
        socket.user = {
          userId: String(driver._id),
          driverId: String(driver._id),
          serialNumber: driver.serialNumber,
          mobile: driver.mobile,
          role: DRIVER_ROLE,
          staffName: driver.name,
          staffMobile: '',
          branchId: '',
          branchName: '',
          jti: decoded.jti,
        };
        return next();
      }

      const [user, branch] = await Promise.all([
        User.findById(decoded.userId).select('_id role mobile isActive allowedBranches').lean(),
        Branch.findById(decoded.branchId).select('_id name code isActive').lean(),
      ]);

      if (!user || !user.isActive) {
        return next(new Error('Authentication error: User inactive or not found'));
      }

      if (!branch || !branch.isActive) {
        return next(new Error('Authentication error: Branch inactive or not found'));
      }

      const hasBranchAccess =
        user.role === ROLES.OWNER ||
        (user.allowedBranches || []).some((id) => String(id) === String(branch._id));

      if (!hasBranchAccess) {
        return next(new Error('Authorization error: Branch access denied'));
      }

      if (user.role === ROLES.STAFF) {
        if (!decoded.staffMobile) {
          return next(new Error('Authentication error: Staff identity missing'));
        }
        const staffProfile = await StaffProfile.findOne({ staffMobile: decoded.staffMobile })
          .select('isBlocked tokenVersion')
          .lean();
        if (!staffProfile || staffProfile.isBlocked) {
          return next(new Error('Authentication error: Staff access has been blocked by Owner'));
        }
        if ((staffProfile.tokenVersion ?? 0) !== (decoded.staffTokenVersion ?? 0)) {
          return next(new Error('Authentication error: Staff session invalidated'));
        }
      }

      // Attach verified JWT-derived identity (never trust client-supplied branchId)
      socket.user = {
        userId: String(user._id),
        mobile: user.mobile,
        role: user.role,
        staffName: decoded.staffName || '',
        staffMobile: decoded.staffMobile || '',
        branchId: String(branch._id),
        branchName: branch.name,
        jti: decoded.jti,
      };

      return next();
    } catch (err) {
      return next(new Error(`Authentication error: ${err.message}`));
    }
  });

  io.on('connection', (socket) => {
    const { userId, driverId, role, branchId, branchName, staffName, staffMobile } = socket.user;

    if (role === DRIVER_ROLE && driverId) {
      socket.join(ROOMS.driverProfile(driverId));
      socket.emit('socket:connected', {
        driverId,
        role,
        name: staffName,
        rooms: [ROOMS.driverProfile(driverId)],
      });
      socket.on('disconnect', () => {});
      return;
    }

    // Join hotel-wide room for global Driver synchronization + branch room for branch-scoped events
    socket.join(ROOMS.HOTEL_ALL);
    socket.join(ROOMS.branch(branchId));
    if (role === ROLES.OWNER) {
      socket.join(ROOMS.ROLE_OWNER);
    }
    if (role === ROLES.STAFF && staffMobile) {
      socket.join(ROOMS.staff(staffMobile));
    }

    socket.emit('socket:connected', {
      userId,
      role,
      staffName,
      branchId,
      branchName,
      rooms: [ROOMS.HOTEL_ALL, ROOMS.branch(branchId)],
    });

    // Authorized Driver Profile viewers subscribe to live updates for a specific driver
    socket.on('driver-profile:join', (driverId) => {
      if (driverId && mongoose.Types.ObjectId.isValid(String(driverId))) {
        socket.join(ROOMS.driverProfile(driverId));
      }
    });

    socket.on('driver-profile:leave', (driverId) => {
      if (driverId && mongoose.Types.ObjectId.isValid(String(driverId))) {
        socket.leave(ROOMS.driverProfile(driverId));
      }
    });

    socket.on('disconnect', () => {
      // Rooms are cleaned up automatically by Socket.IO
    });
  });

  console.log('[Socket.IO] Initialized with JWT authentication.');
  return io;
};

const getIO = () => io;

const emitGlobalDriverEvent = (eventName, payload) => {
  if (!io) return;
  io.to(ROOMS.HOTEL_ALL).emit(eventName, payload);
};

const emitDriverEntryEvent = (eventName, payload) => {
  if (!io || !payload) return;
  const branchRoom = ROOMS.branch(payload.branchId);
  const driverId =
    payload.driverId && typeof payload.driverId === 'object'
      ? payload.driverId._id
      : payload.driverId;

  // Broadcast to the relevant branch, Owners (who monitor all branches), and active viewers of that Driver Profile
  let emitter = io.to(branchRoom).to(ROOMS.ROLE_OWNER);
  if (driverId) {
    emitter = emitter.to(ROOMS.driverProfile(driverId));
  }
  emitter.emit(eventName, payload);
};

const emitDashboardUpdated = (meta = {}) => {
  if (!io) return;
  io.to(ROOMS.HOTEL_ALL).emit(SOCKET_EVENTS.DASHBOARD_UPDATED, {
    timestamp: new Date().toISOString(),
    ...meta,
  });
};

const emitStaffLoginUpdated = (payload = {}) => {
  if (!io) return;
  io.to(ROOMS.ROLE_OWNER).emit(SOCKET_EVENTS.STAFF_LOGIN_UPDATED, {
    timestamp: new Date().toISOString(),
    ...payload,
  });
};

const disconnectBlockedStaff = (staffMobile, message = 'Your staff access has been blocked by the Owner.') => {
  if (!io || !staffMobile) return;
  const staffRoom = ROOMS.staff(staffMobile);
  io.to(staffRoom).emit(SOCKET_EVENTS.STAFF_BLOCKED, {
    staffMobile: String(staffMobile),
    message,
    timestamp: new Date().toISOString(),
  });
  // Disconnect shortly after emit so the client receives the block notification event cleanly
  setTimeout(() => {
    io.in(staffRoom).disconnectSockets(true);
  }, 150);
};

module.exports = {
  initSocket,
  getIO,
  ROOMS,
  emitGlobalDriverEvent,
  emitDriverEntryEvent,
  emitDashboardUpdated,
  emitStaffLoginUpdated,
  disconnectBlockedStaff,
};
