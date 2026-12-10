const mongoose = require('mongoose');

const isTransientTransactionError = (error) => {
  if (!error) return false;
  if (typeof error.hasErrorLabel === 'function') {
    if (
      error.hasErrorLabel('TransientTransactionError') ||
      error.hasErrorLabel('UnknownTransactionCommitResult')
    ) {
      return true;
    }
  }
  // 112 = WriteConflict, 251 = NoSuchTransaction
  return error.code === 112 || error.code === 251;
};

const sleepWithJitter = (attempt) => {
  const baseMs = Math.min(25 * Math.pow(2, attempt - 1), 400);
  const jitterMs = Math.floor(Math.random() * 40);
  return new Promise((resolve) => setTimeout(resolve, baseMs + jitterMs));
};

/**
 * Executes an async callback inside a MongoDB ACID transaction with automatic retries
 * on transient transaction conflicts (e.g. concurrent counter increment WriteConflicts).
 */
const runInTransaction = async (workFn, maxRetries = 10) => {
  let attempt = 0;

  while (attempt < maxRetries) {
    attempt += 1;
    const session = await mongoose.startSession();

    try {
      session.startTransaction({
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      });

      const result = await workFn(session, attempt);

      await session.commitTransaction();
      return result;
    } catch (error) {
      if (session.inTransaction()) {
        try {
          await session.abortTransaction();
        } catch {
          // Ignore abort errors on already-aborted transactions
        }
      }

      if (isTransientTransactionError(error) && attempt < maxRetries) {
        await sleepWithJitter(attempt);
        continue;
      }

      throw error;
    } finally {
      await session.endSession();
    }
  }

  throw new Error('Transaction failed after maximum retry attempts.');
};

module.exports = {
  runInTransaction,
  isTransientTransactionError,
};
