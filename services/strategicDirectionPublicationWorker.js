const repository = require('../repositories/strategicDirectionPublicationRepository');
const {
  buildDirectionPublicationInput,
  parseDirectionPublicationResult
} = require('./strategicDirectionContract');
const directionN8n = require('./strategicDirectionN8nClient');

const POLL_INTERVAL_MS = 15000;

function retryDelay(attemptCount) {
  return Math.min(3600, Math.max(30, 30 * (2 ** Math.max(0, Number(attemptCount || 1) - 1))));
}

async function processNextDirectionPublication(dependencies = {}) {
  const repo = dependencies.repository || repository;
  const publish = dependencies.publish || directionN8n.publishDirection;
  const publication = await repo.claimNextPublication({ leaseMinutes: 10, maxAttempts: 5 });
  if (!publication) return false;
  try {
    const renewed = await repo.renewPublicationLease({
      idPublication: publication.id_publication,
      leaseToken: publication.lease_token,
      leaseMinutes: 10
    });
    if (!renewed) {
      throw Object.assign(new Error('strategic_direction_lease_lost'), {
        code: 'strategic_direction_lease_lost'
      });
    }
    const input = buildDirectionPublicationInput(publication);
    const parsed = parseDirectionPublicationResult(await publish(input), input);
    const completed = await repo.completePublication({
      idPublication: publication.id_publication,
      leaseToken: publication.lease_token,
      documentId: parsed.documentId
    });
    if (!completed) {
      throw Object.assign(new Error('strategic_direction_persist_failed'), {
        code: 'strategic_direction_persist_failed'
      });
    }
  } catch (error) {
    await repo.retryPublication({
      idPublication: publication.id_publication,
      leaseToken: publication.lease_token,
      errorCode: error.code || 'strategic_direction_publication_failed',
      delaySeconds: retryDelay(publication.attempt_count)
    });
    console.error('Falha na publicação da direção estratégica:', error.code || error.message);
  }
  return true;
}

function startStrategicDirectionPublicationWorker(dependencies = {}) {
  if (String(process.env.STRATEGIC_DIRECTION_PUBLICATION_WORKER_ENABLED || '').toLowerCase() !== 'true') {
    return null;
  }
  directionN8n.validateConfiguration();
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      while (await processNextDirectionPublication(dependencies)) {
        // Processamento serial para manter consumo previsível nesta versão.
      }
    } catch (error) {
      console.error('Erro no publicador da direção estratégica:', error.code || error.message);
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
  processNextDirectionPublication,
  startStrategicDirectionPublicationWorker
};
