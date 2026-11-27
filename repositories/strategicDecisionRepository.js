const { pool } = require('../config/db');

function repositoryError(code, statusCode) {
  const error = new Error(code);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

async function listDecisions({ idAccount, idCustomer, idExecution }) {
  const result = await pool.query(
    `SELECT id_decision, id_execution, source_decision_key, title, original_text,
            original_payload, evidence, status, adopted_title, adopted_text,
            version, deliberated_by_user_id, deliberated_at, created_at, updated_at
     FROM public.strategic_decision
     WHERE id_account = $1 AND id_customer = $2 AND id_execution = $3
     ORDER BY CASE status WHEN 'pending' THEN 1 WHEN 'accepted' THEN 2 ELSE 3 END,
              created_at, id_decision`,
    [idAccount, idCustomer, idExecution]
  );
  return result.rows;
}

async function acceptDecision({
  idAccount,
  idCustomer,
  idExecution,
  idDecision,
  idUser,
  expectedVersion,
  title,
  description,
  startsOn,
  endsOn
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const decision = await client.query(
      `SELECT * FROM public.strategic_decision
       WHERE id_decision = $1 AND id_execution = $2
         AND id_account = $3 AND id_customer = $4
       FOR UPDATE`,
      [idDecision, idExecution, idAccount, idCustomer]
    );
    const row = decision.rows[0];
    if (!row) throw repositoryError('strategic_decision_not_found', 404);
    if (row.status !== 'pending' || Number(row.version) !== Number(expectedVersion)) {
      throw repositoryError('strategic_decision_conflict', 409);
    }

    const updated = await client.query(
      `UPDATE public.strategic_decision
       SET status = 'accepted', adopted_title = $2, adopted_text = $3,
           deliberated_by_user_id = $4, deliberated_at = now(),
           version = version + 1, updated_at = now()
       WHERE id_decision = $1
       RETURNING *`,
      [idDecision, title, description, idUser]
    );
    const goal = await client.query(
      `INSERT INTO public.strategic_goal (
         id_account, id_customer, id_decision, title, description,
         starts_on, ends_on, created_by_user_id, updated_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
       RETURNING *`,
      [idAccount, idCustomer, idDecision, title, description, startsOn, endsOn, idUser]
    );
    const publication = await client.query(
      `INSERT INTO public.strategic_direction_publication (
         id_account, id_customer, id_decision, id_strategic_goal
       ) VALUES ($1, $2, $3, $4)
       RETURNING id_publication, status, document_version`,
      [idAccount, idCustomer, idDecision, goal.rows[0].id_strategic_goal]
    );
    await client.query('COMMIT');
    return {
      decision: updated.rows[0],
      goal: goal.rows[0],
      publication: publication.rows[0]
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function rejectDecision({
  idAccount,
  idCustomer,
  idExecution,
  idDecision,
  idUser,
  expectedVersion
}) {
  const result = await pool.query(
    `UPDATE public.strategic_decision
     SET status = 'rejected', deliberated_by_user_id = $5,
         deliberated_at = now(), version = version + 1, updated_at = now()
     WHERE id_decision = $1 AND id_execution = $2
       AND id_account = $3 AND id_customer = $4
       AND status = 'pending' AND version = $6
     RETURNING *`,
    [idDecision, idExecution, idAccount, idCustomer, idUser, expectedVersion]
  );
  if (result.rows[0]) return result.rows[0];
  const exists = await pool.query(
    `SELECT status, version FROM public.strategic_decision
     WHERE id_decision = $1 AND id_execution = $2
       AND id_account = $3 AND id_customer = $4`,
    [idDecision, idExecution, idAccount, idCustomer]
  );
  if (!exists.rows.length) throw repositoryError('strategic_decision_not_found', 404);
  throw repositoryError('strategic_decision_conflict', 409);
}

module.exports = { acceptDecision, listDecisions, rejectDecision };
