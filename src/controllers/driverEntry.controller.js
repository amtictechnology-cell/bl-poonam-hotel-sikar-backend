const mongoose = require('mongoose');
const env = require('../config/env');
const Driver = require('../models/Driver');
const DriverEntry = require('../models/DriverEntry');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');
const cacheKeys = require('../utils/cacheKeys');
const {
  COUNTERS,
  ENTRY_TYPES,
  FOOD_OPTIONS,
  COMMISSION_STATUSES,
  ROLES,
  SOCKET_EVENTS,
} = require('../constants/hotel');
const { runInTransaction } = require('../utils/transaction');
const { getBusinessDateString, parseDateRangeBounds } = require('../utils/dateUtils');
const { getNextSequenceValue } = require('../services/counter.service');
const cacheService = require('../services/cache.service');
const { recordAudit } = require('../services/audit.service');
const { emitDriverEntryEvent, emitDashboardUpdated } = require('../services/socket.service');
const { sendDriverEntryNotification } = require('../services/pushNotification.service');
const { buildEntriesExcelBuffer } = require('../utils/excelExporter');

const ensureBranchNotOverridden = (req) => {
  if (req.body.branchId && String(req.body.branchId) !== String(req.user.branchId)) {
    throw new ApiError(
      403,
      'Branch mismatch: entries can only be recorded for your authenticated JWT branch.',
      null,
      'BRANCH_OVERRIDE_FORBIDDEN'
    );
  }
};

const populateDriverSelect = 'serialNumber name mobile carNumber';

/**
 * POST /api/driver-entries
 * Creates a NORMAL driver entry locked to the user's authenticated branch.
 */
