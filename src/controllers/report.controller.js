const mongoose = require('mongoose');
const DriverEntry = require('../models/DriverEntry');
const Branch = require('../models/Branch');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');
const { ROLES } = require('../constants/hotel');
const { parseDateRangeBounds } = require('../utils/dateUtils');
const { buildEntriesExcelBuffer } = require('../utils/excelExporter');

const buildScopedReportMatch = (req) => {
  const match = {};

  if (req.user.role === ROLES.OWNER) {
    if (req.query.branchId) {
      match.branchId = new mongoose.Types.ObjectId(req.query.branchId);
    }
  } else {
    if (req.query.branchId && String(req.query.branchId) !== String(req.user.branchId)) {
      throw new ApiError(403, 'Staff can only generate reports for their current branch.');
    }
    match.branchId = new mongoose.Types.ObjectId(req.user.branchId);
  }

  if (req.query.driverId) {
    match.driverId = new mongoose.Types.ObjectId(req.query.driverId);
  }

  if (req.query.entryType) {
    match.entryType = String(req.query.entryType).toUpperCase();
  }

  const dateBounds = parseDateRangeBounds(req.query.startDate, req.query.endDate);
  if (dateBounds) {
    match.entryDate = dateBounds;
  }

  return match;
};

/**
 * GET /api/reports/driver
 * Aggregated report grouped by Driver across permitted branches.
 */
const getDriverReport = asyncHandler(async (req, res) => {
  const match = buildScopedReportMatch(req);

  const rows = await DriverEntry.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$driverId',
        totalEntries: { $sum: 1 },
        normalEntries: { $sum: { $cond: [{ $eq: ['$entryType', 'NORMAL'] }, 1, 0] } },
        quickEntries: { $sum: { $cond: [{ $eq: ['$entryType', 'QUICK'] }, 1, 0] } },
        totalPartyAmount: { $sum: '$partyAmount' },
        totalCommissionAmount: { $sum: '$commissionAmount' },
        totalCash: { $sum: '$cashAmount' },
        totalOnline: { $sum: '$onlineAmount' },
        branchesVisited: { $addToSet: '$branchName' },
        lastEntryDate: { $max: '$entryDate' },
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
    { $unwind: { path: '$driver', preserveNullAndEmptyArrays: true } },
    {
      $project: {
        _id: 0,
        driverId: '$_id',
        serialNumber: '$driver.serialNumber',
        driverName: '$driver.name',
        mobile: '$driver.mobile',
        carNumber: '$driver.carNumber',
        totalEntries: 1,
        normalEntries: 1,
        quickEntries: 1,
        totalPartyAmount: 1,
        totalCommissionAmount: 1,
        totalCash: 1,
        totalOnline: 1,
        branchesVisited: 1,
        lastEntryDate: 1,
      },
    },
    { $sort: { totalPartyAmount: -1, serialNumber: 1 } },
  ]);

  return ApiResponse.send(res, 200, 'Driver report generated successfully.', rows, {
    count: rows.length,
  });
});

/**
 * GET /api/reports/branch
 * Branch-wise financial summary report.
 */
const getBranchReport = asyncHandler(async (req, res) => {
  const match = buildScopedReportMatch(req);

  const [aggRows, branches] = await Promise.all([
    DriverEntry.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$branchId',
          branchName: { $first: '$branchName' },
          totalEntries: { $sum: 1 },
          normalEntries: { $sum: { $cond: [{ $eq: ['$entryType', 'NORMAL'] }, 1, 0] } },
          quickEntries: { $sum: { $cond: [{ $eq: ['$entryType', 'QUICK'] }, 1, 0] } },
          totalPartyAmount: { $sum: '$partyAmount' },
          totalCommissionAmount: { $sum: '$commissionAmount' },
          totalCash: { $sum: '$cashAmount' },
          totalOnline: { $sum: '$onlineAmount' },
          uniqueDrivers: { $addToSet: '$driverId' },
        },
      },
      {
        $project: {
          _id: 0,
          branchId: '$_id',
          branchName: 1,
          totalEntries: 1,
          normalEntries: 1,
          quickEntries: 1,
          totalPartyAmount: 1,
          totalCommissionAmount: 1,
          totalCash: 1,
          totalOnline: 1,
          uniqueDriversCount: { $size: '$uniqueDrivers' },
        },
      },
    ]),
    req.user.role === ROLES.OWNER
      ? Branch.find({ isActive: true }).select('_id name code').sort({ name: 1 }).lean()
      : Branch.find({ _id: req.user.branchId }).select('_id name code').lean(),
  ]);

  const rowMap = new Map(aggRows.map((r) => [String(r.branchId), r]));
  const result = branches
    .filter((b) => !req.query.branchId || String(b._id) === String(req.query.branchId))
    .map((b) => {
      const r = rowMap.get(String(b._id));
      return {
        branchId: b._id,
        branchName: b.name,
        branchCode: b.code,
        totalEntries: r?.totalEntries || 0,
        normalEntries: r?.normalEntries || 0,
        quickEntries: r?.quickEntries || 0,
        totalPartyAmount: r?.totalPartyAmount || 0,
        totalCommissionAmount: r?.totalCommissionAmount || 0,
        totalCash: r?.totalCash || 0,
        totalOnline: r?.totalOnline || 0,
        uniqueDriversCount: r?.uniqueDriversCount || 0,
      };
    });

  return ApiResponse.send(res, 200, 'Branch report generated successfully.', result);
});

/**
 * GET /api/reports/entries
 * Detailed entries report with optional Excel export (?format=excel).
 */
const getEntriesReport = asyncHandler(async (req, res) => {
  const match = buildScopedReportMatch(req);
  const format = String(req.query.format || 'json').toLowerCase();

  if (format === 'excel') {
    const entries = await DriverEntry.find(match)
      .populate('driverId', 'serialNumber name mobile carNumber')
      .sort({ entryDate: -1, createdAt: -1 })
      .limit(10000)
      .lean();

    const buffer = await buildEntriesExcelBuffer({
      entries,
      title: 'BL Poonam Hotel - Financial Entries Report',
      meta: {
        branchName:
          req.user.role === ROLES.OWNER
            ? req.query.branchId
              ? entries[0]?.branchName || 'Selected Branch'
              : 'All Branches'
            : req.user.branchName,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
      },
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="bl-poonam-entries-report.xlsx"');
    return res.send(Buffer.from(buffer));
  }

  const page = Math.max(parseInt(req.query.page || '1', 10), 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit || '50', 10), 1), 500);
  const skip = (page - 1) * limit;

  const [entries, total, totalsAgg] = await Promise.all([
    DriverEntry.find(match)
      .populate('driverId', 'serialNumber name mobile carNumber')
      .sort({ entryDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    DriverEntry.countDocuments(match),
    DriverEntry.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          totalPartyAmount: { $sum: '$partyAmount' },
          totalCommissionAmount: { $sum: '$commissionAmount' },
          totalCash: { $sum: '$cashAmount' },
          totalOnline: { $sum: '$onlineAmount' },
        },
      },
    ]),
  ]);

  return ApiResponse.send(res, 200, 'Entries report fetched successfully.', entries, {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit) || 1,
    summary: totalsAgg[0] || {
      totalPartyAmount: 0,
      totalCommissionAmount: 0,
      totalCash: 0,
      totalOnline: 0,
    },
  });
});

module.exports = {
  getDriverReport,
  getBranchReport,
  getEntriesReport,
};
