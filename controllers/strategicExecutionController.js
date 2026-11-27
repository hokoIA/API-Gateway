const repository = require('../repositories/strategicExecutionRepository');
const decisions = require('../repositories/strategicDecisionRepository');

function uuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function validDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function decisionError(res, error) {
  if (error.statusCode === 404) return res.status(404).json({ success: false, message: 'Decisão não encontrada.' });
  if (error.statusCode === 409) return res.status(409).json({ success: false, message: 'A decisão foi alterada ou já deliberada.' });
  if (error.statusCode === 400) return res.status(400).json({ success: false, message: 'Dados de deliberação inválidos.' });
  console.error('strategic decision error:', error);
  return res.status(500).json({ success: false, message: 'Não foi possível deliberar a decisão.' });
}

function customerIsActive(req, res) {
  if (req.customerStatus === 'active') return true;
  res.status(404).json({ success: false, message: 'Recurso não encontrado.' });
  return false;
}

async function startManual(req, res) {
  if (!customerIsActive(req, res)) return;
  const idempotencyKey = String(req.get('Idempotency-Key') || '').trim();
  if (!uuid(idempotencyKey)) {
    return res.status(400).json({
      success: false,
      message: 'Idempotency-Key inválida.'
    });
  }

  try {
    const result = await repository.createExecution({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idUser: req.user.id,
      triggerReason: 'manual',
      triggerKey: `manual:${idempotencyKey}`
    });
    return res.status(result.created ? 202 : 200).json({
      success: true,
      execution: result.execution,
      reused: !result.created
    });
  } catch (error) {
    if (error.code === '23505') {
      const execution = await repository.getActiveExecution({
        idAccount: req.user.id_account,
        idCustomer: Number(req.params.id_customer)
      });
      return res.status(409).json({
        success: false,
        code: 'strategic_execution_active',
        message: 'Já existe uma execução estratégica em andamento para este cliente.',
        execution
      });
    }
    console.error('strategic execution manual start error:', error);
    return res.status(500).json({
      success: false,
      message: 'Não foi possível iniciar a inteligência estratégica.'
    });
  }
}

async function list(req, res) {
  if (!customerIsActive(req, res)) return;
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return res.status(400).json({ success: false, message: 'offset inválido.' });
  }
  try {
    const pageSize = 30;
    const rows = await repository.listExecutions({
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
    console.error('strategic executions list error:', error);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar as execuções.' });
  }
}

async function get(req, res) {
  if (!customerIsActive(req, res)) return;
  const idExecution = String(req.params.id_execution || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idExecution)) {
    return res.status(400).json({ success: false, message: 'Execução inválida.' });
  }
  try {
    const execution = await repository.getExecution({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idExecution
    });
    if (!execution) return res.status(404).json({ success: false, message: 'Execução não encontrada.' });
    return res.json({ success: true, execution });
  } catch (error) {
    console.error('strategic execution detail error:', error);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar a execução.' });
  }
}

async function listDecisions(req, res) {
  if (!customerIsActive(req, res)) return;
  if (!uuid(req.params.id_execution)) {
    return res.status(400).json({ success: false, message: 'Execução inválida.' });
  }
  try {
    const items = await decisions.listDecisions({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idExecution: req.params.id_execution
    });
    return res.json({ success: true, items });
  } catch (error) {
    console.error('strategic decisions list error:', error);
    return res.status(500).json({ success: false, message: 'Não foi possível consultar as decisões.' });
  }
}

async function acceptDecision(req, res) {
  if (!customerIsActive(req, res)) return;
  if (!uuid(req.params.id_execution) || !uuid(req.params.id_decision)) {
    return res.status(400).json({ success: false, message: 'Identificador inválido.' });
  }
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  const startsOn = String(req.body?.starts_on || '');
  const endsOn = String(req.body?.ends_on || '');
  const expectedVersion = Number(req.body?.expected_version);
  if (!title || !description || !validDateOnly(startsOn) ||
      !validDateOnly(endsOn) || endsOn < startsOn ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    return res.status(400).json({ success: false, message: 'Aceite e vigência inválidos.' });
  }
  try {
    const result = await decisions.acceptDecision({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idExecution: req.params.id_execution,
      idDecision: req.params.id_decision,
      idUser: req.user.id,
      expectedVersion,
      title,
      description,
      startsOn,
      endsOn
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return decisionError(res, error);
  }
}

async function rejectDecision(req, res) {
  if (!customerIsActive(req, res)) return;
  if (!uuid(req.params.id_execution) || !uuid(req.params.id_decision)) {
    return res.status(400).json({ success: false, message: 'Identificador inválido.' });
  }
  const expectedVersion = Number(req.body?.expected_version);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    return res.status(400).json({ success: false, message: 'Versão inválida.' });
  }
  try {
    const decision = await decisions.rejectDecision({
      idAccount: req.user.id_account,
      idCustomer: Number(req.params.id_customer),
      idExecution: req.params.id_execution,
      idDecision: req.params.id_decision,
      idUser: req.user.id,
      expectedVersion
    });
    return res.json({ success: true, decision });
  } catch (error) {
    return decisionError(res, error);
  }
}

module.exports = { acceptDecision, get, list, listDecisions, rejectDecision, startManual };
