const { body, param, query } = require('express-validator');
const { ENTRY_TYPES, FOOD_OPTIONS, COMMISSION_STATUSES } = require('../constants/hotel');

const validateNonNegativeAmount = (field) =>
  body(field)
    .exists({ checkNull: true })
    .withMessage(`${field} is required.`)
    .isFloat({ min: 0 })
    .withMessage(`${field} must be a non-negative number.`)
    .toFloat();

const createEntryValidator = [
  body('driverId')
    .notEmpty()
    .withMessage('driverId is required.')
    .isMongoId()
    .withMessage('Invalid driverId.'),

  validateNonNegativeAmount('partyAmount'),
  validateNonNegativeAmount('commissionAmount'),
  validateNonNegativeAmount('cashAmount'),
  validateNonNegativeAmount('onlineAmount'),

  body().custom((value) => {
    const party = Number(value.partyAmount);
    const cash = Number(value.cashAmount);
    const online = Number(value.onlineAmount);
    if (Number.isFinite(party) && Number.isFinite(cash) && Number.isFinite(online)) {
      if (Math.abs(cash + online - party) > 0.01) {
        throw new Error(
          `Payment split mismatch: cashAmount (${cash}) + onlineAmount (${online}) must equal partyAmount (${party}).`
        );
      }
    }
    return true;
  }),

  body('foodOption')
    .optional({ nullable: true, checkFalsy: true })
    .customSanitizer((val) => String(val).trim().toUpperCase())
    .isIn([FOOD_OPTIONS.FOOD, FOOD_OPTIONS.WITHOUT_FOOD])
    .withMessage('foodOption must be FOOD or WITHOUT_FOOD.'),

  body('commissionStatus')
    .optional({ nullable: true, checkFalsy: true })
    .customSanitizer((val) => String(val).trim().toUpperCase())
    .isIn([COMMISSION_STATUSES.PENDING, COMMISSION_STATUSES.APPROVED])
    .withMessage('commissionStatus must be PENDING or APPROVED.'),

  body('entryDate')
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage('entryDate must be a valid ISO date.'),

  body('date')
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage('date must be a valid ISO date.'),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 300 })
    .withMessage('Notes cannot exceed 300 characters.'),

  body('idempotencyKey')
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .isLength({ max: 100 }),
];

const quickEntryValidator = [
  body('driverId')
    .notEmpty()
    .withMessage('driverId is required.')
    .isMongoId()
    .withMessage('Invalid driverId.'),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 300 })
    .withMessage('Notes cannot exceed 300 characters.'),

  body('idempotencyKey')
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .isLength({ max: 100 }),
];

const updateEntryValidator = [
  param('id').isMongoId().withMessage('Invalid entry ID.'),

  body('partyAmount')
    .optional()
    .isFloat({ min: 0 })
    .withMessage('partyAmount must be a non-negative number.')
    .toFloat(),

  body('commissionAmount')
    .optional()
    .isFloat({ min: 0 })
    .withMessage('commissionAmount must be a non-negative number.')
    .toFloat(),

  body('cashAmount')
    .optional()
    .isFloat({ min: 0 })
    .withMessage('cashAmount must be a non-negative number.')
    .toFloat(),

  body('onlineAmount')
    .optional()
    .isFloat({ min: 0 })
    .withMessage('onlineAmount must be a non-negative number.')
    .toFloat(),

  body('foodOption')
    .optional({ nullable: true, checkFalsy: true })
    .customSanitizer((val) => String(val).trim().toUpperCase())
    .isIn([FOOD_OPTIONS.FOOD, FOOD_OPTIONS.WITHOUT_FOOD])
    .withMessage('foodOption must be FOOD or WITHOUT_FOOD.'),

  body('commissionStatus')
    .optional({ nullable: true, checkFalsy: true })
    .customSanitizer((val) => String(val).trim().toUpperCase())
    .isIn([COMMISSION_STATUSES.PENDING, COMMISSION_STATUSES.APPROVED])
    .withMessage('commissionStatus must be PENDING or APPROVED.'),

  body('entryDate')
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage('entryDate must be a valid ISO date.'),

  body('date')
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage('date must be a valid ISO date.'),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 300 })
    .withMessage('Notes cannot exceed 300 characters.'),
];

const entryIdParamValidator = [param('id').isMongoId().withMessage('Invalid entry ID.')];

const driverEntriesParamValidator = [
  param('driverId').isMongoId().withMessage('Invalid driverId.'),
];

const listEntriesValidator = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 500 }),
  query('branchId').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid branchId.'),
  query('driverId').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid driverId.'),
  query('entryType')
    .optional({ checkFalsy: true })
    .customSanitizer((val) => String(val).toUpperCase())
    .isIn([ENTRY_TYPES.NORMAL, ENTRY_TYPES.QUICK])
    .withMessage('entryType must be NORMAL or QUICK.'),
  query('commissionStatus')
    .optional({ checkFalsy: true })
    .customSanitizer((val) => String(val).toUpperCase())
    .isIn([COMMISSION_STATUSES.PENDING, COMMISSION_STATUSES.APPROVED])
    .withMessage('commissionStatus must be PENDING or APPROVED.'),
  query('startDate').optional({ checkFalsy: true }).isISO8601().withMessage('Invalid startDate.'),
  query('endDate').optional({ checkFalsy: true }).isISO8601().withMessage('Invalid endDate.'),
];

module.exports = {
  createEntryValidator,
  quickEntryValidator,
  updateEntryValidator,
  entryIdParamValidator,
  driverEntriesParamValidator,
  listEntriesValidator,
};
