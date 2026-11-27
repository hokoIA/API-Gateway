// Arquivo: routes/customerRoutes.js
const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { requireCustomerInAccount } = require('../middleware/tenantGuard');
const { addCustomer, deleteActivatingCustomerById, deleteCustomerById, getCustomerById, getCustomerActivation, getCustomersByUser, getCustomersList, refreshCustomerKeys, removePlatformCustomerById, updateCustomerById } = require('../controllers/customerController');
const { createActivationMaterialEntry, createManualCoverage, getActivationMaterials, getActivationRequirements } = require('../controllers/activationMaterialController');
const { receiveActivationMaterial } = require('../middleware/activationMaterialUpload');
const { authorizeActivationCustomer, getActivationEvaluation, requestActivationEvaluation } = require('../controllers/activationEvaluationController');

router.get('/', authenticateToken, requirePermission('page:customers:view'), getCustomersByUser);
router.post('/add', authenticateToken, requirePermission('activation:manage'), addCustomer);
router.post('/cache', authenticateToken, requirePermission('customers:manage'), requireCustomerInAccount(), refreshCustomerKeys);
router.delete('/delete/:id_customer', authenticateToken, requirePermission('customers:manage'), requireCustomerInAccount(), deleteCustomerById);
router.put('/edit/:id_customer', authenticateToken, requirePermission('customers:manage'), requireCustomerInAccount({ allowActivating: true }), updateCustomerById);
router.get('/activation/:id_customer', authenticateToken, requirePermission('activation:manage'), requireCustomerInAccount({ allowActivating: true }), getCustomerActivation);
router.delete('/activation/:id_customer', authenticateToken, requirePermission('activation:manage'), requireCustomerInAccount({ allowActivating: true }), deleteActivatingCustomerById);
router.get('/activation/:id_customer/materials', authenticateToken, requirePermission('activation:manage'), requireCustomerInAccount({ allowActivating: true }), getActivationMaterials);
router.get('/activation/:id_customer/requirements', authenticateToken, requirePermission('activation:manage'), requireCustomerInAccount({ allowActivating: true }), getActivationRequirements);
router.post('/activation/:id_customer/materials', authenticateToken, requirePermission('activation:manage'), requireCustomerInAccount({ allowActivating: true }), receiveActivationMaterial, createActivationMaterialEntry);
router.post('/activation/:id_customer/materials/:id_material/coverage', authenticateToken, requirePermission('activation:manage'), requireCustomerInAccount({ allowActivating: true }), createManualCoverage);
router.get('/activation/:id_customer/evaluation', authenticateToken, requirePermission('activation:manage'), requireCustomerInAccount({ allowActivating: true }), getActivationEvaluation);
router.post('/activation/:id_customer/evaluations', authenticateToken, requirePermission('activation:manage'), requireCustomerInAccount({ allowActivating: true }), requestActivationEvaluation);
router.post('/activation/:id_customer/evaluations/:id_evaluation/authorize', authenticateToken, requirePermission('activation:manage'), requireCustomerInAccount({ allowActivating: true }), authorizeActivationCustomer);
router.get('/get/:id_customer', authenticateToken, requirePermission('page:customers:view'), requireCustomerInAccount(), getCustomerById);
router.get('/list', authenticateToken, requirePermission('page:customers:view'), getCustomersList);
router.delete('/remove/:id_customer/:platform', authenticateToken, requirePermission('customers:manage'), requireCustomerInAccount(), removePlatformCustomerById);

module.exports = router;
