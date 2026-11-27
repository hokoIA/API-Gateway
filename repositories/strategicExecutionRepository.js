const { pool } = require('../config/db');

async function createExecution({ idAccount, idCustomer, idUser, triggerReason, triggerKey }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO public.strategic_execution (
         id_account, id_customer, trigger_reason, trigger_key, requested_by_user_id
       ) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id_account, id_customer, trigger_reason, trigger_key)
       DO NOTHING
       RETURNING *`,
      [idAccount, idCustomer, triggerReason, triggerKey, idUser || null]
    );
    let execution = inserted.rows[0];
    const created = Boolean(execution);
    if (!execution) {
      const existing = await client.query(
        `SELECT * FROM public.strategic_execution
         WHERE id_account = $1 AND id_customer = $2
           AND trigger_reason = $3 AND trigger_key = $4`,
        [idAccount, idCustomer, triggerReason, triggerKey]
      );
      execution = existing.rows[0];
    } else {
      await client.query(
        `INSERT INTO public.strategic_stage_output (id_execution, stage)
         SELECT $1, stage
         FROM unnest(ARRAY['observe', 'interpret', 'decide']::text[]) AS stage`,
        [execution.id_execution]
      );
    }
    await client.query('COMMIT');
    return { execution, created };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function claimNextExecution(
  { leaseMinutes = 10, maxAttempts = 5 } = {},
  query = pool.query.bind(pool)
) {
  const safeLease = Math.max(1, Math.min(60, Number(leaseMinutes) || 10));
  const safeAttempts = Math.max(1, Math.min(20, Number(maxAttempts) || 5));
  const result = await query(
    `WITH candidate AS (
       SELECT id_execution
       FROM public.strategic_execution
       WHERE attempt_count < $2
         AND next_attempt_at <= now()
         AND (
           status = 'queued'
           OR (status = 'running' AND lease_expires_at < now())
         )
       ORDER BY next_attempt_at, requested_at
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     UPDATE public.strategic_execution execution
     SET status = 'running',
         attempt_count = execution.attempt_count + 1,
         lease_token = gen_random_uuid(),
         lease_expires_at = now() + ($1::text || ' minutes')::interval,
         started_at = COALESCE(execution.started_at, now()),
         last_dispatched_at = now(),
         updated_at = now(),
         error_code = NULL
     FROM candidate
     WHERE execution.id_execution = candidate.id_execution
     RETURNING execution.*`,
    [safeLease, safeAttempts]
  );
  return result.rows[0] || null;
}

async function renewExecutionLease(
  { idExecution, leaseToken, leaseMinutes = 10 },
  query = pool.query.bind(pool)
) {
  const safeLease = Math.max(1, Math.min(60, Number(leaseMinutes) || 10));
  const result = await query(
    `UPDATE public.strategic_execution
     SET lease_expires_at = now() + ($3::text || ' minutes')::interval,
         updated_at = now()
     WHERE id_execution = $1 AND lease_token = $2 AND status = 'running'
       AND lease_expires_at >= now()
     RETURNING id_execution`,
    [idExecution, leaseToken, safeLease]
  );
  return result.rowCount === 1;
}

async function getExecutionProcessingState(
  { idExecution, leaseToken },
  query = pool.query.bind(pool)
) {
  const result = await query(
    `SELECT e.id_execution, e.id_account, e.id_customer, e.status,
            e.attempt_count, e.lease_token, e.lease_expires_at,
            COALESCE(jsonb_agg(jsonb_build_object(
              'stage', o.stage,
              'status', o.status,
              'content', o.content,
              'evidence', o.evidence,
              'error_code', o.error_code
            ) ORDER BY CASE o.stage WHEN 'observe' THEN 1 WHEN 'interpret' THEN 2 ELSE 3 END), '[]'::jsonb) AS outputs
     FROM public.strategic_execution e
     LEFT JOIN public.strategic_stage_output o ON o.id_execution = e.id_execution
     WHERE e.id_execution = $1 AND e.lease_token = $2
       AND e.status = 'running' AND e.lease_expires_at >= now()
     GROUP BY e.id_execution`,
    [idExecution, leaseToken]
  );
  return result.rows[0] || null;
}

async function markStageRunning(
  { idExecution, leaseToken, stage },
  query = pool.query.bind(pool)
) {
  const result = await query(
    `UPDATE public.strategic_stage_output output
     SET status = 'running', started_at = COALESCE(output.started_at, now()),
         error_code = NULL, updated_at = now()
     FROM public.strategic_execution execution
     WHERE output.id_execution = execution.id_execution
       AND output.id_execution = $1 AND execution.lease_token = $2
       AND execution.status = 'running' AND execution.lease_expires_at >= now()
       AND output.stage = $3 AND output.status IN ('queued', 'running')
     RETURNING output.id_output`,
    [idExecution, leaseToken, stage]
  );
  return result.rowCount === 1;
}

async function completeStage(
  { idExecution, leaseToken, stage, content, evidence = [] },
  query = pool.query.bind(pool)
) {
  const result = await query(
    `UPDATE public.strategic_stage_output output
     SET status = 'completed', content = $4::jsonb, evidence = $5::jsonb,
         error_code = NULL, started_at = COALESCE(output.started_at, now()),
         completed_at = now(), updated_at = now()
     FROM public.strategic_execution execution
     WHERE output.id_execution = execution.id_execution
       AND output.id_execution = $1 AND execution.lease_token = $2
       AND execution.status = 'running' AND execution.lease_expires_at >= now()
       AND output.stage = $3 AND output.status IN ('queued', 'running')
     RETURNING output.id_output`,
    [idExecution, leaseToken, stage, JSON.stringify(content), JSON.stringify(evidence)]
  );
  return result.rowCount === 1;
}

async function completeDecisionStage(
  { idExecution, leaseToken, content, evidence = [], decisions = [] }
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const execution = await client.query(
      `SELECT id_account, id_customer
       FROM public.strategic_execution
       WHERE id_execution = $1 AND lease_token = $2 AND status = 'running'
         AND lease_expires_at >= now()
       FOR UPDATE`,
      [idExecution, leaseToken]
    );
    if (!execution.rows.length) {
      await client.query('ROLLBACK');
      return false;
    }
    const output = await client.query(
      `UPDATE public.strategic_stage_output
       SET status = 'completed', content = $2::jsonb, evidence = $3::jsonb,
           error_code = NULL, started_at = COALESCE(started_at, now()),
           completed_at = now(), updated_at = now()
       WHERE id_execution = $1 AND stage = 'decide' AND status IN ('queued', 'running')
       RETURNING id_output`,
      [idExecution, JSON.stringify(content), JSON.stringify(evidence)]
    );
    if (!output.rows.length) {
      await client.query('ROLLBACK');
      return false;
    }
    for (const decision of decisions) {
      await client.query(
        `INSERT INTO public.strategic_decision (
           id_account, id_customer, id_execution, id_output, source_decision_key,
           title, original_text, original_payload, evidence
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)
         ON CONFLICT (id_execution, source_decision_key) DO NOTHING`,
        [
          execution.rows[0].id_account,
          execution.rows[0].id_customer,
          idExecution,
          output.rows[0].id_output,
          decision.id_decisao,
          decision.titulo,
          decision.decisao,
          JSON.stringify(decision),
          JSON.stringify(decision.evidencias || [])
        ]
      );
    }
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function completeExecution(
  { idExecution, leaseToken, orchestratorExecutionId = null },
  query = pool.query.bind(pool)
) {
  const result = await query(
    `UPDATE public.strategic_execution execution
     SET status = 'completed', completed_at = now(), updated_at = now(),
         lease_token = NULL, lease_expires_at = NULL,
         orchestrator_execution_id = COALESCE($3, orchestrator_execution_id)
     WHERE execution.id_execution = $1 AND execution.lease_token = $2
       AND execution.status = 'running' AND execution.lease_expires_at >= now()
       AND NOT EXISTS (
         SELECT 1 FROM public.strategic_stage_output output
         WHERE output.id_execution = execution.id_execution AND output.status <> 'completed'
       )
     RETURNING execution.id_execution`,
    [idExecution, leaseToken, orchestratorExecutionId]
  );
  return result.rowCount === 1;
}

async function retryExecution(
  { idExecution, leaseToken, errorCode, delaySeconds = 60 },
  query = pool.query.bind(pool)
) {
  const safeDelay = Math.max(5, Math.min(3600, Number(delaySeconds) || 60));
  const result = await query(
    `UPDATE public.strategic_execution
     SET status = 'queued', error_code = $3,
         next_attempt_at = now() + ($4::text || ' seconds')::interval,
         lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id_execution = $1 AND lease_token = $2 AND status = 'running'
     RETURNING id_execution`,
    [idExecution, leaseToken, String(errorCode || 'processing_failed').slice(0, 120), safeDelay]
  );
  return result.rowCount === 1;
}

async function failExhaustedExecutions(maxAttempts = 5, query = pool.query.bind(pool)) {
  const safeAttempts = Math.max(1, Math.min(20, Number(maxAttempts) || 5));
  const result = await query(
    `UPDATE public.strategic_execution
     SET status = 'failed', error_code = COALESCE(error_code, 'attempts_exhausted'),
         completed_at = now(), lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE status IN ('queued', 'running') AND attempt_count >= $1
       AND (status = 'queued' OR lease_expires_at < now())
     RETURNING id_execution`,
    [safeAttempts]
  );
  return result.rowCount;
}

async function listExecutions({ idAccount, idCustomer, limit, offset }) {
  const result = await pool.query(
    `SELECT id_execution, id_customer, trigger_reason, status, requested_at,
            started_at, completed_at, error_code
     FROM public.strategic_execution
     WHERE id_account = $1 AND id_customer = $2
     ORDER BY requested_at DESC, id_execution DESC
     LIMIT $3 OFFSET $4`,
    [idAccount, idCustomer, limit, offset]
  );
  return result.rows;
}

async function getActiveExecution({ idAccount, idCustomer }) {
  const result = await pool.query(
    `SELECT id_execution, id_customer, trigger_reason, status, requested_at,
            started_at, completed_at, error_code
     FROM public.strategic_execution
     WHERE id_account = $1 AND id_customer = $2
       AND status IN ('queued', 'running')
     ORDER BY requested_at DESC, id_execution DESC
     LIMIT 1`,
    [idAccount, idCustomer]
  );
  return result.rows[0] || null;
}

async function getExecution({ idAccount, idCustomer, idExecution }) {
  const execution = await pool.query(
    `SELECT id_execution, id_customer, trigger_reason, status, requested_at,
            started_at, completed_at, error_code
     FROM public.strategic_execution
     WHERE id_account = $1 AND id_customer = $2 AND id_execution = $3`,
    [idAccount, idCustomer, idExecution]
  );
  if (!execution.rows.length) return null;

  const outputs = await pool.query(
    `SELECT o.id_output, o.stage, o.status, o.content, o.evidence,
            o.error_code, o.started_at, o.completed_at
     FROM public.strategic_stage_output o
     JOIN public.strategic_execution e ON e.id_execution = o.id_execution
     WHERE e.id_account = $1 AND e.id_customer = $2 AND e.id_execution = $3
     ORDER BY CASE o.stage WHEN 'observe' THEN 1 WHEN 'interpret' THEN 2 ELSE 3 END`,
    [idAccount, idCustomer, idExecution]
  );
  const decisions = await pool.query(
    `SELECT id_decision, source_decision_key, title, original_text, original_payload,
            evidence, status, adopted_title, adopted_text, version,
            deliberated_by_user_id, deliberated_at, created_at, updated_at
     FROM public.strategic_decision
     WHERE id_account = $1 AND id_customer = $2 AND id_execution = $3
     ORDER BY created_at, id_decision`,
    [idAccount, idCustomer, idExecution]
  );
  return { ...execution.rows[0], outputs: outputs.rows, decisions: decisions.rows };
}

module.exports = {
  createExecution,
  claimNextExecution,
  renewExecutionLease,
  getExecutionProcessingState,
  markStageRunning,
  completeStage,
  completeDecisionStage,
  completeExecution,
  retryExecution,
  failExhaustedExecutions,
  getActiveExecution,
  listExecutions,
  getExecution
};
