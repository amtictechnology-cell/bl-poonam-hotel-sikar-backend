const mongoose = require('mongoose');
const StaffProfile = require('../models/StaffProfile');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../services/audit.service');
const {
  emitStaffLoginUpdated,
  disconnectBlockedStaff,
} = require('../services/socket.service');

const escapeRegex = (val) => String(val).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * GET /api/staff-logins
 * Owner-only list of all staff members who logged in, sorted by most recent login.
 */
const getStaffLogins = asyncHandler(async (req, res) => {
  const { search = '', status = 'all', branchId = '' } = req.query;

  const filter = {};
  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const regex = new RegExp(escapeRegex(trimmedSearch), 'i');
    filter.$or = [{ staffName: regex }, { staffMobile: regex }, { lastBranchName: regex }];
  }

  if (status === 'blocked') {
    filter.isBlocked = true;
  } else if (status === 'active') {
    filter.isBlocked = { $ne: true };
  }

  if (branchId && mongoose.Types.ObjectId.isValid(String(branchId))) {
    filter.lastBranchId = new mongoose.Types.ObjectId(String(branchId));
  }

  const [staffLogins, totalStaff, blockedStaff] = await Promise.all([
    StaffProfile.find(filter)
      .select(
        '_id staffName staffMobile lastBranchId lastBranchName loginCount lastLoginAt isBlocked blockedAt blockedReason blockedByName unblockedAt createdAt updatedAt'
      )
      .sort({ lastLoginAt: -1, updatedAt: -1 })
      .lean(),
    StaffProfile.countDocuments({}),
    StaffProfile.countDocuments({ isBlocked: true }),
  ]);

  return ApiResponse.send(res, 200, 'Staff login records fetched successfully.', {
    staffLogins,
    summary: {
      totalStaff,
      activeStaff: Math.max(totalStaff - blockedStaff, 0),
      blockedStaff,
    },
  });
});

/**
 * Shared helper to block or unblock a staff profile and enforce immediate logout when blocked.
 */
const applyStaffBlockStatus = async (req, res, shouldBlock) => {
  const { id } = req.params;
  const reason = String(req.body?.reason || '').trim();
  const actorName = req.user.staffName || req.user.name || 'Owner';

  const existing = await StaffProfile.findById(id);
  if (!existing) {
    throw new ApiError(404, 'Staff login record not found.');
  }

  if (shouldBlock) {
    existing.isBlocked = true;
    existing.blockedAt = new Date();
    existing.blockedReason = reason;
    existing.blockedByName = actorName;
    existing.tokenVersion = (existing.tokenVersion || 0) + 1;
  } else {
    existing.isBlocked = false;
    existing.blockedAt = null;
    existing.blockedReason = '';
    existing.unblockedAt = new Date();
  }

  const updated = await existing.save();

  await recordAudit({
    action: shouldBlock ? 'STAFF_BLOCKED' : 'STAFF_UNBLOCKED',
    entityType: 'StaffProfile',
    entityId: updated._id,
    user: req.user,
    details: {
      staffName: updated.staffName,
      staffMobile: updated.staffMobile,
      isBlocked: updated.isBlocked,
      reason: reason || undefined,
    },
    ipAddress: req.ip || '',
  });

  if (shouldBlock) {
    disconnectBlockedStaff(
      updated.staffMobile,
      'Your staff access has been blocked by the Owner. Please contact the Owner.'
    );
  }

  emitStaffLoginUpdated({
    type: shouldBlock ? 'STAFF_BLOCKED' : 'STAFF_UNBLOCKED',
    staffId: String(updated._id),
    staffName: updated.staffName,
    staffMobile: updated.staffMobile,
    isBlocked: updated.isBlocked,
  });

  const message = shouldBlock
    ? `Staff '${updated.staffName}' has been blocked and logged out.`
    : `Staff '${updated.staffName}' has been unblocked and can now log in.`;

  return ApiResponse.send(res, 200, message, updated.toObject());
};

/**
 * PATCH /api/staff-logins/:id/block
 */
const blockStaff = asyncHandler(async (req, res) => {
  return applyStaffBlockStatus(req, res, true);
});

/**
 * PATCH /api/staff-logins/:id/unblock
 */
const unblockStaff = asyncHandler(async (req, res) => {
  return applyStaffBlockStatus(req, res, false);
});

/**
 * PATCH /api/staff-logins/:id/status
 */
const updateStaffBlockStatus = asyncHandler(async (req, res) => {
  return applyStaffBlockStatus(req, res, Boolean(req.body.isBlocked));
});

module.exports = {
  getStaffLogins,
  blockStaff,
  unblockStaff,
  updateStaffBlockStatus,
};
