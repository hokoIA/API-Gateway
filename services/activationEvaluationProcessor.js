const axios = require('axios');
const {
  getEvaluationProcessingPayload,
  markEvaluationCompleted,
  markEvaluationFailed,
  markEvaluationRunning
} = require('../repositories/activationEvaluationRepository');

function documentsWebhookUrl() {
  return String(process.env.N8N_ACTIVATION_DOCUMENTS_WEBHOOK_URL || '').trim();
}

function controlWebhookUrl() {
  return String(process.env.N8N_ACTIVATION_CONTROL_WEBHOOK_URL || '').trim();
}

function sharedSecret() {
  return String(process.env.ACTIVATION_N8N_SHARED_SECRET || '').trim();
}

function validateEvaluationProcessorConfiguration() {
  if (!documentsWebhookUrl() || !controlWebhookUrl() || !sharedSecret()) {
    const error = new Error('Avaliação da Ativação não configurada.');
    error.code = 'evaluation_processor_not_configured';
    throw error;
  }
}

function normalizeAdditionalRequirements(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 50).map((item) => ({
    code: String(item?.codigo || item?.code || '').trim().slice(0, 120),
    name: String(item?.nome || item?.name || '').trim().slice(0, 255),
    category: String(item?.categoria || item?.category || 'outros').trim().slice(0, 80),
    criticality: item?.criticidade === 'bloqueador' ? 'blocker' : 'critical',
    justification: String(item?.justificativa || '').trim().slice(0, 4000),
    evidence: Array.isArray(item?.evidencias) ? item.evidencias.map(String).slice(0, 20) : [],
    confidence: Math.max(0, Math.min(1, Number(item?.confianca) || 0))
  })).filter((item) => item.code && item.name);
}

async function processActivationEvaluation(evaluation) {
  try {
    validateEvaluationProcessorConfiguration();
    const running = await markEvaluationRunning(
      evaluation.id_evaluation,
      evaluation.orchestrator_event_id
    );
    if (!running) throw Object.assign(new Error('Avaliação não está na fila.'), { code: 'evaluation_not_queued' });

    const payload = await getEvaluationProcessingPayload(evaluation.id_evaluation);
    if (!payload) throw Object.assign(new Error('Payload da avaliação não encontrado.'), { code: 'evaluation_payload_not_found' });

    const baseEnvelope = {
      execution_id: payload.id_evaluation,
      event_id: payload.orchestrator_event_id,
      account_id: payload.id_account,
      customer_id: payload.id_customer,
      activation_id: payload.id_activation,
      customer: { name: payload.customer_name },
      namespace: `cliente_${payload.id_customer}`,
      scope: [],
      objectives: [],
      initial_gaps: [],
      processed_documents: payload.materials,
      top_k: 20
    };
    const headers = { 'x-hoko-activation-secret': sharedSecret() };
    const documentResponse = await axios.post(documentsWebhookUrl(), baseEnvelope, {
      headers,
      timeout: 300000
    });
    const documentResult = documentResponse.data || {};
    if (
      String(documentResult.execution_id) !== String(payload.id_evaluation) ||
      String(documentResult.event_id) !== String(payload.orchestrator_event_id) ||
      documentResult.resultado_valido !== true ||
      !Array.isArray(documentResult.documentos_obrigatorios)
    ) {
      throw Object.assign(new Error('Resposta documental inválida.'), { code: 'invalid_document_evaluation_response' });
    }

    const additionalRequirements = normalizeAdditionalRequirements(documentResult.documentos_obrigatorios);
    const controlRequirements = [
      ...payload.requirements.map((item) => ({
        code: item.code,
        name: item.label,
        criticality: 'blocker',
        attended: item.attended === true,
        evidence: item.evidence_ref || null
      })),
      ...additionalRequirements.map((item) => ({
        code: `additional:${item.code}`,
        name: item.name,
        criticality: item.criticality,
        attended: false,
        evidence: item.justification
      }))
    ];
    const controlResponse = await axios.post(controlWebhookUrl(), {
      ...baseEnvelope,
      requirements: controlRequirements,
      requires_human_review: documentResult.necessita_revisao_humana === true,
      summary: String(documentResult.observacao_geral || '')
    }, { headers, timeout: 60000 });
    const controlResult = controlResponse.data || {};
    const gateMap = {
      bloqueado: 'blocked',
      apto_com_pendencias: 'ready_with_limitations',
      apto: 'ready'
    };
    const gateStatus = gateMap[controlResult.status_gate];
    if (
      String(controlResult.execution_id) !== String(payload.id_evaluation) ||
      String(controlResult.event_id) !== String(payload.orchestrator_event_id) ||
      !gateStatus
    ) {
      throw Object.assign(new Error('Resposta de prontidão inválida.'), { code: 'invalid_control_evaluation_response' });
    }

    await markEvaluationCompleted({
      idEvaluation: payload.id_evaluation,
      eventId: payload.orchestrator_event_id,
      gateStatus,
      contextMinimumAvailable: controlResult.contexto_minimo_disponivel === true,
      requiresHumanReview: documentResult.necessita_revisao_humana === true,
      summary: String(documentResult.observacao_geral || controlResult.summary || '').slice(0, 8000),
      additionalRequirements,
      limitations: Array.isArray(controlResult.pendencias) ? controlResult.pendencias : [],
      evidence: Array.isArray(controlResult.evidence) ? controlResult.evidence : []
    });
    return { success: true, gateStatus, additionalRequirements };
  } catch (error) {
    await markEvaluationFailed(
      evaluation.id_evaluation,
      evaluation.orchestrator_event_id,
      error.code || 'evaluation_failed'
    );
    console.error('Falha ao avaliar Ativação:', error.code || error.message);
    return { success: false, errorCode: error.code || 'evaluation_failed' };
  }
}

module.exports = {
  normalizeAdditionalRequirements,
  processActivationEvaluation,
  validateEvaluationProcessorConfiguration
};
