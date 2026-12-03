import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALCHEMY_CU, rpcMeter } from '../server/rpc-meter.mjs';

const monad = 'https://monad-testnet.example.com/v2/secret-token', sepolia = 'https://sepolia.example.org/';
const body = (method: string, id = 1) => ({ jsonrpc: '2.0', id, method, params: [] });
const fake = () => {
  const seen: string[] = [];
  return { seen, fetch: async (input: any, init: any) => { seen.push(String(input)); return new Response('{"jsonrpc":"2.0","id":1,"result":"0x1"}'); } };
};

test('JSON-RPC requests to known chains are counted per caller and method, priced in Alchemy units', async () => {
  let clock = Date.parse('2026-12-04T10:00:00Z');
  const meter = rpcMeter({ chains: { monad, sepolia }, now: () => clock }), base = fake();
  const fetch = meter.wrapFetch(base.fetch);
  await meter.run('metrics', () => fetch(monad, { method: 'POST', body: JSON.stringify([body('eth_getLogs'), body('eth_getBlockByNumber', 2)]) }));
  await meter.run('hybrid-settlement', () => fetch(monad, { method: 'POST', body: JSON.stringify(body('eth_call')) }));
  await fetch(new URL(sepolia), { method: 'POST', body: JSON.stringify(body('eth_call')) });
  await fetch('https://upstash.example.com/', { method: 'POST', body: '["GET","key"]' });
  assert.equal(base.seen.length, 4, 'every request still goes through');
  const snap = meter.snapshot();
  assert.equal(snap.day, '2026-12-04');
  assert.equal(snap.chains.monad.calls, 3);
  assert.equal(snap.chains.monad.cu, ALCHEMY_CU.eth_getLogs + ALCHEMY_CU.eth_getBlockByNumber + ALCHEMY_CU.eth_call);
  assert.deepEqual(snap.chains.monad.top[0], { caller: 'metrics', method: 'eth_getLogs', calls: 1, cu: ALCHEMY_CU.eth_getLogs });
  assert.equal(snap.chains.sepolia.top[0].caller, 'other');
  assert.equal(Object.keys(snap.chains).sort().join(), 'monad,sepolia', 'unknown hosts are not parsed or counted');
  assert.doesNotMatch(JSON.stringify(snap), /secret-token|example/, 'no URL, host or token is reported');
});

test('unknown methods cost the eth_call price, and only today and yesterday are kept', async () => {
  let clock = Date.parse('2026-12-03T23:59:00Z');
  const meter = rpcMeter({ chains: { monad }, now: () => clock }), fetch = meter.wrapFetch(fake().fetch);
  await fetch(monad, { method: 'POST', body: JSON.stringify(body('debug_custom')) });
  assert.equal(meter.snapshot().chains.monad.cu, ALCHEMY_CU.eth_call);
  clock = Date.parse('2026-12-04T00:01:00Z');
  await fetch(monad, { method: 'POST', body: JSON.stringify(body('eth_chainId')) });
  const snap = meter.snapshot();
  assert.equal(snap.chains.monad.calls, 1);
  assert.equal(snap.yesterday.monad.calls, 1);
  clock = Date.parse('2026-12-06T00:01:00Z');
  await fetch(monad, { method: 'POST', body: JSON.stringify(body('eth_chainId')) });
  assert.equal(meter.snapshot().yesterday, null);
});

test('timers started inside a labelled run keep the label', async () => {
  const meter = rpcMeter({ chains: { monad } }), fetch = meter.wrapFetch(fake().fetch);
  await new Promise<void>(done => meter.run('court-keeper', () => {
    setTimeout(async () => { await fetch(monad, { method: 'POST', body: JSON.stringify(body('eth_blockNumber')) }); done(); }, 1);
  }));
  assert.equal(meter.snapshot().chains.monad.top[0].caller, 'court-keeper');
});

test('a malformed body is passed through and counted as one unknown call', async () => {
  const meter = rpcMeter({ chains: { monad } }), base = fake(), fetch = meter.wrapFetch(base.fetch);
  await fetch(monad, { method: 'POST', body: 'not json' });
  await fetch(monad, { method: 'GET' });
  assert.equal(base.seen.length, 2);
  assert.equal(meter.snapshot().chains.monad.calls, 2);
});

test('a chain with a pace waits so its units per second stay under the cap', async () => {
  let clock = 0;
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(Math.round(ms)); clock += ms; };
  const meter = rpcMeter({ chains: { monad, sepolia }, now: () => clock, sleep, pace: { monad: { unitsPerSecond: 100, burst: 100 } } });
  const fetch = meter.wrapFetch(fake().fetch);
  const logs = () => fetch(monad, { method: 'POST', body: JSON.stringify(body('eth_getLogs')) });
  await logs();
  assert.deepEqual(waits, [], 'within the burst');
  await logs();
  assert.deepEqual(waits, [500], '75 units over the remaining 25 wait half a second');
  clock += 10_000;
  await logs();
  assert.deepEqual(waits, [500], 'the bucket refills over time');
  await fetch(monad, { method: 'POST', body: JSON.stringify([body('eth_getLogs'), body('eth_getLogs', 2)]) });
  assert.equal(waits.at(-1), 1250, 'a batch is paced by its total');
  await fetch(sepolia, { method: 'POST', body: JSON.stringify(body('eth_getLogs')) });
  await fetch(monad, { method: 'POST', body: JSON.stringify(body('eth_chainId')) });
  assert.equal(waits.length, 2, 'unpaced chains and free methods do not wait');
});

test('concurrent requests queue behind each other instead of bursting', async () => {
  let clock = 0;
  const waits: number[] = [];
  const meter = rpcMeter({ chains: { monad }, now: () => clock, sleep: async (ms: number) => { waits.push(Math.round(ms)); },
    pace: { monad: { unitsPerSecond: 250, burst: 300 } } });
  const fetch = meter.wrapFetch(fake().fetch);
  await Promise.all(Array.from({ length: 8 }, () => fetch(monad, { method: 'POST', body: JSON.stringify(body('eth_getLogs')) })));
  assert.deepEqual(waits, [300, 600, 900, 1200]);
});

test('the hourly line names the largest spenders', async () => {
  let clock = Date.parse('2026-12-04T10:00:00Z');
  const meter = rpcMeter({ chains: { monad }, now: () => clock }), fetch = meter.wrapFetch(fake().fetch);
  for (let i = 0; i < 3; i++) await meter.run('metrics', () => fetch(monad, { method: 'POST', body: JSON.stringify(body('eth_getLogs')) }));
  const line = meter.line();
  assert.match(line, /^\[rpc\] monad today 3 calls, 225 units; top: metrics eth_getLogs 3 \(225\)/);
});
