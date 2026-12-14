const express = require('express');
const controller = require('../controllers/operationalCycleController');
const { requireInternalSharedSecret } = require('../middleware/internalSharedSecret');

const router = express.Router();
router.use(requireInternalSharedSecret);
router.post('/dispatch-daily', controller.dispatchDaily);

module.exports = router;
