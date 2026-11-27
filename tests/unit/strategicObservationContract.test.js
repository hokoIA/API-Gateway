const test = require('node:test');
const assert = require('node:assert/strict');
const { buildObservationInput, parseObservationResult } = require('../../services/strategicObservationContract');

function input() {
  return buildObservationInput({
    idCustomer: 214,
    idObservation: 'execution-1',
    source: { id_fonte: 'document-1', nome: 'Briefing', tipo: 'documento', periodo: null },
    items: [{ referencia: 'section-1', conteudo: 'Trecho de exemplo' }]
  });
}

test('keeps source references when adapting a valid OBS result', () => {
  const request = input();
  const output = parseObservationResult({
    id_cliente: '214', id_observacao: 'execution-1', tipo_resultado: 'observacoes',
    fonte: { id_fonte: 'document-1' },
    observacoes: [{ referencia: 'section-1', observacao: 'Fato observável' }]
  }, request);
  assert.deepEqual(output.evidence, [{ id_fonte: 'document-1', referencia: 'section-1' }]);
  assert.equal(output.content.observacoes[0].observacao, 'Fato observável');
});

test('accepts zero observations without creating a decision', () => {
  const request = input();
  const output = parseObservationResult({
    id_cliente: '214', id_observacao: 'execution-1', tipo_resultado: 'observacoes',
    fonte: { id_fonte: 'document-1' }, observacoes: []
  }, request);
  assert.deepEqual(output.evidence, []);
  assert.deepEqual(output.content.observacoes, []);
});

test('rejects cross-customer and unknown reference results', () => {
  const request = input();
  const base = {
    id_cliente: '214', id_observacao: 'execution-1', tipo_resultado: 'observacoes',
    fonte: { id_fonte: 'document-1' },
    observacoes: [{ referencia: 'section-1', observacao: 'Fato' }]
  };
  assert.throws(() => parseObservationResult({ ...base, id_cliente: '215' }, request),
    { code: 'observation_result_mismatch' });
  assert.throws(() => parseObservationResult({ ...base, observacoes: [{ referencia: 'other', observacao: 'Fato' }] }, request),
    { code: 'observation_result_reference_unknown' });
});

test('rejects ambiguous source items before sending them to n8n', () => {
  assert.throws(() => buildObservationInput({
    idCustomer: 214, idObservation: 'execution-1',
    source: { id_fonte: 'document-1', nome: 'Briefing', tipo: 'documento' },
    items: [{ referencia: 'same', conteudo: 'A' }, { referencia: 'same', conteudo: 'B' }]
  }), { code: 'observation_reference_duplicate' });
});
