const { body } = require('express-validator');

const COLOR_REGEX =
  /^(#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\))$/;

const IMAGE_VALUE_REGEX =
  /^(https?:\/\/.+|\/uploads\/ui-theme\/[A-Za-z0-9._-]+|data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+)$/i;

const updateUiThemeValidator = [
  body('headerBgColor')
    .optional()
    .isString()
    .trim()
    .matches(COLOR_REGEX)
    .withMessage('Header background color must be a valid hex or rgb/rgba color.'),
  body('headerTextColor')
    .optional()
    .isString()
    .trim()
    .matches(COLOR_REGEX)
    .withMessage('Header text color must be a valid hex or rgb/rgba color.'),
  body('offerCardImage')
    .optional()
    .isString()
    .custom((val) => {
      const trimmed = val.trim();
      if (!trimmed) return true;
      if (trimmed.length > 4_000_000) {
        throw new Error('Offer card media value is too large.');
      }
      if (!IMAGE_VALUE_REGEX.test(trimmed)) {
        throw new Error('Offer card media must be a valid URL, uploaded path, or base64 image.');
      }
      return true;
    }),
  body('offerCardMediaType')
    .optional()
    .isIn(['image', 'video'])
    .withMessage('offerCardMediaType must be image or video.'),
  body('offerCardTitle')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 120 })
    .withMessage('Offer card title cannot exceed 120 characters.'),
  body('offerCardActive')
    .optional()
    .isBoolean()
    .withMessage('offerCardActive must be a boolean.'),
];

module.exports = {
  updateUiThemeValidator,
};
