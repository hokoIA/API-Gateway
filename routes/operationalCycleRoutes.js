const express = require('express');
const controller = require('../controllers/operationalCycleController');
const learningController = require('../controllers/operationalLearningController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { requireCustomerInAccount } = require('../middleware/tenantGuard');

const router = express.Router({ mergeParams: true });
router.use(authenticateToken, requirePermission('operational:read'), requireCustomerInAccount());
router.get('/current', controller.current);
router.get('/decisions', controller.listDecisions);
router.get('/learnings', learningController.list);
router.get('/learnings/:id_learning', learningController.get);
router.post('/decisions/:id_decision/accept', requirePermission('operational:manage'), controller.acceptDecision);
router.delete('/decisions/:id_decision', requirePermission('operational:manage'), controller.discardDecision);
router.get('/', controller.list);
router.post('/start', requirePermission('operational:manage'), controller.start);
router.get('/:id_cycle', controller.get);

module.exports = router;
