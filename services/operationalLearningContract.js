function required(value, code) {
  const text = String(value ?? '').trim();
  if (!text) throw Object.assign(new Error(code), { code });
  return text;
}

function buildInput(learning) {
  return {
    id_aprendizagem: required(learning.id_learning, 'learning_id_missing'),
    id_conta: required(learning.id_account, 'learning_account_missing'),
    id_cliente: required(learning.id_customer, 'learning_customer_missing'),
    id_ciclo: required(learning.id_cycle, 'learning_cycle_missing'),
    competencia: String(learning.competence_month).slice(0, 10),
    versao_documento: Number(learning.document_version),
    execucoes: Array.isArray(learning.executions) ? learning.executions : [],
    decisoes_aceitas: Array.isArray(learning.accepted_decisions) ? learning.accepted_decisions : []
  };
}

function parseResult(result, input) {
  if (!result || result.success !== true ||
      String(result.id_aprendizagem) !== input.id_aprendizagem ||
      String(result.id_cliente) !== input.id_cliente ||
      String(result.id_ciclo) !== input.id_ciclo ||
      Number(result.document_version) !== input.versao_documento) {
    throw Object.assign(new Error('learning_result_mismatch'), { code: 'learning_result_mismatch' });
  }
  const title = required(result.titulo, 'learning_title_missing');
  if (!result.conteudo || typeof result.conteudo !== 'object') {
    throw Object.assign(new Error('learning_content_missing'), { code: 'learning_content_missing' });
  }
  return { title, content: result.conteudo, evidence: Array.isArray(result.evidencias) ? result.evidencias : [], documentId: required(result.document_id, 'learning_document_missing') };
}

module.exports = { buildInput, parseResult };
