const axios = require('axios');

function configuration() {
  return {
    url: String(process.env.N8N_OPERATIONAL_LEARNING_WEBHOOK_URL || 'https://n8n.hokoainalytics.com/webhook/operational/learning').trim(),
    sharedSecret: String(process.env.OPERATIONAL_N8N_SHARED_SECRET || process.env.ACTIVATION_N8N_SHARED_SECRET || '').trim(),
    authHeader: String(process.env.OPERATIONAL_N8N_AUTH_HEADER || 'x-hoko-activation-secret').trim()
  };
}
function validateConfiguration(config = configuration()) {
  if (!config.url || !config.sharedSecret || !config.authHeader) throw Object.assign(new Error('learning_n8n_not_configured'), { code: 'learning_n8n_not_configured' });
  return config;
}
async function generate(payload, { post = axios.post, config = configuration() } = {}) {
  validateConfiguration(config);
  const response = await post(config.url, payload, { headers: { [config.authHeader]: config.sharedSecret }, timeout: 180000, maxContentLength: 8 * 1024 * 1024, maxBodyLength: 8 * 1024 * 1024 });
  return response.data;
}
module.exports = { configuration, generate, validateConfiguration };
