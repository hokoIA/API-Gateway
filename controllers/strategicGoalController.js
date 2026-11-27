const repository = require('../repositories/strategicGoalRepository');

function customerIsActive(req, res) {
  if (req.customerStatus === 'active') return true;
  res.status(404).json({ success: false, message: 'Recurso não encontrado.' });
  return false;
}

function uuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function validDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

async function list(req, res) {
  if (!customerIsActive(req, res)) return;
  try {
    const items = await repository.listStrategicGoals({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer)
    });
    return res.json({ success: true, items });
  } catch (error) {
    console.error('strategic goals list error:', error);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar as metas estratégicas.' });
  }
}

async function extend(req, res) {
  if (!customerIsActive(req, res)) return;
  if (!uuid(req.params.id_strategic_goal)) {
    return res.status(400).json({ success: false, message: 'Meta inválida.' });
  }
  const newEndsOn = String(req.body?.new_ends_on || '');
  const expectedVersion = Number(req.body?.expected_version);
  if (!validDateOnly(newEndsOn) ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    return res.status(400).json({ success: false, message: 'Prorrogação inválida.' });
  }
  try {
    const goal = await repository.extendStrategicGoal({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idGoal: req.params.id_strategic_goal,
      idUser: req.user.id,
      expectedVersion,
      newEndsOn
    });
    return res.json({ success: true, goal });
  } catch (error) {
    if (error.statusCode === 404) return res.status(404).json({ success: false, message: 'Meta não encontrada.' });
    if (error.statusCode === 409) return res.status(409).json({ success: false, message: 'A meta foi alterada.' });
    if (error.statusCode === 400) return res.status(400).json({ success: false, message: 'A nova validade deve ser posterior à atual.' });
    console.error('strategic goal extension error:', error);
    return res.status(500).json({ success: false, message: 'Não foi possível prorrogar a meta.' });
  }
}

module.exports = { extend, list };
