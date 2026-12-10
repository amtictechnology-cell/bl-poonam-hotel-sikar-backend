const { body, param, query } = require('express-validator');

const listStaffLoginsValidator = [
  query('search').optional({ nullable: true, checkFalsy: true }).trim().isString().isLength({ max: 80 }),
  query('status')
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .toLowerCase()
    .isIn(['all', 'active', 'blocked'])
    .withMessage('status must be one of: all, active, blocked.'),
  query('branchId')
    .optional({ nullable: true, checkFalsy: true })
    .isMongoId()
    .withMessage('Invalid branchId format.'),
];

const staffIdParamValidator = [
  param('id').isMongoId().withMessage('Invalid staff login record ID.'),
];

const updateStaffBlockStatusValidator = [
  ...staffIdParamValidator,
  body('isBlocked')
    .isBoolean()
    .withMessage('isBlocked must be a boolean (true or false).'),
  body('reason')
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .isString()
    .isLength({ max: 200 })
    .withMessage('Reason cannot exceed 200 characters.'),
];

const blockReasonValidator = [
  ...staffIdParamValidator,
  body('reason')
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .isString()
    .isLength({ max: 200 })
    .withMessage('Reason cannot exceed 200 characters.'),
];

module.exports = {
  listStaffLoginsValidator,
  staffIdParamValidator,
  updateStaffBlockStatusValidator,
  blockReasonValidator,
};
