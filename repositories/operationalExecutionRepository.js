const { pool } = require('../config/db');

async function claimNextExecution({ leaseMinutes = 15, maxAttempts = 5 } = {}) {
  const result = await pool.query(
    `WITH candidate AS (
       SELECT id_execution FROM public.operational_execution
       WHERE attempt_count < $2 AND next_attempt_at <= now()
         AND (status = 'queued' OR (status = 'running' AND lease_expires_at < now()))
       ORDER BY next_attempt_at, requested_at
       FOR UPDATE SKIP LOCKED LIMIT 1
     )
     UPDATE public.operational_execution execution
     SET status = 'running', attempt_count = execution.attempt_count + 1,
         lease_token = gen_random_uuid(),
         lease_expires_at = now() + ($1::text || ' minutes')::interval,
         started_at = COALESCE(execution.started_at, now()), updated_at = now(), error_code = NULL
     FROM candidate WHERE execution.id_execution = candidate.id_execution
     RETURNING execution.*`,
    [Math.max(1, Math.min(60, Number(leaseMinutes) || 15)), Math.max(1, Number(maxAttempts) || 5)]
  );
  return result.rows[0] || null;
}

async function getProcessingState({ idExecution, leaseToken }) {
  const result = await pool.query(
    `SELECT e.*, COALESCE(jsonb_agg(jsonb_build_object(
       'stage', o.stage, 'status', o.status, 'content', o.content, 'evidence', o.evidence
     ) ORDER BY CASE o.stage WHEN 'observe' THEN 1 WHEN 'interpret' THEN 2 ELSE 3 END), '[]'::jsonb) outputs
     FROM public.operational_execution e
     LEFT JOIN public.operational_stage_output o ON o.id_execution = e.id_execution
     WHERE e.id_execution = $1 AND e.lease_token = $2 AND e.status = 'running'
       AND e.lease_expires_at >= now()
     GROUP BY e.id_execution`,
    [idExecution, leaseToken]
  );
  return result.rows[0] || null;
}

async function renewLease({ idExecution, leaseToken, leaseMinutes = 15 }) {
  const result = await pool.query(
    `UPDATE public.operational_execution SET lease_expires_at = now() + ($3::text || ' minutes')::interval,
       updated_at = now() WHERE id_execution = $1 AND lease_token = $2 AND status = 'running'
       AND lease_expires_at >= now() RETURNING id_execution`,
    [idExecution, leaseToken, leaseMinutes]
  );
  return result.rowCount === 1;
}

async function markStageRunning({ idExecution, leaseToken, stage }) {
  const result = await pool.query(
    `UPDATE public.operational_stage_output output SET status = 'running',
       started_at = COALESCE(output.started_at, now()), error_code = NULL, updated_at = now()
     FROM public.operational_execution execution
     WHERE output.id_execution = execution.id_execution AND output.id_execution = $1
       AND execution.lease_token = $2 AND execution.status = 'running'
       AND execution.lease_expires_at >= now() AND output.stage = $3
       AND output.status IN ('queued', 'running') RETURNING output.id_output`,
    [idExecution, leaseToken, stage]
  );
  return result.rowCount === 1;
}

async function completeStage({ idExecution, leaseToken, stage, content, evidence = [] }) {
  const result = await pool.query(
    `UPDATE public.operational_stage_output output SET status = 'completed', content = $4::jsonb,
       evidence = $5::jsonb, error_code = NULL, started_at = COALESCE(output.started_at, now()),
       completed_at = now(), updated_at = now()
     FROM public.operational_execution execution
     WHERE output.id_execution = execution.id_execution AND output.id_execution = $1
       AND execution.lease_token = $2 AND execution.status = 'running'
       AND execution.lease_expires_at >= now() AND output.stage = $3
       AND output.status IN ('queued', 'running') RETURNING output.id_output`,
    [idExecution, leaseToken, stage, JSON.stringify(content), JSON.stringify(evidence)]
  );
  return result.rows[0] || null;
}

