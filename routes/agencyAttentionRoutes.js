const express = require('express');
const controller = require('../controllers/agencyAttentionController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/rbacMiddleware');

const router = express.Router();
router.get('/', authenticateToken, requirePermission('strategic:read'), controller.list);

module.exports = router;
