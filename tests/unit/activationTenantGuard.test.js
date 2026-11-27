const test = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../../config/db');
const { requireCustomerInAccount } = require('../../middleware/tenantGuard');

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

async function runGuard(status, user, allowActivating) {
  const original = pool.query;
  pool.query = async () => ({ rows: status ? [{ status }] : [] });
  try {
    const req = { user, params: { id_customer: '21' }, query: {}, body: {} };
    const res = response();
    let nextCalls = 0;
    await requireCustomerInAccount({ allowActivating })(req, res, () => { nextCalls += 1; });
    return { req, res, nextCalls };
  } finally {
    pool.query = original;
  }
}

test('Admin pode acessar conexão de cliente em Ativação', async () => {
  const result = await runGuard('activating', { id_account: 1, role: 'Admin' }, true);
  assert.equal(result.nextCalls, 1);
  assert.equal(result.req.customerStatus, 'activating');
});

test('Equipe sem activation:manage não pode acessar conexão de cliente em Ativação', async () => {
  const result = await runGuard('activating', {
    id: 3, id_account: 1, id_team_member: 2, role: 'Equipe', permissions: ['platforms:connect']
  }, true);
  assert.equal(result.nextCalls, 0);
  assert.equal(result.res.statusCode, 403);
});

test('rota operacional continua ocultando cliente em Ativação', async () => {
  const result = await runGuard('activating', { id_account: 1, role: 'Admin' }, false);
  assert.equal(result.nextCalls, 0);
  assert.equal(result.res.statusCode, 404);
});

test('cliente de outra conta não é revelado', async () => {
  const result = await runGuard(null, { id_account: 1, role: 'Admin' }, true);
  assert.equal(result.nextCalls, 0);
  assert.equal(result.res.statusCode, 404);
});
