const env = require('../config/env');
const Branch = require('../models/Branch');
const ApiResponse = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');
const cacheKeys = require('../utils/cacheKeys');
const cacheService = require('../services/cache.service');

/**
 * GET /api/branches
 * Returns all active BL Poonam Hotel branches (Sikar, Ranoli, Gokulpura).
 */
const getBranches = asyncHandler(async (req, res) => {
  const cacheKey = cacheKeys.branchesList();
  const cached = await cacheService.get(cacheKey);
  if (cached) {
    return ApiResponse.send(res, 200, 'Branches fetched successfully.', cached, { cached: true });
  }

  const branches = await Branch.find({ isActive: true })
    .select('_id name code address phone isActive')
    .sort({ name: 1 })
    .lean();

  await cacheService.set(cacheKey, branches, env.cacheTtl.branches);

  return ApiResponse.send(res, 200, 'Branches fetched successfully.', branches, { cached: false });
});

module.exports = {
  getBranches,
};
