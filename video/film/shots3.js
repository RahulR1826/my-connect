// MY CONNECT — submission film v3: product-led. The real app is the main visual.
// Flat UI footage on one stage, controlled crops and smooth zooms. One typeface (Schibsted Grotesk),
// indigo = focus, amber = ringing, green = saved. No glow, no grain, no 3D props.
// Every frame is a pure function of t. Captures come from the preview database (media/app, 2400x1350).
import { W, H, clamp, lerp, rng, outCubic, inOutCubic } from './lib.js';

// ---------------------------------------------------------------- design tokens
export const T = {
  canvas: '#E9ECF3', ink: '#121A33', ink2: '#5A6380', ink3: '#9AA1B8', line: 'rgba(18,26,51,0.10)',
  indigo: '#3949D6', amber: '#E0940A', green: '#0D8A5E', white: '#FFFFFF', font: 'Schibsted',
};
export const STAGE = { x: 160, y: 56, w: 1600, h: 900, r: 16 };    // 16:9, generous margins
export const CAP = { x: 160, y: 1012, sz: 38 };                    // caption baseline
const SRC = { w: 2400, h: 1350 };

export const DURATION = 24;
const APP = ['call_incoming', 'call_live', 'disposition', 'disposition_filled', 'saved_toast', 'lead_timeline', 'campaign_form'];
export const IM = {}; let GLYPH = null;

export async function init(E, extra = []) {
  await Promise.all([
    ...[...APP, ...extra].map(async k => { const im = new Image(); im.src = `/media/app/${k}.png`; await im.decode(); IM[k] = im; }),
    (async () => { GLYPH = new Path2D((await (await fetch('/media/logo_glyph.json')).json()).d); })(),
  ]);
}

// ---------------------------------------------------------------- primitives
const F = (w, sz) => `${w} ${sz}px ${T.font}`;
export function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
export function text(g, s, x, y, o = {}) {
  g.save(); g.globalAlpha *= o.a ?? 1; g.font = F(o.w ?? 600, o.sz ?? 24); g.fillStyle = o.col ?? T.ink;
  g.textAlign = o.al ?? 'left'; g.textBaseline = o.bl ?? 'alphabetic'; g.fillText(s, x, y); const m = g.measureText(s).width; g.restore(); return m;
}
export const tw = (g, s, w, sz) => { g.save(); g.font = F(w, sz); const m = g.measureText(s).width; g.restore(); return m; };

// Camera over a capture: keys [[t, cx, cy, w]], eased between keys; rect kept inside the image.
export function camAt(lt, keys) {
  let k = keys[0].slice(1);
  for (let i = 0; i < keys.length - 1; i++) {
    const [ta, ...a] = keys[i], [tb, ...b] = keys[i + 1];
    if (lt >= tb) { k = b; continue; }
    if (lt > ta) { const e = inOutCubic((lt - ta) / (tb - ta)); k = a.map((v, j) => lerp(v, b[j], e)); }
    break;
  }
  let [cx, cy, w] = k; w = Math.min(w, SRC.w); const h = w * 9 / 16;
  cx = clamp(cx, w / 2, SRC.w - w / 2); cy = clamp(cy, h / 2, SRC.h - h / 2);
  return { x: cx - w / 2, y: cy - h / 2, w, h, s: STAGE.w / w };
}
export const toStage = (v, x, y) => [STAGE.x + (x - v.x) * v.s, STAGE.y + (y - v.y) * v.s];

