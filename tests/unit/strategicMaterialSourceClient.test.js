const test = require('node:test');
const assert = require('node:assert/strict');
const { getStrategicMaterialChunks } = require('../../services/strategicMaterialSourceClient');

const manifest = {
  materials: [{ id_material: 'material-1', document_id: 'doc_abc', document_version: 2, title: 'Briefing' }]
};

test('fetches only the material listed in the tenant-scoped manifest', async () => {
  const result = await getStrategicMaterialChunks(
    { idAccount: 8, idCustomer: 214, idMaterial: 'material-1' },
    {
      getManifest: async (scope) => {
        assert.deepEqual(scope, { idAccount: 8, idCustomer: 214 });
        return manifest;
      },
      post: async (url, body, options) => {
        assert.equal(url, 'http://analyze/internal/strategic/material-chunks');
        assert.deepEqual(body, { customer_id: 214, document_id: 'doc_abc', document_version: 2 });
        assert.equal(options.headers['x-hoko-internal-secret'], 'test-secret');
        return { data: { ...body, chunks: [{ id: 'doc_abc#v2#c0000', text: 'Fato' }] } };
      },
      baseUrl: 'http://analyze/', sharedSecret: 'test-secret'
    }
  );
  assert.equal(result.chunks[0].text, 'Fato');
});

test('does not call Analyze for an inaccessible material', async () => {
  let called = false;
  await assert.rejects(
    getStrategicMaterialChunks(
      { idAccount: 8, idCustomer: 214, idMaterial: 'other' },
      {
        getManifest: async () => manifest,
        post: async () => { called = true; },
        baseUrl: 'http://analyze', sharedSecret: 'test-secret'
      }
    ),
    { code: 'strategic_material_not_found', statusCode: 404 }
  );
  assert.equal(called, false);
});

test('rejects mismatched customer response', async () => {
  await assert.rejects(
    getStrategicMaterialChunks(
      { idAccount: 8, idCustomer: 214, idMaterial: 'material-1' },
      {
        getManifest: async () => manifest,
        post: async () => ({ data: {
          customer_id: 215, document_id: 'doc_abc', document_version: 2,
          chunks: [{ id: 'doc_abc#v2#c0000', text: 'Fato' }]
        } }),
        baseUrl: 'http://analyze', sharedSecret: 'test-secret'
      }
    ),
    { code: 'strategic_source_response_invalid', statusCode: 502 }
  );
});
