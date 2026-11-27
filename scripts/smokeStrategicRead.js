const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const routes = require('../routes/strategicExecutionRoutes');

async function main() {
  const selected = await pool.query(
    `SELECT c.id_customer, u.id_user, u.id_account
     FROM public.customer c
     JOIN public."user" u ON u.id_user = c.id_user
     WHERE c.status = 'active'
     ORDER BY c.id_customer LIMIT 1`
  );
  assert.ok(selected.rows.length, 'É necessário um cliente ativo para o smoke.');
  const customer = selected.rows[0];
  const app = express();
  app.use(cookieParser());
  app.use('/api/v2/customers/:id_customer/strategic-executions', routes);
  const server = await new Promise((resolve) => {
    const started = app.listen(0, '127.0.0.1', () => resolve(started));
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/v2/customers/${customer.id_customer}/strategic-executions`;
    const unauthenticated = await fetch(base);
    assert.equal(unauthenticated.status, 401);

    const token = jwt.sign(
      { id: customer.id_user, id_account: customer.id_account, role: 'Admin' },
      process.env.JWT_SECRET
    );
    const cookie = { Cookie: `jwt=${token}` };
    const list = await fetch(base, { headers: cookie });
    assert.equal(list.status, 200);
    const payload = await list.json();
    assert.equal(payload.success, true);
    assert.ok(Array.isArray(payload.items));

    const malformed = await fetch(`${base}/invalid-id`, { headers: cookie });
    assert.equal(malformed.status, 400);

    const wrongAccountToken = jwt.sign(
      { id: customer.id_user, id_account: -1, role: 'Admin' },
      process.env.JWT_SECRET
    );
    const otherAccount = await fetch(base, { headers: { Cookie: `jwt=${wrongAccountToken}` } });
    assert.equal(otherAccount.status, 404);

    const team = await pool.query(
      `SELECT id_team_member, id_user, id_account
       FROM public.team_members WHERE status = 'active' LIMIT 1`
    );
    if (team.rows.length) {
      const member = team.rows[0];
      const teamToken = jwt.sign(
        {
          id: member.id_user,
          id_account: member.id_account,
          id_team_member: member.id_team_member,
          role: 'Equipe'
        },
        process.env.JWT_SECRET
      );
      const teamBase = `http://127.0.0.1:${server.address().port}/api/v2/customers/${customer.id_customer}/strategic-executions`;
      const teamResult = await fetch(teamBase, { headers: { Cookie: `jwt=${teamToken}` } });
      assert.equal(teamResult.status, 403);
    }
    console.log('Smoke leitura estratégica: 401 sem sessão, 200 Admin, 400 ID inválido, 404 outra conta; Equipe conferida quando disponível.');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Smoke leitura estratégica falhou:', error.message);
  process.exitCode = 1;
  void pool.end();
});
