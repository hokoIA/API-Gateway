const crypto = require('crypto');
require('dotenv').config();

const { pool } = require('../config/db');
const {
  createActivationMaterial
} = require('../repositories/activationMaterialRepository');
const {
  createActivatingCustomer,
  deleteCustomer
} = require('../repositories/customerRepository');
const {
  processActivationMaterial
} = require('../services/activationMaterialProcessor');

async function main() {
  let customer = null;
  let ownerUserId = null;
  try {
    const ownerResult = await pool.query(
      `
        SELECT u.id_user, u.id_account
        FROM "user" u
        JOIN team_members tm ON tm.id_user = u.id_user AND tm.id_account = u.id_account
        JOIN member_roles mr ON mr.id_team_member = tm.id_team_member
        JOIN roles r ON r.id_role = mr.id_role
        WHERE tm.status = 'active' AND lower(r.name) = 'admin'
        ORDER BY u.id_user
        LIMIT 1
      `
    );
    if (!ownerResult.rows.length) throw new Error('Admin de teste não encontrado.');

    ownerUserId = ownerResult.rows[0].id_user;
    const created = await createActivatingCustomer(
      ownerUserId,
      `Smoke Ativação ${Date.now()}`,
      'ho.ko teste interno',
      `smoke-activation-${Date.now()}@example.invalid`,
      null
    );
    customer = created.customer;

    const content = Buffer.from(
      [
        'Registro de handoff comercial.',
        'A contratação ocorreu para estruturar a comunicação institucional; a expectativa é organizar prioridades sem prometer resultado comercial imediato.',
        'Governança: Ana é a decisora executiva, Bruno é o interlocutor e a aprovação final de comunicação pertence a Ana.',
        'Escopo: estão incluídos estratégia e operação de comunicação; vendas e atendimento permanecem sob responsabilidade do cliente; desenvolvimento de produto está fora do contrato.',
        'Fontes e acessos: existem GA4, Meta Ads e CRM. O acesso ao GA4 foi concedido; Bruno responde pelo CRM; Meta Ads ainda não foi liberado e essa é uma limitação registrada.',
        'Objetivo inicial declarado: aumentar a clareza do posicionamento e qualificar a aquisição nos próximos meses. Este objetivo ainda será validado pela análise estratégica.',
        'Riscos e limitações: histórico de campanhas incompleto, ausência temporária do acesso ao Meta Ads e prazo curto para a primeira leitura.'
      ].join('\n'),
      'utf8'
    );
    const material = await createActivationMaterial({
      idCustomer: customer.id_customer,
      idAccount: ownerResult.rows[0].id_account,
      idUser: ownerUserId,
      sourceType: 'meeting_notes',
      title: 'Ata de descoberta — smoke test',
      originalName: 'ata_descoberta_smoke.txt',
      mimeType: 'text/plain',
      sizeBytes: content.length,
      checksumSha256: crypto.createHash('sha256').update(content).digest('hex')
    });

    const processing = await processActivationMaterial({ material, content });
    const state = await pool.query(
      `SELECT status, document_id, error_code
       FROM activation_material
       WHERE id_material = $1`,
      [material.id_material]
    );
    const coverage = await pool.query(
      `SELECT requirement_code, source, evidence_ref
       FROM activation_material_coverage
       WHERE id_material = $1
       ORDER BY requirement_code`,
      [material.id_material]
    );

    console.log(JSON.stringify({
      id_customer: customer.id_customer,
      namespace: `cliente_${customer.id_customer}`,
      status: state.rows[0]?.status,
      document_id: state.rows[0]?.document_id,
      error_code: state.rows[0]?.error_code,
      processor_success: processing.success,
      coverage: coverage.rows
    }));

    if (!processing.success || state.rows[0]?.status !== 'processed' || coverage.rows.length === 0) {
      process.exitCode = 1;
    }
  } finally {
    if (customer && ownerUserId) {
      await deleteCustomer(customer.id_customer, ownerUserId);
    }
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
