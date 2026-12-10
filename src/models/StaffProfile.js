const mongoose = require('mongoose');

const staffProfileSchema = new mongoose.Schema(
  {
    staffMobile: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      match: [/^\d{10}$/, 'Staff personal mobile number must be exactly 10 digits'],
    },
    staffName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    lastBranchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Branch',
      default: null,
    },
    lastBranchName: {
      type: String,
      trim: true,
      default: '',
    },
    loginCount: {
      type: Number,
      default: 1,
      min: 1,
    },
    lastLoginAt: {
      type: Date,
      default: Date.now,
    },
    isBlocked: {
      type: Boolean,
      default: false,
      index: true,
    },
    blockedAt: {
      type: Date,
      default: null,
    },
    blockedReason: {
      type: String,
      trim: true,
      maxlength: 200,
      default: '',
    },
    blockedByName: {
      type: String,
      trim: true,
      default: '',
    },
    unblockedAt: {
      type: Date,
      default: null,
    },
    tokenVersion: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    collection: 'staff_profiles',
    timestamps: true,
    versionKey: false,
  }
);

staffProfileSchema.index({ staffMobile: 1 }, { unique: true });
staffProfileSchema.index({ lastLoginAt: -1 });

module.exports = mongoose.model('StaffProfile', staffProfileSchema);
