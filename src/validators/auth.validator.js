const { body } = require('express-validator');
const { ROLES } = require('../constants/hotel');

const FIXED_LOGIN_MOBILES = ['7740938053', '7740938054'];

const loginValidator = [
  body('mobile')
    .trim()
    .notEmpty()
    .withMessage('Mobile number is required.')
    .matches(/^\d{10}$/)
    .withMessage('Mobile number must be exactly 10 digits.'),

  body('password')
    .notEmpty()
    .withMessage('Password is required.')
    .isString()
    .withMessage('Password must be a valid string.'),

  body('role')
    .trim()
    .notEmpty()
    .withMessage('Role is required (OWNER or STAFF).')
    .customSanitizer((val) => String(val).toUpperCase())
    .isIn([ROLES.OWNER, ROLES.STAFF])
    .withMessage('Role must be OWNER or STAFF.'),

  body('branchId')
    .optional({ nullable: true, checkFalsy: true })
    .isMongoId()
    .withMessage('Invalid branchId format.'),

  body('branchName')
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .isString(),

  body().custom((value) => {
    if (!value.branchId && !value.branchName) {
      throw new Error('Branch selection (branchId or branchName) is required.');
    }
    return true;
  }),

  body('staffName')
    .trim()
    .custom((val, { req }) => {
      const role = String(req.body.role || '').toUpperCase();
      if (role === ROLES.STAFF) {
        if (!val || val.length < 2) {
          throw new Error('Staff Name is required (minimum 2 characters) for Staff login.');
        }
        if (val.length > 80) {
          throw new Error('Staff Name cannot exceed 80 characters.');
        }
      }
      return true;
    }),

  body('staffMobile')
    .trim()
    .custom((val, { req }) => {
      const role = String(req.body.role || '').toUpperCase();
      if (role === ROLES.STAFF) {
        if (!val || !/^\d{10}$/.test(val)) {
          throw new Error('Staff personal mobile number is required and must be 10 digits.');
        }
        if (FIXED_LOGIN_MOBILES.includes(val)) {
          throw new Error('Please enter your own personal 10-digit mobile number, not the shared login number.');
        }
      }
      return true;
    }),
];

module.exports = {
  loginValidator,
};
