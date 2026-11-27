const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

async function main() {
  const fileName = path.basename(String(process.argv[2] || ''));
  if (!/^migration_[a-z0-9_]+\.sql$/i.test(fileName)) {
    throw new Error('Informe um arquivo migration_*.sql válido.');
  }
  const filePath = path.join(__dirname, fileName);
  const sql = fs.readFileSync(filePath, 'utf8');
  await pool.query(sql);
  console.log(`Migration aplicada: ${fileName}`);
}

main()
  .catch((error) => {
    console.error(`Falha ao aplicar migration: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
