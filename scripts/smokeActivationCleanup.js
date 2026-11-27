require('dotenv').config();

const { spawnSync } = require('child_process');
const { pool } = require('../config/db');
const {
  createActivatingCustomer,
  deleteCustomer
} = require('../repositories/customerRepository');
const { deleteActivatingCustomer } = require('../services/activationCleanupService');

const ANALYZE_DIR = 'D:\\hoko\\Hoko-Analize';
const ANALYZE_PYTHON = 'D:\\hoko\\Hoko-Analize\\.venv\\Scripts\\python.exe';
const VECTOR_ID = 'smoke-activation-cleanup-vector';

function runPineconeScript(code, namespace) {
  const result = spawnSync(ANALYZE_PYTHON, ['-c', code, namespace, VECTOR_ID], {
    cwd: ANALYZE_DIR,
    encoding: 'utf8',
    timeout: 60000
  });
  if (result.status !== 0) {
    throw new Error(String(result.stderr || result.stdout || 'Falha no helper Pinecone.').trim());
  }
  return String(result.stdout || '').trim();
}

function seedVector(namespace) {
  return runPineconeScript(
    "from dotenv import load_dotenv; load_dotenv(); import os,sys; from pinecone import Pinecone; idx=Pinecone(api_key=os.environ['PINECONE_API_KEY']).Index('hokoainalytics'); values=[0.0]*1536; values[0]=1.0; idx.upsert(vectors=[{'id':sys.argv[2],'values':values,'metadata':{'source':'activation_cleanup_smoke'}}], namespace=sys.argv[1]); print('seeded=true')",
    namespace
  );
}

function verifyVectorRemoved(namespace) {
  return runPineconeScript(
    "from dotenv import load_dotenv; load_dotenv(); import os,sys; from pinecone import Pinecone; idx=Pinecone(api_key=os.environ['PINECONE_API_KEY']).Index('hokoainalytics'); result=idx.fetch(ids=[sys.argv[2]], namespace=sys.argv[1]); print('vector_removed=' + str(not bool(result.vectors)).lower())",
    namespace
  );
}

function forceDeleteNamespace(namespace) {
  try {
    runPineconeScript(
      "from dotenv import load_dotenv; load_dotenv(); import os,sys; from pinecone import Pinecone; idx=Pinecone(api_key=os.environ['PINECONE_API_KEY']).Index('hokoainalytics'); idx.delete(delete_all=True, namespace=sys.argv[1]); print('cleanup_sent=true')",
      namespace
    );
  } catch (error) {
    console.error('Falha na contingência Pinecone:', error.message);
  }
}

async function main() {
  let customer = null;
  let ownerUserId = null;
  let accountId = null;
  let deleted = false;
  let namespace = null;
  try {
    const ownerResult = await pool.query(
      `SELECT u.id_user, u.id_account
       FROM "user" u
       JOIN team_members tm ON tm.id_user = u.id_user AND tm.id_account = u.id_account
       JOIN member_roles mr ON mr.id_team_member = tm.id_team_member
       JOIN roles r ON r.id_role = mr.id_role
       WHERE tm.status = 'active' AND lower(r.name) = 'admin'
       ORDER BY u.id_user LIMIT 1`
    );
    if (!ownerResult.rows.length) throw new Error('Admin de teste não encontrado.');
    ownerUserId = ownerResult.rows[0].id_user;
    accountId = ownerResult.rows[0].id_account;

    const created = await createActivatingCustomer(
      ownerUserId,
      `Smoke Exclusão ${Date.now()}`,
      'ho.ko teste interno',
      `smoke-cleanup-${Date.now()}@example.invalid`,
      null
    );
    customer = created.customer;
    namespace = `cliente_${customer.id_customer}`;
    seedVector(namespace);

    const result = await deleteActivatingCustomer({
      idCustomer: customer.id_customer,
      idAccount: accountId
    });
    deleted = result.deleted === true;
    const remaining = await pool.query(
      `SELECT count(*)::int AS count FROM customer WHERE id_customer = $1`,
      [customer.id_customer]
    );
    const vectorVerification = verifyVectorRemoved(namespace);
    console.log(JSON.stringify({
      id_customer: customer.id_customer,
      namespace,
      deleted,
      remaining_customer_rows: remaining.rows[0].count,
      vector_removed: vectorVerification.includes('vector_removed=true')
    }));
    if (!deleted || remaining.rows[0].count !== 0 || !vectorVerification.includes('vector_removed=true')) process.exitCode = 1;
  } finally {
    if (customer && ownerUserId && !deleted) {
      await deleteCustomer(customer.id_customer, ownerUserId);
    }
    if (namespace && !deleted) forceDeleteNamespace(namespace);
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
