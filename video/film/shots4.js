// MY CONNECT — submission film v3. Keeps the v2 3D world (shots2.js), adds readable full-screen product evidence
// (flat stage kit from shots3.js), a Flutter walkthrough from the real phone recording, and a few Video Shotcraft recipes
// adapted to this engine: title-demote-to-label, spotlight-hero-card, line-carry-transition, radial-ripple-phone,
// crane-rise-reveal and blur-slide. Every frame is a pure function of t; the phone video is seeked per frame.
import { W, H, C, clamp, lerp, rng, outCubic, inCubic, inOutCubic } from './lib.js';
import * as V2 from './shots2.js';
import * as F3 from './shots3.js';
const { T, STAGE, CAP, IM, camAt, toStage, stageCard, stageClip, stageEdge, footage, focus, pointer, glide, caption, tagline, rail, text, rr } = F3;

export const DURATION = 180;
// dark canvas so flat UI shots sit next to the 3D world without a brightness jump
Object.assign(T, { canvas: '#0A0F1F', cap: '#FFFFFF', cap2: '#B4BCD8', capAcc: '#7A89FF', ink3: '#4C5578', line: 'rgba(255,255,255,0.10)' });
const EXTRA = ['telephony', 'people_added', 'import', 'leads_branch', 'reports', 'audit'];

export async function init(E) {
  await V2.init(E);
  await F3.init(E, EXTRA);
  await E.addVideo('flutter', '/media/flutter/app.mp4');
}

// ---------------------------------------------------------------- shared
const S = []; const v2 = id => V2.film.shots.find(s => s.id === id), f3 = id => F3.film.shots.find(s => s.id === id);
// reuse a shot's draw on a new slot; off skips into it
function use(id, src, a, b, off = 0, extra) {
  S.push({ id, a, b, kind: src === 'v2' ? '3d' : 'flat', draw: (E, f, P) => {
    const sh = (src === 'v2' ? v2 : f3)(id); const g = off ? { ...f, lt: f.lt + off, t: f.t + off } : f;
    sh.draw(E, g, P); extra?.(E, f, P);
  } });
}
function flat(id, a, b, draw, prepare) { S.push({ id, a, b, kind: 'flat', draw, prepare }); }
const base = E => { const g = E.bg; g.fillStyle = T.canvas; g.fillRect(0, 0, W, H); return g; };
function tag(g, s, a, col = '#E0940A') {   // honest label, top right, always sharp
  if (a <= 0) return; g.save(); g.globalAlpha = a; g.font = '600 22px Schibsted'; const w = g.measureText(s).width + 36;
  rr(g, W - 120 - w, 18, w, 40, 20); g.fillStyle = 'rgba(10,15,31,0.85)'; g.fill(); g.strokeStyle = col; g.lineWidth = 1.5; g.stroke();
  g.fillStyle = col; g.fillText(s, W - 120 - w + 18, 45); g.restore();
}
// Generic readable UI shot: camera keys over one capture, timed focus boxes, caption + honest tagline.
function uiShot(id, a, b, key, cam, o = {}) {
  flat(id, a, b, (E, f, P) => {
    const g = base(E), lt = f.lt; stageCard(g); stageClip(g);
    const v = camAt(lt, cam); footage(g, v, key);
    for (const [box, col, t0, t1] of o.focus || []) focus(g, v, box, col, rng(lt, t0, t0 + 0.3) * (1 - rng(lt, t1, t1 + 0.3)), { dim: 0.16 });
    for (const r of o.redact || []) { const [x0, y0] = toStage(v, r[0], r[1]), [x1, y1] = toStage(v, r[0] + r[2], r[1] + r[3]); g.save(); rr(g, x0, y0, x1 - x0, y1 - y0, 6); g.fillStyle = '#E6E9F2'; g.fill(); g.restore(); text(g, 'hidden', (x0 + x1) / 2, (y0 + y1) / 2 + 6 * v.s, { sz: Math.max(12, 16 * v.s), w: 600, col: '#7D86A6', al: 'center' }); }
    g.restore(); stageEdge(g);
    const capNow = (o.caps || []).filter(c => lt >= c[0]).pop();
    if (capNow) caption(g, capNow[1], lt - capNow[0] + 0.15 * 0, 0.05);
    if (o.tag) tagline(g, o.tag, lt, o.tagCol ?? T.capAcc);
    if (o.rail != null) rail(g, o.rail);
  });
}

