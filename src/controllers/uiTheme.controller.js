const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const UiTheme = require('../models/UiTheme');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads', 'ui-theme');

const ALLOWED_VIDEO_MIMES = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-m4v': '.m4v',
  'video/3gpp': '.3gp',
};

const DEFAULT_UI_THEME = {
  headerBgColor: 'rgba(237, 0, 0, 1)',
  headerTextColor: '#ffffff',
  offerCardImage: '',
  offerCardMediaType: 'image',
  offerCardTitle: '',
  offerCardActive: true,
  updatedByName: '',
  updatedAt: null,
};

const ensureUploadDir = () => {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
};

const removeUploadedFileIfLocal = (mediaUrl) => {
  if (typeof mediaUrl !== 'string' || !mediaUrl.startsWith('/uploads/ui-theme/')) {
    return;
  }
  const filename = path.basename(mediaUrl);
  const fullPath = path.join(UPLOAD_DIR, filename);
  if (fullPath.startsWith(UPLOAD_DIR) && fs.existsSync(fullPath)) {
    fs.unlink(fullPath, () => {});
  }
};

const formatTheme = (doc) => {
  if (!doc) return { ...DEFAULT_UI_THEME };
  return {
    headerBgColor: doc.headerBgColor || DEFAULT_UI_THEME.headerBgColor,
    headerTextColor: doc.headerTextColor || DEFAULT_UI_THEME.headerTextColor,
    offerCardImage: doc.offerCardImage || '',
    offerCardMediaType: doc.offerCardMediaType === 'video' ? 'video' : 'image',
    offerCardTitle: doc.offerCardTitle || '',
    offerCardActive: doc.offerCardActive !== false,
    updatedByName: doc.updatedByName || '',
    updatedAt: doc.updatedAt || null,
  };
};

/**
 * GET /api/ui-theme
 * Public read endpoint used by Driver App & Dashboard.
 */
const getUiTheme = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const doc = await UiTheme.findOne({ key: 'default' }).lean();
  return ApiResponse.send(res, 200, 'UI theme fetched successfully.', formatTheme(doc));
});

/**
 * PUT /api/ui-theme
 * Owner-only endpoint to update app header colors & offer card banner (image or video).
 */
const updateUiTheme = asyncHandler(async (req, res) => {
  const existing = await UiTheme.findOne({ key: 'default' }).lean();
  const updates = {};

  if (typeof req.body.headerBgColor === 'string') {
    updates.headerBgColor = req.body.headerBgColor.trim();
  }
  if (typeof req.body.headerTextColor === 'string') {
    updates.headerTextColor = req.body.headerTextColor.trim();
  }
  if (typeof req.body.offerCardImage === 'string') {
    updates.offerCardImage = req.body.offerCardImage.trim();
  }
  if (req.body.offerCardMediaType === 'image' || req.body.offerCardMediaType === 'video') {
    updates.offerCardMediaType = req.body.offerCardMediaType;
  }
  if (typeof req.body.offerCardTitle === 'string') {
    updates.offerCardTitle = req.body.offerCardTitle.trim();
  }
  if (typeof req.body.offerCardActive === 'boolean') {
    updates.offerCardActive = req.body.offerCardActive;
  }

  updates.updatedBy = req.user.userId;
  updates.updatedByName = req.user.staffName || req.user.role || 'Owner';

  const doc = await UiTheme.findOneAndUpdate(
    { key: 'default' },
    { $set: updates, $setOnInsert: { key: 'default' } },
    { new: true, upsert: true, runValidators: true }
  ).lean();

  if (
    existing?.offerCardImage &&
    typeof updates.offerCardImage === 'string' &&
    existing.offerCardImage !== updates.offerCardImage
  ) {
    removeUploadedFileIfLocal(existing.offerCardImage);
  }

  return ApiResponse.send(res, 200, 'UI theme updated successfully.', formatTheme(doc));
});

/**
 * POST /api/ui-theme/upload-video
 * Owner-only endpoint accepting raw video binary (Content-Type: video/mp4, video/webm, etc.)
 * Saved to uploads/ui-theme/ and streamed with HTTP Range support via express.static.
 */
const uploadOfferVideo = asyncHandler(async (req, res) => {
  const rawType = String(req.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  const ext = ALLOWED_VIDEO_MIMES[rawType];
  if (!ext) {
    throw new ApiError(
      400,
      'Unsupported video format. Please upload MP4, WebM, MOV, or M4V video.'
    );
  }

  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    throw new ApiError(400, 'No video data received.');
  }

  ensureUploadDir();
  const filename = `offer-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const filePath = path.join(UPLOAD_DIR, filename);
  await fs.promises.writeFile(filePath, req.body);

  const relativeUrl = `/uploads/ui-theme/${filename}`;
  return ApiResponse.send(res, 201, 'Offer video uploaded successfully.', {
    url: relativeUrl,
    mediaType: 'video',
    size: req.body.length,
  });
});

/**
 * DELETE /api/ui-theme/offer-card
 * Owner-only endpoint to clear the offer card media & title.
 */
const deleteOfferCard = asyncHandler(async (req, res) => {
  const existing = await UiTheme.findOne({ key: 'default' }).lean();
  const doc = await UiTheme.findOneAndUpdate(
    { key: 'default' },
    {
      $set: {
        offerCardImage: '',
        offerCardMediaType: 'image',
        offerCardTitle: '',
        updatedBy: req.user.userId,
        updatedByName: req.user.staffName || req.user.role || 'Owner',
      },
      $setOnInsert: { key: 'default' },
    },
    { new: true, upsert: true }
  ).lean();

  if (existing?.offerCardImage) {
    removeUploadedFileIfLocal(existing.offerCardImage);
  }

  return ApiResponse.send(res, 200, 'Offer card removed successfully.', formatTheme(doc));
});

module.exports = {
  getUiTheme,
  updateUiTheme,
  uploadOfferVideo,
  deleteOfferCard,
};
