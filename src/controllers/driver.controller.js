const mongoose = require('mongoose');
const env = require('../config/env');
const Counter = require('../models/Counter');
const Driver = require('../models/Driver');
const DriverEntry = require('../models/DriverEntry');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');
const cacheKeys = require('../utils/cacheKeys');
const { COUNTERS, ROLES, SOCKET_EVENTS } = require('../constants/hotel');
const { runInTransaction } = require('../utils/transaction');
const {
  getNextSequenceValue,
  initializeCounterFromMax,
} = require('../services/counter.service');
const cacheService = require('../services/cache.service');
const { recordAudit } = require('../services/audit.service');
const {
  emitGlobalDriverEvent,
  emitDashboardUpdated,
} = require('../services/socket.service');

const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * GET /api/drivers/next-serial
 * Returns a read-only preview of the next global serial number for the Add Driver modal.
 * Actual serialNumber is still atomically generated on POST /api/drivers.
 */
const getNextSerialPreview = asyncHandler(async (req, res) => {
  const counter = await Counter.findOne({ sequenceName: COUNTERS.DRIVER_GLOBAL_SEQUENCE })
    .select('sequenceValue')
    .lean();

  const nextSerialNumber = (counter?.sequenceValue || 0) + 1;
  return ApiResponse.send(res, 200, 'Next serial number preview fetched.', {
    nextSerialNumber,
  });
});

/**
 * POST /api/drivers
 * Creates a globally shared Driver with an atomic, concurrency-safe global serialNumber.
 */
const createDriver = asyncHandler(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const mobile = String(req.body.mobile || '').trim();
  const carNumber = req.body.carNumber ? String(req.body.carNumber).trim().toUpperCase() : '';
  const idempotencyKey =
    (req.body.idempotencyKey && String(req.body.idempotencyKey).trim()) ||
    (req.headers['x-idempotency-key'] && String(req.headers['x-idempotency-key']).trim()) ||
    undefined;

  // Idempotency protection against rapid double submissions
  if (idempotencyKey) {
    const existingIdempotent = await Driver.findOne({ idempotencyKey }).lean();
    if (existingIdempotent) {
      return ApiResponse.send(res, 200, 'Driver already created for this request.', existingIdempotent, {
        idempotentReplay: true,
      });
    }
  }

  let createdDriver;

  try {
    createdDriver = await runInTransaction(async (session) => {
      // Check mobile uniqueness before incrementing counter to minimize unnecessary gaps/locks
      const existingMobile = await Driver.findOne({ mobile }).select('_id').session(session).lean();
      if (existingMobile) {
        throw new ApiError(
          409,
          `Driver with mobile number ${mobile} already exists.`,
          null,
          'DUPLICATE_MOBILE'
        );
      }

      // Generate global serial number strictly on the backend using atomic counter increment
      const serialNumber = await getNextSequenceValue(COUNTERS.DRIVER_GLOBAL_SEQUENCE, session);

      const [driverDoc] = await Driver.create(
        [
          {
            serialNumber,
            name,
            mobile,
            carNumber,
            createdBy: req.user.userId,
            createdByName: req.user.staffName || req.user.name,
            createdFromBranch: req.user.branchId,
            createdFromBranchName: req.user.branchName,
            ...(idempotencyKey ? { idempotencyKey } : {}),
          },
        ],
        { session }
      );

      await recordAudit({
        action: 'DRIVER_CREATED',
        entityType: 'Driver',
        entityId: driverDoc._id,
        user: req.user,
        details: {
          serialNumber: driverDoc.serialNumber,
          name: driverDoc.name,
          mobile: driverDoc.mobile,
          carNumber: driverDoc.carNumber,
        },
        ipAddress: req.ip || '',
        session,
      });

      return driverDoc.toObject();
    });
  } catch (err) {
    if (err.code === 11000) {
      if (err.keyPattern?.mobile) {
        throw new ApiError(409, `Driver with mobile number ${mobile} already exists.`, null, 'DUPLICATE_MOBILE');
      }
      if (err.keyPattern?.idempotencyKey && idempotencyKey) {
        const existingIdempotent = await Driver.findOne({ idempotencyKey }).lean();
        if (existingIdempotent) {
          return ApiResponse.send(res, 200, 'Driver already created for this request.', existingIdempotent, {
            idempotentReplay: true,
          });
        }
      }
      if (err.keyPattern?.serialNumber) {
        // Re-sync counter if out of sync with existing records and ask client or retry cleanly
        await initializeCounterFromMax(COUNTERS.DRIVER_GLOBAL_SEQUENCE, Driver, 'serialNumber');
        throw new ApiError(409, 'Serial number conflict detected and resolved. Please retry.', null, 'SERIAL_CONFLICT');
      }
    }
    throw err;
  }

  // Non-blocking cache invalidation & real-time broadcast
  void cacheService.invalidateDriverCaches(createdDriver._id);

  // Real-time broadcast to ALL connected authorized branches (Sikar, Ranoli, Gokulpura)
  emitGlobalDriverEvent(SOCKET_EVENTS.DRIVER_CREATED, createdDriver);
  emitDashboardUpdated({ type: 'DRIVER_CREATED', branchId: req.user.branchId });

  return ApiResponse.send(res, 201, 'Global driver created successfully.', createdDriver);
});