// ================================================================= 0:00–0:25 hook and reveal (3D)
use('shop', 'v2', 0, 4);
use('missed', 'v2', 4, 8.5);
use('cold', 'v2', 8.5, 12.5, 3.0);
use('drop', 'v2', 12.5, 18.5);
use('numbers', 'v2', 18.5, 25);

// ================================================================= 0:25–0:50 the website
use('four', 'v2', 25, 29.5);
uiShot('w_tel', 29.5, 34, 'telephony', [[0, 1200, 675, 2400], [0.6, 1200, 675, 2400], [1.6, 1370, 400, 1900]],
  { focus: [[[420, 285, 1902, 209], T.indigo, 1.5, 9]], caps: [[0, 'Two central numbers, one provider account']], tag: 'Real screen. Only the Super Admin can change these.' });
uiShot('w_people', 34, 39, 'people_added', [[0, 1200, 675, 2400], [0.6, 1200, 675, 2400], [1.6, 1200, 670, 1250]],
  { focus: [[[1005, 670, 175, 40], T.indigo, 1.8, 9]], redact: [[1012, 640, 190, 28]], caps: [[0, 'New employee, extension generated']], tag: 'Real screen. Deepak Rao gets ext 1020 at Chennai HQ.' });
uiShot('w_import', 39, 43, 'import', [[0, 1200, 675, 2400], [0.5, 1200, 675, 2400], [1.5, 1250, 520, 2000]],
  { focus: [[[1210, 330, 1150, 250], T.indigo, 1.4, 9]], caps: [[0, 'Leads import from Excel or CSV']], tag: 'Real screen. Problem rows are shown before anything is saved.' });
uiShot('w_leads', 43, 50, 'leads_branch', [[0, 1200, 675, 2400], [1.2, 1200, 675, 2400], [2.2, 1700, 420, 1500], [3.8, 1700, 420, 1500], [4.8, 1350, 760, 1300]],
  { focus: [[[1270, 168, 880, 54], T.indigo, 1.8, 3.8], [[1360, 440, 330, 860], T.indigo, 4.6, 9]],
    caps: [[0, 'Every lead has an owner'], [4.4, 'Assigned, distributed or reassigned']], tag: 'Real screen. Branch admin view, Chennai HQ.' });

// ================================================================= 0:50–1:25 one call (3D context + real UI)
use('routing', 'v2', 50, 55);
use('flight', 'v2', 55, 59);
use('ring', 'f3', 59, 62, 0, (E, f) => { E.bg.save(); E.bg.restore(); });
use('answer', 'f3', 62, 63.9);
use('talk', 'v2', 63.9, 69.5, 0, (E, f) => tag(E.fg, 'Illustration. Waveform is decorative.', rng(f.lt, 0.3, 0.6), '#B4BCD8'));

// Hero: the mandatory outcome form (spotlight-hero-card, legibility first)
const DY = 80, INTERESTED = [825, 535], SAVE = [1675, 1096 + DY], FORM = [615, 284, 1170, 942];
flat('outcome', 69.5, 80, (E, f, P) => {
  const g = base(E), lt = f.lt; stageCard(g); stageClip(g);
  const v = camAt(lt, [[0, 1200, 755, 1800], [1.2, 1200, 755, 1800], [2.2, 1060, 560, 1300], [4.8, 1060, 560, 1300], [5.8, 1200, 880, 1300], [8.0, 1200, 880, 1300], [8.6, 1250, 1000, 1300]]);
  const fill = rng(lt, 3.6, 4.0);
  footage(g, v, 'disposition'); footage(g, v, 'disposition_filled', fill, DY);
  // spotlight: the form lifts, everything else dims a little; edges stay sharp
  focus(g, v, [615, 284, 1170, 942 + DY], T.indigo, rng(lt, 0.8, 1.3) * (1 - rng(lt, 9.0, 9.4)), { dim: 0.32, pad: 4 });
  const [ix, iy] = toStage(v, ...INTERESTED), [sx, sy] = toStage(v, ...SAVE);
  const [px, py] = glide(lt, [[2.4, ix + 300, iy + 200], [3.1, ix, iy], [7.9, sx - 260, sy - 120], [8.7, sx, sy]]);
  pointer(g, px, py, lt, lt < 6 ? 3.3 : 8.9, rng(lt, 2.4, 2.6) * (1 - rng(lt, 9.6, 9.9)));
  g.restore(); stageEdge(g);
  const cap = lt < 2.2 ? 'The outcome form opens by itself' : lt < 5.4 ? 'Pick the outcome' : lt < 8.0 ? 'Add a note and a follow-up' : 'Save it to the CRM';
  caption(g, cap, lt < 2.2 ? lt : lt < 5.4 ? lt - 2.2 : lt < 8.0 ? lt - 5.4 : lt - 8.0, 0.05);
  tagline(g, 'Real screen. No new outgoing call until it is saved.', lt, '#7A89FF'); rail(g, 3);
});
use('saved', 'f3', 80, 85);

