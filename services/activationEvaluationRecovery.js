const { failStaleActivationEvaluations } = require('../repositories/activationEvaluationRepository');

const RECOVERY_INTERVAL_MS = 5 * 60 * 1000;

async function recoverInterruptedActivationEvaluations() {
  try {
    const count = await failStaleActivationEvaluations(15);
    if (count > 0) {
      console.warn(`${count} avaliação(ões) de Ativação interrompida(s) foram marcadas como falha.`);
    }
  } catch (error) {
    console.error('Erro ao reconciliar avaliações interrompidas da Ativação:', error.code || error.message);
  }
}

function startActivationEvaluationRecovery() {
  void recoverInterruptedActivationEvaluations();
  const timer = setInterval(() => {
    void recoverInterruptedActivationEvaluations();
  }, RECOVERY_INTERVAL_MS);
  timer.unref();
  return timer;
}

module.exports = {
  recoverInterruptedActivationEvaluations,
  startActivationEvaluationRecovery
};
