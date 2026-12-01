import type { ExamplePool } from './example-pools';

// The landing hero is one landscape. Each question is a hill, and every line drawn is a height line of the same
// surface, so when two hills meet their rings bridge and fuse into one peak instead of crossing.
export type Hill = { x: number; y: number; su: number; sv: number; angle: number; amp: number };
export type Field = { grid: number; cell: number; values: Float32Array };
export type Peak = { x: number; y: number; f: number };
export type Plan = {
  across: number; spread: number; swirl: number; turn: number; mergeMs: number;
  a: Omit<Hill, 'x' | 'y'>; b: Omit<Hill, 'x' | 'y'>;
};

export const EXTENT = 2.5;
export const HEIGHT_SCALE = 0.5;
export const LEVELS: readonly number[] = Array.from({ length: 15 }, (_, i) => 0.16 + i * 0.11);
// Three heavier levels echo the three rings of the logo.
export const BRAND_LEVELS: ReadonlySet<number> = new Set([1, 5, 10]);

export const smooth = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * x * (x * (x * 6 - 15) + 10); };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpAngle = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

function random(seed: number) {
  let a = Math.imul(seed ^ 0x9e3779b9, 2654435761);
  return () => {
    a |= 0; a = a + 0x6d2b79f5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function height(hills: readonly Hill[], x: number, y: number) {
  let f = 0;
  for (const h of hills) {
    const c = Math.cos(h.angle), s = Math.sin(h.angle), dx = x - h.x, dy = y - h.y;
    const u = (dx * c + dy * s) / h.su, v = (dy * c - dx * s) / h.sv;
    f += h.amp * Math.exp(-0.5 * (u * u + v * v));
  }
  return f;
}

export function createField(grid = 96): Field {
  return { grid, cell: (2 * EXTENT) / (grid - 1), values: new Float32Array(grid * grid) };
}

// Samples the surface on the grid and returns its highest point. Far points add nothing and skip the exponential.
export function fillField(field: Field, hills: readonly Hill[]): Peak {
  const { grid, cell, values } = field;
  const hs = hills.map(h => { const c = Math.cos(h.angle), s = Math.sin(h.angle);
    return { x: h.x, y: h.y, uc: c / h.su, us: s / h.su, vc: c / h.sv, vs: s / h.sv, amp: h.amp }; });
  let best = -1, bx = 0, by = 0;
  for (let j = 0; j < grid; j++) {
    const y = -EXTENT + j * cell, row = j * grid;
    for (let i = 0; i < grid; i++) {
      const x = -EXTENT + i * cell;
      let f = 0;
      for (const h of hs) {
        const dx = x - h.x, dy = y - h.y, u = dx * h.uc + dy * h.us, v = dy * h.vc - dx * h.vs, r = u * u + v * v;
        if (r < 18) f += h.amp * Math.exp(-0.5 * r);
      }
      values[row + i] = f;
      if (f > best) { best = f; bx = x; by = y; }
    }
  }
  return { x: bx, y: by, f: best };
}

// Marching squares for one level, as flat [x1, y1, x2, y2, ...] segments. With a cut, only x <= cut is kept.
export function contourSegments(field: Field, level: number, cut = Infinity, out: number[] = []): number[] {
  const { grid, cell, values } = field;
  out.length = 0;
  const point = (n: number, x: number, y: number, a: number, b: number, c: number, d: number): [number, number] =>
    n === 0 ? [x + (level - a) / (b - a) * cell, y] : n === 1 ? [x + cell, y + (level - b) / (c - b) * cell]
      : n === 2 ? [x + (level - d) / (c - d) * cell, y + cell] : [x, y + (level - a) / (d - a) * cell];
  const emit = (p: number, q: number, x: number, y: number, a: number, b: number, c: number, d: number) => {
    let [ax, ay] = point(p, x, y, a, b, c, d), [bx, by] = point(q, x, y, a, b, c, d);
    if (ax > cut && bx > cut) return;
    if (ax > cut) { const t = (cut - bx) / (ax - bx); ay = by + (ay - by) * t; ax = cut; }
    else if (bx > cut) { const t = (cut - ax) / (bx - ax); by = ay + (by - ay) * t; bx = cut; }
    out.push(ax, ay, bx, by);
  };
  for (let j = 0; j < grid - 1; j++) {
    const row = j * grid, y = -EXTENT + j * cell;
    for (let i = 0; i < grid - 1; i++) {
      const a = values[row + i], b = values[row + i + 1], c = values[row + grid + i + 1], d = values[row + grid + i];
      const k = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0);
      if (k === 0 || k === 15) continue;
      const x = -EXTENT + i * cell;
      switch (k) {
        case 1: case 14: emit(3, 0, x, y, a, b, c, d); break;
        case 2: case 13: emit(0, 1, x, y, a, b, c, d); break;
        case 3: case 12: emit(3, 1, x, y, a, b, c, d); break;
        case 4: case 11: emit(1, 2, x, y, a, b, c, d); break;
        case 6: case 9: emit(0, 2, x, y, a, b, c, d); break;
        case 7: case 8: emit(2, 3, x, y, a, b, c, d); break;
        default: {
          // Saddles: the cell centre decides which diagonal corners connect.
          if ((k === 5) === ((a + b + c + d) / 4 > level)) { emit(0, 1, x, y, a, b, c, d); emit(2, 3, x, y, a, b, c, d); }
          else { emit(3, 0, x, y, a, b, c, d); emit(1, 2, x, y, a, b, c, d); }
        }
      }
    }
  }
  return out;
}

// The surface's profile along the cut, as [y, height] points above the lowest level.
export function sectionProfile(hills: readonly Hill[], cut: number, minLevel: number, step = 0.03): [number, number][] {
  const points: [number, number][] = [];
  for (let y = -EXTENT; y <= EXTENT; y += step) { const f = height(hills, cut, y); if (f >= minLevel) points.push([y, f]); }
  return points;
}

// Each example gets its own choreography: where the hills start, how they spiral in, their shapes, and how the
// joint peak sits when they settle. The approach stays roughly across the screen (facing is the camera yaw) so
// the two labels never collide, and each settled peak faces well away from the last.
export function makePlan(pool: ExamplePool, seed: number, facing: number, prevTurn: number | null): Plan {
  const rnd = random(seed), ridge = rnd() * Math.PI;
  return {
    across: -facing + (rnd() - 0.5) * 0.5, spread: 1.35 + rnd() * 0.3,
    swirl: (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.8),
    turn: prevTurn === null ? rnd() * Math.PI * 2 : prevTurn + 2 + rnd() * 2.3,
    a: { su: 0.42 + 0.2 * rnd(), sv: 0.3 + 0.1 * rnd(), angle: ridge, amp: 0.55 + 0.5 * pool.pa },
    b: { su: 0.42 + 0.2 * rnd(), sv: 0.3 + 0.1 * rnd(), angle: ridge + Math.PI / 2 + (rnd() - 0.5) * 0.7, amp: 0.55 + 0.5 * pool.pb },
    mergeMs: 2600 + rnd() * 700,
  };
}

// The two hills at merge progress m (0 apart, 1 joined), scaled by rise (0 flat, 1 full height).
export function hillsAt(plan: Plan, m: number, rise: number): Hill[] {
  const ang = plan.across + plan.swirl * m, c = Math.cos(plan.turn), s = Math.sin(plan.turn);
  const joint = (x: number, y: number) => [x * c - y * s, x * s + y * c];
  const ja = joint(-0.08, 0.06), jb = joint(0.24, -0.18);
  const ca = [-plan.spread * Math.cos(ang), -plan.spread * Math.sin(ang)], cb = [-ca[0], -ca[1]];
  return [
    { x: lerp(ca[0], ja[0], m), y: lerp(ca[1], ja[1], m), su: lerp(plan.a.su, 0.74, m), sv: lerp(plan.a.sv, 0.6, m),
      angle: lerpAngle(plan.a.angle, plan.turn, m), amp: lerp(plan.a.amp, 0.95, m) * rise },
    { x: lerp(cb[0], jb[0], m), y: lerp(cb[1], jb[1], m), su: lerp(plan.b.su, 0.34, m), sv: lerp(plan.b.sv, 0.27, m),
      angle: lerpAngle(plan.b.angle, plan.turn + 0.5, m), amp: lerp(plan.b.amp, 0.85, m) * rise },
  ];
}

// A perspective camera: yaw turns the landscape, pitch tilts it toward the viewer.
export function camera({ yaw, pitch, scale, cx, cy, dist = 7 }: { yaw: number; pitch: number; scale: number; cx: number; cy: number; dist?: number }) {
  const cyaw = Math.cos(yaw), syaw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return (x: number, y: number, z: number): [number, number] => {
    const x1 = x * cyaw - y * syaw, y1 = x * syaw + y * cyaw, depth = y1 * sp + z * cp, k = dist / (dist - depth);
    return [cx + x1 * scale * k, cy + (y1 * cp - z * sp) * scale * k];
  };
}
