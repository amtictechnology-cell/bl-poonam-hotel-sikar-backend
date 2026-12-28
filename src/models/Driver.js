const mongoose = require('mongoose');

const driverSchema = new mongoose.Schema(
  {
    serialNumber: {
      type: Number,
      required: true,
      unique: true,
      min: 1,
    },
    name: {
      type: String,
      required: [true, 'Driver name is required'],
      trim: true,
      minlength: [2, 'Driver name must be at least 2 characters'],
      maxlength: [100, 'Driver name cannot exceed 100 characters'],
    },
    mobile: {
      type: String,
      required: [true, 'Driver mobile number is required'],
      unique: true,
      trim: true,
      match: [/^\d{10}$/, 'Driver mobile number must be exactly 10 digits'],
    },
    carNumber: {
      type: String,
      trim: true,
      uppercase: true,
      default: '',
      maxlength: [25, 'Car number cannot exceed 25 characters'],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    createdByName: {
      type: String,
      required: true,
      trim: true,
    },
    createdFromBranch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
    },
    createdFromBranchName: {
      type: String,
      required: true,
      trim: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedByName: {
      type: String,
      default: null,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      default: undefined,
    },
    pushTokens: {
      type: [String],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Indexes for fast global search, sorting, and Last 1 Hour queries
driverSchema.index({ name: 1 });
driverSchema.index({ carNumber: 1 });
driverSchema.index({ createdAt: -1 });
driverSchema.index({ createdAt: -1, serialNumber: -1 });
driverSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('Driver', driverSchema);
