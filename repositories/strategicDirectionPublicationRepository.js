const { pool } = require('../config/db');

async function recoverExpiredClaims(maxAttempts = 5, query = pool.query.bind(pool)) {
  await query(
    `UPDATE public.strategic_direction_publication
     SET status = 'failed', error_code = 'strategic_direction_lease_expired',
         next_attempt_at = CASE
           WHEN attempt_count < $1 THEN now()
           ELSE now() + interval '24 hours'
         END,
         lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE status = 'publishing' AND lease_expires_at < now()`,
    [maxAttempts]
  );
}

async function supersedeObsoleteQueued(query = pool.query.bind(pool)) {
  await query(
    `UPDATE public.strategic_direction_publication publication
     SET status = 'superseded', error_code = NULL,
         lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     FROM public.strategic_goal goal
     WHERE goal.id_strategic_goal = publication.id_strategic_goal
       AND publication.status IN ('queued', 'failed', 'publishing')
       AND (goal.status <> 'active' OR goal.ends_on < CURRENT_DATE)`
  );
}

async function claimNextPublication({ leaseMinutes = 10, maxAttempts = 5 } = {}) {
  const safeLease = Math.min(60, Math.max(1, Number(leaseMinutes) || 10));
  await recoverExpiredClaims(maxAttempts);
  await supersedeObsoleteQueued();
  const result = await pool.query(
    `WITH candidate AS (
       SELECT publication.id_publication
       FROM public.strategic_direction_publication publication
       JOIN public.strategic_goal goal
         ON goal.id_strategic_goal = publication.id_strategic_goal
       WHERE publication.status IN ('queued', 'failed')
         AND publication.next_attempt_at <= now()
         AND publication.attempt_count < $1
         AND goal.status = 'active'
         AND CURRENT_DATE BETWEEN goal.starts_on AND goal.ends_on
         AND publication.document_version = (
           SELECT max(latest.document_version)
           FROM public.strategic_direction_publication latest
           WHERE latest.id_strategic_goal = publication.id_strategic_goal
         )
       ORDER BY publication.next_attempt_at, publication.created_at
       FOR UPDATE OF publication SKIP LOCKED
       LIMIT 1
     )
     UPDATE public.strategic_direction_publication publication
     SET status = 'publishing', attempt_count = publication.attempt_count + 1,
         last_attempt_at = now(), lease_token = gen_random_uuid(),
         lease_expires_at = now() + make_interval(mins => $2),
         error_code = NULL, updated_at = now()
     FROM candidate
     WHERE publication.id_publication = candidate.id_publication
     RETURNING publication.id_publication, publication.id_account,
       publication.id_customer, publication.id_decision,
       publication.id_strategic_goal, publication.document_version,
       publication.attempt_count, publication.lease_token,
       publication.lease_expires_at`,
    [maxAttempts, safeLease]
  );
  if (!result.rows[0]) return null;
  const publication = result.rows[0];
  const payload = await pool.query(
    `SELECT goal.title, goal.description, goal.starts_on, goal.ends_on,
            decision.id_execution, decision.source_decision_key
     FROM public.strategic_goal goal
     JOIN public.strategic_decision decision
       ON decision.id_decision = goal.id_decision
     WHERE goal.id_account = $1 AND goal.id_customer = $2
       AND goal.id_strategic_goal = $3 AND goal.id_decision = $4
       AND goal.status = 'active'
       AND CURRENT_DATE BETWEEN goal.starts_on AND goal.ends_on`,
    [publication.id_account, publication.id_customer,
      publication.id_strategic_goal, publication.id_decision]
  );
  if (!payload.rows[0]) {
    await retryPublication({
      idPublication: publication.id_publication,
      leaseToken: publication.lease_token,
      errorCode: 'strategic_direction_goal_not_current',
      delaySeconds: 86400
    });
    return null;
  }
  return { ...publication, ...payload.rows[0] };
}

async function renewPublicationLease({ idPublication, leaseToken, leaseMinutes = 10 }) {
  const safeLease = Math.min(60, Math.max(1, Number(leaseMinutes) || 10));
  const result = await pool.query(
    `UPDATE public.strategic_direction_publication
     SET lease_expires_at = now() + make_interval(mins => $3), updated_at = now()
     WHERE id_publication = $1 AND lease_token = $2
       AND status = 'publishing' AND lease_expires_at >= now()
     RETURNING id_publication`,
    [idPublication, leaseToken, safeLease]
  );
  return result.rowCount === 1;
}

async function completePublication({ idPublication, leaseToken, documentId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const completed = await client.query(
      `UPDATE public.strategic_direction_publication
       SET status = 'published', document_id = $3, error_code = NULL,
           published_at = now(), lease_token = NULL, lease_expires_at = NULL,
           updated_at = now()
       WHERE id_publication = $1 AND lease_token = $2
         AND status = 'publishing' AND lease_expires_at >= now()
       RETURNING id_strategic_goal, document_version`,
      [idPublication, leaseToken, documentId]
    );
    if (!completed.rows[0]) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(
      `UPDATE public.strategic_direction_publication
       SET status = 'superseded', updated_at = now()
       WHERE id_strategic_goal = $1 AND id_publication <> $2
         AND status = 'published' AND document_version < $3`,
      [completed.rows[0].id_strategic_goal, idPublication,
        completed.rows[0].document_version]
    );
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function retryPublication({ idPublication, leaseToken, errorCode, delaySeconds }) {
  const safeDelay = Math.min(86400, Math.max(30, Number(delaySeconds) || 30));
  const result = await pool.query(
    `UPDATE public.strategic_direction_publication
     SET status = 'failed', error_code = $3,
         next_attempt_at = now() + make_interval(secs => $4),
         lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id_publication = $1 AND lease_token = $2 AND status = 'publishing'
     RETURNING id_publication`,
    [idPublication, leaseToken,
      String(errorCode || 'strategic_direction_publication_failed').slice(0, 255),
      safeDelay]
  );
  return result.rowCount === 1;
}

module.exports = {
  claimNextPublication,
  completePublication,
  recoverExpiredClaims,
  renewPublicationLease,
  retryPublication,
  supersedeObsoleteQueued
};
