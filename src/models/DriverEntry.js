const mongoose = require('mongoose');
const { ENTRY_TYPES, FOOD_OPTIONS, COMMISSION_STATUSES } = require('../constants/hotel');

const driverEntrySchema = new mongoose.Schema(
  {
    entrySerialNumber: {
      type: Number,
      required: true,
      unique: true,
      min: 1,
    },
    driverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Driver',
      required: true,
      index: true,
    },
    branchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    branchName: {
      type: String,
      required: true,
      trim: true,
    },
    entryType: {
      type: String,
      required: true,
      enum: [ENTRY_TYPES.NORMAL, ENTRY_TYPES.QUICK],
      default: ENTRY_TYPES.NORMAL,
      index: true,
    },
    partyAmount: {
      type: Number,
      required: true,
      min: [0, 'Party amount cannot be negative'],
      default: 0,
    },
    commissionAmount: {
      type: Number,
      required: true,
      min: [0, 'Commission amount cannot be negative'],
      default: 0,
    },
    cashAmount: {
      type: Number,
      required: true,
      min: [0, 'Cash amount cannot be negative'],
      default: 0,
    },
    onlineAmount: {
      type: Number,
      required: true,
      min: [0, 'Online amount cannot be negative'],
      default: 0,
    },
    foodOption: {
      type: String,
      enum: [FOOD_OPTIONS.FOOD, FOOD_OPTIONS.WITHOUT_FOOD],
      default: FOOD_OPTIONS.WITHOUT_FOOD,
    },
    commissionStatus: {
      type: String,
      enum: [COMMISSION_STATUSES.PENDING, COMMISSION_STATUSES.APPROVED],
      default: COMMISSION_STATUSES.PENDING,
    },
    entryDate: {
      type: Date,
      required: true,
      index: true,
    },
    businessDate: {
      type: String,
      required: true,
      trim: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, 'businessDate must be YYYY-MM-DD'],
    },
    notes: {
      type: String,
      trim: true,
      default: '',
      maxlength: [300, 'Notes cannot exceed 300 characters'],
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
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Performance indexes for driver profile, branch filtering, date range reports, and dashboards
driverEntrySchema.index({ createdAt: -1 });
driverEntrySchema.index({ driverId: 1, createdAt: -1 });
driverEntrySchema.index({ branchId: 1, entryDate: -1 });
driverEntrySchema.index({ driverId: 1, branchId: 1, entryDate: -1 });
driverEntrySchema.index({ entryDate: -1, createdAt: -1 });
driverEntrySchema.index({ businessDate: 1, branchId: 1 });
driverEntrySchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

// Database-level guarantee: Only ONE QUICK entry per Driver per Branch per Business Date
driverEntrySchema.index(
  { driverId: 1, branchId: 1, businessDate: 1 },
  {
    unique: true,
    partialFilterExpression: { entryType: ENTRY_TYPES.QUICK },
    name: 'unique_quick_entry_per_driver_branch_date',
  }
);

module.exports = mongoose.model('DriverEntry', driverEntrySchema);
