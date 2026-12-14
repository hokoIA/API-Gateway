const { pool } = require('../config/db');

async function claimNext({ leaseMinutes = 15, maxAttempts = 5 } = {}) {
  await pool.query(
    `UPDATE public.operational_learning SET status = 'failed', error_code = 'learning_lease_expired',
       lease_token = NULL, lease_expires_at = NULL, next_attempt_at = now(), updated_at = now()
     WHERE status = 'generating' AND lease_expires_at < now()`
  );
  const claimed = await pool.query(
    `WITH candidate AS (
       SELECT learning.id_learning FROM public.operational_learning learning
       JOIN public.operational_cycle cycle ON cycle.id_cycle = learning.id_cycle
       WHERE learning.status IN ('queued', 'failed') AND learning.next_attempt_at <= now()
         AND learning.attempt_count < $1 AND cycle.status = 'closed'
       ORDER BY learning.next_attempt_at, learning.created_at
       FOR UPDATE OF learning SKIP LOCKED LIMIT 1
     )
     UPDATE public.operational_learning learning
     SET status = 'generating', attempt_count = learning.attempt_count + 1,
         last_attempt_at = now(), started_at = COALESCE(started_at, now()),
         lease_token = gen_random_uuid(), lease_expires_at = now() + make_interval(mins => $2),
         error_code = NULL, updated_at = now()
     FROM candidate WHERE learning.id_learning = candidate.id_learning
     RETURNING learning.*`,
    [maxAttempts, Math.max(1, Math.min(60, Number(leaseMinutes) || 15))]
  );
  if (!claimed.rows[0]) return null;
  const learning = claimed.rows[0];
  const context = await pool.query(
    `SELECT cycle.competence_month,
       COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'id_execution', execution.id_execution, 'operational_date', execution.operational_date,
         'outputs', COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'stage', output.stage, 'content', output.content, 'evidence', output.evidence
         ) ORDER BY CASE output.stage WHEN 'observe' THEN 1 WHEN 'interpret' THEN 2 ELSE 3 END)
         FROM public.operational_stage_output output WHERE output.id_execution = execution.id_execution), '[]'::jsonb)
       ) ORDER BY execution.operational_date)
       FROM public.operational_execution execution
       WHERE execution.id_cycle = cycle.id_cycle AND execution.status = 'completed'), '[]'::jsonb) AS executions,
       COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'id_decision', decision.id_decision, 'title', decision.title,
         'decision', decision.decision_text, 'rationale', decision.rationale,
         'expected_impact', decision.expected_impact, 'risks', decision.risks,
         'decided_at', decision.decided_at
       ) ORDER BY decision.created_at)
       FROM public.operational_decision decision
       WHERE decision.id_cycle = cycle.id_cycle AND decision.decided_at IS NOT NULL), '[]'::jsonb) AS accepted_decisions
     FROM public.operational_cycle cycle WHERE cycle.id_cycle = $1`,
    [learning.id_cycle]
  );
  return { ...learning, ...context.rows[0] };
}

async function renewLease({ idLearning, leaseToken, leaseMinutes = 15 }) {
  const result = await pool.query(
    `UPDATE public.operational_learning SET lease_expires_at = now() + make_interval(mins => $3), updated_at = now()
     WHERE id_learning = $1 AND lease_token = $2 AND status = 'generating' AND lease_expires_at >= now()
     RETURNING id_learning`,
    [idLearning, leaseToken, leaseMinutes]
  );
  return result.rowCount === 1;
}

async function complete({ idLearning, leaseToken, title, content, evidence, documentId }) {
  const result = await pool.query(
    `UPDATE public.operational_learning SET status = 'completed', title = $3, content = $4::jsonb,
       evidence = $5::jsonb, document_id = $6, completed_at = now(), error_code = NULL,
       lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id_learning = $1 AND lease_token = $2 AND status = 'generating'
     RETURNING id_learning`,
    [idLearning, leaseToken, title, JSON.stringify(content), JSON.stringify(evidence), documentId]
  );
  return result.rowCount === 1;
}

async function retry({ idLearning, leaseToken, errorCode, delaySeconds }) {
  await pool.query(
    `UPDATE public.operational_learning SET status = 'failed', error_code = $3,
       next_attempt_at = now() + make_interval(secs => $4), lease_token = NULL,
       lease_expires_at = NULL, updated_at = now()
     WHERE id_learning = $1 AND lease_token = $2 AND status = 'generating'`,
    [idLearning, leaseToken, String(errorCode).slice(0, 160), Math.max(30, Number(delaySeconds) || 30)]
  );
}

async function list({ idAccount, idCustomer }) {
  const result = await pool.query(
    `SELECT learning.id_learning, learning.id_cycle, learning.status, learning.title,
            learning.error_code, learning.created_at, learning.completed_at, cycle.competence_month
     FROM public.operational_learning learning
     JOIN public.operational_cycle cycle ON cycle.id_cycle = learning.id_cycle
     WHERE learning.id_account = $1 AND learning.id_customer = $2
     ORDER BY cycle.competence_month DESC`,
    [idAccount, idCustomer]
  );
  return result.rows;
}

async function get({ idAccount, idCustomer, idLearning }) {
  const result = await pool.query(
    `SELECT learning.*, cycle.competence_month
     FROM public.operational_learning learning
     JOIN public.operational_cycle cycle ON cycle.id_cycle = learning.id_cycle
     WHERE learning.id_learning = $1 AND learning.id_account = $2 AND learning.id_customer = $3`,
    [idLearning, idAccount, idCustomer]
  );
  return result.rows[0] || null;
}

module.exports = { claimNext, complete, get, list, renewLease, retry };
