const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const env = require('../config/env');
const Branch = require('../models/Branch');
const Driver = require('../models/Driver');
const DriverEntry = require('../models/DriverEntry');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');
const { DRIVER_ROLE, ENTRY_TYPES } = require('../constants/hotel');
const { getBusinessDateString, parseDateRangeBounds } = require('../utils/dateUtils');
const { recordAudit } = require('../services/audit.service');
const { revokeToken } = require('../services/tokenBlacklist.service');
const { isValidExpoPushToken } = require('../services/pushNotification.service');
const cacheService = require('../services/cache.service');
const cacheKeys = require('../utils/cacheKeys');

const DRIVER_JWT_EXPIRES_IN = process.env.DRIVER_JWT_EXPIRES_IN || '30d';

// Local in-memory branch cache fallback (useful when Redis is offline)
let localBranchCache = { data: null, expiresAt: 0 };

const getActiveBranchesFast = async () => {
  const now = Date.now();
  if (localBranchCache.data && localBranchCache.expiresAt > now) {
    return localBranchCache.data;
  }

  const redisCached = await cacheService.get(cacheKeys.branchesList());
  if (Array.isArray(redisCached) && redisCached.length > 0) {
    localBranchCache = { data: redisCached, expiresAt: now + 60_000 };
    return redisCached;
  }

  const branches = await Branch.find({ isActive: true })
    .select('_id name code')
    .sort({ name: 1 })
    .lean();

  localBranchCache = { data: branches, expiresAt: now + 60_000 };
  void cacheService.set(cacheKeys.branchesList(), branches, env.cacheTtl.branches);
  return branches;
};

const normalizeStats = (row) => ({
  totalEntries: row?.totalEntries || 0,
  totalPartyAmount: row?.totalPartyAmount || 0,
  totalCommissionAmount: row?.totalCommissionAmount || 0,
  totalCash: row?.totalCash || 0,
  totalOnline: row?.totalOnline || 0,
  normalEntries: row?.normalEntries || 0,
  quickEntries: row?.quickEntries || 0,
});

const statsGroupStage = {
  _id: null,
  totalEntries: { $sum: 1 },
  totalPartyAmount: { $sum: '$partyAmount' },
  totalCommissionAmount: { $sum: '$commissionAmount' },
  totalCash: { $sum: '$cashAmount' },
  totalOnline: { $sum: '$onlineAmount' },
  normalEntries: {
    $sum: { $cond: [{ $eq: ['$entryType', ENTRY_TYPES.NORMAL] }, 1, 0] },
  },
  quickEntries: {
    $sum: { $cond: [{ $eq: ['$entryType', ENTRY_TYPES.QUICK] }, 1, 0] },
  },
};

const branchGroupStage = {
  _id: '$branchId',
  branchName: { $first: '$branchName' },
  totalEntries: { $sum: 1 },
  totalPartyAmount: { $sum: '$partyAmount' },
  totalCommissionAmount: { $sum: '$commissionAmount' },
  totalCash: { $sum: '$cashAmount' },
  totalOnline: { $sum: '$onlineAmount' },
};

const mergeBranchBreakdown = (branches, aggRows) => {
  const map = new Map();
  for (const row of aggRows || []) {
    map.set(String(row._id), row);
  }

  const merged = branches.map((b) => {
    const row = map.get(String(b._id));
    return {
      branchId: String(b._id),
      branchName: b.name,
      branchCode: b.code,
      totalEntries: row?.totalEntries || 0,
      totalPartyAmount: row?.totalPartyAmount || 0,
      totalCommissionAmount: row?.totalCommissionAmount || 0,
      totalCash: row?.totalCash || 0,
      totalOnline: row?.totalOnline || 0,
    };
  });

  for (const row of aggRows || []) {
    const idStr = String(row._id);
    if (!branches.some((b) => String(b._id) === idStr)) {
      merged.push({
        branchId: idStr,
        branchName: row.branchName || 'Unknown',
        branchCode: '',
        totalEntries: row.totalEntries || 0,
        totalPartyAmount: row.totalPartyAmount || 0,
        totalCommissionAmount: row.totalCommissionAmount || 0,
        totalCash: row.totalCash || 0,
        totalOnline: row.totalOnline || 0,
      });
    }
  }

  return merged;
};

const formatDriverPayload = (driver) => ({
  _id: String(driver._id),
  serialNumber: driver.serialNumber,
  name: driver.name,
  mobile: driver.mobile,
  carNumber: driver.carNumber || '',
  createdFromBranch: driver.createdFromBranch ? String(driver.createdFromBranch) : '',
  createdFromBranchName: driver.createdFromBranchName || '',
  createdAt: driver.createdAt,
});

