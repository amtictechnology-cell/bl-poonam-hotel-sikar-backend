const bcrypt = require('bcryptjs');
const connectDB = require('../config/db');
const Branch = require('../models/Branch');
const User = require('../models/User');
const { BRANCHES, DEFAULT_USERS } = require('../constants/hotel');
const { initializeAllCounters } = require('../services/counter.service');

const ensureInitialSeed = async () => {
  // 1. Seed Branches idempotently
  const branchDocs = [];
  for (const branchDef of BRANCHES) {
    const branch = await Branch.findOneAndUpdate(
      { code: branchDef.code },
      {
        $set: {
          name: branchDef.name,
          address: branchDef.address,
          phone: branchDef.phone,
          isActive: true,
        },
        $setOnInsert: {
          code: branchDef.code,
        },
      },
      {
        returnDocument: 'after',
        upsert: true,
      }
    );
    branchDocs.push(branch);
  }

  const allBranchIds = branchDocs.map((b) => b._id);

  // 2. Seed fixed Owner (7740938053) and fixed Staff (7740938054) accounts with hashed passwords
  for (const userDef of DEFAULT_USERS) {
    const passwordHash = await bcrypt.hash(userDef.password, 10);
    await User.findOneAndUpdate(
      { mobile: userDef.mobile },
      {
        $set: {
          role: userDef.role,
          passwordHash,
          allowedBranches: allBranchIds,
          isActive: true,
        },
        $setOnInsert: {
          name: userDef.name,
          mobile: userDef.mobile,
        },
      },
      {
        returnDocument: 'after',
        upsert: true,
      }
    );
  }

  // 3. Initialize global counters from existing maximum serial numbers
  await initializeAllCounters();

  return {
    branches: branchDocs.map((b) => ({ id: b._id, name: b.name, code: b.code })),
    usersCount: DEFAULT_USERS.length,
  };
};

if (require.main === module) {
  (async () => {
    try {
      await connectDB();
      const summary = await ensureInitialSeed();
      console.log('[Seeder] Initial data seeded successfully:', summary);
      process.exit(0);
    } catch (err) {
      console.error('[Seeder] Failed:', err.message);
      process.exit(1);
    }
  })();
}

module.exports = {
  ensureInitialSeed,
};