async function completeDecisionStage({ execution, content, evidence, decisions }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const output = await client.query(
      `UPDATE public.operational_stage_output SET status = 'completed', content = $3::jsonb,
       evidence = $4::jsonb, started_at = COALESCE(started_at, now()), completed_at = now(), updated_at = now()
       WHERE id_execution = $1 AND stage = 'decide' AND status IN ('queued', 'running')
       AND EXISTS (SELECT 1 FROM public.operational_execution e WHERE e.id_execution = $1
         AND e.lease_token = $2 AND e.status = 'running' AND e.lease_expires_at >= now())
       RETURNING id_output`,
      [execution.id_execution, execution.lease_token, JSON.stringify(content), JSON.stringify(evidence)]
    );
    if (!output.rows[0]) { await client.query('ROLLBACK'); return false; }
    for (const decision of decisions) {
      await client.query(
        `INSERT INTO public.operational_decision (
          id_account, id_customer, id_cycle, id_execution, id_output, source_decision_key,
          title, decision_text, rationale, expected_impact, risks, confidence, original_payload
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13::jsonb)
        ON CONFLICT (id_execution, source_decision_key) DO NOTHING`,
        [execution.id_account, execution.id_customer, execution.id_cycle, execution.id_execution,
          output.rows[0].id_output, decision.id_decisao, decision.titulo, decision.decisao,
          decision.justificativa, decision.impacto_esperado, JSON.stringify(decision.riscos || []),
          decision.confianca, JSON.stringify(decision)]
      );
    }
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function completeExecution({ idExecution, leaseToken }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE public.operational_execution e SET status = 'completed', completed_at = now(),
         lease_token = NULL, lease_expires_at = NULL, updated_at = now()
       WHERE e.id_execution = $1 AND e.lease_token = $2 AND e.status = 'running'
         AND NOT EXISTS (SELECT 1 FROM public.operational_stage_output o
           WHERE o.id_execution = e.id_execution AND o.status <> 'completed')
       RETURNING e.id_execution, e.id_cycle, e.operational_date`, [idExecution, leaseToken]
    );
    const completed = result.rows[0];
    if (!completed) { await client.query('ROLLBACK'); return false; }

    const closed = await client.query(
      `UPDATE public.operational_cycle cycle
       SET status = 'closed', closed_at = now(), updated_at = now()
       WHERE cycle.id_cycle = $1 AND cycle.status = 'closing'
         AND $2::date = (cycle.competence_month + interval '1 month - 1 day')::date
         AND NOT EXISTS (
           SELECT 1 FROM public.operational_execution pending
           WHERE pending.id_cycle = cycle.id_cycle AND pending.status IN ('queued', 'running', 'failed')
         )
       RETURNING cycle.id_cycle`,
      [completed.id_cycle, completed.operational_date]
    );
    if (closed.rows[0]) {
      await client.query(
        `UPDATE public.operational_decision SET status = 'expired', updated_at = now()
         WHERE id_cycle = $1 AND status IN ('pending', 'accepted')`,
        [completed.id_cycle]
      );
      await client.query(
        `INSERT INTO public.operational_learning (id_account, id_customer, id_cycle)
         SELECT id_account, id_customer, id_cycle FROM public.operational_cycle WHERE id_cycle = $1
         ON CONFLICT (id_cycle) DO NOTHING`,
        [completed.id_cycle]
      );
    }
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function retryExecution({ idExecution, leaseToken, errorCode, delaySeconds }) {
  const result = await pool.query(
    `UPDATE public.operational_execution SET status = 'queued', error_code = $3,
       next_attempt_at = now() + ($4::text || ' seconds')::interval,
       lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id_execution = $1 AND lease_token = $2 AND status = 'running' RETURNING id_execution`,
    [idExecution, leaseToken, String(errorCode).slice(0, 120), Math.max(5, Number(delaySeconds) || 30)]
  );
  return result.rowCount === 1;
}

async function failExhausted(maxAttempts = 5) {
  await pool.query(
    `UPDATE public.operational_execution SET status = 'failed',
       error_code = COALESCE(error_code, 'attempts_exhausted'), completed_at = now(),
       lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE status IN ('queued','running') AND attempt_count >= $1
       AND (status = 'queued' OR lease_expires_at < now())`, [maxAttempts]
  );
}

module.exports = { claimNextExecution, completeDecisionStage, completeExecution, completeStage,
  failExhausted, getProcessingState, markStageRunning, renewLease, retryExecution };

