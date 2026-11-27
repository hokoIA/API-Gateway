const { failStaleActivationMaterials } = require('../repositories/activationMaterialRepository');

const RECOVERY_INTERVAL_MS = 5 * 60 * 1000;

async function recoverInterruptedActivationMaterials() {
  try {
    const count = await failStaleActivationMaterials(15);
    if (count > 0) {
      console.warn(`${count} material(is) de Ativação interrompido(s) foram marcados como falha.`);
    }
  } catch (error) {
    console.error('Erro ao reconciliar materiais interrompidos da Ativação:', error.code || error.message);
  }
}

function startActivationMaterialRecovery() {
  void recoverInterruptedActivationMaterials();
  const timer = setInterval(() => {
    void recoverInterruptedActivationMaterials();
  }, RECOVERY_INTERVAL_MS);
  timer.unref();
  return timer;
}

module.exports = {
  recoverInterruptedActivationMaterials,
  startActivationMaterialRecovery
};