const createEntry = asyncHandler(async (req, res) => {
  ensureBranchNotOverridden(req);

  const { driverId, notes } = req.body;
  const partyAmount = Number(req.body.partyAmount);
  const commissionAmount = Number(req.body.commissionAmount);
  const cashAmount = Number(req.body.cashAmount);
  const onlineAmount = Number(req.body.onlineAmount);
  const rawFoodOption = req.body.foodOption ? String(req.body.foodOption).trim().toUpperCase() : '';
  const foodOption =
    rawFoodOption === FOOD_OPTIONS.FOOD ? FOOD_OPTIONS.FOOD : FOOD_OPTIONS.WITHOUT_FOOD;
  const rawCommissionStatus = req.body.commissionStatus
    ? String(req.body.commissionStatus).trim().toUpperCase()
    : '';
  const commissionStatus =
    rawCommissionStatus === COMMISSION_STATUSES.APPROVED
      ? COMMISSION_STATUSES.APPROVED
      : COMMISSION_STATUSES.PENDING;
  const rawDate = req.body.entryDate || req.body.date || new Date();
  const entryDate = new Date(rawDate);

  if (Number.isNaN(entryDate.getTime())) {
    throw new ApiError(400, 'Invalid entry date.');
  }

  const businessDate = getBusinessDateString(entryDate);
  const idempotencyKey =
    (req.body.idempotencyKey && String(req.body.idempotencyKey).trim()) ||
    (req.headers['x-idempotency-key'] && String(req.headers['x-idempotency-key']).trim()) ||
    undefined;

  if (idempotencyKey) {
    const existing = await DriverEntry.findOne({ idempotencyKey })
      .populate('driverId', populateDriverSelect)
      .lean();
    if (existing) {
      return ApiResponse.send(res, 200, 'Driver entry already recorded for this request.', existing, {
        idempotentReplay: true,
      });
    }
  }

  const createdResult = await runInTransaction(async (session) => {
    const driver = await Driver.findById(driverId)
      .select('_id serialNumber name mobile carNumber')
      .session(session)
      .lean();
    if (!driver) {
      throw new ApiError(404, 'Driver not found.');
    }

    const entrySerialNumber = await getNextSequenceValue(COUNTERS.DRIVER_ENTRY_SEQUENCE, session);

    const [entryDoc] = await DriverEntry.create(
      [
        {
          entrySerialNumber,
          driverId: driver._id,
          branchId: req.user.branchId,
          branchName: req.user.branchName,
          entryType: ENTRY_TYPES.NORMAL,
          partyAmount,
          commissionAmount,
          cashAmount,
          onlineAmount,
          foodOption,
          commissionStatus,
          entryDate,
          businessDate,
          notes: notes ? String(notes).trim() : '',
          createdBy: req.user.userId,
          createdByName: req.user.staffName || req.user.name,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
      ],
      { session }
    );

    await recordAudit({
      action: 'ENTRY_CREATED',
      entityType: 'DriverEntry',
      entityId: entryDoc._id,
      user: req.user,
      details: {
        entrySerialNumber: entryDoc.entrySerialNumber,
        driverId: driver._id,
        driverSerialNumber: driver.serialNumber,
        partyAmount,
        commissionAmount,
        cashAmount,
        onlineAmount,
        foodOption,
        commissionStatus,
        businessDate,
      },
      ipAddress: req.ip || '',
      session,
    });

    return {
      ...entryDoc.toObject(),
      driverId: driver,
    };
  });

  await cacheService.invalidateEntryCaches(driverId);

  emitDriverEntryEvent(SOCKET_EVENTS.ENTRY_CREATED, createdResult);
  emitDashboardUpdated({
    type: 'ENTRY_CREATED',
    branchId: req.user.branchId,
    driverId: String(driverId),
  });
  void sendDriverEntryNotification(driverId, createdResult);

  return ApiResponse.send(res, 201, 'Driver entry created successfully.', createdResult);
});

/**
 * POST /api/driver-entries/quick
 * Creates a QUICK entry (all amounts = 0, current date, current branch).
 * Enforces max 1 QUICK entry per Driver per Branch per businessDate.
 */
const createQuickEntry = asyncHandler(async (req, res) => {
  ensureBranchNotOverridden(req);

  const { driverId, notes } = req.body;
  const now = new Date();
  const businessDate = getBusinessDateString(now);
  const idempotencyKey =
    (req.body.idempotencyKey && String(req.body.idempotencyKey).trim()) ||
    (req.headers['x-idempotency-key'] && String(req.headers['x-idempotency-key']).trim()) ||
    undefined;

  const driver = await Driver.findById(driverId).select('_id serialNumber name mobile carNumber').lean();
  if (!driver) {
    throw new ApiError(404, 'Driver not found.');
  }

  if (idempotencyKey) {
    const existingIdem = await DriverEntry.findOne({ idempotencyKey })
      .populate('driverId', populateDriverSelect)
      .lean();
    if (existingIdem) {
      return ApiResponse.send(
        res,
        200,
        'Quick Entry already recorded for this request.',
        { entry: existingIdem, alreadyExists: true },
        { idempotentReplay: true }
      );
    }
  }

  // Check if a Quick Entry already exists for this Driver + Branch + Business Date
  const existingQuick = await DriverEntry.findOne({
    driverId,
    branchId: req.user.branchId,
    businessDate,
    entryType: ENTRY_TYPES.QUICK,
  })
    .populate('driverId', populateDriverSelect)
    .lean();

  if (existingQuick) {
    return ApiResponse.send(
      res,
      200,
      `Quick Entry already exists for ${driver.name} at ${req.user.branchName} today.`,
      { entry: existingQuick, alreadyExists: true }
    );
  }

  let createdEntry;
  try {
    createdEntry = await runInTransaction(async (session) => {
      const existingInTx = await DriverEntry.findOne({
        driverId,
        branchId: req.user.branchId,
        businessDate,
        entryType: ENTRY_TYPES.QUICK,
      })
        .session(session)
        .lean();

      if (existingInTx) {
        return { entry: existingInTx, alreadyExists: true };
      }

      const entrySerialNumber = await getNextSequenceValue(COUNTERS.DRIVER_ENTRY_SEQUENCE, session);

      const [entryDoc] = await DriverEntry.create(
        [
          {
            entrySerialNumber,
            driverId,
            branchId: req.user.branchId,
            branchName: req.user.branchName,
            entryType: ENTRY_TYPES.QUICK,
            partyAmount: 0,
            commissionAmount: 0,
            cashAmount: 0,
            onlineAmount: 0,
            entryDate: now,
            businessDate,
            notes: notes ? String(notes).trim() : 'Quick arrival entry',
            createdBy: req.user.userId,
            createdByName: req.user.staffName || req.user.name,
            ...(idempotencyKey ? { idempotencyKey } : {}),
          },
        ],
        { session }
      );

      await recordAudit({
        action: 'QUICK_ENTRY_CREATED',
        entityType: 'DriverEntry',
        entityId: entryDoc._id,
        user: req.user,
        details: {
          entrySerialNumber: entryDoc.entrySerialNumber,
          driverId,
          driverSerialNumber: driver.serialNumber,
          businessDate,
        },
        ipAddress: req.ip || '',
        session,
      });

      return { entry: entryDoc.toObject(), alreadyExists: false };
    });
  } catch (err) {
    // Database-level partial unique index guard against concurrent identical Quick Entries
    if (err.code === 11000) {
      const winningQuick = await DriverEntry.findOne({
        driverId,
        branchId: req.user.branchId,
        businessDate,
        entryType: ENTRY_TYPES.QUICK,
      })
        .populate('driverId', populateDriverSelect)
        .lean();

      if (winningQuick) {
        return ApiResponse.send(
          res,
          200,
          `Quick Entry already exists for ${driver.name} at ${req.user.branchName} today.`,
          { entry: winningQuick, alreadyExists: true }
        );
      }
    }
    throw err;
  }

  const populated = await DriverEntry.findById(createdEntry.entry._id)
    .populate('driverId', populateDriverSelect)
    .lean();

  if (createdEntry.alreadyExists) {
    return ApiResponse.send(
      res,
      200,
      `Quick Entry already exists for ${driver.name} at ${req.user.branchName} today.`,
      { entry: populated, alreadyExists: true }
    );
  }

  await cacheService.invalidateEntryCaches(driverId);

  emitDriverEntryEvent(SOCKET_EVENTS.ENTRY_CREATED, populated);
  emitDashboardUpdated({
    type: 'QUICK_ENTRY_CREATED',
    branchId: req.user.branchId,
    driverId: String(driverId),
  });
  void sendDriverEntryNotification(driverId, populated);

  return ApiResponse.send(res, 201, 'Quick Entry created successfully.', {
    entry: populated,
    alreadyExists: false,
  });
});

const buildEntryFilter = async ({ query, user, allowCrossBranchForDriverProfile = false }) => {
  const filter = {};

  if (query.driverId) {
    filter.driverId = new mongoose.Types.ObjectId(query.driverId);
  }

  // Enforce branch permissions:
  // - Driver Profile history shows entries from all branches (or filtered by branchId).
  // - General entry listing restricts STAFF to their current authenticated branch.
  if (allowCrossBranchForDriverProfile || user.role === ROLES.OWNER) {
    if (query.branchId) {
      filter.branchId = new mongoose.Types.ObjectId(query.branchId);
    }
  } else {
    if (query.branchId && String(query.branchId) !== String(user.branchId)) {
      throw new ApiError(403, 'Staff users can only access branch entries for their logged-in branch.');
    }
    filter.branchId = new mongoose.Types.ObjectId(user.branchId);
  }

  if (query.entryType) {
    filter.entryType = String(query.entryType).toUpperCase();
  }

  if (query.commissionStatus) {
    const status = String(query.commissionStatus).trim().toUpperCase();
    if (status === COMMISSION_STATUSES.APPROVED) {
      filter.commissionStatus = COMMISSION_STATUSES.APPROVED;
    } else if (status === COMMISSION_STATUSES.PENDING) {
      // Match both explicit PENDING and legacy entries created before commissionStatus existed
      filter.commissionStatus = { $ne: COMMISSION_STATUSES.APPROVED };
    }
  }

  const dateBounds = parseDateRangeBounds(query.startDate, query.endDate);
  if (dateBounds) {
    filter.entryDate = dateBounds;
  }

  const search = String(query.search || '').trim();
  if (search) {
    const safeRegex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const matchingDrivers = await Driver.find({
      $or: [
        { name: safeRegex },
        { mobile: safeRegex },
        { carNumber: safeRegex },
        ...(/^\d+$/.test(search) ? [{ serialNumber: parseInt(search, 10) }] : []),
      ],
    })
      .select('_id')
      .lean();

    const driverIds = matchingDrivers.map((d) => d._id);
    const orClauses = [{ notes: safeRegex }, { branchName: safeRegex }, { createdByName: safeRegex }];

    if (driverIds.length > 0 && !filter.driverId) {
      orClauses.push({ driverId: { $in: driverIds } });
    }
    if (/^\d+$/.test(search)) {
      orClauses.push({ entrySerialNumber: parseInt(search, 10) });
    }
    filter.$or = orClauses;
  }

  return filter;
};

/**
 * GET /api/driver-entries
 */
const getEntries = asyncHandler(async (req, res) => {
  const page = Math.max(parseInt(req.query.page || '1', 10), 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit || '20', 10), 1), 500);
  const sortAllowed = ['entryDate', 'createdAt', 'partyAmount', 'commissionAmount', 'entrySerialNumber'];
  const sortBy = sortAllowed.includes(req.query.sortBy) ? req.query.sortBy : 'createdAt';
  const sortOrder = req.query.sortOrder === 'asc' ? 1 : -1;

  const isExcel = String(req.query.export || '').toLowerCase() === 'excel';
  const scopeKey =
    req.user.role === ROLES.OWNER ? `OWNER:${req.query.branchId || 'ALL'}` : `STAFF:${req.user.branchId}`;
  const cacheKey = cacheKeys.driverEntries(scopeKey, { ...req.query, page, limit, sortBy, sortOrder });

  if (!isExcel) {
    const cached = await cacheService.get(cacheKey);
    if (cached) {
      return ApiResponse.send(res, 200, 'Driver entries fetched successfully.', cached.entries, {
        ...cached.meta,
        cached: true,
      });
    }
  }

  const filter = await buildEntryFilter({
    query: req.query,
    user: req.user,
    allowCrossBranchForDriverProfile: false,
  });

  if (isExcel) {
    const allEntries = await DriverEntry.find(filter)
      .populate('driverId', populateDriverSelect)
      .sort({ [sortBy]: sortOrder, _id: -1 })
      .limit(5000)
      .lean();

    const buffer = await buildEntriesExcelBuffer({
      entries: allEntries,
      title: 'BL Poonam Hotel - Driver Entries Export',
      meta: {
        branchName: req.user.role === ROLES.OWNER ? 'Owner View' : req.user.branchName,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
      },
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="driver-entries.xlsx"');
    return res.send(Buffer.from(buffer));
  }

  const skip = (page - 1) * limit;
  const [entries, total, summaryAgg] = await Promise.all([
    DriverEntry.find(filter)
      .populate('driverId', populateDriverSelect)
      .sort({ [sortBy]: sortOrder, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    DriverEntry.countDocuments(filter),
    DriverEntry.aggregate([
      { $match: filter },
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

  const meta = {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit) || 1,
    summary: summaryAgg[0] || {
      totalPartyAmount: 0,
      totalCommissionAmount: 0,
      totalCash: 0,
      totalOnline: 0,
    },
  };

  await cacheService.set(cacheKey, { entries, meta }, env.cacheTtl.driverProfile);

  return ApiResponse.send(res, 200, 'Driver entries fetched successfully.', entries, {
    ...meta,
    cached: false,
  });
});

/**
 * GET /api/driver-entries/driver/:driverId
 * Returns ALL entries for the selected Driver across ALL branches (Driver Profile History).
 */
const getEntriesByDriver = asyncHandler(async (req, res) => {
  const { driverId } = req.params;
  const page = Math.max(parseInt(req.query.page || '1', 10), 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit || '20', 10), 1), 500);
  const sortAllowed = ['entryDate', 'createdAt', 'partyAmount', 'commissionAmount', 'entrySerialNumber'];
  const sortBy = sortAllowed.includes(req.query.sortBy) ? req.query.sortBy : 'createdAt';
  const sortOrder = req.query.sortOrder === 'asc' ? 1 : -1;
  const isExcel = String(req.query.export || '').toLowerCase() === 'excel';

  const driver = await Driver.findById(driverId).select('_id serialNumber name mobile').lean();
  if (!driver) {
    throw new ApiError(404, 'Driver not found.');
  }

  const cacheKey = cacheKeys.driverEntries(`driver:${driverId}`, {
    ...req.query,
    page,
    limit,
    sortBy,
    sortOrder,
  });

  if (!isExcel) {
    const cached = await cacheService.get(cacheKey);
    if (cached) {
      return ApiResponse.send(res, 200, 'Driver entry history fetched successfully.', cached.entries, {
        ...cached.meta,
        cached: true,
      });
    }
  }

  const filter = await buildEntryFilter({
    query: { ...req.query, driverId },
    user: req.user,
    allowCrossBranchForDriverProfile: true,
  });

  if (isExcel) {
    const allEntries = await DriverEntry.find(filter)
      .populate('driverId', populateDriverSelect)
      .sort({ [sortBy]: sortOrder, _id: -1 })
      .limit(5000)
      .lean();

    const buffer = await buildEntriesExcelBuffer({
      entries: allEntries,
      title: `BL Poonam Hotel - ${driver.name} (#${driver.serialNumber}) Entries`,
      meta: {
        driverName: driver.name,
        serialNumber: driver.serialNumber,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
      },
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="driver-${driver.serialNumber}-entries.xlsx"`
    );
    return res.send(Buffer.from(buffer));
  }

  const skip = (page - 1) * limit;
  const [entries, total, summaryAgg] = await Promise.all([
    DriverEntry.find(filter)
      .populate('driverId', populateDriverSelect)
      .sort({ [sortBy]: sortOrder, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    DriverEntry.countDocuments(filter),
    DriverEntry.aggregate([
      { $match: filter },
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

  const meta = {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit) || 1,
    summary: summaryAgg[0] || {
      totalPartyAmount: 0,
      totalCommissionAmount: 0,
      totalCash: 0,
      totalOnline: 0,
    },
  };

  await cacheService.set(cacheKey, { entries, meta }, env.cacheTtl.driverProfile);

  return ApiResponse.send(res, 200, 'Driver entry history fetched successfully.', entries, {
    ...meta,
    cached: false,
  });
});

/**
 * GET /api/driver-entries/:id
 */
const getEntryById = asyncHandler(async (req, res) => {
  const entry = await DriverEntry.findById(req.params.id)
    .populate('driverId', populateDriverSelect)
    .lean();

  if (!entry) {
    throw new ApiError(404, 'Driver entry not found.');
  }

  return ApiResponse.send(res, 200, 'Driver entry fetched successfully.', entry);
});

/**
 * PUT /api/driver-entries/:id
 */
const updateEntry = asyncHandler(async (req, res) => {
  ensureBranchNotOverridden(req);

  const entry = await DriverEntry.findById(req.params.id);
  if (!entry) {
    throw new ApiError(404, 'Driver entry not found.');
  }

  if (req.user.role !== ROLES.OWNER && String(entry.branchId) !== String(req.user.branchId)) {
    throw new ApiError(
      403,
      `Access denied: Entry belongs to ${entry.branchName}. Staff can only edit entries of their current branch (${req.user.branchName}).`
    );
  }

  const partyAmount =
    req.body.partyAmount !== undefined ? Number(req.body.partyAmount) : entry.partyAmount;
  const commissionAmount =
    req.body.commissionAmount !== undefined
      ? Number(req.body.commissionAmount)
      : entry.commissionAmount;
  const cashAmount =
    req.body.cashAmount !== undefined ? Number(req.body.cashAmount) : entry.cashAmount;
  const onlineAmount =
    req.body.onlineAmount !== undefined ? Number(req.body.onlineAmount) : entry.onlineAmount;

  if (Math.abs(cashAmount + onlineAmount - partyAmount) > 0.01) {
    throw new ApiError(
      422,
      `Payment split mismatch: cashAmount (${cashAmount}) + onlineAmount (${onlineAmount}) must equal partyAmount (${partyAmount}).`
    );
  }

  if (req.body.entryDate || req.body.date) {
    const parsedDate = new Date(req.body.entryDate || req.body.date);
    if (Number.isNaN(parsedDate.getTime())) {
      throw new ApiError(400, 'Invalid entry date.');
    }
    entry.entryDate = parsedDate;
    entry.businessDate = getBusinessDateString(parsedDate);
  }

  entry.partyAmount = partyAmount;
  entry.commissionAmount = commissionAmount;
  entry.cashAmount = cashAmount;
  entry.onlineAmount = onlineAmount;
  if (req.body.foodOption !== undefined && req.body.foodOption !== null && req.body.foodOption !== '') {
    const rawFoodOption = String(req.body.foodOption).trim().toUpperCase();
    entry.foodOption =
      rawFoodOption === FOOD_OPTIONS.FOOD ? FOOD_OPTIONS.FOOD : FOOD_OPTIONS.WITHOUT_FOOD;
  }
  if (
    req.body.commissionStatus !== undefined &&
    req.body.commissionStatus !== null &&
    req.body.commissionStatus !== ''
  ) {
    const rawStatus = String(req.body.commissionStatus).trim().toUpperCase();
    entry.commissionStatus =
      rawStatus === COMMISSION_STATUSES.APPROVED
        ? COMMISSION_STATUSES.APPROVED
        : COMMISSION_STATUSES.PENDING;
  }
  if (req.body.notes !== undefined) {
    entry.notes = req.body.notes ? String(req.body.notes).trim() : '';
  }
  entry.updatedBy = req.user.userId;
  entry.updatedByName = req.user.staffName || req.user.name;

  await entry.save();

  const updatedPopulated = await DriverEntry.findById(entry._id)
    .populate('driverId', populateDriverSelect)
    .lean();

  void recordAudit({
    action: 'ENTRY_UPDATED',
    entityType: 'DriverEntry',
    entityId: entry._id,
    user: req.user,
    details: {
      entrySerialNumber: entry.entrySerialNumber,
      partyAmount,
      commissionAmount,
      cashAmount,
      onlineAmount,
      foodOption: entry.foodOption,
      commissionStatus: entry.commissionStatus,
    },
    ipAddress: req.ip || '',
  });

  await cacheService.invalidateEntryCaches(entry.driverId);

  emitDriverEntryEvent(SOCKET_EVENTS.ENTRY_UPDATED, updatedPopulated);
  emitDashboardUpdated({
    type: 'ENTRY_UPDATED',
    branchId: String(entry.branchId),
    driverId: String(entry.driverId),
  });

  return ApiResponse.send(res, 200, 'Driver entry updated successfully.', updatedPopulated);
});

/**
 * DELETE /api/driver-entries/:id
 */
const deleteEntry = asyncHandler(async (req, res) => {
  const entry = await DriverEntry.findById(req.params.id).lean();
  if (!entry) {
    throw new ApiError(404, 'Driver entry not found.');
  }

  if (req.user.role !== ROLES.OWNER && String(entry.branchId) !== String(req.user.branchId)) {
    throw new ApiError(
      403,
      `Access denied: Entry belongs to ${entry.branchName}. Staff can only delete entries of their current branch (${req.user.branchName}).`
    );
  }

  await DriverEntry.deleteOne({ _id: entry._id });

  void recordAudit({
    action: 'ENTRY_DELETED',
    entityType: 'DriverEntry',
    entityId: entry._id,
    user: req.user,
    details: {
      entrySerialNumber: entry.entrySerialNumber,
      driverId: entry.driverId,
      branchName: entry.branchName,
      partyAmount: entry.partyAmount,
      commissionAmount: entry.commissionAmount,
    },
    ipAddress: req.ip || '',
  });

  await cacheService.invalidateEntryCaches(entry.driverId);

  emitDriverEntryEvent(SOCKET_EVENTS.ENTRY_DELETED, {
    _id: String(entry._id),
    driverId: String(entry.driverId),
    branchId: String(entry.branchId),
    entrySerialNumber: entry.entrySerialNumber,
  });
  emitDashboardUpdated({
    type: 'ENTRY_DELETED',
    branchId: String(entry.branchId),
    driverId: String(entry.driverId),
  });

  return ApiResponse.send(res, 200, 'Driver entry deleted successfully.', {
    _id: entry._id,
    entrySerialNumber: entry.entrySerialNumber,
  });
});

module.exports = {
  createEntry,
  createQuickEntry,
  getEntries,
  getEntriesByDriver,
  getEntryById,
  updateEntry,
  deleteEntry,
};
