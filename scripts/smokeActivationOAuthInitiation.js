const { spawn } = require('child_process');
const axios = require('axios');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const { pool } = require('../config/db');
const { deleteCustomer } = require('../repositories/customerRepository');
const { deleteActivatingCustomer } = require('../services/activationCleanupService');

const PORT = 4014;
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
    timeout: 15000,
    maxRedirects: 0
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

async function loadAdmin() {
  const result = await pool.query(
    `SELECT u.id_user, u.id_account, u.email, tm.id_team_member, r.name AS role_name
     FROM "user" u
     JOIN team_members tm ON tm.id_user = u.id_user AND tm.id_account = u.id_account
     JOIN member_roles mr ON mr.id_team_member = tm.id_team_member
     JOIN roles r ON r.id_role = mr.id_role
     WHERE tm.status = 'active' AND lower(r.name) = 'admin'
     ORDER BY u.id_user LIMIT 1`
  );
  if (!result.rows.length) throw new Error('Admin de teste não encontrado.');
  return result.rows[0];
}

function summarizeRedirect(response, expectedHosts) {
  const location = String(response.headers?.location || '');
  let host = '';
  let hasState = false;
  try {
    const url = new URL(location);
    host = url.hostname;
    hasState = Boolean(url.searchParams.get('state'));
  } catch {}
  return {
    status: response.status,
    host,
    valid: response.status === 302 && expectedHosts.includes(host) && hasState
  };
}

async function main() {
  const admin = await loadAdmin();
  const api = clientFor(admin);
  let customerId = null;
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
    const suffix = Date.now();
    const created = await api.post('/customer/add', {
      name: `Smoke OAuth ${suffix}`,
      company: 'ho.ko teste interno',
      email: `smoke-oauth-${suffix}@example.invalid`
    });
    if (created.status !== 201 || !created.data?.customer?.id_customer) {
      throw new Error(`Cadastro HTTP falhou com status ${created.status}.`);
    }
    customerId = Number(created.data.customer.id_customer);
    const query = `?id_customer=${encodeURIComponent(customerId)}`;
    const responses = await Promise.all([
      api.get(`/api/meta/auth${query}`),
      api.get(`/api/googleAds/auth${query}`),
      api.get(`/api/googleAnalytics/auth${query}`),
      api.get(`/api/youtube/auth${query}`),
      api.get(`/api/linkedin/auth${query}`)
    ]);
    const providers = {
      meta: summarizeRedirect(responses[0], ['www.facebook.com']),
      google_ads: summarizeRedirect(responses[1], ['accounts.google.com']),
      google_analytics: summarizeRedirect(responses[2], ['accounts.google.com']),
      youtube: summarizeRedirect(responses[3], ['accounts.google.com']),
      linkedin: summarizeRedirect(responses[4], ['www.linkedin.com'])
    };

    const deletion = await api.delete(`/customer/activation/${customerId}`, { timeout: 70000 });
    deleted = deletion.status === 200;
    const passed = Object.values(providers).every((provider) => provider.valid) && deleted;
    console.log(JSON.stringify({
      id_customer: customerId,
      passed,
      providers,
      deletion: deletion.status
    }));
    if (!passed) process.exitCode = 1;
  } finally {
    if (customerId && !deleted) {
      try {
        await deleteActivatingCustomer({ idCustomer: customerId, idAccount: admin.id_account });
        deleted = true;
      } catch (cleanupError) {
        console.error('Falha na limpeza integrada:', cleanupError.code || cleanupError.message);
      }
    }
    if (customerId && !deleted) await deleteCustomer(customerId, admin.id_user);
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