// ================================================================= 1:25–1:50 the Flutter app (real recording)
// cut list in source seconds (status bar cropped): [start in shot, source from, source to]
const MOB = [[1.6, 0.5, 2.8], [6.5, 10.0, 14.5], [12.0, 17.8, 20.3], [17.2, 27.0, 32.0]];
const MCAP = [['My day', 'Today\'s calls and overdue follow-ups in one place.'], ['Leads', 'Every contact, with its current status.'],
  ['Follow-ups', 'Overdue work stays in plain view.'], ['Call history', 'Earlier calls, with durations and outcomes.']];
const mobSrc = lt => { let s = MOB[0]; for (const m of MOB) if (lt >= m[0]) s = m; return clamp(s[1] + Math.max(0, lt - s[0]), s[1], s[2]); };
const mobIdx = lt => { let i = 0; MOB.forEach((m, k) => { if (lt >= m[0]) i = k; }); return i; };
flat('mobile', 85, 110, (E, f, P) => {
  const g = base(E), lt = f.lt, ph = 880, pw = Math.round(576 * ph / 1224), px = 420, py = (H - ph) / 2 - 20;
  // radial ripple behind the phone, fading before reading
  const ra = 1 - rng(lt, 2.5, 4.0);
  if (ra > 0) for (let k = 0; k < 4; k++) { const q = ((lt * 0.45 + k / 4) % 1); g.save(); g.globalAlpha = ra * (1 - q) * 0.35; g.strokeStyle = '#7A89FF'; g.lineWidth = 2; g.beginPath(); g.arc(px + pw / 2, py + ph / 2, 260 + q * 520, 0, Math.PI * 2); g.stroke(); g.restore(); }
  // line-carry: a green line from the saved history entry draws the phone frame
  const lc = rng(lt, 0, 1.0), fr = [px - 14, py - 14, pw + 28, ph + 28], per = 2 * (fr[2] + fr[3]);
  g.save(); g.strokeStyle = '#3DDC97'; g.lineWidth = 3; g.globalAlpha = 1 - rng(lt, 1.2, 1.8);
  g.setLineDash([per * outCubic(lc), per]); rr(g, ...fr, 46); g.stroke(); g.restore();
  // phone body
  const va = rng(lt, 0.7, 1.1);
  g.save(); g.globalAlpha = va; rr(g, ...fr, 46); g.fillStyle = '#05070D'; g.fill(); g.strokeStyle = 'rgba(255,255,255,0.14)'; g.lineWidth = 2; g.stroke(); g.restore();
  g.save(); g.globalAlpha = va; rr(g, px, py, pw, ph, 34); g.clip();
  const el = E.media.flutter?.el; if (el && el.readyState >= 2) g.drawImage(el, px, py, pw, ph);
  g.restore();
  // explanation beside the footage (blur-slide entrances, sharp holds)
  const i = mobIdx(lt), t0 = MOB[i][0], tx = px + pw + 140;
  text(g, 'Flutter app', tx, 250, { sz: 26, w: 600, col: '#7A89FF', a: rng(lt, 0.6, 1.0) });
  const e = outCubic(rng(lt, t0 + 0.1, t0 + 0.5)), out = i < 3 ? rng(lt, MOB[i + 1][0] - 0.25, MOB[i + 1][0]) : 0;
  g.save(); g.filter = e < 1 ? `blur(${(1 - e) * 8}px)` : 'none';
  text(g, MCAP[i][0], tx + (1 - e) * 30, 360, { sz: 76, w: 800, col: '#FFFFFF', a: e * (1 - out) });
  text(g, MCAP[i][1], tx + (1 - e) * 30, 430, { sz: 34, w: 500, col: '#B4BCD8', a: e * (1 - out) });
  g.restore();
  MCAP.forEach((m, k) => { const on = k === i; text(g, m[0], tx + k * 190, 560, { sz: 24, w: on ? 700 : 500, col: on ? '#FFFFFF' : '#4C5578', a: rng(lt, 1.0, 1.4) });
    if (on) { g.save(); g.fillStyle = '#7A89FF'; g.fillRect(tx + k * 190, 574, Math.min(150, F3.tw(g, m[0], 700, 24)), 4); g.restore(); } });
  text(g, 'Simulator walkthrough. Signed in as Arvind Kumar, Super Admin.', tx, 880, { sz: 22, w: 500, col: '#E0940A', a: rng(lt, 1.0, 1.4) });
  text(g, 'Navigation, lists, follow-ups and history. Calls are placed from the web app in simulator mode.', tx, 914, { sz: 20, w: 500, col: '#8A93B2', a: rng(lt, 1.2, 1.6) });
}, lt => [['flutter', mobSrc(lt)]]);

