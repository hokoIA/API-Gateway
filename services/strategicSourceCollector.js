const { getStrategicSourceManifest } = require('../repositories/strategicSourceRepository');
const { getStrategicMetricSources } = require('../repositories/strategicMetricsSourceRepository');
const { getStrategicLegacyDocuments } = require('./strategicLegacySourceClient');
const { getStrategicMaterialChunks } = require('./strategicMaterialSourceClient');

function sourceError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

async function collectStrategicSources(
  { idAccount, idCustomer, idExecution },
  {
    getManifest = getStrategicSourceManifest,
    getMaterialChunks = getStrategicMaterialChunks,
    getMetricSources = getStrategicMetricSources,
    getLegacyDocuments = getStrategicLegacyDocuments
  } = {}
) {
  const manifest = await getManifest({ idAccount, idCustomer });
  if (!manifest) throw sourceError('strategic_customer_not_found');
  const [metricSources, legacyDocuments] = await Promise.all([
    getMetricSources({ idAccount, idCustomer }),
    getLegacyDocuments({ idAccount, idCustomer })
  ]);
  const currentStrategicGoals = Array.isArray(manifest.current_strategic_goals)
    ? manifest.current_strategic_goals
    : [];

  const materialSources = await Promise.all(manifest.materials.map(async (material) => {
    const document = await getMaterialChunks({
      idAccount,
      idCustomer,
      idMaterial: material.id_material
    });
    return {
      idObservation: `${idExecution}:material:${material.id_material}`,
      source: {
        id_fonte: `material:${material.id_material}:v${material.document_version}`,
        nome: material.title,
        tipo: 'activation_material',
        periodo: material.processed_at ?? null
      },
      items: document.chunks.map((chunk) => ({
        referencia: chunk.id,
        conteudo: chunk.text
      }))
    };
  }));

  const relationalSources = [];
  if (manifest.current_goals.length > 0) {
    relationalSources.push({
      idObservation: `${idExecution}:current-goals`,
      source: {
        id_fonte: 'relational:current-goals',
        nome: 'Metas vigentes',
        tipo: 'current_goals',
        periodo: null
      },
      items: manifest.current_goals.map((goal) => ({
        referencia: `goal:${goal.id_goal}`,
        conteudo: goal
      }))
    });
  }
  if (currentStrategicGoals.length > 0) {
    relationalSources.push({
      idObservation: `${idExecution}:current-strategic-goals`,
      source: {
        id_fonte: 'relational:current-strategic-goals',
        nome: 'Direção estratégica vigente',
        tipo: 'current_strategic_goals',
        periodo: null
      },
      items: currentStrategicGoals.map((goal) => ({
        referencia: `strategic-goal:${goal.id_strategic_goal}`,
        conteudo: goal
      }))
    });
  }
  if (manifest.integrations.length > 0) {
    relationalSources.push({
      idObservation: `${idExecution}:integration-availability`,
      source: {
        id_fonte: 'relational:integration-availability',
        nome: 'Disponibilidade das integrações',
        tipo: 'integration_availability',
        periodo: null
      },
      items: manifest.integrations.map((integration, index) => ({
        referencia: `integration:${integration.platform}:${integration.resource_type || index}`,
        conteudo: integration
      }))
    });
  }

  const platformMetricSources = metricSources.map((metricSource) => ({
    idObservation: `${idExecution}:metrics:${metricSource.platform}`,
    source: {
      id_fonte: `metrics:${metricSource.platform}`,
      nome: metricSource.name,
      tipo: 'platform_metrics',
      periodo: metricSource.period_start && metricSource.period_end
        ? `${metricSource.period_start}/${metricSource.period_end}`
        : null
    },
    items: metricSource.items
  }));

  const legacyDocumentSources = legacyDocuments.map((document) => ({
    idObservation: `${idExecution}:legacy-document:${document.agency_id}:${document.id}`,
    source: {
      id_fonte: `legacy-document:${document.agency_id}:${document.id}`,
      nome: document.doc_type || document.main_category || 'Documento da Base de Contexto',
      tipo: 'legacy_context_document',
      periodo: document.created_at || null
    },
    items: [{
      referencia: `legacy-document:${document.agency_id}:${document.id}`,
      conteudo: {
        text: document.text,
        doc_type: document.doc_type || null,
        source: document.source || null,
        author: document.author || null,
        main_category: document.main_category || null,
        subcategory: document.subcategory || null
      }
    }]
  }));

  const sources = [
    ...materialSources,
    ...legacyDocumentSources,
    ...relationalSources,
    ...platformMetricSources
  ]
    .filter((source) => source.items.length > 0);
  if (sources.length === 0) throw sourceError('strategic_sources_empty');
  return {
    sources,
    context: {
      customer: manifest.customer,
      current_goals: manifest.current_goals,
      current_strategic_goals: currentStrategicGoals,
      integration_availability: manifest.integrations,
      metric_availability: metricSources.map((source) => ({
        platform: source.platform,
        period_start: source.period_start,
        period_end: source.period_end
      })),
      legacy_document_count: legacyDocuments.length
    }
  };
}

module.exports = { collectStrategicSources };
