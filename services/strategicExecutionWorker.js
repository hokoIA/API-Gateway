const repository = require('../repositories/strategicExecutionRepository');
const { buildObservationInput, parseObservationResult } = require('./strategicObservationContract');
const {
  buildDecisionInput,
  buildInterpretationInput,
  parseDecisionResult,
  parseInterpretationResult
} = require('./strategicStageContracts');
const { createStrategicN8nClient, validateConfiguration } = require('./strategicN8nClient');
const { collectStrategicSources } = require('./strategicSourceCollector');

const POLL_INTERVAL_MS = 15000;

function stageByName(state, stage) {
  return state.outputs.find((item) => item.stage === stage);
}

function retryDelay(attemptCount) {
  return Math.min(900, Math.max(30, 30 * (2 ** Math.max(0, Number(attemptCount || 1) - 1))));
}

async function ensureLease(renew, execution) {
  const renewed = await renew({
    idExecution: execution.id_execution,
    leaseToken: execution.lease_token,
    leaseMinutes: 15
  });
  if (!renewed) {
    const error = new Error('strategic_execution_lease_lost');
    error.code = 'strategic_execution_lease_lost';
    throw error;
  }
}

async function processClaimedExecution(execution, dependencies = {}) {
  const repo = dependencies.repository || repository;
  const n8n = dependencies.n8n || createStrategicN8nClient();
  const collect = dependencies.collectSources || collectStrategicSources;
  let state = await repo.getExecutionProcessingState({
    idExecution: execution.id_execution,
    leaseToken: execution.lease_token
  });
  if (!state) throw Object.assign(new Error('strategic_execution_claim_lost'), {
    code: 'strategic_execution_claim_lost'
  });

  let observe = stageByName(state, 'observe');
  if (observe.status !== 'completed') {
    const collected = await collect({
      idAccount: execution.id_account,
      idCustomer: execution.id_customer,
      idExecution: execution.id_execution
    });
    await ensureLease(repo.renewExecutionLease, execution);
    await repo.markStageRunning({
      idExecution: execution.id_execution,
      leaseToken: execution.lease_token,
      stage: 'observe'
    });
    const results = [];
    const evidence = [];
    for (const source of collected.sources) {
      const input = buildObservationInput({
        idCustomer: execution.id_customer,
        idExecution: execution.id_execution,
        idObservation: source.idObservation,
        source: source.source,
        items: source.items
      });
      const raw = await n8n.observe(input);
      const parsed = parseObservationResult(raw, input);
      results.push({
        id_cliente: input.id_cliente,
        id_execucao: input.id_execucao,
        id_observacao: input.id_observacao,
        tipo_resultado: 'observacoes',
        fonte: input.fonte,
        observacoes: parsed.content.observacoes,
        gerado_em: parsed.content.gerado_em
      });
      evidence.push(...parsed.evidence);
    }
    const content = {
      tipo_resultado: 'observacoes',
      resultados_observacao: results,
      total_fontes: results.length,
      total_observacoes: results.reduce((total, item) => total + item.observacoes.length, 0),
      contexto: collected.context
    };
    const completed = await repo.completeStage({
      idExecution: execution.id_execution,
      leaseToken: execution.lease_token,
      stage: 'observe',
      content,
      evidence
    });
    if (!completed) throw Object.assign(new Error('strategic_observe_persist_failed'), {
      code: 'strategic_observe_persist_failed'
    });
    observe = { status: 'completed', content };
  }

  let interpret = stageByName(state, 'interpret');
  if (interpret.status !== 'completed') {
    await ensureLease(repo.renewExecutionLease, execution);
    await repo.markStageRunning({
      idExecution: execution.id_execution,
      leaseToken: execution.lease_token,
      stage: 'interpret'
    });
    const input = buildInterpretationInput({
      idCustomer: execution.id_customer,
      idExecution: execution.id_execution,
      observationResults: observe.content.resultados_observacao,
      context: observe.content.contexto || {}
    });
    const parsed = parseInterpretationResult(await n8n.interpret(input), input);
    const completed = await repo.completeStage({
      idExecution: execution.id_execution,
      leaseToken: execution.lease_token,
      stage: 'interpret',
      content: parsed.content,
      evidence: parsed.evidence
    });
    if (!completed) throw Object.assign(new Error('strategic_interpret_persist_failed'), {
      code: 'strategic_interpret_persist_failed'
    });
    interpret = { status: 'completed', content: parsed.content };
  }

  const decide = stageByName(state, 'decide');
  if (decide.status !== 'completed') {
    await ensureLease(repo.renewExecutionLease, execution);
    await repo.markStageRunning({
      idExecution: execution.id_execution,
      leaseToken: execution.lease_token,
      stage: 'decide'
    });
    const input = buildDecisionInput({
      idCustomer: execution.id_customer,
      idExecution: execution.id_execution,
      interpretationContent: interpret.content,
      context: observe.content.contexto || {}
    });
    const parsed = parseDecisionResult(await n8n.decide(input), input);
    const completed = await repo.completeDecisionStage({
      idExecution: execution.id_execution,
      leaseToken: execution.lease_token,
      content: parsed.content,
      evidence: parsed.evidence,
      decisions: parsed.content.decisoes
    });
    if (!completed) throw Object.assign(new Error('strategic_decide_persist_failed'), {
      code: 'strategic_decide_persist_failed'
    });
  }

  const completed = await repo.completeExecution({
    idExecution: execution.id_execution,
    leaseToken: execution.lease_token
  });
  if (!completed) throw Object.assign(new Error('strategic_execution_complete_failed'), {
    code: 'strategic_execution_complete_failed'
  });
}

async function processNextStrategicExecution(dependencies = {}) {
  const repo = dependencies.repository || repository;
  await repo.failExhaustedExecutions(5);
  const execution = await repo.claimNextExecution({ leaseMinutes: 15, maxAttempts: 5 });
  if (!execution) return false;
  try {
    await processClaimedExecution(execution, dependencies);
  } catch (error) {
    await repo.retryExecution({
      idExecution: execution.id_execution,
      leaseToken: execution.lease_token,
      errorCode: error.code || 'strategic_processing_failed',
      delaySeconds: retryDelay(execution.attempt_count)
    });
    console.error('Falha na execução estratégica:', error.code || error.message);
  }
  return true;
}

function startStrategicExecutionWorker(dependencies = {}) {
  if (String(process.env.STRATEGIC_EXECUTION_WORKER_ENABLED || '').toLowerCase() !== 'true') {
    return null;
  }
  validateConfiguration();
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      while (await processNextStrategicExecution(dependencies)) {
        // Drena a fila serialmente para manter carga previsível nesta primeira versão.
      }
    } catch (error) {
      console.error('Erro no coordenador estratégico:', error.code || error.message);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), POLL_INTERVAL_MS);
  timer.unref();
  return timer;
}

module.exports = {
  processClaimedExecution,
  processNextStrategicExecution,
  startStrategicExecutionWorker
};
