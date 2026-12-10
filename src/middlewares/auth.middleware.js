const jwt = require('jsonwebtoken');
const env = require('../config/env');
const User = require('../models/User');
const Branch = require('../models/Branch');
const StaffProfile = require('../models/StaffProfile');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { ROLES } = require('../constants/hotel');
const { isTokenRevoked } = require('../services/tokenBlacklist.service');

const authenticate = asyncHandler(async (req, res, next) => {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new ApiError(401, 'Authentication required. Missing Bearer token.');
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new ApiError(401, 'Authentication required. Empty token.');
  }

  let decoded;
  try {
    decoded = jwt.verify(token, env.jwtSecret);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new ApiError(401, 'Session expired. Please log in again.');
    }
    throw new ApiError(401, 'Invalid authentication token.');
  }

  if (await isTokenRevoked(decoded.jti)) {
    throw new ApiError(401, 'Token has been revoked. Please log in again.');
  }

  const [user, branch] = await Promise.all([
    User.findById(decoded.userId).select('_id name mobile role allowedBranches isActive').lean(),
    Branch.findById(decoded.branchId).select('_id name code isActive').lean(),
  ]);

  if (!user || !user.isActive) {
    throw new ApiError(401, 'User account is inactive or no longer exists.');
  }

  if (!branch || !branch.isActive) {
    throw new ApiError(401, 'Selected branch is inactive or no longer exists.');
  }

  const hasBranchAccess =
    user.role === ROLES.OWNER ||
    (user.allowedBranches || []).some((id) => String(id) === String(branch._id));

  if (!hasBranchAccess) {
    throw new ApiError(403, 'You are not authorized to operate in this branch.');
  }

  if (user.role === ROLES.STAFF) {
    if (!decoded.staffMobile) {
      throw new ApiError(401, 'Staff identity missing from session. Please log in again.');
    }

    const staffProfile = await StaffProfile.findOne({ staffMobile: decoded.staffMobile })
      .select('isBlocked tokenVersion')
      .lean();

    if (!staffProfile || staffProfile.isBlocked) {
      throw new ApiError(
        401,
        'Your staff access has been blocked by the Owner. Please contact the Owner.'
      );
    }

    if ((staffProfile.tokenVersion ?? 0) !== (decoded.staffTokenVersion ?? 0)) {
      throw new ApiError(401, 'Your staff session has been terminated. Please log in again.');
    }
  }

  // Always trust JWT/DB-verified identity and branch; never client-supplied branchId
  req.user = {
    userId: String(user._id),
    name: user.name,
    mobile: user.mobile,
    role: user.role,
    staffName: decoded.staffName || user.name,
    staffMobile: decoded.staffMobile || '',
    branchId: String(branch._id),
    branchName: branch.name,
    branchCode: branch.code,
    jti: decoded.jti,
    exp: decoded.exp,
  };

  next();
});

module.exports = {
  authenticate,
};