export function stageCard(g, a = 1) {
  g.save(); g.globalAlpha = a;
  g.shadowColor = 'rgba(18,26,51,0.10)'; g.shadowBlur = 48; g.shadowOffsetY = 18;
  rr(g, STAGE.x, STAGE.y, STAGE.w, STAGE.h, STAGE.r); g.fillStyle = T.white; g.fill();
  g.restore();
}
export function stageClip(g) { g.save(); rr(g, STAGE.x, STAGE.y, STAGE.w, STAGE.h, STAGE.r); g.clip(); }
export function stageEdge(g) { g.save(); rr(g, STAGE.x + 0.5, STAGE.y + 0.5, STAGE.w - 1, STAGE.h - 1, STAGE.r); g.strokeStyle = T.line; g.lineWidth = 1; g.stroke(); g.restore(); }
// Draw a capture through the camera; dy shifts an image so its layout lines up with another (world coords).
export function footage(g, v, key, a = 1, dy = 0) {
  if (a <= 0) return; g.save(); g.globalAlpha *= a;
  g.drawImage(IM[key], v.x, v.y - dy, v.w, v.h, STAGE.x, STAGE.y, STAGE.w, STAGE.h); g.restore();
}
// Focus box: dims the rest of the stage a little and outlines the element. No glow.
export function focus(g, v, box, col, a, o = {}) {
  if (a <= 0) return; const pad = (o.pad ?? 10);
  let [x0, y0] = toStage(v, box[0], box[1]), [x1, y1] = toStage(v, box[0] + box[2], box[1] + box[3]);
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  g.save(); g.globalAlpha = a;
  if (o.dim !== 0) { g.beginPath(); g.rect(STAGE.x, STAGE.y, STAGE.w, STAGE.h); g.roundRect(x0, y0, x1 - x0, y1 - y0, 14); g.fillStyle = `rgba(18,26,51,${o.dim ?? 0.22})`; g.fill('evenodd'); }
  g.globalAlpha = a * (o.pulse ?? 1); rr(g, x0, y0, x1 - x0, y1 - y0, 14); g.strokeStyle = col; g.lineWidth = 4; g.stroke();
  g.restore();
}
// Pointer: plain arrow, press shrinks it, a thin ring marks the click.
export function pointer(g, x, y, lt, tClick, a = 1) {
  if (a <= 0) return; const press = Math.exp(-Math.abs(lt - tClick) * 14), rp = rng(lt, tClick, tClick + 0.45);
  if (rp > 0 && rp < 1) { g.save(); g.globalAlpha = a * (1 - rp) * 0.6; g.strokeStyle = T.ink; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 6 + 26 * outCubic(rp), 0, Math.PI * 2); g.stroke(); g.restore(); }
  const s = 1.25 * (1 - 0.14 * press);
  g.save(); g.globalAlpha = a; g.translate(x, y); g.scale(s, s);
  g.shadowColor = 'rgba(18,26,51,0.25)'; g.shadowBlur = 6; g.shadowOffsetY = 2;
  g.fillStyle = T.ink; g.strokeStyle = T.white; g.lineWidth = 2; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 26); g.lineTo(7, 20); g.lineTo(12, 31); g.lineTo(16.5, 29); g.lineTo(11.5, 18.5); g.lineTo(20, 18.5); g.closePath(); g.stroke(); g.fill();
  g.restore();
}
// Pointer path between stage points, eased; returns [x, y].
export function glide(lt, pts) {
  let p = pts[0].slice(1);
  for (let i = 0; i < pts.length - 1; i++) {
    const [ta, ...a] = pts[i], [tb, ...b] = pts[i + 1];
    if (lt >= tb) { p = b; continue; } if (lt > ta) { const e = inOutCubic((lt - ta) / (tb - ta)); p = a.map((u, j) => lerp(u, b[j], e)); } break;
  }
  return p;
}

// ---------------------------------------------------------------- caption row: outcome phrase, tag line, journey rail
export function caption(g, s, lt, t0 = 0.15) {
  const words = s.split(' '); let x = CAP.x;
  words.forEach((w, i) => {
    const p = outCubic(rng(lt, t0 + i * 0.04, t0 + i * 0.04 + 0.3));
    text(g, w, x, CAP.y + (1 - p) * 12, { w: 700, sz: CAP.sz, a: p, col: T.cap ?? T.ink }); x += tw(g, w + ' ', 700, CAP.sz);
  });
}
export function tagline(g, s, lt, col = T.ink3, t0 = 0.35) {
  const a = rng(lt, t0, t0 + 0.3); if (a <= 0) return;
  g.save(); g.globalAlpha = a; g.fillStyle = col; g.beginPath(); g.arc(CAP.x + 6, CAP.y + 36, 5, 0, Math.PI * 2); g.fill(); g.restore();
  text(g, s, CAP.x + 20, CAP.y + 44, { w: 500, sz: 22, col: T.cap2 ?? T.ink2, a });
}
const STEPS = ['Route', 'Ring', 'Answer', 'Outcome', 'Saved'];
export function rail(g, cur, a = 1) {
  if (a <= 0) return; const gap = 34, sz = 22;
  const ws = STEPS.map(s => tw(g, s, 600, sz)); let x = STAGE.x + STAGE.w - (ws.reduce((m, v) => m + v, 0) + gap * (STEPS.length - 1) + 24 * STEPS.length);
  const y = CAP.y - 4;
  STEPS.forEach((s, i) => {
    const done = i < cur, now = i === cur, col = now ? (T.cap ?? T.ink) : done ? (T.capAcc ?? T.indigo) : T.ink3;
    g.save(); g.globalAlpha = a; g.beginPath(); g.arc(x + 7, y - 7, 7, 0, Math.PI * 2);
    if (now || done) { g.fillStyle = now ? T.indigo : T.indigo; g.fill(); } else { g.strokeStyle = T.ink3; g.lineWidth = 2; g.stroke(); }
    g.restore();
    text(g, s, x + 22, y, { w: now ? 700 : 600, sz, col, a }); x += 24 + ws[i] + gap;
  });
}