const buildDriverOverviewPayload = async ({ driver, query = {}, forceRefresh = false }) => {
  const driverObjectId = new mongoose.Types.ObjectId(String(driver._id));
  const todayBusinessDate = getBusinessDateString(new Date());

  const page = Math.max(parseInt(query.page || '1', 10), 1);
  const limit = Math.min(Math.max(parseInt(query.limit || '30', 10), 1), 200);
  const skip = (page - 1) * limit;

  const showAll = String(query.all || '').toLowerCase() === 'true';
  let startDate = query.startDate ? String(query.startDate).trim() : '';
  let endDate = query.endDate ? String(query.endDate).trim() : '';

  if (!showAll && !startDate && !endDate) {
    startDate = todayBusinessDate;
    endDate = todayBusinessDate;
  }

  const dateFilterBase = {};
  if (!showAll) {
    const dateBounds = parseDateRangeBounds(startDate || undefined, endDate || undefined);
    if (dateBounds) {
      dateFilterBase.entryDate = dateBounds;
    }
  }
  if (query.entryType) {
    dateFilterBase.entryType = String(query.entryType).toUpperCase();
  }

  const filteredFacetMatch = { ...dateFilterBase };
  if (query.branchId) {
    filteredFacetMatch.branchId = new mongoose.Types.ObjectId(query.branchId);
  }

  const todayBounds = parseDateRangeBounds(todayBusinessDate, todayBusinessDate);
  const todayFacetMatch = todayBounds
    ? { entryDate: todayBounds }
    : { businessDate: todayBusinessDate };

  const overviewCacheKey = cacheKeys.driverEntries(`driver-app:${driverObjectId}`, {
    todayBusinessDate,
    startDate: showAll ? 'ALL' : startDate,
    endDate: showAll ? 'ALL' : endDate,
    branchId: query.branchId || '',
    entryType: query.entryType ? String(query.entryType).toUpperCase() : '',
    page,
    limit,
  });

  if (!forceRefresh) {
    const cachedOverview = await cacheService.get(overviewCacheKey);
    if (cachedOverview) {
      return {
        data: {
          ...cachedOverview.data,
          driver: formatDriverPayload(driver),
        },
        meta: cachedOverview.meta,
      };
    }
  }

  const [branches, facetResult] = await Promise.all([
    getActiveBranchesFast(),
    DriverEntry.aggregate([
      { $match: { driverId: driverObjectId } },
      {
        $facet: {
          overallStats: [{ $group: statsGroupStage }],
          overallBranches: [{ $group: branchGroupStage }, { $sort: { branchName: 1 } }],
          todayStats: [
            { $match: todayFacetMatch },
            { $group: statsGroupStage },
          ],
          filteredStats: [
            ...(Object.keys(filteredFacetMatch).length > 0 ? [{ $match: filteredFacetMatch }] : []),
            { $group: statsGroupStage },
          ],
          filteredBranches: [
            ...(Object.keys(dateFilterBase).length > 0 ? [{ $match: dateFilterBase }] : []),
            { $group: branchGroupStage },
            { $sort: { branchName: 1 } },
          ],
          entries: [
            ...(Object.keys(filteredFacetMatch).length > 0 ? [{ $match: filteredFacetMatch }] : []),
            { $sort: { entryDate: -1, createdAt: -1, _id: -1 } },
            { $skip: skip },
            { $limit: limit },
            {
              $project: {
                _id: 1,
                entrySerialNumber: 1,
                branchId: 1,
                branchName: 1,
                entryType: 1,
                partyAmount: 1,
                commissionAmount: 1,
                cashAmount: 1,
                onlineAmount: 1,
                foodOption: 1,
                commissionStatus: 1,
                entryDate: 1,
                businessDate: 1,
                notes: 1,
                createdByName: 1,
                createdAt: 1,
              },
            },
          ],
          filteredTotal: [
            ...(Object.keys(filteredFacetMatch).length > 0 ? [{ $match: filteredFacetMatch }] : []),
            { $count: 'total' },
          ],
        },
      },
    ]),
  ]);

  const facets = facetResult[0] || {};
  const totalFiltered = facets.filteredTotal?.[0]?.total || 0;
  const totalPages = Math.ceil(totalFiltered / limit) || 1;

  const result = {
    data: {
      driver: formatDriverPayload(driver),
      todayBusinessDate,
      branches: branches.map((b) => ({
        _id: String(b._id),
        name: b.name,
        code: b.code,
      })),
      todayStats: normalizeStats(facets.todayStats?.[0]),
      overallStats: normalizeStats(facets.overallStats?.[0]),
      branchBreakdown: mergeBranchBreakdown(branches, facets.overallBranches),
      filteredStats: normalizeStats(facets.filteredStats?.[0]),
      filteredBranchBreakdown: mergeBranchBreakdown(branches, facets.filteredBranches),
      entries: facets.entries || [],
    },
    meta: {
      page,
      limit,
      total: totalFiltered,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      startDate: showAll ? null : startDate || null,
      endDate: showAll ? null : endDate || null,
      all: showAll,
      branchId: query.branchId || null,
      entryType: query.entryType ? String(query.entryType).toUpperCase() : null,
    },
  };

  void cacheService.set(overviewCacheKey, result, 15);
  return result;
};

/**
 * POST /api/driver-app/login
 * Logs in a driver using their registered 10-digit mobile number and returns initial Today overview.
 */
