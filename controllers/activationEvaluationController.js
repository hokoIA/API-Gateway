const {
  authorizeActivation,
  createActivationEvaluation,
  getActivationEvaluationOverview
} = require('../repositories/activationEvaluationRepository');
const {
  processActivationEvaluation,
  validateEvaluationProcessorConfiguration
} = require('../services/activationEvaluationProcessor');

async function getActivationEvaluation(req, res) {
  try {
    const overview = await getActivationEvaluationOverview(req.params.id_customer, req.user.id_account);
    if (!overview) return res.status(404).json({ success: false, message: 'Cliente em Ativação não encontrado.' });
    return res.status(200).json({ success: true, ...overview });
  } catch (error) {
    console.error('Erro ao consultar avaliação da Ativação:', error);
    return res.status(500).json({ success: false, message: 'Erro ao consultar avaliação da Ativação.' });
  }
}

async function requestActivationEvaluation(req, res) {
  try {
    validateEvaluationProcessorConfiguration();
    const evaluation = await createActivationEvaluation({
      idCustomer: req.params.id_customer,
      idAccount: req.user.id_account,
      idUser: req.user.id
    });
    setImmediate(() => { void processActivationEvaluation(evaluation); });
    return res.status(202).json({
      success: true,
      evaluation: {
        id_evaluation: evaluation.id_evaluation,
        round: evaluation.round,
        status: evaluation.status,
        requested_at: evaluation.requested_at
      }
    });
  } catch (error) {
    if (error.code === 'evaluation_processor_not_configured') {
      return res.status(503).json({ success: false, message: 'Avaliação temporariamente indisponível.' });
    }
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    console.error('Erro ao solicitar avaliação da Ativação:', error);
    return res.status(500).json({ success: false, message: 'Erro ao solicitar avaliação da Ativação.' });
  }
}

async function authorizeActivationCustomer(req, res) {
  try {
    const result = await authorizeActivation({
      idCustomer: req.params.id_customer,
      idAccount: req.user.id_account,
      idEvaluation: req.params.id_evaluation,
      idUser: req.user.id
    });
    return res.status(200).json({ success: true, customer: result });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    console.error('Erro ao autorizar cliente:', error);
    return res.status(500).json({ success: false, message: 'Erro ao autorizar cliente.' });
  }
}

module.exports = {
  authorizeActivationCustomer,
  getActivationEvaluation,
  requestActivationEvaluation
};
