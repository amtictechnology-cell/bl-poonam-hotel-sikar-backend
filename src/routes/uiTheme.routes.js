const express = require('express');
const uiThemeController = require('../controllers/uiTheme.controller');
const { authenticate } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/role.middleware');
const validateRequest = require('../middlewares/validate.middleware');
const { ROLES } = require('../constants/hotel');
const { updateUiThemeValidator } = require('../validators/uiTheme.validator');

const router = express.Router();

// Public read so Driver App can load header colors & offer card immediately
router.get('/', uiThemeController.getUiTheme);

// Owner-only management endpoints
router.put(
  '/',
  authenticate,
  authorizeRoles(ROLES.OWNER),
  updateUiThemeValidator,
  validateRequest,
  uiThemeController.updateUiTheme
);

router.post(
  '/upload-video',
  authenticate,
  authorizeRoles(ROLES.OWNER),
  express.raw({
    type: ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/3gpp'],
    limit: '25mb',
  }),
  uiThemeController.uploadOfferVideo
);

router.delete(
  '/offer-card',
  authenticate,
  authorizeRoles(ROLES.OWNER),
  uiThemeController.deleteOfferCard
);

module.exports = router;
