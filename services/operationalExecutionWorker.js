const repository = require('../repositories/operationalExecutionRepository');
const { buildObservationInput, parseObservationResult } = require('./strategicObservationContract');
const { buildDecisionInput, buildInterpretationInput, parseDecisionResult, parseInterpretationResult } = require('./strategicStageContracts');
const { createOperationalN8nClient, validateConfiguration } = require('./operationalN8nClient');
const { collectOperationalSources } = require('./operationalSourceCollector');

const POLL_INTERVAL_MS = 15000;

function stage(state, name) { return state.outputs.find((item) => item.stage === name); }
function delay(attempt) { return Math.min(900, 30 * (2 ** Math.max(0, Number(attempt || 1) - 1))); }

async function processExecution(execution, dependencies = {}) {
  const repo = dependencies.repository || repository;
  const n8n = dependencies.n8n || createOperationalN8nClient();
  const collect = dependencies.collectSources || collectOperationalSources;
  const state = await repo.getProcessingState({ idExecution: execution.id_execution, leaseToken: execution.lease_token });
  if (!state) throw Object.assign(new Error('operational_execution_claim_lost'), { code: 'operational_execution_claim_lost' });
  const renew = async () => {
    if (!await repo.renewLease({ idExecution: execution.id_execution, leaseToken: execution.lease_token })) {
      throw Object.assign(new Error('operational_execution_lease_lost'), { code: 'operational_execution_lease_lost' });
    }
  };

  let observe = stage(state, 'observe');
  if (observe.status !== 'completed') {
    const collected = await collect({ ...execution, idExecution: execution.id_execution, idAccount: execution.id_account,
      idCustomer: execution.id_customer, operationalDate: execution.operational_date });
    await renew();
    await repo.markStageRunning({ idExecution: execution.id_execution, leaseToken: execution.lease_token, stage: 'observe' });
    const results = [];
    const evidence = [];
    for (const source of collected.sources) {
      const input = buildObservationInput({ idCustomer: execution.id_customer, idExecution: execution.id_execution,
        idObservation: source.idObservation, source: source.source, items: source.items });
      const parsed = parseObservationResult(await n8n.observe(input), input);
      results.push({ ...parsed.content, tipo_resultado: 'observacoes' });
      evidence.push(...parsed.evidence);
    }
    const content = { tipo_resultado: 'observacoes', resultados_observacao: results,
      total_fontes: results.length, contexto: collected.context };
    await repo.completeStage({ idExecution: execution.id_execution, leaseToken: execution.lease_token,
      stage: 'observe', content, evidence });
    observe = { status: 'completed', content };
  }

  let interpret = stage(state, 'interpret');
  if (interpret.status !== 'completed') {
    await renew();
    await repo.markStageRunning({ idExecution: execution.id_execution, leaseToken: execution.lease_token, stage: 'interpret' });
    if (observe.content.resultados_observacao.length === 0) {
      interpret = { status: 'completed', content: { tipo_resultado: 'interpretacoes', interpretacoes: [], evidencias: [], gerado_em: new Date().toISOString() } };
      await repo.completeStage({ idExecution: execution.id_execution, leaseToken: execution.lease_token,
        stage: 'interpret', content: interpret.content, evidence: [] });
    } else {
      const input = buildInterpretationInput({ idCustomer: execution.id_customer, idExecution: execution.id_execution,
        observationResults: observe.content.resultados_observacao, context: observe.content.contexto });
      const parsed = parseInterpretationResult(await n8n.interpret(input), input);
      interpret = { status: 'completed', content: parsed.content };
      await repo.completeStage({ idExecution: execution.id_execution, leaseToken: execution.lease_token,
        stage: 'interpret', content: parsed.content, evidence: parsed.evidence });
    }
  }

  const decide = stage(state, 'decide');
  if (decide.status !== 'completed') {
    await renew();
    await repo.markStageRunning({ idExecution: execution.id_execution, leaseToken: execution.lease_token, stage: 'decide' });
    let parsed = { content: { tipo_resultado: 'decisoes', decisoes: [], gerado_em: new Date().toISOString() }, evidence: [] };
    if (interpret.content.interpretacoes.length > 0) {
      const input = buildDecisionInput({ idCustomer: execution.id_customer, idExecution: execution.id_execution,
        interpretationContent: interpret.content, context: observe.content.contexto });
      parsed = parseDecisionResult(await n8n.decide(input), input);
    }
    if (!await repo.completeDecisionStage({ execution, content: parsed.content,
      evidence: parsed.evidence, decisions: parsed.content.decisoes })) {
      throw Object.assign(new Error('operational_decide_persist_failed'), { code: 'operational_decide_persist_failed' });
    }
  }
  if (!await repo.completeExecution({ idExecution: execution.id_execution, leaseToken: execution.lease_token })) {
    throw Object.assign(new Error('operational_execution_complete_failed'), { code: 'operational_execution_complete_failed' });
  }
}

async function processNext(dependencies = {}) {
  const repo = dependencies.repository || repository;
  await repo.failExhausted(5);
  const execution = await repo.claimNextExecution({ leaseMinutes: 15, maxAttempts: 5 });
  if (!execution) return false;
  try { await processExecution(execution, dependencies); }
  catch (error) {
    await repo.retryExecution({ idExecution: execution.id_execution, leaseToken: execution.lease_token,
      errorCode: error.code || 'operational_processing_failed', delaySeconds: delay(execution.attempt_count) });
    console.error('Falha na execução operacional:', error.code || error.message);
  }
  return true;
}

function startOperationalExecutionWorker(dependencies = {}) {
  if (String(process.env.OPERATIONAL_EXECUTION_WORKER_ENABLED || 'true').toLowerCase() === 'false') return null;
  validateConfiguration();
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { while (await processNext(dependencies)) { /* fila serial */ } }
    catch (error) { console.error('Erro no coordenador operacional:', error.code || error.message); }
    finally { running = false; }
  };
  void tick();
  const timer = setInterval(() => void tick(), POLL_INTERVAL_MS);
  timer.unref();
  return timer;
}

module.exports = { processExecution, processNext, startOperationalExecutionWorker };

