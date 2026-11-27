const express = require('express');
const controller = require('../controllers/strategicGoalController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { requireCustomerInAccount } = require('../middleware/tenantGuard');

const router = express.Router({ mergeParams: true });
router.use(authenticateToken, requireCustomerInAccount());
router.get('/', requirePermission('strategic:direction:read'), controller.list);
router.patch('/:id_strategic_goal/extend', requirePermission('strategic:manage'), controller.extend);

module.exports = router;
