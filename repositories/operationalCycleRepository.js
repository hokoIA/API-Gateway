const { pool } = require('../config/db');

async function withTransaction(run) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function startFirstCycle({ idAccount, idCustomer, idUser }) {
  return withTransaction(async (client) => {
    const customer = await client.query(
      `SELECT c.id_customer
       FROM public.customer c
       JOIN public."user" owner ON owner.id_user = c.id_user
       WHERE c.id_customer = $1 AND owner.id_account = $2 AND c.status = 'active'
       FOR UPDATE`,
      [idCustomer, idAccount]
    );
    if (!customer.rows[0]) return { unavailable: true, created: false, cycle: null };
    const existing = await client.query(
      `SELECT * FROM public.operational_cycle
       WHERE id_account = $1 AND id_customer = $2 AND status = 'active'
       LIMIT 1`,
      [idAccount, idCustomer]
    );
    if (existing.rows[0]) return { created: false, cycle: existing.rows[0] };

    const inserted = await client.query(
      `INSERT INTO public.operational_cycle (
         id_account, id_customer, competence_month, started_by_user_id
       ) VALUES (
         $1, $2, date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')::date, $3
       )
       ON CONFLICT (id_account, id_customer, competence_month) DO UPDATE
         SET updated_at = now()
       RETURNING *`,
      [idAccount, idCustomer, idUser]
    );
    return { created: true, cycle: inserted.rows[0] };
  });
}

async function getCurrentCycle({ idAccount, idCustomer }) {
  const result = await pool.query(
    `SELECT cycle.*,
            (SELECT max(e.operational_date) FROM public.operational_execution e
             WHERE e.id_cycle = cycle.id_cycle AND e.status = 'completed') AS last_completed_operational_date,
            (SELECT count(*)::integer FROM public.operational_decision d
             WHERE d.id_cycle = cycle.id_cycle AND d.status = 'pending') AS pending_decisions
     FROM public.operational_cycle cycle
     WHERE cycle.id_account = $1 AND cycle.id_customer = $2 AND cycle.status = 'active'
     LIMIT 1`,
    [idAccount, idCustomer]
  );
  return result.rows[0] || null;
}

async function listCycles({ idAccount, idCustomer, limit, offset }) {
  const result = await pool.query(
    `SELECT cycle.*,
            (SELECT count(*)::integer FROM public.operational_execution e
             WHERE e.id_cycle = cycle.id_cycle) AS execution_count,
            (SELECT count(*)::integer FROM public.operational_decision d
             WHERE d.id_cycle = cycle.id_cycle AND d.status = 'pending') AS pending_decisions
     FROM public.operational_cycle cycle
     WHERE cycle.id_account = $1 AND cycle.id_customer = $2
     ORDER BY cycle.competence_month DESC
     LIMIT $3 OFFSET $4`,
    [idAccount, idCustomer, limit, offset]
  );
  return result.rows;
}

async function getCycle({ idAccount, idCustomer, idCycle }) {
  const cycleResult = await pool.query(
    `SELECT * FROM public.operational_cycle
     WHERE id_account = $1 AND id_customer = $2 AND id_cycle = $3`,
    [idAccount, idCustomer, idCycle]
  );
  if (!cycleResult.rows[0]) return null;
  const [executions, decisions] = await Promise.all([
    pool.query(
      `SELECT e.*,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'id_output', o.id_output, 'stage', o.stage, 'status', o.status,
                  'content', o.content, 'evidence', o.evidence, 'error_code', o.error_code,
                  'started_at', o.started_at, 'completed_at', o.completed_at
                ) ORDER BY CASE o.stage WHEN 'observe' THEN 1 WHEN 'interpret' THEN 2 ELSE 3 END)
                FROM public.operational_stage_output o WHERE o.id_execution = e.id_execution
              ), '[]'::jsonb) AS outputs
       FROM public.operational_execution e
       WHERE e.id_cycle = $1
       ORDER BY e.operational_date DESC`,
      [idCycle]
    ),
    pool.query(
      `SELECT id_decision, id_execution, title, decision_text, rationale,
              expected_impact, risks, confidence, status, created_at, decided_at
       FROM public.operational_decision
       WHERE id_cycle = $1
       ORDER BY created_at DESC`,
      [idCycle]
    )
  ]);
  return { ...cycleResult.rows[0], executions: executions.rows, decisions: decisions.rows };
}

async function retryFailedExecution({ idAccount, idCustomer, idExecution }) {
  const result = await pool.query(
    `UPDATE public.operational_execution
     SET status = 'queued', error_code = NULL, next_attempt_at = now(),
         lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id_execution = $1 AND id_account = $2 AND id_customer = $3 AND status = 'failed'
     RETURNING *`,
    [idExecution, idAccount, idCustomer]
  );
  return result.rows[0] || null;
}