/**
 * GET /api/drivers
 * Returns the global Driver List shared across all branches (NOT filtered by current branch).
 */
const getDrivers = asyncHandler(async (req, res) => {
  const page = Math.max(parseInt(req.query.page || '1', 10), 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit || '20', 10), 1), 100);
  const search = String(req.query.search || '').trim();
  const sortByAllowed = ['serialNumber', 'createdAt', 'name'];
  const sortBy = sortByAllowed.includes(req.query.sortBy) ? req.query.sortBy : 'serialNumber';
  const sortOrder = req.query.sortOrder === 'asc' ? 1 : -1;

  const cacheParams = { page, limit, search, sortBy, sortOrder };
  const cacheKey = cacheKeys.driversList(cacheParams);

  const cached = await cacheService.get(cacheKey);
  if (cached) {
    return ApiResponse.send(res, 200, 'Global drivers fetched successfully.', cached.drivers, {
      ...cached.meta,
      cached: true,
    });
  }

  const filter = {};
  if (search) {
    const safeRegex = new RegExp(escapeRegex(search), 'i');
    const orConditions = [
      { name: safeRegex },
      { mobile: safeRegex },
      { carNumber: safeRegex },
    ];
    if (/^\d+$/.test(search)) {
      orConditions.push({ serialNumber: parseInt(search, 10) });
    }
    filter.$or = orConditions;
  }

  const skip = (page - 1) * limit;
  const sortSpec = { [sortBy]: sortOrder, _id: -1 };

  const [drivers, total] = await Promise.all([
    Driver.find(filter)
      .select(
        '_id serialNumber name mobile carNumber createdBy createdByName createdFromBranch createdFromBranchName createdAt updatedAt'
      )
      .sort(sortSpec)
      .skip(skip)
      .limit(limit)
      .lean(),
    Driver.countDocuments(filter),
  ]);

  const meta = {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit) || 1,
    hasNextPage: page * limit < total,
    hasPrevPage: page > 1,
  };

  await cacheService.set(cacheKey, { drivers, meta }, env.cacheTtl.drivers);

  return ApiResponse.send(res, 200, 'Global drivers fetched successfully.', drivers, {
    ...meta,
    cached: false,
  });
});

/**
 * GET /api/drivers/recent?minutes=60
 * Returns all Drivers who had an entry recorded across ALL branches within the last N minutes.
 */
