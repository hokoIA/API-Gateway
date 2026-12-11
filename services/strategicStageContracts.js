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

function objectOrEmpty(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function buildInterpretationInput({ idCustomer, idExecution, observationResults, context = {} }) {
  if (!Array.isArray(observationResults) || observationResults.length === 0) {
    throw contractError('interpretation_observations_missing');
  }
  return {
    id_cliente: requiredString(idCustomer, 'interpretation_customer_missing'),
    id_execucao: requiredString(idExecution, 'interpretation_execution_missing'),
    resultados_observacao: observationResults,
    contexto: objectOrEmpty(context)
  };
}

function parseInterpretationResult(result, input) {
  if (!result || typeof result !== 'object' || Array.isArray(result) ||
      result.tipo_resultado !== 'interpretacoes' ||
      String(result.id_cliente) !== input.id_cliente ||
      String(result.id_execucao) !== input.id_execucao ||
      !Array.isArray(result.interpretacoes) ||
      !Array.isArray(result.evidencias)) {
    throw contractError('interpretation_result_mismatch');
  }
  const evidenceIds = new Set(result.evidencias.map((item) => requiredString(
    item?.id_evidencia,
    'interpretation_evidence_id_missing'
  )));
  const interpretationIds = new Set();
  const interpretations = result.interpretacoes.map((item) => {
    const id = requiredString(item?.id_interpretacao, 'interpretation_id_missing');
    if (interpretationIds.has(id)) throw contractError('interpretation_id_duplicate');
    interpretationIds.add(id);
    const evidence = Array.isArray(item?.evidencias) ? item.evidencias.map(String) : [];
    if (evidence.length === 0 || evidence.some((value) => !evidenceIds.has(value))) {
      throw contractError('interpretation_evidence_invalid');
    }
    return {
      id_interpretacao: id,
      interpretacao: requiredString(item?.interpretacao, 'interpretation_text_missing'),
      evidencias: [...new Set(evidence)],
      hipoteses: Array.isArray(item?.hipoteses) ? item.hipoteses.map(String) : [],
      limitacoes: Array.isArray(item?.limitacoes) ? item.limitacoes.map(String) : [],
      confianca: requiredString(item?.confianca, 'interpretation_confidence_missing')
    };
  });
  return {
    content: {
      tipo_resultado: 'interpretacoes',
      interpretacoes: interpretations,
      evidencias: result.evidencias,
      gerado_em: result.gerado_em ?? null
    },
    evidence: result.evidencias.map((item) => ({
      id_evidencia: item.id_evidencia,
      id_observacao: item.id_observacao,
      referencia: item.referencia,
      id_fonte: item.fonte?.id_fonte ?? null
    }))
  };
}

function buildDecisionInput({ idCustomer, idExecution, interpretationContent, context = {} }) {
  const content = objectOrEmpty(interpretationContent);
  return {
    id_cliente: requiredString(idCustomer, 'decision_customer_missing'),
    id_execucao: requiredString(idExecution, 'decision_execution_missing'),
    interpretacoes: Array.isArray(content.interpretacoes) ? content.interpretacoes : [],
    evidencias: Array.isArray(content.evidencias) ? content.evidencias : [],
    contexto: objectOrEmpty(context)
  };
}

function parseDecisionResult(result, input) {
  if (!result || typeof result !== 'object' || Array.isArray(result) ||
      result.tipo_resultado !== 'decisoes' ||
      String(result.id_cliente) !== input.id_cliente ||
      String(result.id_execucao) !== input.id_execucao ||
      !Array.isArray(result.decisoes)) {
    throw contractError('decision_result_mismatch');
  }
  const allowedInterpretations = new Set(input.interpretacoes.map((item) => String(item.id_interpretacao)));
  const allowedEvidence = new Set(input.evidencias.map((item) => String(item.id_evidencia)));
  const decisionIds = new Set();
  const decisions = result.decisoes.map((item) => {
    const id = requiredString(item?.id_decisao, 'decision_id_missing');
    if (decisionIds.has(id)) throw contractError('decision_id_duplicate');
    decisionIds.add(id);
    const interpretations = Array.isArray(item?.interpretacoes) ? item.interpretacoes.map(String) : [];
    const evidence = Array.isArray(item?.evidencias) ? item.evidencias.map(String) : [];
    if (interpretations.length === 0 || interpretations.some((value) => !allowedInterpretations.has(value))) {
      throw contractError('decision_interpretation_invalid');
    }
    if (evidence.some((value) => !allowedEvidence.has(value))) {
      throw contractError('decision_evidence_invalid');
    }
    return {
      id_decisao: id,
      titulo: requiredString(item?.titulo, 'decision_title_missing'),
      decisao: requiredString(item?.decisao, 'decision_text_missing'),
      justificativa: requiredString(item?.justificativa, 'decision_reason_missing'),
      interpretacoes: [...new Set(interpretations)],
      evidencias: [...new Set(evidence)],
      impacto_esperado: requiredString(item?.impacto_esperado, 'decision_impact_missing'),
      riscos: Array.isArray(item?.riscos) ? item.riscos.map(String) : [],
      confianca: requiredString(item?.confianca, 'decision_confidence_missing')
    };
  });
  return {
    content: {
      tipo_resultado: 'decisoes',
      decisoes: decisions,
      gerado_em: result.gerado_em ?? null
    },
    evidence: decisions.flatMap((item) => item.evidencias).filter((value, index, all) => (
      all.indexOf(value) === index
    )).map((id) => ({ id_evidencia: id }))
  };
}

module.exports = {
  buildDecisionInput,
  buildInterpretationInput,
  parseDecisionResult,
  parseInterpretationResult
};
