const express = require('express');
const controller = require('../controllers/strategicExecutionController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { requireCustomerInAccount } = require('../middleware/tenantGuard');

const router = express.Router({ mergeParams: true });
router.use(authenticateToken, requirePermission('strategic:read'), requireCustomerInAccount());
router.get('/', controller.list);
router.post('/', requirePermission('strategic:manage'), controller.startManual);
router.get('/:id_execution/decisions', controller.listDecisions);
router.post('/:id_execution/decisions/:id_decision/accept', requirePermission('strategic:manage'), controller.acceptDecision);
router.post('/:id_execution/decisions/:id_decision/reject', requirePermission('strategic:manage'), controller.rejectDecision);
router.get('/:id_execution', controller.get);

module.exports = router;
