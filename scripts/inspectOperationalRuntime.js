const { pool } = require('../config/db');

async function main() {
  const [result, executions, outputs, decisions] = await Promise.all([pool.query(`SELECT
    (SELECT count(*)::integer FROM public.customer WHERE status = 'active') AS active_customers,
    (SELECT count(*)::integer FROM public.operational_cycle WHERE status = 'active') AS active_cycles,
    (SELECT count(*)::integer FROM public.operational_cycle WHERE status = 'closing') AS closing_cycles,
    (SELECT count(*)::integer FROM public.operational_execution WHERE status IN ('queued','running')) AS pending_executions,
    (SELECT count(*)::integer FROM public.operational_execution WHERE status = 'failed') AS failed_executions,
    (SELECT count(*)::integer FROM public.operational_learning WHERE status IN ('queued','generating')) AS pending_learnings,
    (SELECT count(*)::integer FROM public.operational_learning WHERE status = 'failed') AS failed_learnings`),
  pool.query(`SELECT id_execution, id_cycle, operational_date, status, error_code,
      attempt_count, requested_at, started_at, completed_at
    FROM public.operational_execution ORDER BY requested_at DESC LIMIT 10`),
  pool.query(`SELECT id_execution, stage, status, error_code, started_at, completed_at,
      content IS NOT NULL AS has_content, jsonb_array_length(evidence) AS evidence_count,
      CASE stage
        WHEN 'observe' THEN COALESCE((content ->> 'total_fontes')::integer, 0)
        WHEN 'interpret' THEN COALESCE(jsonb_array_length(content -> 'interpretacoes'), 0)
        WHEN 'decide' THEN COALESCE((content ->> 'total_decisoes')::integer, jsonb_array_length(content -> 'decisoes'), 0)
      END AS item_count,
      CASE WHEN stage = 'observe' THEN content -> 'contexto' -> 'source_availability' ELSE NULL END AS source_availability
    FROM public.operational_stage_output ORDER BY updated_at DESC LIMIT 30`),
  pool.query(`SELECT count(*)::integer AS total,
      count(*) FILTER (WHERE status = 'pending')::integer AS pending
    FROM public.operational_decision`)]);
  console.log(JSON.stringify({ ...result.rows[0], decisions: decisions.rows[0], executions: executions.rows, outputs: outputs.rows }, null, 2));
}

main().catch((error) => {
  console.error(`Falha ao inspecionar runtime operacional: ${error.message}`);
  process.exitCode = 1;
}).finally(() => pool.end());
