const express = require('express');
const staffLoginController = require('../controllers/staffLogin.controller');
const { authenticate } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/role.middleware');
const validateRequest = require('../middlewares/validate.middleware');
const { ROLES } = require('../constants/hotel');
const {
  listStaffLoginsValidator,
  staffIdParamValidator,
  updateStaffBlockStatusValidator,
  blockReasonValidator,
} = require('../validators/staffLogin.validator');

const router = express.Router();

router.use(authenticate, authorizeRoles(ROLES.OWNER));

router.get('/', listStaffLoginsValidator, validateRequest, staffLoginController.getStaffLogins);
router.patch(
  '/:id/block',
  blockReasonValidator,
  validateRequest,
  staffLoginController.blockStaff
);
router.patch(
  '/:id/unblock',
  staffIdParamValidator,
  validateRequest,
  staffLoginController.unblockStaff
);
router.patch(
  '/:id/status',
  updateStaffBlockStatusValidator,
  validateRequest,
  staffLoginController.updateStaffBlockStatus
);

module.exports = router;
