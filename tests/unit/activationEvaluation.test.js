const test = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../../config/db');
const { failStaleActivationEvaluations } = require('../../repositories/activationEvaluationRepository');
const {
  normalizeAdditionalRequirements,
  validateEvaluationProcessorConfiguration
} = require('../../services/activationEvaluationProcessor');

test('normaliza somente solicitações adicionais identificáveis e limita campos', () => {
  const result = normalizeAdditionalRequirements([
    {
      codigo: 'historico_resultados',
      nome: 'Histórico de resultados',
      categoria: 'desempenho',
      criticidade: 'bloqueador',
      justificativa: 'Necessário para comparar as evidências disponíveis.',
      evidencias: ['Ata de handoff'],
      confianca: 1.4
    },
    { codigo: '', nome: 'Sem código' },
    { codigo: 'sem_nome', nome: '   ' }
  ]);

  assert.deepEqual(result, [{
    code: 'historico_resultados',
    name: 'Histórico de resultados',
    category: 'desempenho',
    criticality: 'blocker',
    justification: 'Necessário para comparar as evidências disponíveis.',
    evidence: ['Ata de handoff'],
    confidence: 1
  }]);
});

test('criticidade desconhecida permanece conservadora como importante', () => {
  const [item] = normalizeAdditionalRequirements([
    { code: 'dre', name: 'DRE', criticality: 'qualquer', confidence: -2 }
  ]);
  assert.equal(item.criticality, 'critical');
  assert.equal(item.confidence, 0);
});

test('processador de avaliação exige os dois webhooks e o segredo', () => {
  const keys = [
    'N8N_ACTIVATION_DOCUMENTS_WEBHOOK_URL',
    'N8N_ACTIVATION_CONTROL_WEBHOOK_URL',
    'ACTIVATION_N8N_SHARED_SECRET'
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    keys.forEach((key) => { delete process.env[key]; });
    assert.throws(
      validateEvaluationProcessorConfiguration,
      (error) => error.code === 'evaluation_processor_not_configured'
    );
    process.env.N8N_ACTIVATION_DOCUMENTS_WEBHOOK_URL = 'http://127.0.0.1/documents';
    process.env.N8N_ACTIVATION_CONTROL_WEBHOOK_URL = 'http://127.0.0.1/control';
    process.env.ACTIVATION_N8N_SHARED_SECRET = 'test-only-secret';
    assert.doesNotThrow(validateEvaluationProcessorConfiguration);
  } finally {
    keys.forEach((key) => {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    });
  }
});

test('reconciliação marca somente avaliações antigas e aplica janela mínima', async () => {
  const original = pool.query;
  let receivedMinutes = null;
  pool.query = async (_sql, params) => {
    receivedMinutes = params[0];
    return { rowCount: 2, rows: [{ id_evaluation: 'a' }, { id_evaluation: 'b' }] };
  };
  try {
    assert.equal(await failStaleActivationEvaluations(1), 2);
    assert.equal(receivedMinutes, 10);
  } finally {
    pool.query = original;
  }
});
