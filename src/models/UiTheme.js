const mongoose = require('mongoose');

const uiThemeSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'default',
      trim: true,
    },
    headerBgColor: {
      type: String,
      trim: true,
      default: 'rgba(237, 0, 0, 1)',
    },
    headerTextColor: {
      type: String,
      trim: true,
      default: '#ffffff',
    },
    offerCardImage: {
      type: String,
      default: '',
    },
    offerCardMediaType: {
      type: String,
      enum: ['image', 'video'],
      default: 'image',
    },
    offerCardTitle: {
      type: String,
      trim: true,
      default: '',
      maxlength: 120,
    },
    offerCardActive: {
      type: Boolean,
      default: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedByName: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

module.exports = mongoose.model('UiTheme', uiThemeSchema);
