const test = require('node:test');
const assert = require('node:assert/strict');
const {
  claimNextExecution,
  completeStage,
  completeExecution,
  retryExecution,
  failExhaustedExecutions
} = require('../../repositories/strategicExecutionRepository');

test('claim uses row locking, bounded lease and attempt limit', async () => {
  const claimed = { id_execution: 'execution-1', lease_token: 'lease-1' };
  const result = await claimNextExecution({ leaseMinutes: 500, maxAttempts: 100 }, async (sql, params) => {
    assert.match(sql, /FOR UPDATE SKIP LOCKED/);
    assert.match(sql, /status = 'running'/);
    assert.match(sql, /lease_token = gen_random_uuid\(\)/);
    assert.deepEqual(params, [60, 20]);
    return { rows: [claimed] };
  });
  assert.equal(result, claimed);
});

test('stage completion requires the current unexpired lease and persists JSON', async () => {
  const ok = await completeStage({
    idExecution: 'execution-1', leaseToken: 'lease-1', stage: 'observe',
    content: { observations: [] }, evidence: [{ reference: 'chunk-1' }]
  }, async (sql, params) => {
    assert.match(sql, /execution\.lease_token = \$2/);
    assert.match(sql, /execution\.lease_expires_at >= now\(\)/);
    assert.equal(params[3], JSON.stringify({ observations: [] }));
    assert.equal(params[4], JSON.stringify([{ reference: 'chunk-1' }]));
    return { rowCount: 1 };
  });
  assert.equal(ok, true);
});

test('execution completes only when every stage is completed', async () => {
  const ok = await completeExecution({ idExecution: 'execution-1', leaseToken: 'lease-1' }, async (sql) => {
    assert.match(sql, /NOT EXISTS/);
    assert.match(sql, /output\.status <> 'completed'/);
    return { rowCount: 1 };
  });
  assert.equal(ok, true);
});

test('retry clears the lease and schedules a bounded next attempt', async () => {
  const ok = await retryExecution({
    idExecution: 'execution-1', leaseToken: 'lease-1', errorCode: 'temporary', delaySeconds: 99999
  }, async (sql, params) => {
    assert.match(sql, /lease_token = NULL/);
    assert.match(sql, /next_attempt_at/);
    assert.equal(params[3], 3600);
    return { rowCount: 1 };
  });
  assert.equal(ok, true);
});

test('exhausted reconciliation does not fail a live lease', async () => {
  const count = await failExhaustedExecutions(5, async (sql, params) => {
    assert.match(sql, /status = 'queued' OR lease_expires_at < now\(\)/);
    assert.deepEqual(params, [5]);
    return { rowCount: 2 };
  });
  assert.equal(count, 2);
});
