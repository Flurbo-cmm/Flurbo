import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXAMPLE_POOLS, conditionalChance, priorChance } from '../src/landing/example-pools.ts';
import { BRAND_LEVELS, EXTENT, LEVELS, contourSegments, createField, fillField, height, hillsAt, makePlan, sectionProfile } from '../src/landing/joint-field.ts';

const angleGap = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

test('every example pool is a coherent pair of chances', () => {
  assert.equal(EXAMPLE_POOLS.length, 6);
  for (const pool of EXAMPLE_POOLS) {
    assert.ok(pool.ab <= Math.min(pool.pa, pool.pb), `${pool.a}: together cannot exceed either chance`);
    assert.ok(pool.ab >= pool.pa + pool.pb - 1, `${pool.a}: together cannot fall below the overlap floor`);
    assert.ok(['a', 'b'].includes(pool.given));
    assert.match(pool.cond, /^If /);
  }
  assert.deepEqual(EXAMPLE_POOLS.map(pool => conditionalChance(pool).toFixed(2)), ['0.44', '0.55', '0.53', '0.67', '0.45', '0.73']);
  assert.deepEqual(EXAMPLE_POOLS.map(pool => priorChance(pool).toFixed(2)), ['0.35', '0.40', '0.38', '0.30', '0.52', '0.58']);
});

test('an assumption can lower a chance as well as raise it', () => {
  assert.ok(EXAMPLE_POOLS.some(pool => conditionalChance(pool) < priorChance(pool)));
  assert.ok(EXAMPLE_POOLS.some(pool => conditionalChance(pool) > priorChance(pool)));
});

test('a single hill draws one ring at the radius its level implies', () => {
  const field = createField(96);
  fillField(field, [{ x: 0, y: 0, su: 0.5, sv: 0.5, angle: 0, amp: 1 }]);
  const segs = contourSegments(field, 0.5);
  assert.ok(segs.length > 40);
  const expected = 0.5 * Math.sqrt(-2 * Math.log(0.5));
  for (let i = 0; i < segs.length; i += 2) assert.ok(Math.abs(Math.hypot(segs[i], segs[i + 1]) - expected) < 0.02);
});

test('cutting the model keeps only the near half', () => {
  const field = createField(96);
  fillField(field, [{ x: 0, y: 0, su: 0.6, sv: 0.4, angle: 0.3, amp: 1 }]);
  const whole = contourSegments(field, 0.3), half = contourSegments(field, 0.3, 0);
  assert.ok(half.length > 0 && half.length < whole.length);
  for (let i = 0; i < half.length; i += 2) assert.ok(half[i] <= 1e-9);
});

test('the levels rise evenly and three of them echo the logo rings', () => {
  assert.equal(LEVELS.length, 15);
  for (let i = 1; i < LEVELS.length; i++) assert.ok(LEVELS[i] > LEVELS[i - 1]);
  assert.equal(BRAND_LEVELS.size, 3);
});

test('hills start apart, rise from flat and settle into one higher peak', () => {
  const plan = makePlan(EXAMPLE_POOLS[0], 7, 0, null);
  const apart = hillsAt(plan, 0, 1), flat = hillsAt(plan, 0, 0), joined = hillsAt(plan, 1, 1);
  assert.ok(Math.abs(Math.hypot(apart[0].x - apart[1].x, apart[0].y - apart[1].y) - 2 * plan.spread) < 1e-9);
  assert.deepEqual(flat.map(h => h.amp), [0, 0]);
  assert.ok(Math.hypot(joined[0].x - joined[1].x, joined[0].y - joined[1].y) < 0.6);
  const field = createField(96);
  const peakApart = fillField(field, apart).f, peakJoined = fillField(field, joined).f;
  assert.ok(peakJoined > peakApart + 0.3, 'the joint peak stands above either hill');
  for (const h of apart) assert.ok(Math.abs(h.x) + h.su * 2 < EXTENT + 1, 'hills start inside the drawn area');
});

test('a likelier question makes a taller hill', () => {
  const pool = EXAMPLE_POOLS[0], plan = makePlan(pool, 11, 0, null), [a, b] = hillsAt(plan, 0, 1);
  assert.equal(pool.pa > pool.pb, a.amp > b.amp);
});

test('every example merges differently, and back to back merges never settle alike', () => {
  const same = makePlan(EXAMPLE_POOLS[1], 42, 0.3, 1);
  assert.deepEqual(makePlan(EXAMPLE_POOLS[1], 42, 0.3, 1), same, 'a seed always gives the same choreography');
  let prev: number | null = null;
  const plans = EXAMPLE_POOLS.map((pool, i) => { const p = makePlan(pool, 100 + i * 7919, 0, prev); prev = p.turn; return p; });
  for (let i = 1; i < plans.length; i++) assert.ok(angleGap(plans[i].turn, plans[i - 1].turn) > 1.9);
  assert.ok(new Set(plans.map(p => Math.sign(p.swirl))).size === 2 || plans.length < 3, 'both spiral directions occur');
  assert.ok(new Set(plans.map(p => p.mergeMs.toFixed(0))).size > 1);
});

test('the cut section follows the surface', () => {
  const plan = makePlan(EXAMPLE_POOLS[2], 3, 0, null), hills = hillsAt(plan, 1, 1);
  const profile = sectionProfile(hills, 0.1, LEVELS[0]);
  assert.ok(profile.length > 10);
  for (const [y, f] of profile) { assert.ok(f >= LEVELS[0]); assert.ok(Math.abs(height(hills, 0.1, y) - f) < 1e-12); }
});
