const { pool } = require('../config/db');

async function main() {
  const [columns, indexes, count] = await Promise.all([
    pool.query(`SELECT column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'operational_learning'
      ORDER BY ordinal_position`),
    pool.query(`SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'operational_learning'
      ORDER BY indexname`),
    pool.query('SELECT count(*)::integer AS total FROM public.operational_learning')
  ]);
  console.log(JSON.stringify({
    columns: columns.rows,
    indexes: indexes.rows.map((row) => row.indexname),
    total: count.rows[0].total
  }, null, 2));
}

main()
  .catch((error) => {
    console.error(`Falha ao verificar migration de Aprendizagem: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
