const { spawn } = require('child_process');
const axios = require('axios');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const { pool } = require('../config/db');

const PORT = 4013;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ANALYZE_URL = String(
  process.env.LEGACY_ANALYZE_SMOKE_BASE_URL || 'http://127.0.0.1:8000'
).replace(/\/$/, '');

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

async function loadActorsAndCustomer() {
  const result = await pool.query(
    `SELECT u.id_user, u.id_account, u.email, tm.id_team_member, r.name AS role_name
     FROM "user" u
     JOIN team_members tm ON tm.id_user = u.id_user AND tm.id_account = u.id_account
     JOIN member_roles mr ON mr.id_team_member = tm.id_team_member
     JOIN roles r ON r.id_role = mr.id_role
     WHERE tm.status = 'active' AND lower(r.name) = 'admin'
     ORDER BY u.id_account, u.id_user`
  );
  const admin = result.rows[0];
  const otherAdmin = result.rows.find(
    (row) => Number(row.id_account) !== Number(admin?.id_account)
  );
  if (!admin || !otherAdmin) throw new Error('Duas contas Admin de teste são necessárias.');

  const customerResult = await pool.query(
    `SELECT c.id_customer, c.id_user
     FROM customer c
     JOIN "user" u ON u.id_user = c.id_user
     WHERE u.id_account = $1 AND c.status = 'active'
     ORDER BY c.id_customer
     LIMIT 1`,
    [admin.id_account]
  );
  if (!customerResult.rows.length) throw new Error('Cliente ativo legado não encontrado.');
  return { admin, otherAdmin, customer: customerResult.rows[0] };
}

async function main() {
  const { admin, otherAdmin, customer } = await loadActorsAndCustomer();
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
    const adminApi = clientFor(admin);
    const otherApi = clientFor(otherAdmin);
    const activeCustomer = await adminApi.get(`/customer/get/${customer.id_customer}`);
    const analyzeMissingCustomer = await adminApi.post('/api/analyze', {});
    const analyzeCrossAccount = await otherApi.post('/api/analyze', {
      client_id: String(customer.id_customer)
    });
    const documentList = await axios.post(`${ANALYZE_URL}/documents/list`, {
      agency_id: String(customer.id_user),
      client_id: String(customer.id_customer),
      scope: 'client',
      limit: 5
    }, {
      validateStatus: () => true,
      timeout: 30000
    });

    const passed = activeCustomer.status === 200 &&
      analyzeMissingCustomer.status === 400 &&
      analyzeCrossAccount.status === 404 &&
      documentList.status === 200 &&
      documentList.data?.status === 'success' &&
      Array.isArray(documentList.data?.documents);
    console.log(JSON.stringify({
      id_customer: Number(customer.id_customer),
      passed,
      active_customer_read: activeCustomer.status,
      analyze_missing_customer: analyzeMissingCustomer.status,
      analyze_cross_account: analyzeCrossAccount.status,
      legacy_documents_list: documentList.status,
      legacy_documents_total: Number(documentList.data?.total || 0)
    }));
    if (!passed) process.exitCode = 1;
  } finally {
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
