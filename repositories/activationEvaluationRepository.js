const { pool } = require('../config/db');

async function getActivationEvaluationOverview(idCustomer, idAccount) {
  const activation = await pool.query(
    `SELECT ca.id_activation
     FROM customer c
     JOIN "user" u ON u.id_user = c.id_user
     JOIN customer_activation ca ON ca.id_customer = c.id_customer
     WHERE c.id_customer = $1 AND u.id_account = $2 AND c.status = 'activating'`,
    [Number(idCustomer), Number(idAccount)]
  );
  if (!activation.rows.length) return null;

  const idActivation = activation.rows[0].id_activation;
  const readiness = await pool.query(
    `SELECT
       arr.revision,
       count(DISTINCT ar.code)::int AS total_requirements,
       count(DISTINCT CASE WHEN am.status = 'processed' THEN ac.requirement_code END)::int AS covered_requirements
     FROM activation_requirement_revision arr
     JOIN activation_requirement ar ON ar.revision = arr.revision
     LEFT JOIN activation_material_coverage ac
       ON ac.revision = ar.revision AND ac.requirement_code = ar.code
     LEFT JOIN activation_material am
       ON am.id_material = ac.id_material AND am.id_activation = $1
     WHERE arr.is_current = true
     GROUP BY arr.revision`,
    [idActivation]
  );
  const evaluations = await pool.query(
    `SELECT id_evaluation, round, requirement_revision, status, gate_status,
            context_minimum_available, requires_human_review, summary,
            additional_requirements, limitations, evidence, error_code,
            requested_at, started_at, completed_at, updated_at
     FROM activation_evaluation
     WHERE id_activation = $1
     ORDER BY round DESC`,
    [idActivation]
  );

  const state = readiness.rows[0] || {
    revision: null,
    total_requirements: 0,
    covered_requirements: 0
  };
  return {
    revision: state.revision,
    total_requirements: state.total_requirements,
    covered_requirements: state.covered_requirements,
    ready_to_request: state.total_requirements > 0 && state.total_requirements === state.covered_requirements,
    latest: evaluations.rows[0] || null,
    history: evaluations.rows
  };
}