const getRecentDrivers = asyncHandler(async (req, res) => {
  const minutes = Math.min(Math.max(parseInt(req.query.minutes || '60', 10), 1), 1440);
  const cacheKey = cacheKeys.driverRecent(minutes);

  const cached = await cacheService.get(cacheKey);
  if (cached) {
    return ApiResponse.send(res, 200, `Drivers with entries in the last ${minutes} minutes.`, cached.drivers, {
      ...cached.meta,
      cached: true,
    });
  }

  const serverNow = new Date();
  const cutoffTime = new Date(serverNow.getTime() - minutes * 60 * 1000);

  const drivers = await DriverEntry.aggregate([
    { $match: { createdAt: { $gte: cutoffTime } } },
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: '$driverId',
        lastEntryAt: { $first: '$createdAt' },
        createdFromBranchName: { $first: '$branchName' },
        createdByName: { $first: '$createdByName' },
        entryType: { $first: '$entryType' },
        partyAmount: { $first: '$partyAmount' },
      },
    },
    {
      $lookup: {
        from: 'drivers',
        localField: '_id',
        foreignField: '_id',
        as: 'driver',
      },
    },
    { $unwind: '$driver' },
    {
      $project: {
        _id: '$driver._id',
        serialNumber: '$driver.serialNumber',
        name: '$driver.name',
        mobile: '$driver.mobile',
        carNumber: '$driver.carNumber',
        createdFromBranchName: 1,
        createdByName: 1,
        entryType: 1,
        partyAmount: 1,
        createdAt: '$lastEntryAt',
      },
    },
    { $sort: { createdAt: -1 } },
  ]);

  const meta = {
    minutes,
    count: drivers.length,
    serverTime: serverNow.toISOString(),
    cutoffTime: cutoffTime.toISOString(),
  };

  await cacheService.set(cacheKey, { drivers, meta }, env.cacheTtl.recentDrivers);

  return ApiResponse.send(res, 200, `Drivers with entries in the last ${minutes} minutes.`, drivers, {
    ...meta,
    cached: false,
  });
});

/**
 * GET /api/drivers/:id
 * Returns global Driver profile + aggregated financial totals across ALL branches.
 */
const getDriverById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const cacheKey = cacheKeys.driverProfile(id);

  const cached = await cacheService.get(cacheKey);
  if (cached) {
    return ApiResponse.send(res, 200, 'Driver profile fetched successfully.', cached, { cached: true });
  }

  const driverObjectId = new mongoose.Types.ObjectId(id);

  const [driver, summaryResult, branchSummary] = await Promise.all([
    Driver.findById(driverObjectId).lean(),
    DriverEntry.aggregate([
      { $match: { driverId: driverObjectId } },
      {
        $group: {
          _id: null,
          totalPartyAmount: { $sum: '$partyAmount' },
          totalCommissionAmount: { $sum: '$commissionAmount' },
          totalCash: { $sum: '$cashAmount' },
          totalOnline: { $sum: '$onlineAmount' },
          totalEntries: { $sum: 1 },
          normalEntries: {
            $sum: { $cond: [{ $eq: ['$entryType', 'NORMAL'] }, 1, 0] },
          },
          quickEntries: {
            $sum: { $cond: [{ $eq: ['$entryType', 'QUICK'] }, 1, 0] },
          },
        },
      },
    ]),
    DriverEntry.aggregate([
      { $match: { driverId: driverObjectId } },
      {
        $group: {
          _id: '$branchId',
          branchName: { $first: '$branchName' },
          totalPartyAmount: { $sum: '$partyAmount' },
          totalCommissionAmount: { $sum: '$commissionAmount' },
          totalCash: { $sum: '$cashAmount' },
          totalOnline: { $sum: '$onlineAmount' },
          totalEntries: { $sum: 1 },
        },
      },
      { $sort: { branchName: 1 } },
    ]),
  ]);

  if (!driver) {
    throw new ApiError(404, 'Driver not found.');
  }

  const stats = summaryResult[0] || {
    totalPartyAmount: 0,
    totalCommissionAmount: 0,
    totalCash: 0,
    totalOnline: 0,
    totalEntries: 0,
    normalEntries: 0,
    quickEntries: 0,
  };

  const profileData = {
    driver,
    stats: {
      totalPartyAmount: stats.totalPartyAmount,
      totalCommissionAmount: stats.totalCommissionAmount,
      totalCash: stats.totalCash,
      totalOnline: stats.totalOnline,
      totalEntries: stats.totalEntries,
      normalEntries: stats.normalEntries,
      quickEntries: stats.quickEntries,
    },
    branchBreakdown: branchSummary.map((b) => ({
      branchId: b._id,
      branchName: b.branchName,
      totalPartyAmount: b.totalPartyAmount,
      totalCommissionAmount: b.totalCommissionAmount,
      totalCash: b.totalCash,
      totalOnline: b.totalOnline,
      totalEntries: b.totalEntries,
    })),
  };

  await cacheService.set(cacheKey, profileData, env.cacheTtl.driverProfile);

  return ApiResponse.send(res, 200, 'Driver profile fetched successfully.', profileData, {
    cached: false,
  });
});

