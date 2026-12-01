import { ArrowRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { EXAMPLE_POOLS, conditionalChance, priorChance, type ExamplePool } from './example-pools';
import { BRAND_LEVELS, EXTENT, HEIGHT_SCALE, LEVELS, camera, contourSegments, createField, fillField, height, hillsAt, lerp,
  makePlan, sectionProfile, smooth, type Hill, type Plan } from './joint-field';

type View = 'market' | 'assume';
type Point = [number, number];
const IVORY = '#f5f4ec', IVORY_2 = '#babfb6', LIME = '#d9f76d';
const RISE_MS = 1200, MERGE_AT = 2800, SUBSIDE_MS = 1200, CUT_OFF = EXTENT + 0.4;
// One cycle per example: two hills rise, hold, spiral together into one peak, show the joint price, cut it open to
// show the "if", then subside flat before the next pair rises.
const timeline = (plan: Plan) => {
  const joined = MERGE_AT + plan.mergeMs;
  return { joined, assume: joined + 2400, release: joined + 4800, subside: joined + 5400, next: joined + 5400 + SUBSIDE_MS + 300 };
};
const describe = (pool: ExamplePool) => `Example pool. ${pool.a}: ${pool.pa.toFixed(2)}. ${pool.b}: ${pool.pb.toFixed(2)}. `
  + `Both: ${pool.ab.toFixed(2)}. ${pool.cond}, ${pool.target}: ${conditionalChance(pool).toFixed(2)}, was ${priorChance(pool).toFixed(2)}.`;

// Lime is kept for the joint peak; a single question's summit is ivory.
function bead(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, joint = false) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  if (joint) { g.addColorStop(0, '#f4ffd0'); g.addColorStop(0.45, LIME); g.addColorStop(1, '#8eae32'); }
  else { g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, IVORY); g.addColorStop(1, '#9ea59c'); }
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
}

type Line = { text: string; big?: boolean };
// A hairline leader from a point to a small block of figures. The text stays on screen and the leader always ends
// at the block, never through it: beside its nearest line when the block is right-aligned in a corner, straight up to its
// foot when the point sits below the block, otherwise beside the first line.
function callout(ctx: CanvasRenderingContext2D, width: number, anchor: Point, to: Point, lines: Line[], align: 'left' | 'right', alpha: number, accent: boolean, attach: 'side' | 'under' | 'over' = 'side') {
  if (alpha <= 0.01) return;
  const dir = align === 'left' ? 1 : -1, font = (l: Line) => l.big ? '500 26px "IBM Plex Mono"' : '400 12px "IBM Plex Mono"';
  const widths = lines.map(l => { ctx.font = font(l); return ctx.measureText(l.text).width; }), wide = Math.max(...widths);
  let x = to[0] + dir * 22, y = to[1] - 14;
  const top = y;
  const gutter = width < 900 ? 16 : Math.min(40, width * 0.03);
  if (align === 'left' && x + wide > width - gutter) x = width - gutter - wide;
  if (align === 'right' && x - wide < gutter) x = gutter + wide;
  ctx.globalAlpha = alpha; ctx.textAlign = align;
  // The first and last lines are the block's edges nearest a point above or below it.
  let lastLeft = x, lastMid = top;
  const firstLeft = align === 'left' ? x : x - widths[0], firstMid = top - 4;
  lines.forEach((l, i) => {
    ctx.font = font(l); ctx.fillStyle = l.big ? (accent ? LIME : IVORY) : IVORY_2;
    lastLeft = align === 'left' ? x : x - widths[i];
    if (l.big) { y += 12; ctx.fillText(l.text, x, y + 16); lastMid = y + 7; y += 40; }
    else { ctx.fillText(l.text, x, y); lastMid = y - 4; y += 18; }
  });
  const left = align === 'left' ? x : x - wide, right = left + wide, bottom = y - 10;
  let end: Point, hook = 0;
  if (attach !== 'side' && align === 'right') { end = anchor[1] < top ? [firstLeft - 12, firstMid] : [lastLeft - 12, lastMid]; hook = 6; }
  else if (anchor[1] > bottom && anchor[0] >= left - 8 && anchor[0] <= right + 8) end = [anchor[0], bottom + 6];
  else if (attach === 'under') { end = [left, bottom + 6]; hook = 28; }
  else if (attach === 'over') { end = [left, top - 18]; hook = 28; }
  else { end = [x - dir * 22, top - 4]; hook = dir * 14; }
  ctx.lineWidth = 1; ctx.strokeStyle = accent ? LIME : 'rgba(245,244,236,0.55)';
  ctx.beginPath(); ctx.moveTo(anchor[0], anchor[1]); ctx.lineTo(end[0], end[1]); if (hook) ctx.lineTo(end[0] + hook, end[1]); ctx.stroke();
  ctx.beginPath(); ctx.arc(anchor[0], anchor[1], 2.5, 0, Math.PI * 2); ctx.fillStyle = accent ? LIME : IVORY; ctx.fill();
  ctx.globalAlpha = 1;
}

