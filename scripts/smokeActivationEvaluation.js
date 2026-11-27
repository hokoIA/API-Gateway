const crypto = require('crypto');
require('dotenv').config();

const { pool } = require('../config/db');
const { createActivationMaterial } = require('../repositories/activationMaterialRepository');
const {
  authorizeActivation,
  createActivationEvaluation
} = require('../repositories/activationEvaluationRepository');
const {
  createActivatingCustomer,
  deleteCustomer
} = require('../repositories/customerRepository');
const { processActivationMaterial } = require('../services/activationMaterialProcessor');
const { processActivationEvaluation } = require('../services/activationEvaluationProcessor');

async function main() {
  let customer = null;
  let ownerUserId = null;
  let accountId = null;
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
      `Smoke Avaliação ${Date.now()}`,
      'ho.ko teste interno',
      `smoke-evaluation-${Date.now()}@example.invalid`,
      null
    );
    customer = created.customer;

    const content = Buffer.from([
      'Registro de handoff comercial.',
      'A contratação ocorreu para estruturar a comunicação institucional; a expectativa é organizar prioridades sem prometer resultado comercial imediato.',
      'Governança: Ana é a decisora executiva, Bruno é o interlocutor e a aprovação final pertence a Ana.',
      'Escopo: estratégia e operação de comunicação estão incluídas; vendas e atendimento são responsabilidade do cliente; desenvolvimento de produto está fora do contrato.',
      'Fontes e acessos: existem GA4, Meta Ads e CRM. GA4 foi concedido; Bruno responde pelo CRM; Meta Ads ainda não foi liberado.',
      'Objetivo inicial declarado: aumentar a clareza do posicionamento e qualificar a aquisição; ainda será validado pela análise estratégica.',
      'Riscos e limitações: histórico de campanhas incompleto, acesso temporariamente ausente ao Meta Ads e prazo curto para a primeira leitura.'
    ].join('\n'), 'utf8');

    const material = await createActivationMaterial({
      idCustomer: customer.id_customer,
      idAccount: accountId,
      idUser: ownerUserId,
      sourceType: 'meeting_notes',
      title: 'Ata completa — smoke da avaliação',
      originalName: 'ata_smoke_avaliacao.txt',
      mimeType: 'text/plain',
      sizeBytes: content.length,
      checksumSha256: crypto.createHash('sha256').update(content).digest('hex')
    });
    const materialResult = await processActivationMaterial({ material, content });
    if (!materialResult.success) throw new Error('Material sintético não foi processado.');

    const evaluation = await createActivationEvaluation({
      idCustomer: customer.id_customer,
      idAccount: accountId,
      idUser: ownerUserId
    });
    const evaluationResult = await processActivationEvaluation(evaluation);
    const beforeAuthorization = await pool.query(
      `SELECT c.status AS customer_status, ae.status AS evaluation_status, ae.gate_status,
              ae.additional_requirements, ae.summary
       FROM customer c
       JOIN customer_activation ca ON ca.id_customer = c.id_customer
       JOIN activation_evaluation ae ON ae.id_activation = ca.id_activation
       WHERE c.id_customer = $1 AND ae.id_evaluation = $2`,
      [customer.id_customer, evaluation.id_evaluation]
    );
    if (!evaluationResult.success || beforeAuthorization.rows[0]?.evaluation_status !== 'completed') {
      throw new Error('Avaliação sintética não foi concluída.');
    }
    if (beforeAuthorization.rows[0]?.customer_status !== 'activating') {
      throw new Error('Parecer alterou o cliente sem autorização humana.');
    }

    const authorization = await authorizeActivation({
      idCustomer: customer.id_customer,
      idAccount: accountId,
      idEvaluation: evaluation.id_evaluation,
      idUser: ownerUserId
    });
    const afterAuthorization = await pool.query(
      `SELECT status FROM customer WHERE id_customer = $1`,
      [customer.id_customer]
    );

    console.log(JSON.stringify({
      id_customer: customer.id_customer,
      namespace: `cliente_${customer.id_customer}`,
      id_evaluation: evaluation.id_evaluation,
      evaluation_status: beforeAuthorization.rows[0].evaluation_status,
      gate_status: beforeAuthorization.rows[0].gate_status,
      customer_before_authorization: beforeAuthorization.rows[0].customer_status,
      customer_after_authorization: afterAuthorization.rows[0]?.status,
      authorized_with_limitations: authorization.authorized_with_limitations,
      additional_requirements: beforeAuthorization.rows[0].additional_requirements,
      summary: beforeAuthorization.rows[0].summary
    }));

    if (afterAuthorization.rows[0]?.status !== 'active') process.exitCode = 1;
  } finally {
    if (customer && ownerUserId) await deleteCustomer(customer.id_customer, ownerUserId);
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
