const axios = require('axios');

function error(code, cause) {
  const result = new Error(code);
  result.code = code;
  result.cause = cause;
  return result;
}

function configuration() {
  return {
    observeUrl: String(
      process.env.N8N_OPERATIONAL_OBSERVE_WEBHOOK_URL ||
      'https://n8n.hokoainalytics.com/webhook/operational/observe'
    ).trim(),
    interpretUrl: String(
      process.env.N8N_OPERATIONAL_INTERPRET_WEBHOOK_URL ||
      'https://n8n.hokoainalytics.com/webhook/operational/interpret'
    ).trim(),
    decideUrl: String(
      process.env.N8N_OPERATIONAL_DECIDE_WEBHOOK_URL ||
      'https://n8n.hokoainalytics.com/webhook/operational/decide'
    ).trim(),
    secret: String(
      process.env.OPERATIONAL_N8N_SHARED_SECRET || process.env.ACTIVATION_N8N_SHARED_SECRET || ''
    ).trim(),
    authHeader: String(process.env.OPERATIONAL_N8N_AUTH_HEADER || 'x-hoko-activation-secret').trim()
  };
}

function validateConfiguration(config = configuration()) {
  if (!config.observeUrl || !config.interpretUrl || !config.decideUrl || !config.secret) {
    throw error('operational_n8n_not_configured');
  }
  return config;
}

async function post(url, payload, config) {
  try {
    const response = await axios.post(url, payload, {
      headers: { [config.authHeader]: config.secret },
      timeout: 300000,
      maxContentLength: 20 * 1024 * 1024,
      maxBodyLength: 20 * 1024 * 1024
    });
    return response.data;
  } catch (cause) {
    throw error(cause.code || 'operational_n8n_request_failed', cause);
  }
}

function createOperationalN8nClient(options = {}) {
  const config = validateConfiguration(options.config || configuration());
  return {
    observe: (payload) => post(config.observeUrl, payload, config),
    interpret: (payload) => post(config.interpretUrl, payload, config),
    decide: (payload) => post(config.decideUrl, payload, config)
  };
}

module.exports = { configuration, createOperationalN8nClient, validateConfiguration };