// ---------------------------------------------------------------- logo (the app's own mark: indigo tile, white split arrow)
export function logo(g, x, y, size, a = 1) {
  if (a <= 0) return; g.save(); g.globalAlpha = a; g.translate(x, y); const k = size / 512;
  g.scale(k, k); rr(g, 0, 0, 512, 512, 128); g.fillStyle = T.indigo; g.fill();
  g.translate(102.4, 409.6); g.scale(0.6, -0.6); g.fillStyle = T.white; g.fill(GLYPH); g.restore();
}

// ================================================================= shots
const S = []; const shot = (id, a, b, draw) => S.push({ id, a, b, draw });
const base = (E, P) => { const g = E.bg; g.fillStyle = T.canvas; g.fillRect(0, 0, W, H); return g; };

// ---- 1 · Route: how the central number picks a person (diagram of the rules in callService.js)
shot('route', 0, 4, (E, f, P) => {
  const g = base(E, P), lt = f.lt; stageCard(g); stageClip(g);
  g.translate(STAGE.x + STAGE.w / 2, STAGE.y + STAGE.h / 2 - 10); g.scale(1.25, 1.25);
  const X = -590, cy = 0;
  const nodeA = [X, cy - 80, 340, 160], rules = [X + 400, cy - 170, 460, 340], agent = [X + 920, cy - 80, 260, 160];
  const ap = k => outCubic(rng(lt, k, k + 0.35));
  const card = (r, a, stroke = T.line, lw = 1.5) => { g.save(); g.globalAlpha = a; rr(g, ...r, 14); g.fillStyle = T.white; g.fill(); g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); g.restore(); };
  const wire = (x0, y0, x1, y1, p) => {
    if (p <= 0) return; g.save(); g.strokeStyle = 'rgba(18,26,51,0.16)'; g.lineWidth = 2; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    g.strokeStyle = T.indigo; g.lineWidth = 3; g.beginPath(); g.moveTo(x0, y0); g.lineTo(lerp(x0, x1, p), lerp(y0, y1, p)); g.stroke(); g.restore();
  };
  // caller dials the central number
  card(nodeA, ap(0.1)); text(g, 'Customer calls', nodeA[0] + 24, nodeA[1] + 40, { sz: 20, w: 500, col: T.ink2, a: ap(0.1) });
  text(g, 'Ishita Murthy', nodeA[0] + 24, nodeA[1] + 80, { sz: 28, w: 700, a: ap(0.1) });
  text(g, 'Central number', nodeA[0] + 24, nodeA[1] + 116, { sz: 18, w: 500, col: T.ink2, a: ap(0.5) });
  text(g, '+91 44 4000 1000', nodeA[0] + 24, nodeA[1] + 142, { sz: 22, w: 700, col: T.indigo, a: ap(0.5) });
  wire(nodeA[0] + nodeA[2], cy, rules[0], cy, outCubic(rng(lt, 0.75, 1.1)));
  // rules, checked in order
  card(rules, ap(1.0)); text(g, 'Who should answer?', rules[0] + 24, rules[1] + 44, { sz: 22, w: 700, a: ap(1.0) });
  const R = [['Caller keyed an extension', 'No'], ['Lead owner is free', 'No'], ['Longest-idle free agent', 'Priya']];
  R.forEach(([q, ans], i) => {
    const t0 = 1.35 + i * 0.42, a = ap(1.1), hit = i === 2, res = rng(lt, t0, t0 + 0.2), ry = rules[1] + 100 + i * 78;
    if (hit && res > 0) { g.save(); g.globalAlpha = res; rr(g, rules[0] + 12, ry - 36, rules[2] - 24, 60, 10); g.fillStyle = 'rgba(57,73,214,0.08)'; g.fill(); g.restore(); }
    text(g, String(i + 1), rules[0] + 30, ry, { sz: 22, w: 700, col: hit && res > 0 ? T.indigo : T.ink3, a });
    text(g, q, rules[0] + 62, ry, { sz: 22, w: hit && res > 0 ? 700 : 500, col: T.ink, a });
    text(g, ans, rules[0] + rules[2] - 30, ry, { sz: 22, w: 700, col: hit ? T.indigo : T.ink3, al: 'right', a: res });
  });
  wire(rules[0] + rules[2], cy, agent[0], cy, outCubic(rng(lt, 2.75, 3.05)));
  // agent, ringing
  const ringing = rng(lt, 3.05, 3.2), pulse = 0.55 + 0.45 * Math.cos((lt - 3.05) * 8);
  card(agent, ap(2.9), ringing > 0 ? T.amber : T.line, ringing > 0 ? 3 : 1.5);
  text(g, 'Priya Raman', agent[0] + 24, agent[1] + 48, { sz: 26, w: 700, a: ap(2.9) });
  text(g, 'Ext 1009, Chennai HQ', agent[0] + 24, agent[1] + 80, { sz: 20, w: 500, col: T.ink2, a: ap(2.9) });
  if (ringing > 0) { g.save(); g.globalAlpha = ringing; g.fillStyle = T.amber; g.beginPath(); g.arc(agent[0] + 31, agent[1] + 121, 6, 0, Math.PI * 2); g.globalAlpha = ringing * pulse; g.fill(); g.restore();
    text(g, 'Ringing', agent[0] + 46, agent[1] + 128, { sz: 20, w: 700, col: T.amber, a: ringing }); }
  g.restore(); stageEdge(g);
  caption(g, 'One number, routed to a free agent', lt); tagline(g, 'Routing rules as built. This call shown on the built-in simulator.', lt); rail(g, 0);
});

