const crypto = require('crypto');

function safeEqual(actualValue, expectedValue) {
  const actual = Buffer.from(String(actualValue || ''));
  const expected = Buffer.from(String(expectedValue || ''));
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function requireInternalSharedSecret(req, res, next) {
  const expected = String(process.env.HOKO_INTERNAL_SHARED_SECRET || '').trim();
  if (!expected) {
    return res.status(503).json({ success: false, code: 'internal_auth_not_configured' });
  }
  const provided = String(req.get('x-hoko-internal-secret') || '').trim();
  if (!safeEqual(provided, expected)) {
    return res.status(401).json({ success: false, code: 'internal_auth_invalid' });
  }
  return next();
}

module.exports = { requireInternalSharedSecret };