export default function JointHero({ children, id }: { children: ReactNode; id?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [index, setIndex] = useState(0);
  const [view, setView] = useState<View>('market');
  // The loop reads these refs, so React renders only when the example or the chosen view changes.
  const live = useRef({ index: 0, view: 'market' as View, autoplay: true, restart: 0, next: 0 });
  const pool = EXAMPLE_POOLS[index];

  useEffect(() => {
    const node = canvas.current, ctx = node?.getContext('2d');
    if (!node || !ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const state = live.current;
    if (reduced) state.autoplay = false;
    const field = createField(96), segs: number[] = [];
    let width = 0, heightPx = 0, frame = 0, visible = true, last = performance.now(), start = last;
    let yaw = -0.42, spin = 0, dragging = false, lastX = 0, cut = CUT_OFF, cycles = 0, restartSeen = state.restart;
    let plan = makePlan(EXAMPLE_POOLS[state.index], 1, yaw, null), peakX = 0;

    const resize = () => {
      const rect = node.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
      width = rect.width; heightPx = rect.height;
      node.width = Math.round(width * dpr); node.height = Math.round(heightPx * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const begin = (i: number) => {
      cycles++;
      state.index = i; setIndex(i);
      plan = makePlan(EXAMPLE_POOLS[i], cycles * 7919 + i * 104729, yaw, plan.turn);
      start = performance.now();
    };

    const draw = (now: number) => {
      frame = 0;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (state.restart !== restartSeen) { restartSeen = state.restart; begin(state.next); }
      const tl = timeline(plan);
      let t = now - start;
      if (state.autoplay && t >= tl.next) { begin((state.index + 1) % EXAMPLE_POOLS.length); t = 0; }
      const p = EXAMPLE_POOLS[state.index], small = width < 900;
      let m = 1, rise = 1, labels = 0, joined = 1, viewNow = state.view;
      if (state.autoplay) {
        m = smooth((t - MERGE_AT) / plan.mergeMs);
        rise = smooth(t / RISE_MS) * (1 - smooth((t - tl.subside) / SUBSIDE_MS));
        labels = smooth((t - 600) / 600) * (1 - smooth((t - 2500) / 400));
        joined = smooth((t - tl.joined - 200) / 500) * (1 - smooth((t - tl.subside) / 400));
        const auto: View = t >= tl.assume && t < tl.release ? 'assume' : 'market';
        if (auto !== state.view) { state.view = auto; setView(auto); }
        viewNow = auto;
      }
      if (!dragging) { yaw += spin; spin *= 0.94; if (!reduced && Math.abs(spin) < 0.0003) yaw += dt * 0.04; }
      const cutTarget = viewNow === 'assume' && m > 0.99 ? peakX + 0.04 : CUT_OFF;
      cut += (cutTarget - cut) * (reduced ? 1 : Math.min(1, dt * 3.5));

      ctx.clearRect(0, 0, width, heightPx);
      const scale = (small ? width * 0.29 : Math.min(width * 0.19, heightPx * 0.33)) * lerp(small ? 0.66 : 0.52, 0.92, m);
      const cx = small ? width * 0.5 : width * lerp(0.7, 0.66, m), cy = small ? heightPx * 0.5 : heightPx * 0.38;
      const cam = camera({ yaw, pitch: 0.92, scale, cx, cy });
      const hills: Hill[] = hillsAt(plan, m, rise);
      const peak = fillField(field, hills);
      if (m > 0.99) peakX = peak.x;

      ctx.lineCap = 'round'; ctx.strokeStyle = IVORY;
      LEVELS.forEach((level, i) => {
        if (level > peak.f) return;
        contourSegments(field, level, cut, segs);
        if (!segs.length) return;
        const z = level * HEIGHT_SCALE, brand = BRAND_LEVELS.has(i);
        ctx.globalAlpha = brand ? 0.9 : 0.22 + 0.4 * (i / (LEVELS.length - 1));
        ctx.lineWidth = brand ? 1.5 : 1;
        ctx.beginPath();
        for (let s = 0; s < segs.length; s += 4) {
          const a = cam(segs[s], segs[s + 1], z), b = cam(segs[s + 2], segs[s + 3], z);
          ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
        }
        ctx.stroke();
      });
      if (cut < EXTENT) {
        const profile = sectionProfile(hills, cut, LEVELS[0]), base = LEVELS[0] * HEIGHT_SCALE;
        if (profile.length > 1) {
          ctx.strokeStyle = LIME; ctx.globalAlpha = 0.3; ctx.lineWidth = 1; ctx.beginPath();
          for (let k = 0; k < profile.length; k += 3) {
            const [y, f] = profile[k], top = cam(cut, y, f * HEIGHT_SCALE), foot = cam(cut, y, base);
            ctx.moveTo(top[0], top[1]); ctx.lineTo(foot[0], foot[1]);
          }
          ctx.stroke();
          ctx.globalAlpha = 0.95; ctx.lineWidth = 1.4; ctx.beginPath();
          profile.forEach(([y, f], k) => { const q = cam(cut, y, f * HEIGHT_SCALE); if (k) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
          const a = cam(cut, profile[0][0], base), b = cam(cut, profile[profile.length - 1][0], base);
          ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      if (labels > 0.01) {
        const tops = hills.map(hl => cam(hl.x, hl.y, height(hills, hl.x, hl.y) * HEIGHT_SCALE));
        const aLeft = tops[0][0] <= tops[1][0];
        ([[tops[0], 'A', p.a, p.pa], [tops[1], 'B', p.b, p.pb]] as const).forEach(([pt, tag, text, price], k) => {
          const left = (k === 0) === aLeft;
          bead(ctx, pt[0], pt[1], 5);
          // On narrow screens the two labels take opposite corners so they never overlap.
          const to: Point = small ? (left ? [16 - 22, 36] : [width - 16 + 22, heightPx - 72])
            : [pt[0] + (left ? -56 : 56), pt[1] - 86];
          callout(ctx, width, pt, to, [{ text: `${tag}  ${text}` }, { text: price.toFixed(2), big: true }],
            small ? (left ? 'left' : 'right') : (left ? 'right' : 'left'), labels, false, small ? (left ? 'under' : 'over') : 'side');
        });
      }
      if (m > 0.99 && rise > 0.05) {
        const shown = Math.max(0, Math.min(1, (CUT_OFF - cut) / (CUT_OFF - (peakX + 0.04))));
        // On narrow screens the figures sit in the free space above the model, with a short leader down to the peak.
        const pk = cam(peak.x, peak.y, peak.f * HEIGHT_SCALE), to: Point = small ? [width - 16 + 22, 30] : [pk[0] + 96, pk[1] - 92];
        const side = small ? 'right' as const : 'left' as const, attach = small ? 'under' as const : 'side' as const;
        ctx.globalAlpha = Math.max(joined, shown); bead(ctx, pk[0], pk[1], small ? 6 : 8, true); ctx.globalAlpha = 1;
        callout(ctx, width, pk, to, [{ text: 'A and B together' }, { text: p.ab.toFixed(2), big: true },
          { text: `if unrelated ${(p.pa * p.pb).toFixed(2)}` }], side, joined * (1 - shown), true, attach);
        callout(ctx, width, pk, to, [{ text: `${p.cond},` }, { text: p.target }, { text: conditionalChance(p).toFixed(2), big: true },
          { text: `was ${priorChance(p).toFixed(2)}` }], side, state.autoplay ? Math.min(joined, shown) : shown, true, attach);
      }
      schedule();
    };
    // Draw only while the hero is on screen and the tab is visible.
    const schedule = () => { if (!frame && visible && !document.hidden) frame = requestAnimationFrame(draw); };
    const wake = () => { last = performance.now(); schedule(); };

    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) wake(); });
    observer.observe(node);
    const sized = new ResizeObserver(() => { resize(); wake(); });
    sized.observe(node);
    document.addEventListener('visibilitychange', wake);
    const down = (e: PointerEvent) => { dragging = true; lastX = e.clientX; spin = 0; node.setPointerCapture(e.pointerId); node.dataset.dragging = 'true'; };
    const move = (e: PointerEvent) => { if (!dragging) return; const dx = e.clientX - lastX; yaw -= dx * 0.007; spin = -dx * 0.007; lastX = e.clientX; };
    const up = () => { dragging = false; delete node.dataset.dragging; };
    node.addEventListener('pointerdown', down); node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up); node.addEventListener('pointercancel', up);
    resize(); schedule();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect(); sized.disconnect();
      document.removeEventListener('visibilitychange', wake);
      node.removeEventListener('pointerdown', down); node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up);
    };
  }, []);

  // Choosing a view stops the cycle on the current example, merged. Next example restarts it.
  const choose = (next: View) => { live.current.autoplay = false; live.current.view = next; setView(next); };
  const nextExample = () => {
    const state = live.current, reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const i = (state.index + 1) % EXAMPLE_POOLS.length;
    // The labels change on the click itself; the canvas picks up the new choreography on its next frame.
    state.view = 'market'; setView('market');
    state.index = i; setIndex(i);
    if (reduced) return;
    state.autoplay = true; state.next = i; state.restart++;
  };

  return <section className="joint-hero" id={id} aria-labelledby="hero-title">
    <canvas ref={canvas} className="joint-hero-stage" role="img" aria-label={describe(pool)} />
    <div className="joint-hero-foot">
      <div className="joint-hero-copy">{children}</div>
      <div className="joint-hero-controls">
        <div className="joint-hero-row">
          <div className="joint-hero-lens" role="group" aria-label="Example pool view">
            <button type="button" aria-pressed={view === 'market'} onClick={() => choose('market')}>Market view</button>
            <button type="button" aria-pressed={view === 'assume'} onClick={() => choose('assume')}>{pool.cond}</button>
          </div>
          <button type="button" className="joint-hero-next" onClick={nextExample}>Next example <ArrowRight size={16} strokeWidth={1.75} /></button>
        </div>
        <p>Illustrative example pools, not live prices. Monad testnet, test AUSD.</p>
      </div>
    </div>
  </section>;
}