// ---- 2 · Ring: the real incoming-call card on Priya's dashboard
const DOCK = [1875, 1019, 495, 301], ANSWER = [2008, 1266];
shot('ring', 4, 7, (E, f, P) => {
  const g = base(E, P), lt = f.lt; stageCard(g); stageClip(g);
  const v = camAt(lt, [[0, 1200, 675, 2400], [0.5, 1200, 675, 2400], [1.6, 2000, 1100, 1060]]);
  footage(g, v, 'call_incoming');
  const pulse = 0.6 + 0.4 * Math.cos(lt * 7);
  focus(g, v, DOCK, T.amber, rng(lt, 0.3, 0.6), { pulse, dim: 0.18 });
  const [ax, ay] = toStage(v, ...ANSWER);
  const [px, py] = glide(lt, [[1.7, ax + 260, ay + 170], [2.3, ax, ay]]);
  pointer(g, px, py, lt, 2.45, rng(lt, 1.6, 1.8));
  g.restore(); stageEdge(g);
  caption(g, "Priya's line rings", lt); tagline(g, 'Real screen. Call placed on the built-in simulator.', lt); rail(g, 1);
});

// ---- 3 · Answer: same card, live, recording
const HANGUP = [2273, 1266];
shot('answer', 7, 8.9, (E, f, P) => {
  const g = base(E, P), lt = f.lt; stageCard(g); stageClip(g);
  const v = camAt(lt, [[0, 2000, 1100, 1060], [1.35, 2010, 1110, 1000], [1.9, 1200, 755, 1800]]);
  footage(g, v, 'call_live');
  focus(g, v, [1875, 1083, 495, 237], T.indigo, 1 - rng(lt, 1.35, 1.6), { dim: 0.18 });
  const [hx, hy] = toStage(v, ...HANGUP), [ax, ay] = toStage(v, ...ANSWER);
  const [px, py] = glide(lt, [[0.3, ax, ay], [1.1, hx, hy]]);
  pointer(g, px, py, lt, 1.3, 1 - rng(lt, 1.45, 1.65));
  g.restore(); stageEdge(g);
  caption(g, 'Answered and recorded', lt, 0.05); tagline(g, 'Real screen. Call placed on the built-in simulator.', lt, T.ink3, 0); rail(g, 2);
});

