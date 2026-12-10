const express = require('express');
const driverEntryController = require('../controllers/driverEntry.controller');
const { authenticate } = require('../middlewares/auth.middleware');
const validateRequest = require('../middlewares/validate.middleware');
const {
  createEntryValidator,
  quickEntryValidator,
  updateEntryValidator,
  entryIdParamValidator,
  driverEntriesParamValidator,
  listEntriesValidator,
} = require('../validators/driverEntry.validator');

const router = express.Router();

router.use(authenticate);

router.post('/', createEntryValidator, validateRequest, driverEntryController.createEntry);
router.post('/quick', quickEntryValidator, validateRequest, driverEntryController.createQuickEntry);
router.get('/', listEntriesValidator, validateRequest, driverEntryController.getEntries);
router.get(
  '/driver/:driverId',
  driverEntriesParamValidator,
  listEntriesValidator,
  validateRequest,
  driverEntryController.getEntriesByDriver
);
router.get('/:id', entryIdParamValidator, validateRequest, driverEntryController.getEntryById);
router.put('/:id', updateEntryValidator, validateRequest, driverEntryController.updateEntry);
router.delete('/:id', entryIdParamValidator, validateRequest, driverEntryController.deleteEntry);

module.exports = router;
