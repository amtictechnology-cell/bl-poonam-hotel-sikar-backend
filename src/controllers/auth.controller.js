const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const User = require('../models/User');
const Branch = require('../models/Branch');
const StaffProfile = require('../models/StaffProfile');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');
const { ROLES } = require('../constants/hotel');
const { recordAudit } = require('../services/audit.service');
const { revokeToken } = require('../services/tokenBlacklist.service');
const { emitStaffLoginUpdated } = require('../services/socket.service');

const resolveBranch = async (branchId, branchName) => {
  if (branchId) {
    return Branch.findOne({ _id: branchId, isActive: true }).lean();
  }
  const normalized = String(branchName || '').trim();
  return Branch.findOne({
    isActive: true,
    $or: [
      { name: new RegExp(`^${normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
      { code: normalized.toUpperCase() },
    ],
  }).lean();
};

/**
 * POST /api/auth/login
 * Direct fixed-account password authentication with branch selection.
 * For STAFF, requires unique personal staffMobile + staffName saved in staff_profiles collection.
 */
const login = asyncHandler(async (req, res) => {
  const { mobile, password, role, branchId, branchName, staffName, staffMobile } = req.body;
  const normalizedRole = String(role).toUpperCase();

  const [user, branch] = await Promise.all([
    User.findOne({ mobile: String(mobile).trim(), role: normalizedRole, isActive: true }).select(
      '+passwordHash'
    ),
    resolveBranch(branchId, branchName),
  ]);

  if (!user || !user.passwordHash) {
    throw new ApiError(401, 'Invalid mobile number or role for BL Poonam Hotel.');
  }

  const isPasswordValid = await bcrypt.compare(String(password), user.passwordHash);
  if (!isPasswordValid) {
    throw new ApiError(401, 'Invalid password. Please check your credentials.');
  }

  if (!branch) {
    throw new ApiError(400, 'Selected branch is invalid or inactive.');
  }

  const hasBranchAccess =
    user.role === ROLES.OWNER ||
    (user.allowedBranches || []).some((id) => String(id) === String(branch._id));

  if (!hasBranchAccess) {
    throw new ApiError(403, `Access denied for branch ${branch.name}.`);
  }

  let effectiveStaffName = user.name;
  let effectiveStaffMobile = '';
  let staffTokenVersion = 0;

  if (normalizedRole === ROLES.STAFF) {
    const trimmedName = String(staffName || '').trim();
    const trimmedStaffMobile = String(staffMobile || '').trim();

    const existingStaff = await StaffProfile.findOne({ staffMobile: trimmedStaffMobile }).lean();
    if (existingStaff?.isBlocked) {
      throw new ApiError(
        403,
        'Your staff account has been blocked by the Owner. Please contact the Owner to unblock your access.'
      );
    }

    if (
      existingStaff &&
      existingStaff.staffName.toLowerCase() !== trimmedName.toLowerCase()
    ) {
      throw new ApiError(
        409,
        `Personal mobile ${trimmedStaffMobile} is already registered to staff member '${existingStaff.staffName}'. Please use your own unique mobile number.`
      );
    }

    const updatedStaffProfile = await StaffProfile.findOneAndUpdate(
      { staffMobile: trimmedStaffMobile },
      {
        $set: {
          staffName: trimmedName,
          lastBranchId: branch._id,
          lastBranchName: branch.name,
          lastLoginAt: new Date(),
        },
        $inc: { loginCount: 1 },
        $setOnInsert: {
          staffMobile: trimmedStaffMobile,
          isBlocked: false,
          tokenVersion: 0,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );

    effectiveStaffName = trimmedName;
    effectiveStaffMobile = trimmedStaffMobile;
    staffTokenVersion = updatedStaffProfile?.tokenVersion ?? 0;

    emitStaffLoginUpdated({
      type: 'STAFF_LOGIN',
      staffId: String(updatedStaffProfile._id),
      staffName: updatedStaffProfile.staffName,
      staffMobile: updatedStaffProfile.staffMobile,
      lastBranchName: updatedStaffProfile.lastBranchName,
      lastLoginAt: updatedStaffProfile.lastLoginAt,
      isBlocked: updatedStaffProfile.isBlocked,
    });
  }

  user.lastLoginAt = new Date();
  await user.save();

  const jti = crypto.randomUUID();
  const payload = {
    userId: String(user._id),
    mobile: user.mobile,
    role: user.role,
    staffName: effectiveStaffName,
    staffMobile: effectiveStaffMobile,
    staffTokenVersion,
    branchId: String(branch._id),
    branchName: branch.name,
    jti,
  };

  const token = jwt.sign(payload, env.jwtSecret, { expiresIn: env.jwtExpiresIn });
  const decoded = jwt.decode(token);

  await recordAudit({
    action: 'LOGIN',
    entityType: 'Auth',
    entityId: user._id,
    user: {
      userId: user._id,
      staffName: effectiveStaffName,
      name: user.name,
      role: user.role,
      branchId: branch._id,
      branchName: branch.name,
    },
    details: {
      mobile: user.mobile,
      staffMobile: effectiveStaffMobile || undefined,
      branchName: branch.name,
    },
    ipAddress: req.ip || '',
  });

  return ApiResponse.send(res, 200, 'Login successful.', {
    token,
    tokenType: 'Bearer',
    expiresAt: decoded?.exp ? new Date(decoded.exp * 1000).toISOString() : null,
    user: {
      userId: payload.userId,
      mobile: payload.mobile,
      role: payload.role,
      staffName: payload.staffName,
      staffMobile: payload.staffMobile,
      branchId: payload.branchId,
      branchName: payload.branchName,
      branchCode: branch.code,
    },
  });
});

/**
 * GET /api/auth/me
 */
const getMe = asyncHandler(async (req, res) => {
  return ApiResponse.send(res, 200, 'Authenticated user profile fetched.', {
    userId: req.user.userId,
    mobile: req.user.mobile,
    role: req.user.role,
    staffName: req.user.staffName,
    staffMobile: req.user.staffMobile || '',
    branchId: req.user.branchId,
    branchName: req.user.branchName,
    branchCode: req.user.branchCode,
  });
});

/**
 * POST /api/auth/logout
 */
const logout = asyncHandler(async (req, res) => {
  await revokeToken(req.user.jti, req.user.exp);

  await recordAudit({
    action: 'LOGOUT',
    entityType: 'Auth',
    entityId: req.user.userId,
    user: req.user,
    details: { branchName: req.user.branchName },
    ipAddress: req.ip || '',
  });

  return ApiResponse.send(res, 200, 'Logged out successfully.', null);
});

module.exports = {
  login,
  getMe,
  logout,
};
