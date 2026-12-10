const mongoose = require('mongoose');
const env = require('../config/env');
const Driver = require('../models/Driver');
const DriverEntry = require('../models/DriverEntry');
const Branch = require('../models/Branch');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');
const cacheKeys = require('../utils/cacheKeys');
const cacheService = require('../services/cache.service');
const { ROLES } = require('../constants/hotel');
const { getDayBoundsForTimezone } = require('../utils/dateUtils');

/**
 * GET /api/dashboard/stats
 * Owner: Consolidated hotel-wide stats + branch-wise breakdown (or filtered by ?branchId=...).
 * Staff: Only permitted branch-scoped financial stats + global driver totals.
 */
const getDashboardStats = asyncHandler(async (req, res) => {
  const requestedBranchId = req.query.branchId ? String(req.query.branchId) : null;

  if (req.user.role !== ROLES.OWNER && requestedBranchId && requestedBranchId !== req.user.branchId) {
    throw new ApiError(403, 'Staff cannot access statistics of other branches.');
  }

  const effectiveBranchId =
    req.user.role === ROLES.OWNER ? requestedBranchId : req.user.branchId;

  const { businessDate: todayBusinessDate, start: todayStart, end: todayEnd } =
    getDayBoundsForTimezone();

  const cacheKey = cacheKeys.dashboardStats(
    req.user.role,
    effectiveBranchId || 'CONSOLIDATED',
    { date: todayBusinessDate }
  );

  const cached = await cacheService.get(cacheKey);
  if (cached) {
    return ApiResponse.send(res, 200, 'Dashboard statistics fetched successfully.', cached, {
      cached: true,
    });
  }

  const entryScopeMatch = effectiveBranchId
    ? { branchId: new mongoose.Types.ObjectId(effectiveBranchId) }
    : {};

  const todayEntryMatch = {
    ...entryScopeMatch,
    entryDate: { $gte: todayStart, $lte: todayEnd },
  };

  const [
    totalGlobalDrivers,
    todaysNewDrivers,
    allTimeEntryStats,
    todaysEntryStats,
    branchWiseAgg,
    branches,
  ] = await Promise.all([
    Driver.countDocuments({}),
    Driver.countDocuments({ createdAt: { $gte: todayStart, $lte: todayEnd } }),
    DriverEntry.aggregate([
      { $match: entryScopeMatch },
      {
        $group: {
          _id: null,
          totalEntries: { $sum: 1 },
          totalPartyAmount: { $sum: '$partyAmount' },
          totalCommissionAmount: { $sum: '$commissionAmount' },
          totalCash: { $sum: '$cashAmount' },
          totalOnline: { $sum: '$onlineAmount' },
        },
      },
    ]),
    DriverEntry.aggregate([
      { $match: todayEntryMatch },
      {
        $group: {
          _id: null,
          todaysEntries: { $sum: 1 },
          todaysPartyAmount: { $sum: '$partyAmount' },
          todaysCommissionAmount: { $sum: '$commissionAmount' },
          todaysCash: { $sum: '$cashAmount' },
          todaysOnline: { $sum: '$onlineAmount' },
        },
      },
    ]),
    req.user.role === ROLES.OWNER
      ? DriverEntry.aggregate([
          {
            $group: {
              _id: '$branchId',
              branchName: { $first: '$branchName' },
              totalEntries: { $sum: 1 },
              totalPartyAmount: { $sum: '$partyAmount' },
              totalCommissionAmount: { $sum: '$commissionAmount' },
              totalCash: { $sum: '$cashAmount' },
              totalOnline: { $sum: '$onlineAmount' },
              todaysEntries: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $gte: ['$entryDate', todayStart] },
                        { $lte: ['$entryDate', todayEnd] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { branchName: 1 } },
        ])
      : Promise.resolve([]),
    req.user.role === ROLES.OWNER
      ? Branch.find({ isActive: true }).select('_id name code').sort({ name: 1 }).lean()
      : Promise.resolve([]),
  ]);

  const allTotals = allTimeEntryStats[0] || {
    totalEntries: 0,
    totalPartyAmount: 0,
    totalCommissionAmount: 0,
    totalCash: 0,
    totalOnline: 0,
  };

  const todayTotals = todaysEntryStats[0] || {
    todaysEntries: 0,
    todaysPartyAmount: 0,
    todaysCommissionAmount: 0,
    todaysCash: 0,
    todaysOnline: 0,
  };

  let branchWiseStats = [];
  if (req.user.role === ROLES.OWNER) {
    const branchMap = new Map(branchWiseAgg.map((item) => [String(item._id), item]));
    branchWiseStats = branches.map((b) => {
      const agg = branchMap.get(String(b._id));
      return {
        branchId: b._id,
        branchName: b.name,
        branchCode: b.code,
        totalEntries: agg?.totalEntries || 0,
        todaysEntries: agg?.todaysEntries || 0,
        totalPartyAmount: agg?.totalPartyAmount || 0,
        totalCommissionAmount: agg?.totalCommissionAmount || 0,
        totalCash: agg?.totalCash || 0,
        totalOnline: agg?.totalOnline || 0,
      };
    });
  }

  const responsePayload = {
    scope: {
      role: req.user.role,
      branchId: effectiveBranchId || null,
      branchName: effectiveBranchId
        ? effectiveBranchId === req.user.branchId
          ? req.user.branchName
          : branches.find((b) => String(b._id) === effectiveBranchId)?.name || 'Selected Branch'
        : 'All Branches (Consolidated)',
      businessDate: todayBusinessDate,
    },
    totalGlobalDrivers,
    todaysNewDrivers,
    todaysEntries: todayTotals.todaysEntries,
    totalEntries: allTotals.totalEntries,
    totalPartyAmount: allTotals.totalPartyAmount,
    totalCommissionAmount: allTotals.totalCommissionAmount,
    totalCash: allTotals.totalCash,
    totalOnline: allTotals.totalOnline,
    todayFinancials: {
      todaysEntries: todayTotals.todaysEntries,
      partyAmount: todayTotals.todaysPartyAmount,
      commissionAmount: todayTotals.todaysCommissionAmount,
      cash: todayTotals.todaysCash,
      online: todayTotals.todaysOnline,
    },
    ...(req.user.role === ROLES.OWNER ? { branchWiseStats } : {}),
  };

  await cacheService.set(cacheKey, responsePayload, env.cacheTtl.dashboard);

  return ApiResponse.send(res, 200, 'Dashboard statistics fetched successfully.', responsePayload, {
    cached: false,
  });
});

module.exports = {
  getDashboardStats,
};
