const { query } = require('express-validator');
const { ENTRY_TYPES } = require('../constants/hotel');

const reportQueryValidator = [
  query('branchId').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid branchId.'),
  query('driverId').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid driverId.'),
  query('entryType')
    .optional({ checkFalsy: true })
    .customSanitizer((val) => String(val).toUpperCase())
    .isIn([ENTRY_TYPES.NORMAL, ENTRY_TYPES.QUICK])
    .withMessage('entryType must be NORMAL or QUICK.'),
  query('startDate').optional({ checkFalsy: true }).isISO8601().withMessage('Invalid startDate.'),
  query('endDate').optional({ checkFalsy: true }).isISO8601().withMessage('Invalid endDate.'),
  query('format')
    .optional({ checkFalsy: true })
    .customSanitizer((val) => String(val).toLowerCase())
    .isIn(['json', 'excel'])
    .withMessage('format must be json or excel.'),
];

module.exports = {
  reportQueryValidator,
};