// ================================================================= 1:50–2:14 control
use('menus', 'v2', 110, 116);
use('vault', 'v2', 116, 122);
use('isolation', 'v2', 122, 128);
uiShot('w_audit', 128, 134, 'audit', [[0, 1200, 675, 2400], [0.6, 1200, 675, 2400], [1.6, 1370, 420, 1900]],
  { focus: [[[422, 312, 1899, 93], T.indigo, 1.5, 9]], caps: [[0, 'The audit log shows who did what']], tag: 'Real screen. Every recording play is logged here.' });

// ================================================================= 2:14–2:30 managers
use('team', 'v2', 134, 139);
// crane-rise-reveal: start on one real result, pull back to the whole report, stop
uiShot('w_reports', 139, 145, 'reports', [[0, 1420, 560, 1200], [0.9, 1420, 560, 1200], [2.6, 1200, 675, 2400]],
  { focus: [[[860, 500, 1140, 120], T.indigo, 0.2, 2.2]], caps: [[0, 'Reports by branch and employee']], tag: 'Real screen. Values from the demo data.' });
use('export', 'v2', 145, 150);

// ================================================================= 2:30–2:43 ARIA
use('aria', 'v2', 150, 156);
use('aria', 'f3', 156, 163);

// ================================================================= 2:43–3:00 architecture and close
use('arch', 'v2', 163, 172);
use('title', 'v2', 172, 177);
use('end', 'v2', 177, 180);
// f3 'aria' and v2 'aria' share an id: keep ids unique for lookups
S[S.length - 4].id = 'campaign_ui';
{ const s = S.find(x => x.id === 'campaign_ui'); const d = F3.film.shots.find(x => x.id === 'aria').draw; s.draw = (E, f, P) => d(E, f, P); s.kind = 'flat'; }

// ---------------------------------------------------------------- beats shared with the sound mix
export const HITS = [[6.95, 1, 0], [7.35, 0.7, 0], [14.5, 1.1, 0.35], [57.4, 0.8, 0], [124.45, 0.8, 0], [173.6, 1.1, 0.4]];
export const CHAPTERS = [[25, 'The website'], [50, 'One call'], [85, 'The mobile app'], [110, 'In control'], [134, 'For managers'], [150, 'ARIA'], [163, 'Under the hood']];
export const CUES = [[61.45, 'click'], [63.2, 'click'], [72.8, 'click'], [78.4, 'click'], [80.3, 'saved'], [59.2, 'ring'], [61.0, 'ring'], [65.2, 'rec'],
  [33.0, 'tick'], [37.6, 'tick'], [41.6, 'tick'], [45.0, 'tick'], [47.8, 'tick'], [86.0, 'tick'], [91.5, 'tick'], [97.0, 'tick'], [102.2, 'tick'], [130.0, 'tick'],
  [1.3, 'ring'], [3.8, 'ring'], [6.3, 'ring'], [151.5, 'riser'], [146.5, 'pop'], [147.0, 'pop'], [147.5, 'pop']];
