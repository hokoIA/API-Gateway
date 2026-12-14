const { pool } = require('../config/db');

async function listStrategicAttention({ idAccount, limit = 20 }) {
  const result = await pool.query(
    `WITH attention AS (
       SELECT
         'strategic_decision_pending'::text AS type,
         'high'::text AS priority,
         1::int AS priority_order,
         c.id_customer,
         c.name AS customer_name,
         e.id_execution,
         d.id_decision,
         d.title,
         NULL::text AS execution_status,
         d.created_at AS occurred_at
       FROM public.strategic_decision d
       JOIN public.strategic_execution e
         ON e.id_execution = d.id_execution
        AND e.id_account = d.id_account
        AND e.id_customer = d.id_customer
       JOIN public.customer c ON c.id_customer = d.id_customer
       JOIN public."user" owner
         ON owner.id_user = c.id_user
        AND owner.id_account = d.id_account
       WHERE d.id_account = $1
         AND d.status = 'pending'
         AND c.status = 'active'

       UNION ALL

       SELECT
         'operational_decision_pending'::text AS type,
         'high'::text AS priority,
         1::int AS priority_order,
         c.id_customer,
         c.name AS customer_name,
         e.id_execution,
         d.id_decision,
         d.title,
         NULL::text AS execution_status,
         d.created_at AS occurred_at
       FROM public.operational_decision d
       JOIN public.operational_cycle cycle
         ON cycle.id_cycle = d.id_cycle
        AND cycle.id_account = d.id_account
        AND cycle.id_customer = d.id_customer
       JOIN public.operational_execution e
         ON e.id_execution = d.id_execution
       JOIN public.customer c ON c.id_customer = d.id_customer
       JOIN public."user" owner
         ON owner.id_user = c.id_user
        AND owner.id_account = d.id_account
       WHERE d.id_account = $1
         AND d.status = 'pending'
         AND cycle.status = 'active'
         AND c.status = 'active'

       UNION ALL

       SELECT
         'strategic_execution_failed'::text AS type,
         'medium'::text AS priority,
         2::int AS priority_order,
         c.id_customer,
         c.name AS customer_name,
         e.id_execution,
         NULL::uuid AS id_decision,
         NULL::text AS title,
         e.status AS execution_status,
         COALESCE(e.completed_at, e.updated_at, e.requested_at) AS occurred_at
       FROM public.strategic_execution e
       JOIN public.customer c ON c.id_customer = e.id_customer
       JOIN public."user" owner
         ON owner.id_user = c.id_user
        AND owner.id_account = e.id_account
       WHERE e.id_account = $1
         AND e.status = 'failed'
         AND c.status = 'active'
         AND NOT EXISTS (
           SELECT 1
           FROM public.strategic_execution newer
           WHERE newer.id_account = e.id_account
             AND newer.id_customer = e.id_customer
             AND (
               newer.requested_at > e.requested_at
               OR (
                 newer.requested_at = e.requested_at
                 AND newer.id_execution::text > e.id_execution::text
               )
             )
         )

       UNION ALL

       SELECT
         'strategic_execution_in_progress'::text AS type,
         'info'::text AS priority,
         3::int AS priority_order,
         c.id_customer,
         c.name AS customer_name,
         e.id_execution,
         NULL::uuid AS id_decision,
         NULL::text AS title,
         e.status AS execution_status,
         e.requested_at AS occurred_at
       FROM public.strategic_execution e
       JOIN public.customer c ON c.id_customer = e.id_customer
       JOIN public."user" owner
         ON owner.id_user = c.id_user
        AND owner.id_account = e.id_account
       WHERE e.id_account = $1
         AND e.status IN ('queued', 'running')
         AND c.status = 'active'
     )
     SELECT type, priority, id_customer, customer_name, id_execution,
            id_decision, title, execution_status, occurred_at
     FROM attention
     ORDER BY priority_order, occurred_at DESC, id_execution DESC
     LIMIT $2`,
    [Number(idAccount), Number(limit)]
  );
  return result.rows;
}

module.exports = { listStrategicAttention };
