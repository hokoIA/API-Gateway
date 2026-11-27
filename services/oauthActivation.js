const crypto = require('crypto');
const { pool } = require('../config/db');

const STATE_MAX_AGE_MS = 15 * 60 * 1000;

function stateSecret() {
  const secret = process.env.OAUTH_STATE_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error('Segredo de OAuth state não configurado.');
  return secret;
}

function sign(payload) {
  return crypto.createHmac('sha256', stateSecret()).update(payload).digest('base64url');
}

function encodeOAuthState(payload, provider) {
  const encoded = Buffer.from(JSON.stringify({
    ...payload,
    provider,
    iat: Date.now(),
    exp: Date.now() + STATE_MAX_AGE_MS,
    nonce: crypto.randomBytes(16).toString('hex')
  })).toString('base64url');
  return `${encoded}.${sign(encoded)}`;
}

function decodeOAuthState(value, provider) {
  const parts = String(value || '').split('.');
  if (parts.length !== 2) throw new Error('OAuth state sem assinatura.');
  const [encoded, signature] = parts;
  const actual = Buffer.from(signature);
  const expected = Buffer.from(sign(encoded));
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    throw new Error('Assinatura de OAuth state inválida.');
  }
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  if (payload.provider !== provider || !Number.isFinite(payload.exp) ||
      payload.exp < Date.now() || payload.exp > Date.now() + STATE_MAX_AGE_MS) {
    throw new Error('OAuth state expirado ou de outra plataforma.');
  }
  return { ...payload, signed: true };
}

async function getCallbackCustomerContext(idUser, idCustomer, signed) {
  if (!Number.isSafeInteger(Number(idUser)) || !Number.isSafeInteger(Number(idCustomer))) return null;
  const result = await pool.query(
    `SELECT c.status, actor.id_account,
            EXISTS (
              SELECT 1
              FROM team_members tm
              JOIN member_roles mr ON mr.id_team_member = tm.id_team_member
              JOIN role_permissions rp ON rp.id_role = mr.id_role
              JOIN permissions p ON p.id_permission = rp.id_permission
              WHERE tm.id_user = actor.id_user
                AND tm.id_account = actor.id_account
                AND tm.status = 'active'
                AND p.code = 'activation:manage'
            ) AS activation_allowed,
            EXISTS (
              SELECT 1
              FROM team_members tm
              JOIN member_roles mr ON mr.id_team_member = tm.id_team_member
              JOIN role_permissions rp ON rp.id_role = mr.id_role
              JOIN permissions p ON p.id_permission = rp.id_permission
              WHERE tm.id_user = actor.id_user
                AND tm.id_account = actor.id_account
                AND tm.status = 'active'
                AND p.code = 'platforms:connect'
            ) AS platforms_allowed
     FROM customer c
     JOIN "user" owner_user ON owner_user.id_user = c.id_user
     JOIN "user" actor ON actor.id_user = $1
     WHERE c.id_customer = $2
       AND owner_user.id_account = actor.id_account
     LIMIT 1`,
    [Number(idUser), Number(idCustomer)]
  );
  const context = result.rows[0];
  if (!callbackContextAllowed(context, signed)) return null;
  return context;
}

function callbackContextAllowed(context, signed) {
  if (!context) return false;
  return context.status !== 'activating' ||
    (signed === true && context.activation_allowed === true && context.platforms_allowed === true);
}

function oauthReturnUrl(frontendUrl, idCustomer, status, params = {}) {
  const path = status === 'activating'
    ? `/clientes/ativacao/${encodeURIComponent(idCustomer)}`
    : '/clientes';
  const query = new URLSearchParams(status === 'activating' ? params : { open: idCustomer, ...params });
  return `${frontendUrl}${path}${query.size ? `?${query}` : ''}`;
}

module.exports = { encodeOAuthState, decodeOAuthState, getCallbackCustomerContext, callbackContextAllowed, oauthReturnUrl };
