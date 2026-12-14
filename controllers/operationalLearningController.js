const repository = require('../repositories/operationalLearningRepository');

function uuid(value) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || '')); }

async function list(req, res) {
  try {
    const items = await repository.list({ idAccount: req.user.id_account, idCustomer: Number(req.params.id_customer) });
    return res.json({ success: true, items });
  } catch (error) {
    console.error('operational learning list error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar as Aprendizagens.' });
  }
}

async function get(req, res) {
  if (!uuid(req.params.id_learning)) return res.status(400).json({ success: false, message: 'Aprendizagem inválida.' });
  try {
    const learning = await repository.get({ idAccount: req.user.id_account, idCustomer: Number(req.params.id_customer), idLearning: req.params.id_learning });
    if (!learning) return res.status(404).json({ success: false, message: 'Aprendizagem não encontrada.' });
    return res.json({ success: true, learning });
  } catch (error) {
    console.error('operational learning detail error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar a Aprendizagem.' });
  }
}

module.exports = { get, list };
