const crypto = require('crypto');
const path = require('path');
const {
  addManualMaterialCoverage,
  createActivationMaterial,
  getCurrentActivationRequirements,
  listActivationMaterials
} = require('../repositories/activationMaterialRepository');
const {
  processActivationMaterial,
  validateProcessorConfiguration
} = require('../services/activationMaterialProcessor');

const SOURCE_TYPES = new Set(['file', 'meeting_notes', 'text']);
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

async function getActivationMaterials(req, res) {
  try {
    const materials = await listActivationMaterials(
      req.params.id_customer,
      req.user.id_account
    );
    return res.status(200).json({ success: true, materials });
  } catch (error) {
    console.error('Erro ao listar materiais da ativação:', error);
    return res.status(500).json({ success: false, message: 'Erro ao listar materiais da ativação.' });
  }
}

async function getActivationRequirements(req, res) {
  try {
    const catalog = await getCurrentActivationRequirements();
    return res.status(200).json({
      success: true,
      ready_for_evaluation: false,
      ...catalog
    });
  } catch (error) {
    console.error('Erro ao listar requisitos da ativação:', error);
    return res.status(500).json({ success: false, message: 'Erro ao listar requisitos da ativação.' });
  }
}

async function createManualCoverage(req, res) {
  const requirementCode = String(req.body?.requirement_code ?? '').trim();
  const evidenceRef = String(req.body?.evidence_ref ?? '').trim();

  if (!requirementCode || !evidenceRef) {
    return res.status(400).json({
      success: false,
      message: 'requirement_code e evidence_ref são obrigatórios.'
    });
  }
  if (requirementCode.length > 120 || evidenceRef.length > 2000) {
    return res.status(400).json({ success: false, message: 'Um dos campos excede o tamanho permitido.' });
  }

  try {
    const coverage = await addManualMaterialCoverage({
      idCustomer: req.params.id_customer,
      idAccount: req.user.id_account,
      idMaterial: req.params.id_material,
      requirementCode,
      evidenceRef,
      idUser: req.user.id
    });
    return res.status(201).json({ success: true, coverage });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error('Erro ao registrar cobertura manual:', error);
    return res.status(500).json({ success: false, message: 'Erro ao registrar cobertura manual.' });
  }
}

async function createActivationMaterialEntry(req, res) {
  const title = String(req.body?.title ?? '').trim();
  const sourceType = String(req.body?.source_type ?? '').trim();
  const text = String(req.body?.text ?? '').trim();
  const hasFile = Boolean(req.file?.buffer?.length);

  if (!title || !SOURCE_TYPES.has(sourceType)) {
    return res.status(400).json({ success: false, message: 'Título e tipo de material válidos são obrigatórios.' });
  }
  if (title.length > 255) {
    return res.status(400).json({ success: false, message: 'O título excede o tamanho permitido.' });
  }
  if (hasFile === Boolean(text)) {
    return res.status(400).json({ success: false, message: 'Envie um arquivo ou um texto, exclusivamente.' });
  }
  if (sourceType === 'file' && !hasFile) {
    return res.status(400).json({ success: false, message: 'Materiais do tipo arquivo exigem um arquivo.' });
  }

  const content = hasFile ? req.file.buffer : Buffer.from(text, 'utf8');
  if (!content.length) {
    return res.status(400).json({ success: false, message: 'O material está vazio.' });
  }
  if (!hasFile && content.length > MAX_TEXT_BYTES) {
    return res.status(413).json({ success: false, message: 'O texto excede o limite de 2 MB.' });
  }

  try {
    validateProcessorConfiguration();
    const originalName = hasFile
      ? path.basename(req.file.originalname || 'material')
      : `${title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 80) || 'material'}.txt`;
    const mimeType = hasFile ? req.file.mimetype : 'text/plain';
    const checksumSha256 = crypto.createHash('sha256').update(content).digest('hex');
    const material = await createActivationMaterial({
      idCustomer: req.params.id_customer,
      idAccount: req.user.id_account,
      idUser: req.user.id,
      sourceType,
      title,
      originalName,
      mimeType,
      sizeBytes: content.length,
      checksumSha256
    });

    setImmediate(() => {
      void processActivationMaterial({ material, content });
    });

    return res.status(202).json({
      success: true,
      material: {
        id_material: material.id_material,
        status: material.status,
        title: material.title,
        source_type: material.source_type,
        created_at: material.created_at
      }
    });
  } catch (error) {
    if (error.code === 'processor_not_configured') {
      return res.status(503).json({ success: false, message: 'Processamento de materiais temporariamente indisponível.' });
    }
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error('Erro ao registrar material da ativação:', error);
    return res.status(500).json({ success: false, message: 'Erro ao registrar material da ativação.' });
  }
}

module.exports = {
  createActivationMaterialEntry,
  createManualCoverage,
  getActivationMaterials,
  getActivationRequirements
};