const loginDriver = asyncHandler(async (req, res) => {
  const mobile = String(req.body.mobile || '').trim();

  const driver = await Driver.findOne({ mobile })
    .select('_id serialNumber name mobile carNumber createdFromBranch createdFromBranchName createdAt updatedAt')
    .lean();

  if (!driver) {
    throw new ApiError(
      404,
      'Is mobile number se koi driver register nahi hai. Kripya BL Poonam Hotel reception par apna number add karwayein.',
      null,
      'DRIVER_NOT_FOUND'
    );
  }

  const jti = crypto.randomUUID();
  const payload = {
    driverId: String(driver._id),
    serialNumber: driver.serialNumber,
    mobile: driver.mobile,
    role: DRIVER_ROLE,
    jti,
  };

  const token = jwt.sign(payload, env.jwtSecret, { expiresIn: DRIVER_JWT_EXPIRES_IN });
  const decoded = jwt.decode(token);

  const includeOverview = req.body.includeOverview !== false;
  const overviewResult = includeOverview
    ? await buildDriverOverviewPayload({ driver, query: {} })
    : null;

  void recordAudit({
    action: 'DRIVER_APP_LOGIN',
    entityType: 'Driver',
    entityId: driver._id,
    user: {
      userId: driver._id,
      name: driver.name,
      role: DRIVER_ROLE,
      branchId: driver.createdFromBranch || null,
      branchName: driver.createdFromBranchName || '',
    },
    details: {
      serialNumber: driver.serialNumber,
      mobile: driver.mobile,
    },
    ipAddress: req.ip || '',
  });

  return ApiResponse.send(res, 200, 'Driver login successful.', {
    token,
    tokenType: 'Bearer',
    expiresAt: decoded?.exp ? new Date(decoded.exp * 1000).toISOString() : null,
    driver: formatDriverPayload(driver),
    ...(overviewResult ? { overview: overviewResult.data, overviewMeta: overviewResult.meta } : {}),
  });
});

/**
 * GET /api/driver-app/me
 */
const getDriverMe = asyncHandler(async (req, res) => {
  return ApiResponse.send(res, 200, 'Driver profile fetched.', formatDriverPayload(req.driver));
});

/**
 * POST /api/driver-app/logout
 */
const logoutDriver = asyncHandler(async (req, res) => {
  await revokeToken(req.driver.jti, req.driver.exp);

  const pushToken = req.body?.pushToken ? String(req.body.pushToken).trim() : '';
  if (pushToken && isValidExpoPushToken(pushToken)) {
    await Driver.updateOne(
      { _id: req.driver.driverId },
      { $pull: { pushTokens: pushToken } }
    );
  }

  void recordAudit({
    action: 'DRIVER_APP_LOGOUT',
    entityType: 'Driver',
    entityId: req.driver.driverId,
    user: {
      userId: req.driver.driverId,
      name: req.driver.name,
      role: DRIVER_ROLE,
      branchName: req.driver.createdFromBranchName || '',
    },
    details: { mobile: req.driver.mobile },
    ipAddress: req.ip || '',
  });

  return ApiResponse.send(res, 200, 'Driver logged out successfully.', null);
});

/**
 * GET /api/driver-app/overview
 */
const getDriverOverview = asyncHandler(async (req, res) => {
  const forceRefresh =
    String(req.query.refresh || '').toLowerCase() === 'true' ||
    Boolean(req.query._t) ||
    String(req.headers['cache-control'] || '').toLowerCase().includes('no-cache');

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');

  const { data, meta } = await buildDriverOverviewPayload({
    driver: req.driver,
    query: req.query,
    forceRefresh,
  });

  return ApiResponse.send(res, 200, 'Driver overview fetched successfully.', data, meta);
});

/**
 * POST /api/driver-app/push-token
 * Registers an Expo push token for the authenticated driver's device.
 * Detaches the same token from any other driver so shared devices only notify the active driver.
 */
const registerPushToken = asyncHandler(async (req, res) => {
  const pushToken = String(req.body.pushToken || '').trim();
  const driverId = req.driver.driverId;

  await Promise.all([
    Driver.updateMany(
      { _id: { $ne: driverId }, pushTokens: pushToken },
      { $pull: { pushTokens: pushToken } }
    ),
    Driver.updateOne(
      { _id: driverId },
      { $addToSet: { pushTokens: pushToken } }
    ),
  ]);

  return ApiResponse.send(res, 200, 'Push token registered successfully.', {
    registered: true,
  });
});

/**
 * DELETE /api/driver-app/push-token
 * Unregisters an Expo push token from the authenticated driver.
 */
const unregisterPushToken = asyncHandler(async (req, res) => {
  const pushToken = String(req.body?.pushToken || req.query?.pushToken || '').trim();
  if (pushToken) {
    await Driver.updateOne(
      { _id: req.driver.driverId },
      { $pull: { pushTokens: pushToken } }
    );
  }

  return ApiResponse.send(res, 200, 'Push token removed successfully.', {
    removed: Boolean(pushToken),
  });
});

module.exports = {
  loginDriver,
  getDriverMe,
  logoutDriver,
  getDriverOverview,
  registerPushToken,
  unregisterPushToken,
};
