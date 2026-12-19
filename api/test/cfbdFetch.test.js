const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://localhost/unused';
process.env.CFBD_API_KEY = 'test-key';

const { _internal } = require('../services/cfbdProxy');
const { cfbdFetch, MAX_CONCURRENT } = _internal;

const response = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => body,
});

test('retries a rate-limited request and returns the data', async (t) => {
  let calls = 0;
  t.mock.method(global, 'fetch', async () => {
    calls += 1;
    return calls < 3 ? response(429, null, { 'retry-after': '0.01' }) : response(200, [{ ok: true }]);
  });
  const data = await cfbdFetch('/stats/player/season', { year: 2025, category: 'rushing' });
  assert.deepEqual(data, [{ ok: true }]);
  assert.equal(calls, 3);
});

test('gives up with null after repeated rate limits', async (t) => {
  let calls = 0;
  t.mock.method(global, 'fetch', async () => {
    calls += 1;
    return response(429, null, { 'retry-after': '0.01' });
  });
  const data = await cfbdFetch('/stats/player/season', { year: 2025 });
  assert.equal(data, null);
  assert.equal(calls, 4);
});

test('does not retry a client error', async (t) => {
  let calls = 0;
  t.mock.method(global, 'fetch', async () => {
    calls += 1;
    return response(401, null);
  });
  assert.equal(await cfbdFetch('/stats/player/season', { year: 2025 }), null);
  assert.equal(calls, 1);
});

test('never runs more than the allowed number of requests at once', async (t) => {
  let inFlight = 0;
  let peak = 0;
  t.mock.method(global, 'fetch', async () => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    // Longer than the queue's spacing gap, so slots genuinely overlap.
    await new Promise((r) => setTimeout(r, 250));
    inFlight -= 1;
    return response(200, []);
  });
  await Promise.all(Array.from({ length: 6 }, (_, i) => cfbdFetch('/x', { i })));
  assert.equal(peak, MAX_CONCURRENT);
});
