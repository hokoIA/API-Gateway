const { pool } = require('../config/db');

async function main() {
  const tables = await pool.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name LIKE 'operational_%'
     ORDER BY table_name`
  );
  const permissions = await pool.query(
    `SELECT code FROM public.permissions
     WHERE code IN ('operational:read', 'operational:manage')
     ORDER BY code`
  );
  const counts = await pool.query(
    `SELECT
       (SELECT count(*)::integer FROM public.customer) AS customers,
       (SELECT count(*)::integer FROM public.operational_cycle) AS cycles,
       (SELECT count(*)::integer FROM public.operational_execution) AS executions`
  );
  console.log(JSON.stringify({
    tables: tables.rows.map((row) => row.table_name),
    permissions: permissions.rows.map((row) => row.code),
    counts: counts.rows[0]
  }, null, 2));
}

main()
  .catch((error) => {
    console.error(`Falha ao verificar migration operacional: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
