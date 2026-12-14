const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config();

const root = path.resolve(__dirname, '..');
const childEnv = {
  ...process.env,
  PGHOST: process.env.DB_HOST,
  PGPORT: process.env.DB_PORT || '5432',
  PGUSER: process.env.DB_USER,
  PGPASSWORD: process.env.DB_PASSWORD,
  PGDATABASE: process.env.DB_NAME
};

const result = spawnSync('docker', [
  'run', '--rm',
  '-e', 'PGHOST', '-e', 'PGPORT', '-e', 'PGUSER', '-e', 'PGPASSWORD', '-e', 'PGDATABASE',
  '-v', `${root}:/work`,
  'postgres:16-alpine',
  'pg_dump', '--schema-only', '--no-owner', '--no-privileges', '--file=/work/schema.sql'
], { env: childEnv, stdio: 'inherit' });

if (result.error) throw result.error;
if (result.status !== 0) process.exitCode = result.status || 1;
