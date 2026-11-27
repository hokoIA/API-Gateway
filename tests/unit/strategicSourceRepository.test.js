const test = require('node:test');
const assert = require('node:assert/strict');
const { getStrategicSourceManifest } = require('../../repositories/strategicSourceRepository');

test('source manifest is scoped to account and active customer without selecting credentials', async () => {
  const manifest = await getStrategicSourceManifest({ idAccount: 2, idCustomer: 214 }, async (sql, params) => {
    assert.deepEqual(params, [2, 214]);
    assert.match(sql, /owner\.id_account = \$1 AND c\.status = 'active'/);
    assert.match(sql, /am\.status = 'processed'/);
    assert.match(sql, /CURRENT_DATE BETWEEN g\.data_inicio AND g\.data_fim/);
    assert.doesNotMatch(sql, /access_token|refresh_token|agent_data/);
    return { rows: [{ id_customer: 214, name: 'Cliente', company: 'Empresa', materials: [], current_goals: [], integrations: [] }] };
  });
  assert.deepEqual(manifest, {
    customer: { id_customer: 214, name: 'Cliente', company: 'Empresa' },
    materials: [], current_goals: [], integrations: []
  });
});

test('returns no manifest when account/customer is not visible', async () => {
  const result = await getStrategicSourceManifest({ idAccount: 2, idCustomer: 215 }, async () => ({ rows: [] }));
  assert.equal(result, null);
});
