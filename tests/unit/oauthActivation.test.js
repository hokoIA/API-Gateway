const test = require('node:test');
const assert = require('node:assert/strict');
const {
  encodeOAuthState,
  decodeOAuthState,
  callbackContextAllowed,
  oauthReturnUrl
} = require('../../services/oauthActivation');

test('OAuth state assinado preserva cliente e rejeita adulteração/plataforma diferente', () => {
  const previous = process.env.OAUTH_STATE_SECRET;
  process.env.OAUTH_STATE_SECRET = 'test-only-state-secret';
  try {
    const state = encodeOAuthState({ id_user: 7, id_customer: 21 }, 'meta');
    const decoded = decodeOAuthState(state, 'meta');
    assert.equal(decoded.id_user, 7);
    assert.equal(decoded.id_customer, 21);
    assert.equal(decoded.signed, true);
    assert.throws(() => decodeOAuthState(state, 'youtube'));
    const [payload, signature] = state.split('.');
    assert.throws(() => decodeOAuthState(`${payload}x.${signature}`, 'meta'));
  } finally {
    if (previous === undefined) delete process.env.OAUTH_STATE_SECRET;
    else process.env.OAUTH_STATE_SECRET = previous;
  }
});

test('state legado sem assinatura é rejeitado', () => {
  const oldState = Buffer.from(JSON.stringify({ id_user: 7, id_customer: 21 })).toString('base64');
  assert.throws(() => decodeOAuthState(oldState, 'meta'));
});

test('cliente em Ativação exige state assinado e permissão atual', () => {
  assert.equal(callbackContextAllowed({ status: 'activating', activation_allowed: true, platforms_allowed: true }, false), false);
  assert.equal(callbackContextAllowed({ status: 'activating', activation_allowed: false, platforms_allowed: true }, true), false);
  assert.equal(callbackContextAllowed({ status: 'activating', activation_allowed: true, platforms_allowed: false }, true), false);
  assert.equal(callbackContextAllowed({ status: 'activating', activation_allowed: true, platforms_allowed: true }, true), true);
  assert.equal(callbackContextAllowed({ status: 'active', activation_allowed: false }, false), true);
});

test('retorno OAuth preserva a rota de clientes ativos e abre a Ativação no contexto correto', () => {
  assert.equal(
    oauthReturnUrl('https://example.test', 21, 'active'),
    'https://example.test/clientes?open=21'
  );
  assert.equal(
    oauthReturnUrl('https://example.test', 21, 'activating'),
    'https://example.test/clientes/ativacao/21'
  );
});
