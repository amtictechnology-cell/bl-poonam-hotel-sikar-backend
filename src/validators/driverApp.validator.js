const { body, query } = require('express-validator');
const { ENTRY_TYPES } = require('../constants/hotel');

const driverLoginValidator = [
  body('mobile')
    .trim()
    .notEmpty()
    .withMessage('Mobile number is required.')
    .matches(/^\d{10}$/)
    .withMessage('Enter a valid 10-digit mobile number.'),
];

const driverOverviewValidator = [
  query('page').optional().isInt({ min: 1 }).withMessage('page must be >= 1.'),
  query('limit').optional().isInt({ min: 1, max: 200 }).withMessage('limit must be between 1 and 200.'),
  query('branchId').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid branchId.'),
  query('entryType')
    .optional({ checkFalsy: true })
    .customSanitizer((val) => String(val).toUpperCase())
    .isIn([ENTRY_TYPES.NORMAL, ENTRY_TYPES.QUICK])
    .withMessage('entryType must be NORMAL or QUICK.'),
  query('startDate').optional({ checkFalsy: true }).isISO8601().withMessage('Invalid startDate.'),
  query('endDate').optional({ checkFalsy: true }).isISO8601().withMessage('Invalid endDate.'),
  query('all').optional({ checkFalsy: true }).isIn(['true', 'false']).withMessage('all must be true or false.'),
];

const driverPushTokenValidator = [
  body('pushToken')
    .trim()
    .notEmpty()
    .withMessage('pushToken is required.')
    .isLength({ max: 200 })
    .withMessage('pushToken is too long.')
    .matches(/^Expo(nent)?PushToken\[[^\]]+\]$/)
    .withMessage('Invalid Expo push token format.'),
];

module.exports = {
  driverLoginValidator,
  driverOverviewValidator,
  driverPushTokenValidator,
};
