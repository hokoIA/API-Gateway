const { pool } = require('../config/db');

async function main() {
  const result = await pool.query(`SELECT
    (SELECT count(*)::integer FROM public.customer WHERE status = 'active') AS active_customers,
    (SELECT count(*)::integer FROM public.operational_cycle WHERE status = 'active') AS active_cycles,
    (SELECT count(*)::integer FROM public.operational_cycle WHERE status = 'closing') AS closing_cycles,
    (SELECT count(*)::integer FROM public.operational_execution WHERE status IN ('queued','running')) AS pending_executions,
    (SELECT count(*)::integer FROM public.operational_execution WHERE status = 'failed') AS failed_executions,
    (SELECT count(*)::integer FROM public.operational_learning WHERE status IN ('queued','generating')) AS pending_learnings,
    (SELECT count(*)::integer FROM public.operational_learning WHERE status = 'failed') AS failed_learnings`);
  console.log(JSON.stringify(result.rows[0], null, 2));
}

main().catch((error) => {
  console.error(`Falha ao inspecionar runtime operacional: ${error.message}`);
  process.exitCode = 1;
}).finally(() => pool.end());