async function listCurrentDecisions({ idAccount, idCustomer }) {
  const result = await pool.query(
    `SELECT d.id_decision, d.id_execution, d.title, d.decision_text, d.rationale,
            d.expected_impact, d.risks, d.confidence, d.status, d.created_at, d.decided_at,
            c.id_cycle, c.competence_month, e.operational_date
     FROM public.operational_decision d
     JOIN public.operational_cycle c ON c.id_cycle = d.id_cycle
     JOIN public.operational_execution e ON e.id_execution = d.id_execution
     WHERE d.id_account = $1 AND d.id_customer = $2 AND c.status = 'active'
       AND d.status IN ('pending', 'accepted')
     ORDER BY CASE d.status WHEN 'pending' THEN 0 ELSE 1 END, d.created_at DESC`,
    [idAccount, idCustomer]
  );
  return result.rows;
}

async function acceptDecision({ idAccount, idCustomer, idDecision, idUser }) {
  const result = await pool.query(
    `UPDATE public.operational_decision d
     SET status = 'accepted', decided_by_user_id = $4, decided_at = now(), updated_at = now()
     FROM public.operational_cycle c
     WHERE d.id_cycle = c.id_cycle AND d.id_decision = $1
       AND d.id_account = $2 AND d.id_customer = $3
       AND d.status = 'pending' AND c.status = 'active'
     RETURNING d.id_decision, d.id_execution, d.title, d.decision_text, d.rationale,
               d.expected_impact, d.risks, d.confidence, d.status, d.created_at, d.decided_at`,
    [idDecision, idAccount, idCustomer, idUser]
  );
  return result.rows[0] || null;
}

async function discardDecision({ idAccount, idCustomer, idDecision }) {
  const result = await pool.query(
    `DELETE FROM public.operational_decision d
     USING public.operational_cycle c
     WHERE d.id_cycle = c.id_cycle AND d.id_decision = $1
       AND d.id_account = $2 AND d.id_customer = $3
       AND d.status = 'pending' AND c.status = 'active'
     RETURNING d.id_decision`,
    [idDecision, idAccount, idCustomer]
  );
  return result.rows[0] || null;
}

async function dispatchDaily({ operationalDate, currentCompetence }) {
  return withTransaction(async (client) => {
    const customers = await client.query(
      `SELECT DISTINCT oc.id_account, oc.id_customer
       FROM public.operational_cycle oc
       JOIN public.customer c ON c.id_customer = oc.id_customer AND c.status = 'active'
       JOIN public."user" owner ON owner.id_user = c.id_user AND owner.id_account = oc.id_account
       JOIN public.accounts account ON account.id_account = oc.id_account AND account.status = 'active'`
    );
    const dispatched = [];
    for (const customer of customers.rows) {
      const { id_account: idAccount, id_customer: idCustomer } = customer;
      await client.query(
        `UPDATE public.operational_cycle
         SET status = 'closing', closing_started_at = COALESCE(closing_started_at, now()), updated_at = now()
         WHERE id_account = $1 AND id_customer = $2 AND status = 'active'
           AND competence_month < $3::date`,
        [idAccount, idCustomer, currentCompetence]
      );
      await client.query(
        `INSERT INTO public.operational_cycle (id_account, id_customer, competence_month)
         VALUES ($1, $2, $3::date)
         ON CONFLICT (id_account, id_customer, competence_month) DO NOTHING`,
        [idAccount, idCustomer, currentCompetence]
      );
      const targetCycle = await client.query(
        `SELECT id_cycle FROM public.operational_cycle
         WHERE id_account = $1 AND id_customer = $2
           AND competence_month = date_trunc('month', $3::date)::date
         FOR UPDATE`,
        [idAccount, idCustomer, operationalDate]
      );
      if (!targetCycle.rows[0]) continue;
      const execution = await client.query(
        `INSERT INTO public.operational_execution (
           id_cycle, id_account, id_customer, operational_date, trigger_reason
         ) VALUES ($1, $2, $3, $4::date, 'scheduled')
         ON CONFLICT (id_cycle, operational_date) DO NOTHING
         RETURNING *`,
        [targetCycle.rows[0].id_cycle, idAccount, idCustomer, operationalDate]
      );
      if (!execution.rows[0]) continue;
      await client.query(
        `INSERT INTO public.operational_stage_output (id_execution, stage)
         SELECT $1, stage FROM unnest(ARRAY['observe','interpret','decide']) AS stage`,
        [execution.rows[0].id_execution]
      );
      dispatched.push(execution.rows[0]);
    }
    return { eligible: customers.rowCount, created: dispatched.length, executions: dispatched };
  });
}

module.exports = {
  acceptDecision,
  discardDecision,
  dispatchDaily,
  getCurrentCycle,
  getCycle,
  listCycles,
  listCurrentDecisions,
  retryFailedExecution,
  startFirstCycle
};