async function createActivationEvaluation({ idCustomer, idAccount, idUser }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const activation = await client.query(
      `SELECT ca.id_activation
       FROM customer c
       JOIN "user" u ON u.id_user = c.id_user
       JOIN customer_activation ca ON ca.id_customer = c.id_customer
       WHERE c.id_customer = $1 AND u.id_account = $2 AND c.status = 'activating'
       FOR UPDATE OF c, ca`,
      [Number(idCustomer), Number(idAccount)]
    );
    if (!activation.rows.length) {
      const error = new Error('Cliente em Ativação não encontrado.');
      error.statusCode = 404;
      throw error;
    }
    const idActivation = activation.rows[0].id_activation;
    const readiness = await client.query(
      `SELECT arr.revision,
              count(DISTINCT ar.code)::int AS total,
              count(DISTINCT CASE WHEN am.status = 'processed' THEN ac.requirement_code END)::int AS covered
       FROM activation_requirement_revision arr
       JOIN activation_requirement ar ON ar.revision = arr.revision
       LEFT JOIN activation_material_coverage ac
         ON ac.revision = ar.revision AND ac.requirement_code = ar.code
       LEFT JOIN activation_material am
         ON am.id_material = ac.id_material AND am.id_activation = $1
       WHERE arr.is_current = true
       GROUP BY arr.revision`,
      [idActivation]
    );
    const gate = readiness.rows[0];
    if (!gate || gate.total === 0 || gate.total !== gate.covered) {
      const error = new Error('Todos os requisitos mínimos precisam estar cobertos por materiais processados.');
      error.statusCode = 409;
      throw error;
    }

    const active = await client.query(
      `SELECT id_evaluation FROM activation_evaluation
       WHERE id_activation = $1 AND status IN ('queued', 'running') LIMIT 1`,
      [idActivation]
    );
    if (active.rows.length) {
      const error = new Error('Já existe uma avaliação em andamento.');
      error.statusCode = 409;
      throw error;
    }

    const result = await client.query(
      `INSERT INTO activation_evaluation (
         id_activation, round, requirement_revision, requested_by_user_id
       )
       SELECT $1, COALESCE(max(round), 0) + 1, $2, $3
       FROM activation_evaluation
       WHERE id_activation = $1
       RETURNING *`,
      [idActivation, gate.revision, Number(idUser)]
    );
    await client.query('COMMIT');
    return { ...result.rows[0], id_customer: Number(idCustomer), id_account: Number(idAccount) };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function getEvaluationProcessingPayload(idEvaluation) {
  const result = await pool.query(
    `SELECT ae.id_evaluation, ae.orchestrator_event_id, ae.requirement_revision,
            ae.id_activation, c.id_customer, c.name AS customer_name,
            u.id_account,
            COALESCE((
              SELECT json_agg(json_build_object(
                'id_material', am.id_material,
                'document_id', am.document_id,
                'title', am.title
              ) ORDER BY am.created_at)
              FROM activation_material am
              WHERE am.id_activation = ae.id_activation AND am.status = 'processed'
            ), '[]'::json) AS materials,
            COALESCE((
              SELECT json_agg(json_build_object(
                'code', ar.code,
                'label', ar.label,
                'attended', EXISTS (
                  SELECT 1
                  FROM activation_material_coverage ac
                  JOIN activation_material am ON am.id_material = ac.id_material
                  WHERE am.id_activation = ae.id_activation
                    AND am.status = 'processed'
                    AND ac.revision = ar.revision
                    AND ac.requirement_code = ar.code
                ),
                'evidence_ref', (
                  SELECT string_agg(ac.evidence_ref, ' | ' ORDER BY ac.created_at)
                  FROM activation_material_coverage ac
                  JOIN activation_material am ON am.id_material = ac.id_material
                  WHERE am.id_activation = ae.id_activation
                    AND am.status = 'processed'
                    AND ac.revision = ar.revision
                    AND ac.requirement_code = ar.code
                )
              ) ORDER BY ar.code)
              FROM activation_requirement ar
              WHERE ar.revision = ae.requirement_revision
            ), '[]'::json) AS requirements
     FROM activation_evaluation ae
     JOIN customer_activation ca ON ca.id_activation = ae.id_activation
     JOIN customer c ON c.id_customer = ca.id_customer
     JOIN "user" u ON u.id_user = c.id_user
     WHERE ae.id_evaluation = $1 AND ae.status IN ('queued', 'running')
     `,
    [idEvaluation]
  );
  return result.rows[0] || null;
}

async function markEvaluationRunning(idEvaluation, eventId) {
  const result = await pool.query(
    `UPDATE activation_evaluation
     SET status = 'running', started_at = COALESCE(started_at, now()), updated_at = now(), error_code = NULL
     WHERE id_evaluation = $1 AND orchestrator_event_id = $2 AND status = 'queued'
     RETURNING id_evaluation`,
    [idEvaluation, eventId]
  );
  return result.rowCount === 1;
}

async function markEvaluationCompleted({
  idEvaluation, eventId, gateStatus, contextMinimumAvailable,
  requiresHumanReview, summary, additionalRequirements, limitations, evidence
}) {
  const result = await pool.query(
    `UPDATE activation_evaluation
     SET status = 'completed', gate_status = $3, context_minimum_available = $4,
         requires_human_review = $5, summary = $6,
         additional_requirements = $7::jsonb, limitations = $8::jsonb, evidence = $9::jsonb,
         error_code = NULL, completed_at = now(), updated_at = now()
     WHERE id_evaluation = $1 AND orchestrator_event_id = $2 AND status = 'running'
     RETURNING id_evaluation`,
    [idEvaluation, eventId, gateStatus, contextMinimumAvailable, requiresHumanReview,
      summary, JSON.stringify(additionalRequirements), JSON.stringify(limitations), JSON.stringify(evidence)]
  );
  return result.rowCount === 1;
}

async function markEvaluationFailed(idEvaluation, eventId, errorCode) {
  await pool.query(
    `UPDATE activation_evaluation
     SET status = 'failed', error_code = $3, completed_at = now(), updated_at = now()
     WHERE id_evaluation = $1 AND orchestrator_event_id = $2 AND status IN ('queued', 'running')`,
    [idEvaluation, eventId, String(errorCode || 'evaluation_failed').slice(0, 120)]
  );
}

async function failStaleActivationEvaluations(maxAgeMinutes = 15) {
  const minutes = Math.max(10, Number(maxAgeMinutes) || 15);
  const result = await pool.query(
    `UPDATE activation_evaluation
     SET status = 'failed', error_code = 'evaluation_interrupted',
         completed_at = now(), updated_at = now()
     WHERE status IN ('queued', 'running')
       AND updated_at < now() - ($1::int * interval '1 minute')
     RETURNING id_evaluation`,
    [minutes]
  );
  return result.rowCount;
}

async function authorizeActivation({
  idCustomer,
  idAccount,
  idEvaluation,
  idUser
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT c.id_customer, ca.id_activation, ae.id_evaluation, ae.gate_status
       FROM customer c
       JOIN "user" u ON u.id_user = c.id_user
       JOIN customer_activation ca ON ca.id_customer = c.id_customer
       JOIN activation_evaluation ae ON ae.id_activation = ca.id_activation
       WHERE c.id_customer = $1 AND u.id_account = $2 AND c.status = 'activating'
         AND ae.id_evaluation = $3 AND ae.status = 'completed'
       FOR UPDATE OF c, ca, ae`,
      [Number(idCustomer), Number(idAccount), idEvaluation]
    );
    if (!result.rows.length) {
      const error = new Error('Avaliação concluída não encontrada para este cliente.');
      error.statusCode = 409;
      throw error;
    }
    const row = result.rows[0];
    await client.query(
      `INSERT INTO activation_authorization (
         id_activation, id_evaluation, authorized_by_user_id, authorized_with_limitations
       ) VALUES ($1, $2, $3, $4)`,
      [row.id_activation, row.id_evaluation, Number(idUser), row.gate_status !== 'ready']
    );
    await client.query(
      `UPDATE customer SET status = 'active', deactivated_at = NULL WHERE id_customer = $1`,
      [row.id_customer]
    );
    await client.query('COMMIT');
    return { id_customer: row.id_customer, status: 'active', authorized_with_limitations: row.gate_status !== 'ready' };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') {
      error.statusCode = 409;
      error.message = 'Este cliente já foi autorizado.';
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  authorizeActivation,
  createActivationEvaluation,
  failStaleActivationEvaluations,
  getActivationEvaluationOverview,
  getEvaluationProcessingPayload,
  markEvaluationCompleted,
  markEvaluationFailed,
  markEvaluationRunning
};
