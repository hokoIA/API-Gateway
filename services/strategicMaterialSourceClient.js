const axios = require('axios');
const { getStrategicSourceManifest } = require('../repositories/strategicSourceRepository');

function sourceError(code, statusCode) {
  const error = new Error(code);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

async function getStrategicMaterialChunks(
  { idAccount, idCustomer, idMaterial },
  {
    getManifest = getStrategicSourceManifest,
    post = axios.post,
    baseUrl = process.env.STRATEGIC_ANALYZE_BASE_URL,
    sharedSecret = process.env.HOKO_INTERNAL_SHARED_SECRET
  } = {}
) {
  const manifest = await getManifest({ idAccount, idCustomer });
  if (!manifest) throw sourceError('strategic_customer_not_found', 404);
  const material = manifest.materials.find((item) => String(item.id_material) === String(idMaterial));
  if (!material) throw sourceError('strategic_material_not_found', 404);
  if (!baseUrl || !sharedSecret) throw sourceError('strategic_source_not_configured', 503);

  const response = await post(
    `${String(baseUrl).replace(/\/$/, '')}/internal/strategic/material-chunks`,
    {
      customer_id: Number(idCustomer),
      document_id: material.document_id,
      document_version: material.document_version
    },
    {
      headers: { 'x-hoko-internal-secret': sharedSecret },
      timeout: 60000,
      maxContentLength: 10 * 1024 * 1024
    }
  );
  const data = response.data;
  const prefix = `${material.document_id}#v${material.document_version}#c`;
  if (Number(data?.customer_id) !== Number(idCustomer) ||
      data?.document_id !== material.document_id ||
      Number(data?.document_version) !== Number(material.document_version) ||
      !Array.isArray(data?.chunks) || data.chunks.length === 0 ||
      data.chunks.some((chunk) => !String(chunk?.id || '').startsWith(prefix) ||
        typeof chunk?.text !== 'string' || !chunk.text.trim())) {
    throw sourceError('strategic_source_response_invalid', 502);
  }
  return {
    id_material: material.id_material,
    title: material.title,
    document_id: material.document_id,
    document_version: material.document_version,
    chunks: data.chunks
  };
}

module.exports = { getStrategicMaterialChunks };
