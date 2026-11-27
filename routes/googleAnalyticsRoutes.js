// Arquivo: routes/googleAnalyticsRoutes.js
const express = require('express');
const router = express.Router();
const googleAnalyticsController = require('../controllers/googleAnalyticsController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');
const { requireCustomerInAccount } = require('../middleware/tenantGuard');

router.get('/auth', authenticateToken, requirePermission('platforms:connect'), requireCustomerInAccount({ allowActivating: true }), googleAnalyticsController.startOAuth);
router.get('/auth/callback', googleAnalyticsController.handleOAuthCallback);

router.get('/properties', authenticateToken, requirePermission('platforms:connect'), requireCustomerInAccount({ allowActivating: true }), googleAnalyticsController.getProperties);
router.post('/connect', authenticateToken, requirePermission('platforms:connect'), requireCustomerInAccount({ allowActivating: true }), googleAnalyticsController.connectProperty);

router.get('/status', authenticateToken, requireCustomerInAccount({ allowActivating: true }), googleAnalyticsController.checkStatus);

module.exports = router;