// ---- 4 · Outcome: the form opens by itself; Priya fills it and saves
// disposition_filled's modal sits 80 px higher than the empty one; shift it so the two line up.
const DY = 80, INTERESTED = [825, 535], SAVE = [1675, 1096 + DY];
shot('outcome', 8.9, 12.2, (E, f, P) => {
  const g = base(E, P), lt = f.lt; stageCard(g); stageClip(g);
  const v = camAt(lt, [[0, 1200, 755, 1800], [1.9, 1200, 755, 1800], [2.5, 1200, 790, 1700]]);
  const fill = rng(lt, 1.2, 1.5);
  footage(g, v, 'disposition', 1);
  footage(g, v, 'disposition_filled', fill, DY);
  const [ix, iy] = toStage(v, ...INTERESTED), [sx, sy] = toStage(v, ...SAVE);
  const [px, py] = glide(lt, [[0.4, ix + 300, iy + 220], [0.95, ix, iy], [2.0, ix, iy], [2.6, sx, sy]]);
  pointer(g, px, py, lt, lt < 1.8 ? 1.1 : 2.8, rng(lt, 0.4, 0.6));
  g.restore(); stageEdge(g);
  caption(g, 'The outcome form opens by itself', lt, 0.05); tagline(g, 'Required before the next call. Real screen.', lt, T.indigo, 0.3); rail(g, 3);
});

// ---- 5 · Saved: toast, then the lead's history
const TOAST = [1961, 96, 409, 63], HIST = [450, 685, 1290, 112];
shot('saved', 12.2, 15, (E, f, P) => {
  const g = base(E, P), lt = f.lt; stageCard(g); stageClip(g);
  const sw = rng(lt, 1.15, 1.45);
  const v1 = camAt(lt, [[0, 1500, 500, 2000], [0.5, 1900, 300, 1300]]);
  const v2 = camAt(lt, [[1.15, 1200, 820, 1900], [2.0, 1080, 840, 1500]]);
  footage(g, v1, 'saved_toast', 1 - sw); focus(g, v1, TOAST, T.green, rng(lt, 0.25, 0.5) * (1 - sw), { dim: 0.14 });
  footage(g, v2, 'lead_timeline', sw); focus(g, v2, HIST, T.green, rng(lt, 1.7, 2.0), { dim: 0.14 });
  g.restore(); stageEdge(g);
  caption(g, "Saved to the lead's history", lt, 0.05); tagline(g, 'Outcome, status and follow-up in one record. Real screen.', lt, T.green, 0.3); rail(g, 4);
});

// ---- extra style frames for the full film: title card, ARIA (real screen, honest tag)
shot('title', 15, 19, (E, f, P) => {
  const g = base(E, P), lt = f.lt, a = outCubic(rng(lt, 0.1, 0.6)), b = outCubic(rng(lt, 0.4, 0.9));
  const sz = 160, x = W / 2, y = 470;
  logo(g, x - sz / 2, y - 250 + (1 - a) * 16, sz, a);
  text(g, 'MY CONNECT', x, y + 40 + (1 - b) * 12, { sz: 96, w: 800, al: 'center', a: b });
  text(g, 'Every call, accounted for.', x, y + 110 + (1 - b) * 12, { sz: 36, w: 500, col: T.ink2, al: 'center', a: rng(lt, 0.7, 1.1) });
});
const GOAL = [458, 849, 899, 71];
shot('aria', 19, 24, (E, f, P) => {
  const g = base(E, P), lt = f.lt; stageCard(g); stageClip(g);
  const v = camAt(lt, [[0, 1200, 675, 2400], [0.6, 1200, 675, 2400], [1.8, 1000, 860, 1500]]);
  footage(g, v, 'campaign_form');
  focus(g, v, GOAL, T.indigo, rng(lt, 1.6, 1.9), { dim: 0.16 });
  g.restore(); stageEdge(g);
  caption(g, 'Describe a campaign in plain words', lt); tagline(g, 'Real screen. ARIA has not yet run on a live phone line.', lt, T.amber);
});

// ---------------------------------------------------------------- timeline API
const TXL = [[4, 'fade', 0.3], [7, 'fade', 0.25], [8.9, 'fade', 0.35], [12.2, 'fade', 0.3], [15, 'fade', 0.5], [19, 'fade', 0.5]].map(([t, type, dur]) => ({ t, type, dur }));
export const film = {
  shots: S,
  at(t) { for (const s of S) if (t >= s.a && t < s.b) return s; return S[S.length - 1]; },
  active(t) {
    for (const x of TXL) if (Math.abs(t - x.t) < x.dur / 2) {
      const A = S.find(s => Math.abs(s.b - x.t) < 1e-6), B = S.find(s => Math.abs(s.a - x.t) < 1e-6);
      if (A && B) return { a: A, b: B, q: (t - (x.t - x.dur / 2)) / x.dur, type: x.type };
    }
    return { a: this.at(t) };
  },
  // flat look: no bloom, grain, vignette or tone shoulder
  globalFx(E, t, P) { P.bloom = 0; P.grain = 0; P.vig = 0; P.contrast = 1; P.shoulder = 0; P.leak = 0; P.ca = 0; },
};
