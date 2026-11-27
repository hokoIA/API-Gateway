const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { pool } = require('../../config/db');
const {
  deleteActivatingCustomer,
  validateActivationCleanupConfiguration
} = require('../../services/activationCleanupService');

test('exclusão exige webhook interno e segredo', () => {
  const previousUrl = process.env.N8N_ACTIVATION_CLEANUP_WEBHOOK_URL;
  const previousSecret = process.env.ACTIVATION_N8N_SHARED_SECRET;
  try {
    delete process.env.N8N_ACTIVATION_CLEANUP_WEBHOOK_URL;
    delete process.env.ACTIVATION_N8N_SHARED_SECRET;
    assert.throws(validateActivationCleanupConfiguration, (error) => error.statusCode === 503);
  } finally {
    if (previousUrl === undefined) delete process.env.N8N_ACTIVATION_CLEANUP_WEBHOOK_URL;
    else process.env.N8N_ACTIVATION_CLEANUP_WEBHOOK_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.ACTIVATION_N8N_SHARED_SECRET;
    else process.env.ACTIVATION_N8N_SHARED_SECRET = previousSecret;
  }
});

test('exclusão bloqueia cliente com material em processamento antes de chamar o n8n', async () => {
  const originalConnect = pool.connect;
  const originalPost = axios.post;
  const calls = [];
  let cleanupCalled = false;
  const client = {
    async query(sql) {
      calls.push(String(sql));
      if (String(sql).includes('SELECT c.id_customer')) {
        return { rows: [{ id_customer: 21, id_activation: 'activation-1' }] };
      }
      if (String(sql).includes('AS material_running')) {
        return { rows: [{ material_running: true, evaluation_running: false }] };
      }
      return { rowCount: 0, rows: [] };
    },
    release() {}
  };
  pool.connect = async () => client;
  axios.post = async () => { cleanupCalled = true; };
  const previousUrl = process.env.N8N_ACTIVATION_CLEANUP_WEBHOOK_URL;
  const previousSecret = process.env.ACTIVATION_N8N_SHARED_SECRET;
  process.env.N8N_ACTIVATION_CLEANUP_WEBHOOK_URL = 'http://127.0.0.1/cleanup';
  process.env.ACTIVATION_N8N_SHARED_SECRET = 'test-only-secret';
  try {
    await assert.rejects(
      deleteActivatingCustomer({ idCustomer: 21, idAccount: 1 }),
      (error) => error.statusCode === 409
    );
    assert.equal(cleanupCalled, false);
    assert.equal(calls.at(-1), 'ROLLBACK');
  } finally {
    pool.connect = originalConnect;
    axios.post = originalPost;
    if (previousUrl === undefined) delete process.env.N8N_ACTIVATION_CLEANUP_WEBHOOK_URL;
    else process.env.N8N_ACTIVATION_CLEANUP_WEBHOOK_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.ACTIVATION_N8N_SHARED_SECRET;
    else process.env.ACTIVATION_N8N_SHARED_SECRET = previousSecret;
  }
});
