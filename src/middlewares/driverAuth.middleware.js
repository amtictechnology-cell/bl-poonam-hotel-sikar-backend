const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const env = require('../config/env');
const Driver = require('../models/Driver');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { DRIVER_ROLE } = require('../constants/hotel');
const { isTokenRevoked } = require('../services/tokenBlacklist.service');

const authenticateDriver = asyncHandler(async (req, res, next) => {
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

  if (decoded.role !== DRIVER_ROLE || !decoded.driverId || !mongoose.Types.ObjectId.isValid(decoded.driverId)) {
    throw new ApiError(401, 'Invalid driver session token.');
  }

  if (await isTokenRevoked(decoded.jti)) {
    throw new ApiError(401, 'Session has been logged out. Please log in again.');
  }

  const driver = await Driver.findById(decoded.driverId)
    .select('_id serialNumber name mobile carNumber createdFromBranch createdFromBranchName createdAt updatedAt')
    .lean();

  if (!driver) {
    throw new ApiError(401, 'Driver account no longer exists. Please contact hotel reception.');
  }

  req.driver = {
    _id: String(driver._id),
    driverId: String(driver._id),
    serialNumber: driver.serialNumber,
    name: driver.name,
    mobile: driver.mobile,
    carNumber: driver.carNumber || '',
    createdFromBranch: driver.createdFromBranch ? String(driver.createdFromBranch) : '',
    createdFromBranchName: driver.createdFromBranchName || '',
    createdAt: driver.createdAt,
    updatedAt: driver.updatedAt,
    jti: decoded.jti,
    exp: decoded.exp,
  };

  next();
});

module.exports = {
  authenticateDriver,
};
