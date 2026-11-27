const axios = require('axios');
const { pool } = require('../config/db');

function cleanupWebhookUrl() {
  return String(process.env.N8N_ACTIVATION_CLEANUP_WEBHOOK_URL || '').trim();
}

function sharedSecret() {
  return String(process.env.ACTIVATION_N8N_SHARED_SECRET || '').trim();
}

function validateActivationCleanupConfiguration() {
  if (!cleanupWebhookUrl() || !sharedSecret()) {
    const error = new Error('Exclusão da Ativação não configurada.');
    error.code = 'activation_cleanup_not_configured';
    error.statusCode = 503;
    throw error;
  }
}

async function deleteActivatingCustomer({ idCustomer, idAccount }) {
  validateActivationCleanupConfiguration();
  const customerId = Number(idCustomer);
  const accountId = Number(idAccount);
  if (!Number.isInteger(customerId) || customerId <= 0 || !Number.isInteger(accountId) || accountId <= 0) {
    const error = new Error('Cliente inválido.');
    error.statusCode = 400;
    throw error;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const activation = await client.query(
      `SELECT c.id_customer, ca.id_activation
       FROM customer c
       JOIN "user" u ON u.id_user = c.id_user
       JOIN customer_activation ca ON ca.id_customer = c.id_customer
       WHERE c.id_customer = $1 AND u.id_account = $2 AND c.status = 'activating'
       FOR UPDATE OF c, ca`,
      [customerId, accountId]
    );
    if (!activation.rows.length) {
      const error = new Error('Cliente em Ativação não encontrado.');
      error.statusCode = 404;
      throw error;
    }

    const idActivation = activation.rows[0].id_activation;
    const inProgress = await client.query(
      `SELECT
         EXISTS (
           SELECT 1 FROM activation_material
           WHERE id_activation = $1 AND status IN ('received', 'processing')
         ) AS material_running,
         EXISTS (
           SELECT 1 FROM activation_evaluation
           WHERE id_activation = $1 AND status IN ('queued', 'running')
         ) AS evaluation_running`,
      [idActivation]
    );
    if (inProgress.rows[0]?.material_running || inProgress.rows[0]?.evaluation_running) {
      const error = new Error('Aguarde o processamento em andamento antes de excluir este cliente.');
      error.statusCode = 409;
      throw error;
    }

    const cleanupResponse = await axios.post(cleanupWebhookUrl(), {
      customer_id: customerId,
      activation_id: idActivation,
      namespace: `cliente_${customerId}`
    }, {
      headers: { 'x-hoko-activation-secret': sharedSecret() },
      timeout: 60000
    });
    const cleanup = cleanupResponse.data || {};
    if (
      cleanup.success !== true ||
      Number(cleanup.customer_id) !== customerId ||
      String(cleanup.namespace) !== `cliente_${customerId}`
    ) {
      const error = new Error('Confirmação inválida da limpeza vetorial.');
      error.code = 'invalid_activation_cleanup_response';
      error.statusCode = 502;
      throw error;
    }

    await client.query('DELETE FROM customer_integrations WHERE id_customer = $1', [customerId]);
    await client.query('DELETE FROM oauth_states WHERE id_customer = $1', [customerId]);
    await client.query('DELETE FROM facebook WHERE id_customer = $1', [customerId]);
    await client.query('DELETE FROM instagram WHERE id_customer = $1', [customerId]);
    await client.query('DELETE FROM linkedin WHERE id_customer = $1', [customerId]);
    await client.query('DELETE FROM google_analytics WHERE id_customer = $1', [customerId]);
    const deleted = await client.query(
      `DELETE FROM customer
       WHERE id_customer = $1 AND status = 'activating'
       RETURNING id_customer`,
      [customerId]
    );
    if (deleted.rowCount !== 1) {
      const error = new Error('O cliente deixou de estar Em Ativação durante a exclusão.');
      error.statusCode = 409;
      throw error;
    }
    await client.query('COMMIT');
    return { id_customer: customerId, deleted: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  deleteActivatingCustomer,
  validateActivationCleanupConfiguration
};