/**
 * PUT /api/drivers/:id
 */
const updateDriver = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const driver = await Driver.findById(id);

  if (!driver) {
    throw new ApiError(404, 'Driver not found.');
  }

  const updates = {};
  if (req.body.name !== undefined) {
    updates.name = String(req.body.name).trim();
  }
  if (req.body.mobile !== undefined) {
    const newMobile = String(req.body.mobile).trim();
    if (newMobile !== driver.mobile) {
      const duplicate = await Driver.findOne({ mobile: newMobile, _id: { $ne: id } })
        .select('_id')
        .lean();
      if (duplicate) {
        throw new ApiError(409, `Driver with mobile number ${newMobile} already exists.`);
      }
      updates.mobile = newMobile;
    }
  }
  if (req.body.carNumber !== undefined) {
    updates.carNumber = req.body.carNumber ? String(req.body.carNumber).trim().toUpperCase() : '';
  }

  updates.updatedBy = req.user.userId;
  updates.updatedByName = req.user.staffName || req.user.name;

  const updatedDriver = await Driver.findByIdAndUpdate(
    id,
    { $set: updates },
    { returnDocument: 'after', runValidators: true }
  ).lean();

  void recordAudit({
    action: 'DRIVER_UPDATED',
    entityType: 'Driver',
    entityId: id,
    user: req.user,
    details: { serialNumber: updatedDriver.serialNumber, updates },
    ipAddress: req.ip || '',
  });

  void cacheService.invalidateDriverCaches(id);

  emitGlobalDriverEvent(SOCKET_EVENTS.DRIVER_UPDATED, updatedDriver);

  return ApiResponse.send(res, 200, 'Driver updated successfully.', updatedDriver);
});

/**
 * DELETE /api/drivers/:id
 */
const deleteDriver = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const deletedResult = await runInTransaction(async (session) => {
    const driver = await Driver.findById(id).session(session).lean();
    if (!driver) {
      throw new ApiError(404, 'Driver not found.');
    }

    const entriesCount = await DriverEntry.countDocuments({ driverId: id }).session(session);
    if (entriesCount > 0 && req.user.role !== ROLES.OWNER) {
      throw new ApiError(
        403,
        `Cannot delete driver #${driver.serialNumber} because they have ${entriesCount} recorded entries. Only Owner can delete a driver with entries.`
      );
    }

    if (entriesCount > 0) {
      await DriverEntry.deleteMany({ driverId: id }).session(session);
    }

    await Driver.deleteOne({ _id: id }).session(session);

    await recordAudit({
      action: 'DRIVER_DELETED',
      entityType: 'Driver',
      entityId: id,
      user: req.user,
      details: {
        serialNumber: driver.serialNumber,
        name: driver.name,
        mobile: driver.mobile,
        deletedEntriesCount: entriesCount,
      },
      ipAddress: req.ip || '',
      session,
    });

    return { driver, entriesCount };
  });

  await Promise.all([
    cacheService.invalidateDriverCaches(id),
    cacheService.invalidateEntryCaches(id),
  ]);

  emitGlobalDriverEvent(SOCKET_EVENTS.DRIVER_DELETED, {
    _id: id,
    serialNumber: deletedResult.driver.serialNumber,
  });
  emitDashboardUpdated({ type: 'DRIVER_DELETED', branchId: req.user.branchId });

  return ApiResponse.send(res, 200, 'Driver deleted successfully.', {
    _id: id,
    serialNumber: deletedResult.driver.serialNumber,
    deletedEntriesCount: deletedResult.entriesCount,
  });
});

module.exports = {
  getNextSerialPreview,
  createDriver,
  getDrivers,
  getRecentDrivers,
  getDriverById,
  updateDriver,
  deleteDriver,
};