// title-demote-to-label: headline settles into a small section label that stays while the chapter runs
function chapter(g, s, d, len) {
  if (d < 0 || d > len) return;
  const inp = outCubic(rng(d, 0, 0.35)), mv = inOutCubic(rng(d, 1.0, 1.5)), fade = 1 - rng(d, len - 0.4, len);
  const sz = lerp(110, 24, mv), x = lerp(W / 2, 120, mv), y = lerp(H / 2 + 36, 46, mv);
  g.save(); g.globalAlpha = 0.6 * inp * (1 - mv); g.fillStyle = '#05070f'; g.fillRect(0, H / 2 - 110, W, 220); g.restore();
  g.save(); g.globalAlpha = inp * fade; g.font = `800 ${sz}px Schibsted`; g.textAlign = mv > 0.5 ? 'left' : 'center';
  const xx = mv > 0.5 ? x : x + (1 - inp) * 40; g.filter = inp < 1 ? `blur(${(1 - inp) * 10}px)` : 'none';
  g.fillStyle = mv > 0.5 ? '#B4BCD8' : '#FFFFFF'; g.fillText(s, xx, y); g.filter = 'none';
  if (mv > 0.5) { g.fillStyle = '#E0940A'; g.fillRect(x - 22, y - 16, 10, 10); }
  g.restore();
}
const TXL = [[4, 'zoom', 0.4], [8.5, 'fade', 0.5], [12.5, 'fade', 0.6], [18.5, 'zoom', 0.5], [25, 'fade', 0.5], [29.5, 'fade', 0.4], [34, 'fade', 0.4], [39, 'fade', 0.4], [43, 'fade', 0.4],
  [50, 'zoom', 0.5], [55, 'zoom', 0.5], [59, 'fade', 0.4], [62, 'fade', 0.25], [63.9, 'fade', 0.4], [69.5, 'fade', 0.4], [80, 'fade', 0.35], [85, 'cut', 0.1],
  [110, 'fade', 0.6], [116, 'fade', 0.4], [122, 'whip', 0.4], [128, 'fade', 0.4], [134, 'fade', 0.5], [139, 'fade', 0.4], [145, 'zoom', 0.4],
  [150, 'fade', 0.7], [156, 'fade', 0.4], [163, 'zoom', 0.5], [172, 'fade', 0.8], [177, 'fade', 0.6]].map(([t, type, dur]) => ({ t, type, dur }));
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
  globalFx(E, t, P, sh) {
    if (sh?.kind === 'flat') { P.bloom = 0; P.grain = 0; P.vig = 0; P.contrast = 1; P.shoulder = 0; P.leak = 0; P.ca = 0; }
    else { P.bloom = Math.min(P.bloom, 0.9) * 0.5; P.ca = 0; P.leak *= 0.4; P.grain = 0.018; P.vig = 0.4; }
    let pz = 0, sx = 0, sy = 0;
    for (const [th, k, fl] of HITS) { const d = t - th; if (d < -0.12 || d > 1.2) continue;
      const fr = d * 60, attack = d < 0 ? Math.pow(1 + d / 0.12, 3) : 1;
      pz += k * 0.05 * attack * (d < 0 ? 1 : Math.exp(-d * 5.5));
      const s = d < 0 ? 0 : Math.exp(-0.15 * fr) * k * 0.004; sx += s * Math.sin(2 * Math.PI * 0.11 * fr); sy += s * Math.sin(2 * Math.PI * 0.13 * fr + 1.3);
      if (fl && d >= 0) P.flash = [P.flash[0] + fl * Math.exp(-d * 9), 0, 0]; }
    P.pz = pz; P.po = [sx, sy];
    CHAPTERS.forEach(([tc, word], i) => { const next = CHAPTERS[i + 1]?.[0] ?? 172; chapter(E.fg, word, t - tc, next - tc); });
  },
};
