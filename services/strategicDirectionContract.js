function contractError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function required(value, code) {
  const text = String(value ?? '').trim();
  if (!text) throw contractError(code);
  return text;
}

function dateOnly(value, code) {
  const date = value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw contractError(code);
  return date;
}

function documentId(idStrategicGoal) {
  return `strategic_goal_${required(idStrategicGoal, 'strategic_direction_goal_missing')}`;
}

function buildDirectionPublicationInput(publication) {
  const startsOn = dateOnly(publication.starts_on, 'strategic_direction_start_missing');
  const endsOn = dateOnly(publication.ends_on, 'strategic_direction_end_missing');
  if (endsOn < startsOn) throw contractError('strategic_direction_period_invalid');
  return {
    id_publicacao: required(publication.id_publication, 'strategic_direction_publication_missing'),
    id_conta: required(publication.id_account, 'strategic_direction_account_missing'),
    id_cliente: required(publication.id_customer, 'strategic_direction_customer_missing'),
    id_decisao: required(publication.id_decision, 'strategic_direction_decision_missing'),
    id_meta_estrategica: required(publication.id_strategic_goal, 'strategic_direction_goal_missing'),
    id_execucao: required(publication.id_execution, 'strategic_direction_execution_missing'),
    chave_decisao: required(publication.source_decision_key, 'strategic_direction_key_missing'),
    versao_documento: Number(publication.document_version),
    documento: {
      id_documento: documentId(publication.id_strategic_goal),
      tipo_documento: 'direcao_estrategica',
      titulo: required(publication.title, 'strategic_direction_title_missing'),
      conteudo: required(publication.description, 'strategic_direction_content_missing'),
      inicio_vigencia: startsOn,
      fim_vigencia: endsOn,
      status_validacao: 'aprovado'
    }
  };
}

function parseDirectionPublicationResult(result, input) {
  if (!result || typeof result !== 'object' || result.success !== true ||
      String(result.id_publicacao) !== input.id_publicacao ||
      String(result.id_cliente) !== input.id_cliente ||
      String(result.id_meta_estrategica) !== input.id_meta_estrategica ||
      String(result.document_id) !== input.documento.id_documento ||
      Number(result.document_version) !== input.versao_documento) {
    throw contractError('strategic_direction_result_mismatch');
  }
  return {
    documentId: result.document_id,
    documentVersion: Number(result.document_version)
  };
}

module.exports = {
  buildDirectionPublicationInput,
  parseDirectionPublicationResult
};
