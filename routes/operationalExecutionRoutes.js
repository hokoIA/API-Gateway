const express = require('express');
const controller = require('../controllers/operationalCycleController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { requireCustomerInAccount } = require('../middleware/tenantGuard');

const router = express.Router({ mergeParams: true });
router.use(authenticateToken, requirePermission('operational:read'), requireCustomerInAccount());
router.post('/:id_execution/retry', requirePermission('operational:manage'), controller.retry);

module.exports = router;
