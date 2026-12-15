const { getStrategicSourceManifest } = require('../repositories/strategicSourceRepository');
const { getStrategicMetricSources } = require('../repositories/strategicMetricsSourceRepository');

async function collectOperationalSources({ idAccount, idCustomer, idExecution, operationalDate }) {
  const [manifest, metrics] = await Promise.all([
    getStrategicSourceManifest({ idAccount, idCustomer }),
    getStrategicMetricSources({ idAccount, idCustomer, asOfDate: operationalDate })
  ]);
  if (!manifest) {
    const error = new Error('operational_customer_not_found');
    error.code = 'operational_customer_not_found';
    throw error;
  }
  const competence = String(operationalDate).slice(0, 7);
  const sources = metrics.map((source) => ({
    idObservation: `${idExecution}:metrics:${source.platform}:${operationalDate}`,
    source: {
      id_fonte: `operational:${source.platform}:${competence}`,
      nome: source.name,
      tipo: 'operational_platform_metrics',
      periodo: competence
    },
    items: source.items.filter((item) => String(item.referencia || '').includes(competence))
  })).filter((source) => source.items.length > 0);
  const metricByPlatform = new Map(metrics.map((source) => [source.platform, source]));
  const sourceAvailability = manifest.integrations.map((integration) => {
    const metric = metricByPlatform.get(integration.platform);
    const connected = String(integration.status || '').toLowerCase() === 'connected';
    let availability = 'not_connected';
    if (connected && !metric) availability = 'unavailable';
    else if (connected && metric?.period_end === operationalDate) availability = 'fresh';
    else if (connected && metric) availability = 'stale';
    return {
      platform: integration.platform,
      integration_status: integration.status,
      availability,
      period_start: metric?.period_start || null,
      period_end: metric?.period_end || null,
      expected_through: operationalDate
    };
  });
  return {
    sources,
    context: {
      scope: 'operational',
      operational_date: operationalDate,
      competence_month: `${competence}-01`,
      customer: manifest.customer,
      current_goals: manifest.current_goals,
      current_strategic_goals: manifest.current_strategic_goals,
      integration_availability: manifest.integrations,
      source_availability: sourceAvailability
    }
  };
}

module.exports = { collectOperationalSources };

