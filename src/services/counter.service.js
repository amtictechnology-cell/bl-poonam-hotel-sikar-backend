const Counter = require('../models/Counter');
const Driver = require('../models/Driver');
const DriverEntry = require('../models/DriverEntry');
const { COUNTERS } = require('../constants/hotel');

/**
 * Synchronizes a counter document from the current maximum value of a field
 * in the target collection using atomic $max so existing higher counters are preserved.
 */
const initializeCounterFromMax = async (sequenceName, Model, fieldName) => {
  const latestDoc = await Model.findOne({ [fieldName]: { $exists: true, $ne: null } })
    .sort({ [fieldName]: -1 })
    .select(fieldName)
    .lean();

  const currentMax = latestDoc ? Number(latestDoc[fieldName] || 0) : 0;

  const counter = await Counter.findOneAndUpdate(
    { sequenceName },
    {
      $max: { sequenceValue: currentMax },
      $set: { updatedAt: new Date() },
      $setOnInsert: { sequenceName },
    },
    {
      returnDocument: 'after',
      upsert: true,
    }
  );

  return counter;
};

const initializeAllCounters = async () => {
  await Promise.all([
    initializeCounterFromMax(COUNTERS.DRIVER_GLOBAL_SEQUENCE, Driver, 'serialNumber'),
    initializeCounterFromMax(COUNTERS.DRIVER_ENTRY_SEQUENCE, DriverEntry, 'entrySerialNumber'),
  ]);
};

/**
 * Atomically increments and returns the next global sequence value inside a MongoDB transaction.
 */
const getNextSequenceValue = async (sequenceName, session) => {
  const counter = await Counter.findOneAndUpdate(
    { sequenceName },
    {
      $inc: { sequenceValue: 1 },
      $set: { updatedAt: new Date() },
      $setOnInsert: { sequenceName },
    },
    {
      returnDocument: 'after',
      upsert: true,
      session,
    }
  );

  return counter.sequenceValue;
};

module.exports = {
  initializeCounterFromMax,
  initializeAllCounters,
  getNextSequenceValue,
};
