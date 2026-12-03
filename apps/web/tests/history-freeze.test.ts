import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freezableHistory } from '../server/history-freeze.mjs';

const pool = '0x' + 'ab'.repeat(20), key = `flurbo:pilot:index:v1:${pool}`, closesAt = 1_000_000;
function setup({ clock = closesAt + 60, stored = null as any, blockTimes = {} as Record<number, number>, scanned = (n: number) => ({}) as any } = {}) {
  const kv = new Map<string, string>(), gets: string[] = [], times: number[] = [];
  if (stored) kv.set(key, JSON.stringify(stored));
  let scans = 0, opened = 0;
  const history = freezableHistory({ pool: pool.toUpperCase().replace('0X', '0x'), closesAt, now: () => clock,
    command: async (op: string, name: string) => { if (op === 'GET') { gets.push(name); return kv.get(name) ?? null; } return null; },
    blockTime: async (block: number) => { times.push(block); return blockTimes[block] ?? 0; },
    open: async () => { opened++; return { refresh: async () => { scans++; const value = { through: 100 * scans, target: 100 * scans + 50, logs: [], ...scanned(scans) };
      kv.set(key, JSON.stringify(value)); return { ...value, complete: false }; } }; } });
  return { history, gets, times, counts: () => ({ scans, opened }), setClock: (t: number) => { clock = t; } };
}

test('an open pool scans normally and never reads its stored index for freezing', async () => {
  const s = setup({ clock: closesAt - 10 });
  await s.history.refresh(); await s.history.refresh();
  assert.equal(s.counts().scans, 2);
  assert.deepEqual(s.gets, []);
  assert.deepEqual(s.times, []);
});

test('a closed pool whose stored index has passed the close time is not scanned', async () => {
  const s = setup({ stored: { through: 500, target: 900, logs: [{ name: 'Traded', block: 400 }] }, blockTimes: { 500: closesAt + 1 } });
  const first = await s.history.refresh();
  assert.equal(s.counts().opened, 0, 'no scanner is even built');
  assert.equal(first.complete, true);
  assert.equal(first.target, 500);
  assert.equal(first.logs.length, 1);
  s.gets.length = 0; s.times.length = 0;
  await s.history.refresh();
  assert.deepEqual([s.gets, s.times], [[], []], 'frozen in memory');
});

test('a closed pool keeps scanning until its index passes the close time, then freezes', async () => {
  const s = setup({ stored: { through: 100, target: 150, logs: [] }, blockTimes: { 100: closesAt - 50, 200: closesAt - 5, 300: closesAt + 5 } });
  await s.history.refresh();
  await s.history.refresh();
  const third = await s.history.refresh();
  assert.equal(s.counts().scans, 3);
  assert.equal(third.complete, false, 'the scan that crossed the close reports as it was');
  const fourth = await s.history.refresh();
  assert.equal(s.counts().scans, 3);
  assert.equal(fourth.complete, true);
  assert.equal(fourth.through, 300);
});

test('a settlement event freezes the index whatever its block time', async () => {
  const s = setup({ stored: { through: 100, target: 150, logs: [{ name: 'Delivered', block: 90 }] } });
  assert.equal((await s.history.refresh()).complete, true);
  assert.equal(s.counts().scans, 0);
  const t = setup({ stored: { through: 100, target: 150, logs: [{ name: 'Resolved', block: 90 }] } });
  assert.equal((await t.history.refresh()).complete, true);
  assert.deepEqual(t.times, [], 'no block read is needed for a settled index');
});

test('a missing or unreadable stored index scans', async () => {
  const s = setup({ stored: null });
  await s.history.refresh();
  assert.equal(s.counts().scans, 1);
});
