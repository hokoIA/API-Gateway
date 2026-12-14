const repository = require('../repositories/operationalCycleRepository');

function uuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function validDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

async function start(req, res) {
  if (req.customerStatus !== 'active') return res.status(404).json({ success: false, message: 'Recurso não encontrado.' });
  try {
    const result = await repository.startFirstCycle({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idUser: req.user.id
    });
    if (result.unavailable) {
      return res.status(404).json({ success: false, message: 'Cliente ativo não encontrado.' });
    }
    return res.status(result.created ? 201 : 200).json({ success: true, ...result });
  } catch (error) {
    console.error('operational cycle start error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível iniciar o ciclo operacional.' });
  }
}

async function current(req, res) {
  try {
    const cycle = await repository.getCurrentCycle({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer)
    });
    return res.json({ success: true, cycle });
  } catch (error) {
    console.error('operational current cycle error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar o ciclo vigente.' });
  }
}

async function list(req, res) {
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (!Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ success: false, message: 'offset inválido.' });
  try {
    const pageSize = 24;
    const rows = await repository.listCycles({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      limit: pageSize + 1,
      offset
    });
    const hasMore = rows.length > pageSize;
    return res.json({
      success: true,
      items: rows.slice(0, pageSize),
      next_offset: hasMore ? offset + pageSize : null
    });
  } catch (error) {
    console.error('operational cycles list error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar os ciclos.' });
  }
}

async function get(req, res) {
  if (!uuid(req.params.id_cycle)) return res.status(400).json({ success: false, message: 'Ciclo inválido.' });
  try {
    const cycle = await repository.getCycle({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idCycle: req.params.id_cycle
    });
    if (!cycle) return res.status(404).json({ success: false, message: 'Ciclo não encontrado.' });
    return res.json({ success: true, cycle });
  } catch (error) {
    console.error('operational cycle detail error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar o ciclo.' });
  }
}

async function retry(req, res) {
  if (!uuid(req.params.id_execution)) return res.status(400).json({ success: false, message: 'Execução inválida.' });
  try {
    const execution = await repository.retryFailedExecution({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idExecution: req.params.id_execution
    });
    if (!execution) return res.status(409).json({ success: false, message: 'A execução não está disponível para retomada.' });
    return res.json({ success: true, execution });
  } catch (error) {
    console.error('operational execution retry error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível retomar a execução.' });
  }
}

async function listDecisions(req, res) {
  try {
    const items = await repository.listCurrentDecisions({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer)
    });
    return res.json({ success: true, items });
  } catch (error) {
    console.error('operational decisions list error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar as decisões do ciclo.' });
  }
}

async function acceptDecision(req, res) {
  if (!uuid(req.params.id_decision)) return res.status(400).json({ success: false, message: 'Decisão inválida.' });
  try {
    const decision = await repository.acceptDecision({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idDecision: req.params.id_decision,
      idUser: req.user.id
    });
    if (!decision) return res.status(409).json({ success: false, message: 'A decisão não está disponível para aceite.' });
    return res.json({ success: true, decision });
  } catch (error) {
    console.error('operational decision accept error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível aceitar a decisão.' });
  }
}

async function discardDecision(req, res) {
  if (!uuid(req.params.id_decision)) return res.status(400).json({ success: false, message: 'Decisão inválida.' });
  try {
    const decision = await repository.discardDecision({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idDecision: req.params.id_decision
    });
    if (!decision) return res.status(409).json({ success: false, message: 'A decisão não está disponível para descarte.' });
    return res.json({ success: true, id_decision: decision.id_decision });
  } catch (error) {
    console.error('operational decision discard error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível descartar a decisão.' });
  }
}

async function dispatchDaily(req, res) {
  const operationalDate = String(req.body?.operational_date || '');
  const currentCompetence = String(req.body?.current_competence || '');
  if (!validDateOnly(operationalDate) || !validDateOnly(currentCompetence) || !currentCompetence.endsWith('-01')) {
    return res.status(400).json({ success: false, message: 'Datas operacionais inválidas.' });
  }
  try {
    const result = await repository.dispatchDaily({ operationalDate, currentCompetence });
    return res.status(202).json({ success: true, ...result });
  } catch (error) {
    console.error('operational daily dispatch error:', error.code || error.message);
    return res.status(500).json({ success: false, message: 'Não foi possível despachar o ciclo operacional.' });
  }
}

module.exports = { acceptDecision, current, discardDecision, dispatchDaily, get, list, listDecisions, retry, start };
