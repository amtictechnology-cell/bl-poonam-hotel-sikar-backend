const mongoose = require('mongoose');

const counterSchema = new mongoose.Schema(
  {
    sequenceName: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    sequenceValue: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
  }
);

module.exports = mongoose.model('Counter', counterSchema);
