// Adapter for the existing OBS-IA-OBSERVAR n8n subworkflow.
// It validates identity and provenance; it does not choose a data source or start a run.

function contractError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function requiredString(value, code) {
  const text = String(value ?? '').trim();
  if (!text) throw contractError(code);
  return text;
}

function buildObservationInput({ idCustomer, idExecution = null, idObservation, source, items }) {
  const customerId = requiredString(idCustomer, 'observation_customer_missing');
  const executionId = idExecution == null
    ? null
    : requiredString(idExecution, 'observation_execution_missing');
  const observationId = requiredString(idObservation, 'observation_id_missing');
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw contractError('observation_source_missing');
  }
  const sourceId = requiredString(source.id_fonte, 'observation_source_id_missing');
  if (!Array.isArray(items) || items.length === 0) {
    throw contractError('observation_items_missing');
  }
  const references = new Set();
  const normalizedItems = items.map((item) => {
    const reference = requiredString(item?.referencia, 'observation_reference_missing');
    if (references.has(reference)) throw contractError('observation_reference_duplicate');
    references.add(reference);
    if (item?.conteudo === undefined || item.conteudo === null) {
      throw contractError('observation_content_missing');
    }
    return { referencia: reference, conteudo: item.conteudo };
  });
  const payload = {
    id_cliente: customerId,
    id_observacao: observationId,
    fonte: {
      id_fonte: sourceId,
      nome: requiredString(source.nome, 'observation_source_name_missing'),
      tipo: requiredString(source.tipo, 'observation_source_type_missing'),
      periodo: source.periodo == null ? null : String(source.periodo)
    },
    itens: normalizedItems
  };
  if (executionId) payload.id_execucao = executionId;
  return payload;
}

function parseObservationResult(result, input) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw contractError('observation_result_invalid');
  }
  if (result.tipo_resultado !== 'observacoes' ||
      String(result.id_cliente) !== input.id_cliente ||
      (input.id_execucao && String(result.id_execucao) !== input.id_execucao) ||
      String(result.id_observacao) !== input.id_observacao ||
      String(result.fonte?.id_fonte) !== input.fonte.id_fonte ||
      !Array.isArray(result.observacoes)) {
    throw contractError('observation_result_mismatch');
  }
  const allowedReferences = new Set(input.itens.map((item) => item.referencia));
  const observations = result.observacoes.map((item) => {
    const reference = requiredString(item?.referencia, 'observation_result_reference_missing');
    if (!allowedReferences.has(reference)) {
      throw contractError('observation_result_reference_unknown');
    }
    return {
      referencia: reference,
      observacao: requiredString(item?.observacao, 'observation_result_text_missing')
    };
  });
  return {
    content: {
      id_execucao: input.id_execucao || null,
      id_observacao: input.id_observacao,
      fonte: input.fonte,
      observacoes: observations,
      gerado_em: result.gerado_em ?? null
    },
    evidence: [...new Set(observations.map((item) => item.referencia))].map((reference) => ({
      id_fonte: input.fonte.id_fonte,
      referencia: reference
    }))
  };
}

module.exports = { buildObservationInput, parseObservationResult };
