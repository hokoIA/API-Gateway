const { spawn } = require('child_process');
const axios = require('axios');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const { pool } = require('../config/db');
const { deleteCustomer } = require('../repositories/customerRepository');
const { deleteActivatingCustomer } = require('../services/activationCleanupService');

const PORT = 4012;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function tokenFor(user) {
  return jwt.sign({
    id: user.id_user,
    email: user.email,
    id_account: user.id_account,
    id_team_member: user.id_team_member,
    role: user.role_name
  }, process.env.JWT_SECRET || 'seu_segredo_jwt', { expiresIn: '15m' });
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

async function waitForState(load, accept, attempts, intervalMs) {
  let last = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    last = await load();
    if (accept(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return last;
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
    const createResponse = await api.post('/customer/add', {
      name: `Smoke Jornada HTTP ${suffix}`,
      company: 'ho.ko teste interno',
      email: `smoke-http-journey-${suffix}@example.invalid`,
      phone: null
    });
    if (createResponse.status !== 201 || !createResponse.data?.customer?.id_customer) {
      throw new Error(`Cadastro HTTP falhou com status ${createResponse.status}.`);
    }
    customerId = Number(createResponse.data.customer.id_customer);
    const basePath = `/customer/activation/${customerId}`;

    const detailBefore = await api.get(basePath);
    const catalogBefore = await api.get(`${basePath}/requirements`);
    const materialsBefore = await api.get(`${basePath}/materials`);
    const evaluationBefore = await api.get(`${basePath}/evaluation`);

    const form = new FormData();
    form.append('title', 'Ata completa — jornada HTTP');
    form.append('source_type', 'meeting_notes');
    form.append('text', [
      'Registro sintético de handoff comercial para validar a jornada HTTP da Ativação.',
      'A contratação busca estruturar a comunicação institucional sem prometer resultado comercial imediato.',
      'Governança: Ana é decisora, Bruno é interlocutor e a aprovação final pertence a Ana.',
      'Escopo: estratégia e operação de comunicação estão incluídas; vendas e desenvolvimento de produto ficam fora do contrato.',
      'Fontes: GA4, Meta Ads e CRM. GA4 está disponível; Bruno responde pelo CRM; Meta Ads aguarda acesso.',
      'Objetivo inicial: aumentar a clareza do posicionamento e qualificar a aquisição.',
      'Riscos: histórico de campanhas incompleto, acesso pendente e prazo curto para a primeira leitura.'
    ].join('\n'));
    const uploadResponse = await api.post(`${basePath}/materials`, form, {
      timeout: 30000
    });
    if (uploadResponse.status !== 202 || !uploadResponse.data?.material?.id_material) {
      throw new Error(`Envio HTTP falhou com status ${uploadResponse.status}.`);
    }
    const materialId = String(uploadResponse.data.material.id_material);

    const processedResponse = await waitForState(
      () => api.get(`${basePath}/materials`),
      (response) => {
        const material = (response.data?.materials || []).find(
          (item) => String(item.id_material) === materialId
        );
        return material?.status === 'processed' || material?.status === 'failed';
      },
      100,
      2000
    );
    const material = (processedResponse?.data?.materials || []).find(
      (item) => String(item.id_material) === materialId
    );
    if (material?.status !== 'processed') {
      throw new Error(`Material terminou como ${material?.status || 'desconhecido'}.`);
    }

    const readyResponse = await api.get(`${basePath}/evaluation`);
    if (readyResponse.status !== 200 || readyResponse.data?.ready_to_request !== true) {
      throw new Error('Avaliação não foi liberada após o processamento dos mínimos.');
    }
    const evaluationRequest = await api.post(`${basePath}/evaluations`);
    if (evaluationRequest.status !== 202 || !evaluationRequest.data?.evaluation?.id_evaluation) {
      throw new Error(`Solicitação da avaliação falhou com status ${evaluationRequest.status}.`);
    }
    const evaluationId = String(evaluationRequest.data.evaluation.id_evaluation);

    const completedResponse = await waitForState(
      () => api.get(`${basePath}/evaluation`),
      (response) => ['completed', 'failed'].includes(response.data?.latest?.status),
      180,
      2000
    );
    const latest = completedResponse?.data?.latest;
    if (latest?.status !== 'completed' || String(latest.id_evaluation) !== evaluationId) {
      throw new Error(`Avaliação terminou como ${latest?.status || 'desconhecida'}.`);
    }

    const deleteResponse = await api.delete(basePath, { timeout: 70000 });
    deleted = deleteResponse.status === 200;
    const detailAfter = await api.get(basePath);
    const passed = detailBefore.status === 200 &&
      catalogBefore.status === 200 &&
      catalogBefore.data?.requirements?.length > 0 &&
      materialsBefore.status === 200 &&
      materialsBefore.data?.materials?.length === 0 &&
      evaluationBefore.status === 200 &&
      evaluationBefore.data?.ready_to_request === false &&
      uploadResponse.status === 202 &&
      material.status === 'processed' &&
      material.coverage?.length > 0 &&
      readyResponse.data?.ready_to_request === true &&
      latest.status === 'completed' &&
      deleted &&
      detailAfter.status === 404;

    console.log(JSON.stringify({
      id_customer: customerId,
      passed,
      create: createResponse.status,
      initial_queries: {
        detail: detailBefore.status,
        requirements: catalogBefore.status,
        materials: materialsBefore.status,
        evaluation: evaluationBefore.status
      },
      upload: uploadResponse.status,
      material_status: material.status,
      automatic_coverage: material.coverage?.length || 0,
      ready_to_request: readyResponse.data?.ready_to_request,
      evaluation_status: latest.status,
      gate_status: latest.gate_status,
      deletion: deleteResponse.status,
      read_after_deletion: detailAfter.status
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
