const axios = require('axios');
const { getStrategicSourceManifest } = require('../repositories/strategicSourceRepository');

function sourceError(code, statusCode) {
  const error = new Error(code);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

async function getStrategicLegacyDocuments(
  { idAccount, idCustomer },
  {
    getManifest = getStrategicSourceManifest,
    post = axios.post,
    baseUrl = process.env.STRATEGIC_ANALYZE_BASE_URL,
    sharedSecret = process.env.HOKO_INTERNAL_SHARED_SECRET
  } = {}
) {
  const manifest = await getManifest({ idAccount, idCustomer });
  if (!manifest) throw sourceError('strategic_customer_not_found', 404);
  const agencyIds = [...new Set((manifest.legacy_agency_ids || []).map(Number))]
    .filter((value) => Number.isInteger(value) && value > 0);
  if (agencyIds.length === 0) return [];
  if (!baseUrl || !sharedSecret) throw sourceError('strategic_source_not_configured', 503);

  const response = await post(
    `${String(baseUrl).replace(/\/$/, '')}/internal/strategic/legacy-documents`,
    { agency_ids: agencyIds, customer_id: Number(idCustomer) },
    {
      headers: { 'x-hoko-internal-secret': sharedSecret },
      timeout: 60000,
      maxContentLength: 20 * 1024 * 1024
    }
  );
  const data = response.data;
  const allowedAgencies = new Set(agencyIds.map(String));
  if (Number(data?.customer_id) !== Number(idCustomer) ||
      !Array.isArray(data?.agency_ids) ||
      data.agency_ids.some((id) => !allowedAgencies.has(String(id))) ||
      !Array.isArray(data?.documents) ||
      data.documents.some((document) =>
        !document?.id ||
        !allowedAgencies.has(String(document?.agency_id)) ||
        typeof document?.text !== 'string' ||
        !document.text.trim()
      )) {
    throw sourceError('strategic_legacy_source_response_invalid', 502);
  }
  return data.documents;
}

module.exports = { getStrategicLegacyDocuments };
