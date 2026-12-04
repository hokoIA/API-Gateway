const axios = require('axios');
const {
  getCurrentActivationRequirements,
  markActivationMaterialFailed,
  markActivationMaterialProcessed
} = require('../repositories/activationMaterialRepository');

const AUTOMATIC_COVERAGE_MIN_CONFIDENCE = 0.85;
const DEFAULT_PROCESSING_TIMEOUT_MS = 11 * 60 * 1000;
const MIN_PROCESSING_TIMEOUT_MS = 60 * 1000;
const MAX_PROCESSING_TIMEOUT_MS = 30 * 60 * 1000;

function activationWebhookUrl() {
  return String(process.env.N8N_ACTIVATION_WEBHOOK_URL || '').trim();
}

function activationSharedSecret() {
  return String(process.env.ACTIVATION_N8N_SHARED_SECRET || '').trim();
}

function activationProcessingTimeoutMs() {
  const configured = String(process.env.ACTIVATION_MATERIAL_PROCESSING_TIMEOUT_MS || '').trim();
  if (!configured) return DEFAULT_PROCESSING_TIMEOUT_MS;

  const timeout = Number(configured);
  if (
    !Number.isInteger(timeout) ||
    timeout < MIN_PROCESSING_TIMEOUT_MS ||
    timeout > MAX_PROCESSING_TIMEOUT_MS
  ) {
    const error = new Error(
      'ACTIVATION_MATERIAL_PROCESSING_TIMEOUT_MS deve estar entre 60000 e 1800000.'
    );
    error.code = 'processor_timeout_invalid';
    throw error;
  }
  return timeout;
}

function processorErrorCode(error) {
  if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') {
    return 'processor_timeout';
  }
  if (Number.isInteger(error?.response?.status)) {
    return `processor_http_${error.response.status}`;
  }
  if (['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(error?.code)) {
    return 'processor_unavailable';
  }
  return error?.code || 'processing_failed';
}

function validateProcessorConfiguration() {
  if (!activationWebhookUrl() || !activationSharedSecret()) {
    const error = new Error('Processamento de materiais não configurado.');
    error.code = 'processor_not_configured';
    throw error;
  }
  activationProcessingTimeoutMs();
}

function sanitizeAutomaticCoverage(candidates, allowedCodes) {
  if (!Array.isArray(candidates)) return [];
  return candidates
    .filter((candidate) => (
      allowedCodes.has(String(candidate?.code || '').trim()) &&
      Number(candidate?.confidence) >= AUTOMATIC_COVERAGE_MIN_CONFIDENCE &&
      String(candidate?.evidence_ref || '').trim()
    ))
    .map((candidate) => ({
      code: String(candidate.code).trim(),
      evidence_ref: String(candidate.evidence_ref).trim().slice(0, 2000)
    }));
}

async function processActivationMaterial({ material, content }) {
  const startedAt = Date.now();
  try {
    validateProcessorConfiguration();
    const timeout = activationProcessingTimeoutMs();

    console.info('Processamento de material da Ativação iniciado.', {
      idMaterial: material.id_material,
      idCustomer: material.id_customer,
      eventId: material.orchestrator_event_id,
      timeoutMs: timeout
    });

    const catalog = await getCurrentActivationRequirements();
    const allowedCodes = new Set(catalog.requirements.map((item) => item.code));

    const form = new FormData();
    form.append('id_cliente', String(material.id_customer));
    form.append('id_ativacao', String(material.id_activation));
    form.append('id_material', String(material.id_material));
    form.append('event_id', String(material.orchestrator_event_id));
    form.append('source_type', material.source_type);
    form.append('title', material.title);
    form.append('requirements_json', JSON.stringify(catalog.requirements));
    form.append(
      'arquivo',
      new Blob([content], { type: material.mime_type }),
      material.original_name
    );

    const response = await axios.post(activationWebhookUrl(), form, {
      headers: { 'x-hoko-activation-secret': activationSharedSecret() },
      timeout,
      transitional: { clarifyTimeoutError: true },
      maxBodyLength: 55 * 1024 * 1024,
      maxContentLength: 55 * 1024 * 1024
    });

    const result = response.data || {};
    if (
      result.success !== true ||
      String(result.material_id) !== String(material.id_material) ||
      String(result.event_id) !== String(material.orchestrator_event_id) ||
      !String(result.document_id || '').trim() ||
      !String(result.checksum_sha256 || '').trim()
    ) {
      const error = new Error('Resposta inválida do processamento de materiais.');
      error.code = 'invalid_processor_response';
      throw error;
    }

    const automaticCoverage = sanitizeAutomaticCoverage(
      result.requirement_coverage,
      allowedCodes
    );

    await markActivationMaterialProcessed({
      idMaterial: material.id_material,
      eventId: material.orchestrator_event_id,
      documentId: result.document_id,
      documentVersion: Number(result.document_version || 1),
      checksumSha256: result.checksum_sha256,
      automaticCoverage
    });
    console.info('Processamento de material da Ativação concluído.', {
      idMaterial: material.id_material,
      idCustomer: material.id_customer,
      eventId: material.orchestrator_event_id,
      durationMs: Date.now() - startedAt,
      documentId: result.document_id
    });
    return { success: true, result };
  } catch (error) {
    const errorCode = processorErrorCode(error);
    await markActivationMaterialFailed({
      idMaterial: material.id_material,
      eventId: material.orchestrator_event_id,
      errorCode
    });
    console.error('Falha ao processar material da Ativação.', {
      idMaterial: material.id_material,
      idCustomer: material.id_customer,
      eventId: material.orchestrator_event_id,
      durationMs: Date.now() - startedAt,
      errorCode,
      httpStatus: error?.response?.status || null
    });
    return { success: false, errorCode };
  }
}

module.exports = {
  activationProcessingTimeoutMs,
  processActivationMaterial,
  processorErrorCode,
  sanitizeAutomaticCoverage,
  validateProcessorConfiguration
};
