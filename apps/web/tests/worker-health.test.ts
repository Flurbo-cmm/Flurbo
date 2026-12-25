import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workerHealth } from '../server/worker-health.mjs';

const now = 1_800_000_000, iso = (t: number) => new Date(t * 1000).toISOString();
const settlement = (over: object = {}) => ({ enabled: true, lastFinishedAt: iso(now - 60), events: {}, captures: {}, ...over });
const check = (status: any, startedAt = now - 86400) => workerHealth({ hybrid_settlement: status }, { now, startedAt });

test('a fresh worker without problems is healthy and a disabled worker is ignored', () => {
  assert.deepEqual(check(settlement()), { ok: true, problems: [] });
  assert.equal(check('disabled').ok, true);
  assert.equal(check(undefined).ok, true);
});

test('a worker that stopped finishing cycles is unhealthy, with time to start', () => {
  assert.equal(check(settlement({ lastFinishedAt: iso(now - 901) })).ok, false);
  assert.equal(check(settlement({ lastFinishedAt: null })).ok, false);
  assert.equal(check(settlement({ lastFinishedAt: null }), now - 60).ok, true);
});

test('lasting errors and missing readings are unhealthy, short ones are not', () => {
  const failing = (age: number) => settlement({ events: { 'flb-3': { pool: { stage: 'snapshot', code: 'SNAPSHOT_FAILED', since: iso(now - age) } } } });
  assert.equal(check(failing(600)).ok, true);
  assert.match(check(failing(1801)).problems[0], /flb-3 snapshot SNAPSHOT_FAILED/);
  const missing = (age: number, state = 'missing') => settlement({ captures: { 'flb-3-0': { state, opensAt: now - age, closesAt: now + 3600 } } });
  assert.equal(check(missing(600)).ok, true);
  assert.match(check(missing(1801)).problems[0], /flb-3-0/);
  assert.equal(check(missing(1801, 'held')).ok, false);
  assert.equal(check(missing(1801, 'captured')).ok, true);
});
