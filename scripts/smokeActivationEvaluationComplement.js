const crypto = require('crypto');
require('dotenv').config();

const { pool } = require('../config/db');
const {
  createActivationMaterial
} = require('../repositories/activationMaterialRepository');
const {
  createActivationEvaluation,
  getEvaluationProcessingPayload
} = require('../repositories/activationEvaluationRepository');
const {
  createActivatingCustomer,
  deleteCustomer
} = require('../repositories/customerRepository');
const { deleteActivatingCustomer } = require('../services/activationCleanupService');
const { processActivationEvaluation } = require('../services/activationEvaluationProcessor');
const { processActivationMaterial } = require('../services/activationMaterialProcessor');

function materialBuffer(lines) {
  return Buffer.from(lines.join('\n'), 'utf8');
}

async function createAndProcessMaterial({
  customer,
  accountId,
  ownerUserId,
  sourceType,
  title,
  originalName,
  lines
}) {
  const content = materialBuffer(lines);
  const material = await createActivationMaterial({
    idCustomer: customer.id_customer,
    idAccount: accountId,
    idUser: ownerUserId,
    sourceType,
    title,
    originalName,
    mimeType: 'text/plain',
    sizeBytes: content.length,
    checksumSha256: crypto.createHash('sha256').update(content).digest('hex')
  });
  const result = await processActivationMaterial({ material, content });
  if (!result.success) {
    throw Object.assign(new Error(`Material ${title} não foi processado.`), {
      code: result.errorCode || 'material_processing_failed'
    });
  }
  return material;
}

async function loadEvaluation(idEvaluation) {
  const result = await pool.query(
    `SELECT id_evaluation, round, status, gate_status, additional_requirements
     FROM activation_evaluation
     WHERE id_evaluation = $1`,
    [idEvaluation]
  );
  return result.rows[0] || null;
}

async function main() {
  let customer = null;
  let ownerUserId = null;
  let accountId = null;
  let deleted = false;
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
      `Smoke Complementação ${Date.now()}`,
      'ho.ko teste interno',
      `smoke-complement-${Date.now()}@example.invalid`,
      null
    );
    customer = created.customer;

    await createAndProcessMaterial({
      customer,
      accountId,
      ownerUserId,
      sourceType: 'meeting_notes',
      title: 'Ata inicial — smoke de complementação',
      originalName: 'ata_inicial_smoke_complementacao.txt',
      lines: [
        'Registro sintético de handoff comercial para validar a Ativação.',
        'A contratação busca organizar a comunicação institucional sem prometer resultado comercial imediato.',
        'Governança: Ana é a decisora executiva, Bruno é o interlocutor e a aprovação final pertence a Ana.',
        'Escopo: estratégia e operação de comunicação estão incluídas; vendas e atendimento são responsabilidade do cliente.',
        'Fontes e acessos: existem GA4, Meta Ads e CRM. GA4 foi concedido; Meta Ads ainda aguarda acesso.',
        'Objetivo inicial: aumentar a clareza do posicionamento e qualificar a aquisição.',
        'Riscos: o histórico de campanhas e resultados ainda não foi entregue.'
      ]
    });

    const firstEvaluation = await createActivationEvaluation({
      idCustomer: customer.id_customer,
      idAccount: accountId,
      idUser: ownerUserId
    });
    const firstResult = await processActivationEvaluation(firstEvaluation);
    const firstPersisted = await loadEvaluation(firstEvaluation.id_evaluation);
    if (!firstResult.success || firstPersisted?.status !== 'completed' || firstPersisted.round !== 1) {
      throw new Error('Primeira avaliação sintética não foi concluída como rodada 1.');
    }

    await createAndProcessMaterial({
      customer,
      accountId,
      ownerUserId,
      sourceType: 'text',
      title: 'Complemento — histórico de campanhas e resultados',
      originalName: 'complemento_historico_campanhas.txt',
      lines: [
        'Complemento sintético solicitado após a primeira avaliação.',
        'Nos últimos ciclos, as campanhas priorizaram alcance e tráfego para páginas institucionais.',
        'As leituras disponíveis incluem período, investimento, impressões, cliques e conversões registradas no CRM.',
        'Não há evidência suficiente para atribuir causalidade entre campanha e receita; os dados serão usados apenas como contexto histórico.',
        'As referências originais permanecem nas plataformas conectadas e serão conferidas pela agência.'
      ]
    });

    const secondEvaluation = await createActivationEvaluation({
      idCustomer: customer.id_customer,
      idAccount: accountId,
      idUser: ownerUserId
    });
    const secondPayload = await getEvaluationProcessingPayload(secondEvaluation.id_evaluation);
    if (secondPayload?.materials?.length !== 2) {
      throw new Error('A segunda avaliação não recebeu os dois materiais processados.');
    }
    const secondResult = await processActivationEvaluation(secondEvaluation);
    const secondPersisted = await loadEvaluation(secondEvaluation.id_evaluation);
    const passed = secondResult.success === true &&
      secondPersisted?.status === 'completed' &&
      secondPersisted.round === 2 &&
      secondPayload.materials.length === 2;

    console.log(JSON.stringify({
      id_customer: customer.id_customer,
      passed,
      first: {
        round: firstPersisted.round,
        status: firstPersisted.status,
        gate_status: firstPersisted.gate_status,
        additional_requirements: firstPersisted.additional_requirements?.length || 0
      },
      complement_materials_in_second_round: secondPayload.materials.length,
      second: {
        round: secondPersisted?.round,
        status: secondPersisted?.status,
        gate_status: secondPersisted?.gate_status,
        additional_requirements: secondPersisted?.additional_requirements?.length || 0
      }
    }));
    if (!passed) process.exitCode = 1;
  } finally {
    if (customer && accountId) {
      try {
        await deleteActivatingCustomer({
          idCustomer: customer.id_customer,
          idAccount: accountId
        });
        deleted = true;
      } catch (error) {
        console.error('Falha na limpeza integrada:', error.code || error.message);
      }
    }
    if (customer && ownerUserId && !deleted) {
      await deleteCustomer(customer.id_customer, ownerUserId);
    }
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
