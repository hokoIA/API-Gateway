const { spawn } = require('child_process');
const axios = require('axios');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const { pool } = require('../config/db');
const { createActivatingCustomer, deleteCustomer } = require('../repositories/customerRepository');

const PORT = 4010;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function tokenFor(user) {
  return jwt.sign({
    id: user.id_user,
    email: user.email,
    id_account: user.id_account,
    id_team_member: user.id_team_member,
    role: user.role_name
  }, process.env.JWT_SECRET || 'seu_segredo_jwt', { expiresIn: '10m' });
}

function clientFor(user) {
  return axios.create({
    baseURL: BASE_URL,
    headers: { Cookie: `jwt=${tokenFor(user)}` },
    validateStatus: () => true,
    timeout: 15000
  });
}

async function waitForGateway() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await axios.get(`${BASE_URL}/`, { timeout: 1000 });
      if (response.status === 200) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Gateway de teste não iniciou.');
}

async function loadActors() {
  const result = await pool.query(
    `SELECT u.id_user, u.id_account, u.email, tm.id_team_member, r.name AS role_name
     FROM "user" u
     JOIN team_members tm ON tm.id_user = u.id_user AND tm.id_account = u.id_account
     JOIN member_roles mr ON mr.id_team_member = tm.id_team_member
     JOIN roles r ON r.id_role = mr.id_role
     WHERE tm.status = 'active'
     ORDER BY u.id_account, CASE WHEN lower(r.name) = 'admin' THEN 0 ELSE 1 END, u.id_user`
  );
  const admins = result.rows.filter((row) => String(row.role_name).toLowerCase() === 'admin');
  const admin = admins[0];
  if (!admin) throw new Error('Admin de teste não encontrado.');
  const team = result.rows.find((row) =>
    Number(row.id_account) === Number(admin.id_account) &&
    String(row.role_name).toLowerCase() !== 'admin'
  );
  const otherAdmin = admins.find((row) => Number(row.id_account) !== Number(admin.id_account));
  if (!team || !otherAdmin) throw new Error('Equipe ou segunda conta de teste não encontrada.');
  return { admin, team, otherAdmin };
}

async function main() {
  const actors = await loadActors();
  let customer = null;
  let deleted = false;
  const gateway = spawn(process.execPath, ['app.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  let gatewayErrors = '';
  gateway.stderr.on('data', (chunk) => { gatewayErrors += String(chunk); });

  try {
    await waitForGateway();
    const activeBefore = await pool.query(
      `SELECT count(*)::int AS count FROM customer WHERE id_user = $1 AND status = 'active'`,
      [actors.admin.id_user]
    );
    const created = await createActivatingCustomer(
      actors.admin.id_user,
      `Smoke HTTP ${Date.now()}`,
      'ho.ko teste interno',
      `smoke-http-${Date.now()}@example.invalid`,
      null
    );
    customer = created.customer;
    const id = customer.id_customer;
    const activeCustomer = await pool.query(
      `SELECT c.id_customer
       FROM customer c
       JOIN "user" u ON u.id_user = c.id_user
       WHERE u.id_account = $1 AND c.status = 'active'
       ORDER BY c.id_customer LIMIT 1`,
      [actors.admin.id_account]
    );
    const path = `/customer/activation/${id}/evaluation`;
    const deletePath = `/customer/activation/${id}`;

    const anonymous = await axios.get(`${BASE_URL}${path}`, { validateStatus: () => true });
    const teamRead = await clientFor(actors.team).get(path);
    const otherRead = await clientFor(actors.otherAdmin).get(path);
    const adminRead = await clientFor(actors.admin).get(path);
    const adminList = await clientFor(actors.admin).get('/customer/list');
    const teamList = await clientFor(actors.team).get('/customer/list');
    const kanbanClients = await clientFor(actors.admin).get('/api/kanban/clients');
    const operationalRead = await clientFor(actors.admin).get(`/customer/get/${id}`);
    const authStatus = await clientFor(actors.admin).get('/api/auth-status');
    const billingPlans = await clientFor(actors.admin).get('/api/billing/plans');
    const billingMe = await clientFor(actors.admin).get('/api/billing/me');
    const goalsRead = await clientFor(actors.admin).get('/api/goals');
    const activeCustomerRead = activeCustomer.rows[0]
      ? await clientFor(actors.admin).get(`/customer/get/${activeCustomer.rows[0].id_customer}`)
      : { status: 200 };
    const activeDuring = await pool.query(
      `SELECT count(*)::int AS count FROM customer WHERE id_user = $1 AND status = 'active'`,
      [actors.admin.id_user]
    );
    const prematureEvaluation = await clientFor(actors.admin).post(`/customer/activation/${id}/evaluations`);
    const teamDelete = await clientFor(actors.team).delete(deletePath);
    const otherDelete = await clientFor(actors.otherAdmin).delete(deletePath);
    const adminDelete = await clientFor(actors.admin).delete(deletePath);
    deleted = adminDelete.status === 200;

    const expected = {
      anonymous_read: 401,
      team_read: 403,
      other_account_read: 404,
      admin_read: 200,
      admin_list: 200,
      team_list: 200,
      kanban_clients: 200,
      operational_read: 404,
      auth_status: 200,
      billing_plans: 200,
      billing_me: 200,
      goals_read: 200,
      active_customer_read: 200,
      evaluation_before_minimums: 409,
      team_delete: 403,
      other_account_delete: 404,
      admin_delete: 200
    };
    const observed = {
      anonymous_read: anonymous.status,
      team_read: teamRead.status,
      other_account_read: otherRead.status,
      admin_read: adminRead.status,
      admin_list: adminList.status,
      team_list: teamList.status,
      kanban_clients: kanbanClients.status,
      operational_read: operationalRead.status,
      auth_status: authStatus.status,
      billing_plans: billingPlans.status,
      billing_me: billingMe.status,
      goals_read: goalsRead.status,
      active_customer_read: activeCustomerRead.status,
      evaluation_before_minimums: prematureEvaluation.status,
      team_delete: teamDelete.status,
      other_account_delete: otherDelete.status,
      admin_delete: adminDelete.status
    };
    const visibility = {
      admin_list_contains_activation: (adminList.data?.customers || []).some((item) => Number(item.id_customer) === Number(id)),
      team_list_contains_activation: (teamList.data?.customers || []).some((item) => Number(item.id_customer) === Number(id)),
      kanban_contains_activation: (kanbanClients.data?.clients || []).some((item) => Number(item.id_customer) === Number(id)),
      active_billing_count_unchanged: activeBefore.rows[0].count === activeDuring.rows[0].count
    };
    const passed = Object.entries(expected).every(([key, status]) => observed[key] === status) &&
      visibility.admin_list_contains_activation === true &&
      visibility.team_list_contains_activation === false &&
      visibility.kanban_contains_activation === false &&
      visibility.active_billing_count_unchanged === true;
    console.log(JSON.stringify({ id_customer: id, passed, observed, visibility }));
    if (!passed) process.exitCode = 1;
  } finally {
    if (customer && !deleted) await deleteCustomer(customer.id_customer, actors.admin.id_user);
    gateway.kill();
    await pool.end();
    if (gateway.exitCode && gateway.exitCode !== 0 && gatewayErrors.trim()) {
      console.error('Gateway de teste:', gatewayErrors.trim().slice(0, 1000));
    }
  }
}

main().catch((error) => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
