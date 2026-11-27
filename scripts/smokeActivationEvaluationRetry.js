const { spawn } = require('child_process');
const axios = require('axios');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const { pool } = require('../config/db');
const { createActivatingCustomer, deleteCustomer } = require('../repositories/customerRepository');

const PORT = 4011;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function tokenFor(user) {
  return jwt.sign({
    id: user.id_user,
    email: user.email,
    id_account: user.id_account,
    id_team_member: user.id_team_member,
    role: 'Admin'
  }, process.env.JWT_SECRET || 'seu_segredo_jwt', { expiresIn: '10m' });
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

async function waitForFailed(client, idCustomer, expectedRound) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await client.get(`/customer/activation/${idCustomer}/evaluation`);
    if (response.data?.latest?.status === 'failed' && Number(response.data.latest.round) === expectedRound) {
      return response.data.latest;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Rodada ${expectedRound} não chegou ao estado failed.`);
}

async function main() {
  const ownerResult = await pool.query(
    `SELECT u.id_user, u.id_account, u.email, tm.id_team_member
     FROM "user" u
     JOIN team_members tm ON tm.id_user = u.id_user AND tm.id_account = u.id_account
     JOIN member_roles mr ON mr.id_team_member = tm.id_team_member
     JOIN roles r ON r.id_role = mr.id_role
     WHERE tm.status = 'active' AND lower(r.name) = 'admin'
     ORDER BY u.id_user LIMIT 1`
  );
  if (!ownerResult.rows.length) throw new Error('Admin de teste não encontrado.');
  const owner = ownerResult.rows[0];
  let customer = null;
  let deleted = false;
  const gateway = spawn(process.execPath, ['app.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      N8N_ACTIVATION_DOCUMENTS_WEBHOOK_URL: 'http://127.0.0.1:1/unavailable'
    },
    stdio: 'ignore',
    windowsHide: true
  });

  try {
    await waitForGateway();
    const created = await createActivatingCustomer(
      owner.id_user,
      `Smoke Retry ${Date.now()}`,
      'ho.ko teste interno',
      `smoke-retry-${Date.now()}@example.invalid`,
      null
    );
    customer = created.customer;
    const material = await pool.query(
      `INSERT INTO activation_material (
         id_activation, source_type, title, mime_type, size_bytes, checksum_sha256,
         status, document_id, created_by_user_id, processing_started_at, processed_at
       ) VALUES ($1, 'text', 'Cobertura sintética do smoke', 'text/plain', 1, $2,
                 'processed', $3, $4, now(), now())
       RETURNING id_material`,
      [created.activation.id_activation, 'a'.repeat(64), `smoke-retry-${customer.id_customer}`, owner.id_user]
    );
    await pool.query(
      `INSERT INTO activation_material_coverage (
         id_material, revision, requirement_code, source, evidence_ref
       )
       SELECT $1, ar.revision, ar.code, 'automatic', 'Cobertura sintética exclusiva do smoke de falha.'
       FROM activation_requirement ar
       JOIN activation_requirement_revision arr ON arr.revision = ar.revision
       WHERE arr.is_current = true`,
      [material.rows[0].id_material]
    );

    const client = axios.create({
      baseURL: BASE_URL,
      headers: { Cookie: `jwt=${tokenFor(owner)}` },
      validateStatus: () => true,
      timeout: 15000
    });
    const firstRequest = await client.post(`/customer/activation/${customer.id_customer}/evaluations`);
    const firstFailure = await waitForFailed(client, customer.id_customer, 1);
    const secondRequest = await client.post(`/customer/activation/${customer.id_customer}/evaluations`);
    const secondFailure = await waitForFailed(client, customer.id_customer, 2);
    const deletion = await client.delete(`/customer/activation/${customer.id_customer}`);
    deleted = deletion.status === 200;

    const passed = firstRequest.status === 202 && secondRequest.status === 202 &&
      firstFailure.status === 'failed' && secondFailure.status === 'failed' &&
      deletion.status === 200;
    console.log(JSON.stringify({
      id_customer: customer.id_customer,
      passed,
      first_request: firstRequest.status,
      first_status: firstFailure.status,
      first_error_code: firstFailure.error_code,
      second_request: secondRequest.status,
      second_round: secondFailure.round,
      second_status: secondFailure.status,
      deletion: deletion.status
    }));
    if (!passed) process.exitCode = 1;
  } finally {
    if (customer && !deleted) await deleteCustomer(customer.id_customer, owner.id_user);
    gateway.kill();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
