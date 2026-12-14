const repository = require('../repositories/operationalLearningRepository');
const { buildInput, parseResult } = require('./operationalLearningContract');
const client = require('./operationalLearningN8nClient');

async function processNext(dependencies = {}) {
  const repo = dependencies.repository || repository;
  const generate = dependencies.generate || client.generate;
  const learning = await repo.claimNext({ leaseMinutes: 15, maxAttempts: 5 });
  if (!learning) return false;
  try {
    if (!await repo.renewLease({ idLearning: learning.id_learning, leaseToken: learning.lease_token, leaseMinutes: 15 })) throw Object.assign(new Error('learning_lease_lost'), { code: 'learning_lease_lost' });
    const input = buildInput(learning);
    const parsed = parseResult(await generate(input), input);
    if (!await repo.complete({ idLearning: learning.id_learning, leaseToken: learning.lease_token, ...parsed })) throw Object.assign(new Error('learning_persist_failed'), { code: 'learning_persist_failed' });
  } catch (error) {
    await repo.retry({ idLearning: learning.id_learning, leaseToken: learning.lease_token, errorCode: error.code || 'learning_generation_failed', delaySeconds: Math.min(3600, 30 * (2 ** Math.max(0, learning.attempt_count - 1))) });
    console.error('Falha ao gerar Aprendizagem:', error.code || error.message);
  }
  return true;
}

function startOperationalLearningWorker(dependencies = {}) {
  if (String(process.env.OPERATIONAL_LEARNING_WORKER_ENABLED || 'true').toLowerCase() === 'false') return null;
  client.validateConfiguration();
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { while (await processNext(dependencies)) { /* fila serial */ } }
    catch (error) { console.error('Erro no worker de Aprendizagem:', error.code || error.message); }
    finally { running = false; }
  };
  void tick();
  const timer = setInterval(() => void tick(), 15000);
  timer.unref();
  return timer;
}
module.exports = { processNext, startOperationalLearningWorker };
