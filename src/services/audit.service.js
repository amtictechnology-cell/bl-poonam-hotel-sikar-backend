const AuditLog = require('../models/AuditLog');

const recordAudit = async ({
  action,
  entityType,
  entityId = null,
  user = null,
  details = {},
  ipAddress = '',
  session = null,
}) => {
  try {
    const doc = {
      action,
      entityType,
      entityId,
      userId: user?.userId || user?._id || null,
      userName: user?.staffName || user?.name || '',
      userRole: user?.role || '',
      branchId: user?.branchId || null,
      branchName: user?.branchName || '',
      details,
      ipAddress,
    };

    if (session) {
      await AuditLog.create([doc], { session });
    } else {
      await AuditLog.create(doc);
    }
  } catch (err) {
    // Do not crash business flow on non-critical audit write error unless inside transaction
    console.warn(`[AuditLog] Failed to record ${action}: ${err.message}`);
  }
};

module.exports = {
  recordAudit,
};
