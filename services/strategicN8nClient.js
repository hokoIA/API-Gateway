const axios = require('axios');

function clientError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function configuration() {
  return {
    observeUrl: String(process.env.N8N_STRATEGIC_OBSERVE_WEBHOOK_URL || '').trim(),
    interpretUrl: String(process.env.N8N_STRATEGIC_INTERPRET_WEBHOOK_URL || '').trim(),
    decideUrl: String(process.env.N8N_STRATEGIC_DECIDE_WEBHOOK_URL || '').trim(),
    sharedSecret: String(
      process.env.STRATEGIC_N8N_SHARED_SECRET || process.env.ACTIVATION_N8N_SHARED_SECRET || ''
    ).trim(),
    authHeader: String(process.env.STRATEGIC_N8N_AUTH_HEADER || 'x-hoko-activation-secret').trim()
  };
}

function validateConfiguration(config = configuration()) {
  if (!config.observeUrl || !config.interpretUrl || !config.decideUrl ||
      !config.sharedSecret || !config.authHeader) {
    throw clientError('strategic_n8n_not_configured');
  }
  return config;
}

async function postStage(url, payload, { post = axios.post, config = configuration() } = {}) {
  validateConfiguration(config);
  try {
    const response = await post(url, payload, {
      headers: { [config.authHeader]: config.sharedSecret },
      timeout: 300000,
      maxContentLength: 20 * 1024 * 1024,
      maxBodyLength: 20 * 1024 * 1024
    });
    return response.data;
  } catch (error) {
    const wrapped = clientError(error.code || 'strategic_n8n_request_failed');
    wrapped.cause = error;
    throw wrapped;
  }
}

function createStrategicN8nClient(options = {}) {
  const config = options.config || configuration();
  const dependencies = { post: options.post || axios.post, config };
  return {
    observe: (payload) => postStage(config.observeUrl, payload, dependencies),
    interpret: (payload) => postStage(config.interpretUrl, payload, dependencies),
    decide: (payload) => postStage(config.decideUrl, payload, dependencies)
  };
}

module.exports = { configuration, createStrategicN8nClient, validateConfiguration };
