const express = require('express');
const controller = require('../controllers/operationalCycleController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { requireCustomerInAccount } = require('../middleware/tenantGuard');

const router = express.Router({ mergeParams: true });
router.use(authenticateToken, requirePermission('operational:read'), requireCustomerInAccount());
router.get('/current', controller.current);
router.get('/', controller.list);
router.post('/start', requirePermission('operational:manage'), controller.start);
router.get('/:id_cycle', controller.get);

module.exports = router;
