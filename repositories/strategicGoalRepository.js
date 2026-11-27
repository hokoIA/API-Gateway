const { pool } = require('../config/db');

function repositoryError(code, statusCode) {
  const error = new Error(code);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

async function expireStrategicGoals({ idAccount, idCustomer }, query = pool.query.bind(pool)) {
  await query(
    `UPDATE public.strategic_goal
     SET status = 'inactive', deactivated_at = COALESCE(deactivated_at, now()), updated_at = now()
     WHERE id_account = $1 AND id_customer = $2
       AND status = 'active' AND ends_on < CURRENT_DATE`,
    [idAccount, idCustomer]
  );
}

async function listStrategicGoals({ idAccount, idCustomer }) {
  await expireStrategicGoals({ idAccount, idCustomer });
  const result = await pool.query(
    `SELECT g.id_strategic_goal, g.id_decision, g.title, g.description,
            g.starts_on, g.ends_on, g.status, g.version, g.deactivated_at,
            g.created_at, g.updated_at,
            d.id_execution, d.source_decision_key,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'previous_ends_on', e.previous_ends_on,
                'new_ends_on', e.new_ends_on,
                'changed_by_user_id', e.changed_by_user_id,
                'changed_at', e.changed_at
              ) ORDER BY e.changed_at)
              FROM public.strategic_goal_extension e
              WHERE e.id_strategic_goal = g.id_strategic_goal
            ), '[]'::jsonb) AS extensions,
            p.status AS publication_status,
            p.document_version AS publication_version
     FROM public.strategic_goal g
     JOIN public.strategic_decision d ON d.id_decision = g.id_decision
     LEFT JOIN LATERAL (
       SELECT status, document_version
       FROM public.strategic_direction_publication publication
       WHERE publication.id_strategic_goal = g.id_strategic_goal
       ORDER BY document_version DESC
       LIMIT 1
     ) p ON true
     WHERE g.id_account = $1 AND g.id_customer = $2
     ORDER BY CASE g.status WHEN 'active' THEN 1 ELSE 2 END, g.ends_on DESC, g.created_at DESC`,
    [idAccount, idCustomer]
  );
  return result.rows;
}

async function extendStrategicGoal({
  idAccount,
  idCustomer,
  idGoal,
  idUser,
  expectedVersion,
  newEndsOn
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query(
      `SELECT * FROM public.strategic_goal
       WHERE id_strategic_goal = $1 AND id_account = $2 AND id_customer = $3
       FOR UPDATE`,
      [idGoal, idAccount, idCustomer]
    );
    const goal = current.rows[0];
    if (!goal) throw repositoryError('strategic_goal_not_found', 404);
    if (Number(goal.version) !== Number(expectedVersion)) {
      throw repositoryError('strategic_goal_conflict', 409);
    }
    const currentEndsOn = goal.ends_on instanceof Date
      ? goal.ends_on.toISOString().slice(0, 10)
      : String(goal.ends_on).slice(0, 10);
    if (newEndsOn <= currentEndsOn) {
      throw repositoryError('strategic_goal_extension_invalid', 400);
    }
    await client.query(
      `INSERT INTO public.strategic_goal_extension (
         id_strategic_goal, previous_ends_on, new_ends_on, changed_by_user_id
       ) VALUES ($1, $2, $3, $4)`,
      [idGoal, goal.ends_on, newEndsOn, idUser]
    );
    const updated = await client.query(
      `UPDATE public.strategic_goal
       SET ends_on = $2, status = 'active', deactivated_at = NULL,
           updated_by_user_id = $3, version = version + 1, updated_at = now()
       WHERE id_strategic_goal = $1
       RETURNING *`,
      [idGoal, newEndsOn, idUser]
    );
    const version = await client.query(
      `SELECT COALESCE(max(document_version), 0) + 1 AS next_version
       FROM public.strategic_direction_publication
       WHERE id_strategic_goal = $1`,
      [idGoal]
    );
    await client.query(
      `INSERT INTO public.strategic_direction_publication (
         id_account, id_customer, id_decision, id_strategic_goal, document_version
       ) VALUES ($1, $2, $3, $4, $5)`,
      [idAccount, idCustomer, goal.id_decision, idGoal, version.rows[0].next_version]
    );
    await client.query('COMMIT');
    return updated.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { expireStrategicGoals, extendStrategicGoal, listStrategicGoals };
