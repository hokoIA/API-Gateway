const repository = require('../repositories/agencyAttentionRepository');

async function list(req, res) {
  const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    return res.status(400).json({ success: false, message: 'limit inválido.' });
  }

  try {
    const items = await repository.listStrategicAttention({
      idAccount: req.user.id_account,
      limit
    });
    return res.json({ success: true, items });
  } catch (error) {
    console.error('agency strategic attention list error:', error);
    return res.status(500).json({
      success: false,
      message: 'Não foi possível consultar a atenção estratégica.'
    });
  }
}

module.exports = { list };
