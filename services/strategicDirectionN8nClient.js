const axios = require('axios');

function clientError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function configuration() {
  return {
    url: String(process.env.N8N_STRATEGIC_DIRECTION_WEBHOOK_URL || '').trim(),
    sharedSecret: String(
      process.env.STRATEGIC_N8N_SHARED_SECRET || process.env.ACTIVATION_N8N_SHARED_SECRET || ''
    ).trim(),
    authHeader: String(process.env.STRATEGIC_N8N_AUTH_HEADER || 'x-hoko-activation-secret').trim()
  };
}

function validateConfiguration(config = configuration()) {
  if (!config.url || !config.sharedSecret || !config.authHeader) {
    throw clientError('strategic_direction_n8n_not_configured');
  }
  return config;
}

async function publishDirection(payload, { post = axios.post, config = configuration() } = {}) {
  validateConfiguration(config);
  try {
    const response = await post(config.url, payload, {
      headers: { [config.authHeader]: config.sharedSecret },
      timeout: 120000,
      maxContentLength: 2 * 1024 * 1024,
      maxBodyLength: 2 * 1024 * 1024
    });
    return response.data;
  } catch (error) {
    const wrapped = clientError(error.code || 'strategic_direction_n8n_request_failed');
    wrapped.cause = error;
    throw wrapped;
  }
}

module.exports = { configuration, publishDirection, validateConfiguration };
