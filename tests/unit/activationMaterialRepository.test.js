const test = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../../config/db');
const {
  addManualMaterialCoverage,
  failStaleActivationMaterials,
  getCurrentActivationRequirements,
  listActivationMaterials,
  markActivationMaterialProcessed
} = require('../../repositories/activationMaterialRepository');
const {
  sanitizeAutomaticCoverage,
  validateProcessorConfiguration
} = require('../../services/activationMaterialProcessor');

test('catálogo sem revisão vigente permanece vazio e não presume prontidão', async () => {
  const original = pool.query;
  pool.query = async () => ({ rows: [] });
  try {
    assert.deepEqual(await getCurrentActivationRequirements(), {
      revision: null,
      created_at: null,
      requirements: []
    });
  } finally {
    pool.query = original;
  }
});

test('lista remove a linha vazia produzida pelo LEFT JOIN quando não há materiais', async () => {
  const original = pool.query;
  pool.query = async () => ({ rows: [{ id_material: null, coverage: [] }] });
  try {
    assert.deepEqual(await listActivationMaterials(21, 1), []);
  } finally {
    pool.query = original;
  }
});

test('indicação manual rejeita material que ainda não foi processado', async () => {
  const original = pool.connect;
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (String(sql).includes('SELECT am.id_material')) {
        return { rows: [{ id_material: 'material-1', status: 'processing' }] };
      }
      return { rows: [] };
    },
    release() {}
  };
  pool.connect = async () => client;
  try {
    await assert.rejects(
      addManualMaterialCoverage({
        idCustomer: 21,
        idAccount: 1,
        idMaterial: 'material-1',
        requirementCode: 'briefing',
        evidenceRef: 'página 2',
        idUser: 7
      }),
      (error) => error.statusCode === 409
    );
    assert.equal(calls.at(-1), 'ROLLBACK');
  } finally {
    pool.connect = original;
  }
});

test('processamento concluído persiste cobertura automática na revisão vigente', async () => {
  const original = pool.connect;
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql: String(sql), params });
      if (String(sql).includes('UPDATE activation_material')) {
        return { rowCount: 1, rows: [{ id_material: 'material-1' }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  pool.connect = async () => client;
  try {
    const updated = await markActivationMaterialProcessed({
      idMaterial: 'material-1',
      eventId: 'event-1',
      documentId: 'document-1',
      documentVersion: 1,
      checksumSha256: 'a'.repeat(64),
      automaticCoverage: [{ code: 'handoff_comercial', evidence_ref: 'Trecho do handoff.' }]
    });
    assert.equal(updated, true);
    const coverageCall = calls.find((call) => call.sql.includes('activation_material_coverage'));
    assert.ok(coverageCall);
    assert.deepEqual(JSON.parse(coverageCall.params[1]), [
      { code: 'handoff_comercial', evidence_ref: 'Trecho do handoff.' }
    ]);
    assert.equal(calls.at(-1).sql, 'COMMIT');
  } finally {
    pool.connect = original;
  }
});

test('processador exige webhook e segredo configurados em conjunto', () => {
  const previousUrl = process.env.N8N_ACTIVATION_WEBHOOK_URL;
  const previousSecret = process.env.ACTIVATION_N8N_SHARED_SECRET;
  try {
    delete process.env.N8N_ACTIVATION_WEBHOOK_URL;
    delete process.env.ACTIVATION_N8N_SHARED_SECRET;
    assert.throws(validateProcessorConfiguration, (error) => error.code === 'processor_not_configured');
    process.env.N8N_ACTIVATION_WEBHOOK_URL = 'http://127.0.0.1:5678/webhook/activation/materials';
    process.env.ACTIVATION_N8N_SHARED_SECRET = 'test-only-secret';
    assert.doesNotThrow(validateProcessorConfiguration);
  } finally {
    if (previousUrl === undefined) delete process.env.N8N_ACTIVATION_WEBHOOK_URL;
    else process.env.N8N_ACTIVATION_WEBHOOK_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.ACTIVATION_N8N_SHARED_SECRET;
    else process.env.ACTIVATION_N8N_SHARED_SECRET = previousSecret;
  }
});

test('cobertura automática aceita somente código vigente, evidência e confiança conservadora', () => {
  const allowedCodes = new Set(['handoff_comercial', 'objetivos_iniciais']);
  const result = sanitizeAutomaticCoverage([
    { code: 'handoff_comercial', evidence_ref: '  seção de contexto  ', confidence: 0.85 },
    { code: 'objetivos_iniciais', evidence_ref: 'objetivo', confidence: 0.84 },
    { code: 'codigo_inventado', evidence_ref: 'qualquer', confidence: 0.99 },
    { code: 'objetivos_iniciais', evidence_ref: '   ', confidence: 0.99 }
  ], allowedCodes);
  assert.deepEqual(result, [
    { code: 'handoff_comercial', evidence_ref: 'seção de contexto' }
  ]);
});

test('reconciliação limita a janela e marca somente processamentos antigos', async () => {
  const original = pool.query;
  let receivedMinutes = null;
  pool.query = async (_sql, params) => {
    receivedMinutes = params[0];
    return { rowCount: 2, rows: [{ id_material: 'a' }, { id_material: 'b' }] };
  };
  try {
    assert.equal(await failStaleActivationMaterials(1), 2);
    assert.equal(receivedMinutes, 5);
  } finally {
    pool.query = original;
  }
});
