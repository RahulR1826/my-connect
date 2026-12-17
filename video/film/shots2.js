// MY CONNECT — 3:00 submission film, v2 (full 3D). Same beats and narration timing as v1 (VOICEOVER_SCRIPT.md).
// Every frame is a pure function of t. Real app screens come from the preview database captures in /media/app.
import * as THREE from 'three';
import { W, H, C, clamp, lerp, rng, outExpo, inExpo, outCubic, inCubic, inOutCubic, outBack, smooth, txt, measure, typeOn } from './lib.js';
import * as K from './kit3d.js';
const { V3, TAU, M, mesh, rbox } = K;

export const DURATION = 180;
const APP = ['signin', 'signin_error', 'dash_super', 'dash_branch', 'dash_tl', 'dash_priya', 'dash_tl_live', 'telephony', 'people_added', 'import',
  'leads_branch', 'call_incoming', 'call_live', 'call_transfer', 'disposition', 'disposition_filled', 'saved_toast', 'lead_timeline', 'out_calling',
  'recordings', 'audit', 'isolation_404', 'followups_tl', 'reports', 'reports_2', 'quality', 'campaign_form', 'campaigns', 'calls'];
const IM = {}, TX = {}; let BOX = {};
const bx = k => BOX[k] || [0, 0, 10, 10];
const WD = {};
const tex = k => TX[k] || (TX[k] = K.texOf(IM[k]));

export async function init(E) {
  await K.kitInit(E);
  await Promise.all([
    ...APP.map(async k => { const im = new Image(); im.src = `/media/app/${k}.png`; await im.decode(); IM[k] = im; }),
    (async () => { const im = new Image(); im.src = '/media/qr.png'; await im.decode(); IM.qr = im; })(),
    (async () => { BOX = await (await fetch('/media/app/boxes.json')).json(); })(),
  ]);
  buildShop(); buildOffice(); buildIslands(); buildLogo(); buildBoard(); buildDesk(); buildMap(); buildDuo(); buildTrans(); buildVault(); buildIso(); buildTeam(); buildReports(); buildArch(); buildSec();
}

// ---------------------------------------------------------------- 2D overlay helpers
// Odometer: each digit is a vertical strip that rolls; the ones digit moves continuously, higher digits carry.
function digitRoll(g, v, xr, y, sz, a) {
  if (a <= 0) return; const s = String(Math.floor(v)).length, digits = [];
  for (let k = 0; k < s; k++) { const p = v / 10 ** k; const d = Math.floor(p) % 10, frac = k === 0 ? p - Math.floor(p) : Math.max(0, (v % 10 ** k) - (10 ** k - 1)); digits.push([d, outCubic(frac)]); }
  g.save(); g.globalAlpha = a; g.font = `800 ${sz}px Schibsted`; g.textAlign = 'center'; const dw = sz * 0.62;
  g.beginPath(); g.rect(xr - dw * s - 10, y - sz * 0.95, dw * s + 20, sz * 1.15); g.clip(); g.fillStyle = C.ember;
  digits.forEach(([d, fr], k) => { const x = xr - dw * (k + 0.5); for (let j = 0; j < 2; j++) g.fillText(String((d + j) % 10), x, y - fr * sz * 1.05 + j * sz * 1.05); });
  g.restore();
}
function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
function bg(E, c1 = '#121a3c', c2 = '#04060d', cy = 0.4) { const g = E.bg.createRadialGradient(W / 2, H * cy, 40, W / 2, H / 2, W * 0.72); g.addColorStop(0, c1); g.addColorStop(1, c2); E.bg.fillStyle = g; E.bg.fillRect(0, 0, W, H); }
function kicker(g, s, x, y, lt, t0 = 0.2) { const a = rng(lt, t0, t0 + 0.4); if (a <= 0) return; g.save(); g.globalAlpha = a; g.fillStyle = C.signal; g.fillRect(x, y - 15, 4 + 40 * outCubic(a), 4); g.restore(); txt(g, s, x + 60 * outCubic(a), y - 3, { w: 600, sz: 24, col: C.bone, a }); }
// Kinetic caption: words rise and un-blur one after another; *word* is the accent.
function say(g, s, lt, tIn, tOut = 99, o = {}) {
  const words = s.split(' '), sz = o.sz ?? 64, x0 = o.x ?? 120, y = o.y ?? H - 110, out = rng(lt, tOut, tOut + 0.35);
  if (lt < tIn || out >= 1) return;
  g.save(); g.font = `800 ${sz}px Schibsted`;
  const ws = words.map(w => g.measureText(w.replace(/\*/g, '') + ' ').width), tot = ws.reduce((a, b) => a + b, 0);
  let x = o.al === 'center' ? W / 2 - tot / 2 : x0;
  if (o.plate) { const a = rng(lt, tIn, tIn + 0.3) * (1 - out); g.globalAlpha = a * 0.75; rr(g, x - 28, y - sz * 0.95, tot + 40, sz * 1.35, 18); g.fillStyle = '#060912'; g.fill(); g.globalAlpha = 1; }
  words.forEach((w, i) => {
    const p = outCubic(rng(lt, tIn + i * 0.06, tIn + i * 0.06 + 0.4)), acc = /^\*.*\*[.,!?]?$/.test(w), clean = w.replace(/\*/g, '');
    g.globalAlpha = p * (1 - out); g.filter = p < 1 ? `blur(${(1 - p) * 10}px)` : 'none';
    g.fillStyle = acc ? (o.acc ?? C.ember) : (o.col ?? '#fff'); g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 24;
    g.fillText(clean, x, y + (1 - p) * 26 - out * 12);
    if (acc && !o.noMark) { const m = outCubic(rng(lt, tIn + i * 0.06 + 0.35, tIn + i * 0.06 + 0.75)); if (m > 0) { g.filter = 'none'; g.shadowBlur = 0; g.globalAlpha = (1 - out) * 0.9; g.fillStyle = o.acc ?? C.ember; g.fillRect(x, y + sz * 0.16, (ws[i] - sz * 0.28) * m, Math.max(4, sz * 0.08)); } }
    x += ws[i];
  });
  g.restore();
}
function tag(g, s, lt, t0 = 0.3) { const a = rng(lt, t0, t0 + 0.4); if (a <= 0) return; g.save(); g.globalAlpha = a; g.font = '600 22px Plex'; const w = g.measureText(s).width + 36; rr(g, W - 80 - w, 64, w, 42, 21); g.fillStyle = 'rgba(240,163,10,0.16)'; g.fill(); g.strokeStyle = C.signal; g.lineWidth = 1.5; g.stroke(); g.fillStyle = C.ember; g.fillText(s, W - 80 - w + 18, 92); g.restore(); }
function lower(g, name, sub, lt, t0 = 0.4, x = 120, y = 860) {
  const a = rng(lt, t0, t0 + 0.4); if (a <= 0) return; const e = outCubic(a);
  g.save(); g.globalAlpha = a; g.fillStyle = C.line; g.fillRect(x, y - 44, 6, 96 * e); g.restore();
  txt(g, name, x + 26, y, { f: 'Schibsted', w: 800, sz: 40, col: '#fff', a }); txt(g, sub, x + 26, y + 40, { w: 500, sz: 24, col: C.ash, a: rng(lt, t0 + 0.15, t0 + 0.55) });
}
function label3(g, cam, v, s, sub, a, o = {}) { // 2D label pinned to a 3D point
  if (a <= 0) return; cam.updateMatrixWorld(); const p = v.clone().project(cam); const x = (p.x * 0.5 + 0.5) * W, y = (-p.y * 0.5 + 0.5) * H + (o.dy ?? 0);
  txt(g, s, x, y, { f: o.f ?? 'Schibsted', w: 700, sz: o.sz ?? 30, col: o.col ?? '#fff', al: 'center', a });
  if (sub) txt(g, sub, x, y + (o.sz ?? 30) * 0.95, { w: 500, sz: (o.sz ?? 30) * 0.68, col: o.subCol ?? C.ash, al: 'center', a });
  return [x, y];
}
function recDot(g, x, y, t, a) { if (a <= 0) return; const k = 0.5 + 0.5 * Math.sin(t * 6); g.save(); g.globalAlpha = a; g.fillStyle = C.dangerSoft; g.shadowColor = C.dangerSoft; g.shadowBlur = 20 * k; g.beginPath(); g.arc(x, y, 11, 0, TAU); g.fill(); g.restore(); txt(g, 'REC', x + 22, y + 9, { f: 'PlexMono', w: 500, sz: 24, col: C.dangerSoft, a }); }
function wave2(g, x, y, w, h, t, a, col = C.lineSoft) { if (a <= 0) return; g.save(); g.globalAlpha = a; g.fillStyle = col; const n = Math.floor(w / 9); for (let i = 0; i < n; i++) { const v = Math.abs(Math.sin(t * 8 + i * 0.7) * Math.sin(t * 2.3 + i * 0.21)); const hh = 4 + v * h; g.fillRect(x + i * 9, y - hh / 2, 5, hh); } g.restore(); }

// ---------------------------------------------------------------- 3D helpers
const use = (E, st) => { E.scene3d = st.s; E.camera = st.cam; };
function camPath(cam, f, a, b, la, lb, ease = inOutCubic) { const p = ease(clamp(f)); cam.position.set(lerp(a[0], b[0], p), lerp(a[1], b[1], p), lerp(a[2], b[2], p)); cam.lookAt(lerp(la[0], lb[0], p), lerp(la[1], lb[1], p), lerp(la[2], lb[2], p)); }
function orbit(cam, c, r, ang, h, look) { cam.position.set(c[0] + Math.sin(ang) * r, h, c[2] + Math.cos(ang) * r); cam.lookAt(...(look ?? c)); }
const screenTex = (scr, k) => { const m = scr.material; if (m.map !== tex(k)) { m.map = tex(k); m.needsUpdate = true; } };
// A real UI element, lifted out of a screen in 3D. Crop comes from the recorded element box.
function makeLift(scr, key, imKey, o = {}) {
  const [x, y, w, h] = bx(key), pad = o.pad ?? 12, im = IM[imKey], cx = x - pad, cy = y - pad, cw = Math.min(w + pad * 2, im.width - cx), ch = Math.min((o.maxH ?? h) + pad * 2, im.height - cy);
  const { width: W0, height: H0 } = scr.geometry.parameters, pw = cw / im.width * W0, ph = ch / im.height * H0;
  const g = new THREE.Group(); g.position.set((cx + cw / 2) / im.width * W0 - W0 / 2, H0 / 2 - (cy + ch / 2) / im.height * H0, 0.002);
  g.add(new THREE.Mesh(new THREE.PlaneGeometry(pw * 1.04 + 0.01 * W0, ph * 1.04 + 0.01 * W0), M.emit(o.col ?? 0x7a89ff, o.k ?? 1.6)));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), new THREE.MeshBasicMaterial({ map: K.texOf(im, { crop: [cx, cy, cw, ch] }), toneMapped: false })); face.position.z = 0.002; g.add(face);
  g.userData = { W0, base: g.position.clone() }; g.visible = false; scr.add(g); return g;
}
function liftAt(L, p, o = {}) { L.visible = p > 0.001; if (!L.visible) return; const e = outBack(clamp(p), 1.2); L.position.z = L.userData.base.z + e * (o.z ?? 0.12) * L.userData.W0; L.scale.setScalar(1 + e * (o.s ?? 0.18)); L.rotation.set(e * (o.rx ?? 0), e * (o.ry ?? 0), 0); }
function people4() { return [
  ['Priya', K.person({ top: 0x3949d6, bottom: 0x1d2438, hairStyle: 'braid', skin: 'c', headset: true })],
  ['Arjun', K.person({ top: 0x2f6f8f, bottom: 0x23283a, hairStyle: 'short', skin: 'a' })],
  ['Divya', K.person({ top: 0x8b3a8f, bottom: 0x1d2438, hairStyle: 'long', skin: 'b' })],
  ['Deepak', K.person({ top: 0x0d8a5e, bottom: 0x23283a, hairStyle: 'short', skin: 'd', glasses: true })]]; }
const ISHITA = () => K.person({ top: 0xd99a1e, bottom: 0x6a1630, hairStyle: 'bun', skin: 'b', dress: true, sash: 0xb0243f, bindi: true, phone: true });
const PRIYA = () => K.person({ top: 0x3949d6, bottom: 0x1d2438, hairStyle: 'braid', skin: 'c', headset: true });
const talkBob = (P, t, k = 1) => { P.head.rotation.x += Math.sin(t * 2.2) * 0.04 * k; P.head.rotation.z += Math.sin(t * 1.3) * 0.03 * k; P.smile.scale.y = 1 + 0.6 * k * Math.abs(Math.sin(t * 9)); };

// ---------------------------------------------------------------- worlds
function buildShop() {
  const st = K.stage({ floorCol: 0x2a1a12, key: 0.9, keyCol: 0xffd2a0, keyPos: [3, 6, 5], rimCol: 0xffa860, rim: 0.8, fog: [0x0d0705, 7, 18], env: 0.2, shadowBox: 5, sky: 0xffd8b0, hemi: 0.12 });
  st.s.add(K.shopSet());
  const I = ISHITA(); I.root.position.set(0.5, 0, -0.85); I.root.rotation.y = -0.15; st.s.add(I.root);
  const out = K.ribbon(K.arc3([0.2, 1.75, -0.6], [-6, 9, -12], 2, 40), { r: 0.025 }); st.s.add(out);
  WD.shop = { ...st, I, out };
}
function buildOffice() {
  const st = K.stage({ floorCol: 0x141826, key: 0.45, keyCol: 0x9aa6ff, keyPos: [4, 8, 6], fog: [0x070b18, 8, 20], env: 0.16, shadowBox: 9 });
  const O = K.officeSet(); st.s.add(O);
  const ph = K.deskPhone(); ph.position.set(0.45, 0.775, -0.3); ph.rotation.y = -0.3; O.userData.desks[4].g.add(ph);
  const lamp = new THREE.PointLight(0xf0a30a, 0, 4, 2); lamp.position.set(0.45, 1.3, -0.2); O.userData.desks[4].g.add(lamp);
  const t1 = K.text3d('Missed.', { size: 0.36, depth: 0.22, face: M.plastic(0xf3f4fa), side: M.plastic(0x3949d6) });
  const t2 = K.text3d('Again.', { size: 0.36, depth: 0.22, face: M.plastic(0xff6b78, { roughness: 0.3 }), side: M.plastic(0x8a1d2a) });
  const n41 = K.text3d('41', { size: 0.9, depth: 0.3, face: M.plastic(0xffc24a, { roughness: 0.3 }), side: M.plastic(0x8a5a06) });
  for (const x of [t1, t2, n41]) st.s.add(x);
  const aria = K.aria3d(); aria.scale.setScalar(0.32); aria.visible = false; O.userData.desks[4].g.add(aria);
  const rings = []; for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 8, 80), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.3, 0.15), transparent: true, toneMapped: false, depthWrite: false })); r.rotation.x = -Math.PI / 2; O.userData.desks[4].g.add(r); rings.push(r); }
  WD.office = { ...st, O, ph, lamp, t1, t2, n41, aria, rings };
}
function island(name, x, z, seed) {
  const g = new THREE.Group(); g.position.set(x, 0, z);
  g.add(mesh(rbox(3.4, 0.35, 3.0, 0.14), M.plastic(0x1a2252, { roughness: 0.35 }), { p: [0, -0.175, 0] }));
  g.add(mesh(rbox(3.42, 0.03, 3.02, 0.01), M.emit(0x5a6cff, 0.6), { p: [0, -0.01, 0], cast: false }));
  const T = K.tower({ h: 2.0 + seed * 0.3, w: 0.85, seed, warm: 0.7 }); T.position.set(-0.7, 0, -0.6); g.add(T);
  const lab = K.panel(K.labelTex([[name, 92, '#fff', 800]], { w: 1024, h: 160 }), 1.9, 0.3, { frame: 0x0c1122 }); lab.position.set(0, 2.9 + seed * 0.3, 0.2); g.add(lab);
  return g;
}
function buildIslands() {
  const st = K.stage({ floor: false, key: 1.0, keyPos: [5, 10, 8], fog: [0x070b18, 16, 42], env: 0.22, shadowBox: 10 });
  const isl = [island('Chennai', -4.6, 0.6, 1), island('Bengaluru', 0, -2.2, 2), island('Coimbatore', 4.6, 0.6, 3)];
  isl.forEach(g => st.s.add(g));
  // each branch, its own tools
  const sheet = (() => { const c = Object.assign(document.createElement('canvas'), { width: 512, height: 360 }), x = c.getContext('2d'); x.fillStyle = '#f4f6fb'; x.fillRect(0, 0, 512, 360); x.fillStyle = '#1e7a46'; x.fillRect(0, 0, 512, 40); x.strokeStyle = '#c9cfdd'; for (let i = 0; i < 14; i++) { x.beginPath(); x.moveTo(0, 40 + i * 24); x.lineTo(512, 40 + i * 24); x.stroke(); } for (let j = 0; j < 6; j++) { x.beginPath(); x.moveTo(j * 86, 40); x.lineTo(j * 86, 360); x.stroke(); } x.fillStyle = '#8a93a8'; for (let i = 0; i < 13; i++) for (let j = 0; j < 6; j++) if ((i * 7 + j * 3) % 5) x.fillRect(j * 86 + 10, 50 + i * 24, 30 + ((i + j) * 13) % 40, 6); return K.texOf(c); })();
  const s1 = K.panel(sheet, 1.4, 1.0); s1.position.set(0.7, 1.0, 0.3); s1.rotation.set(-0.25, -0.3, 0.05); isl[0].add(s1);
  const p2 = K.phone3d(null, { size: 0.9, glow: 0x9aa6ff }); p2.position.set(0.7, 0.85, 0.3); p2.rotation.set(-0.35, -0.2, 0.1); isl[1].add(p2);
  const nb = new THREE.Group(); [0xb0243f, 0xd99a1e, 0x2f6f8f].forEach((c, i) => nb.add(mesh(rbox(1.0, 0.08, 0.7, 0.02), M.plastic(c, { roughness: 0.6 }), { p: [0, 0.04 + i * 0.085, 0], r: [0, i * 0.12, 0] }))); nb.position.set(0.8, 0, 0.6); isl[2].add(nb);
  const chat = K.panel(K.labelTex([['Group chat', 64, '#0d8a5e', 800], ['“who called?”', 56, '#1a1f2e', 600]], { w: 768, h: 300, bg: '#eef7f1', ys: [90, 200] }), 1.3, 0.5); chat.position.set(0.6, 1.2, 0.4); chat.rotation.y = -0.4; isl[2].add(chat);
  const nums = ['+91 44 2815 9···', '+91 80 4159 2···', '+91 422 230 7···'];
  isl.forEach((g, i) => { const n = K.panel(K.labelTex([['Own number', 48, '#8b95b5', 600], [nums[i], 64, '#ffc24a', 500, 'PlexMono']], { w: 1024, h: 220, ys: [60, 150] }), 1.6, 0.34, { frame: 0x0c1122 }); n.position.set(0.5, 2.35 + i * 0.3, 0.6); g.add(n); });
  const hq = K.tower({ h: 5.2, w: 1.3, seed: 9, lit: 0.04, glow: 0.4 }); hq.position.set(0, -1, -9); st.s.add(hq);
  const hqLab = K.panel(K.labelTex([['Head office', 80, '#8b95b5', 700]], { w: 1024, h: 140 }), 2.2, 0.3, { frame: 0x0c1122 }); hqLab.position.set(0, 4.8, -8.5); st.s.add(hqLab);
  const path = [[-12, 5, 6], [-4.6, 2.8, 1.2], [-2.4, 4.2, -0.6], [0, 2.8, -1.6], [2.4, 4.2, -0.6], [4.6, 2.8, 1.2], [7, 4.5, 3], [11, 7, 6]];
  const r = K.ribbon(path.map(p => V3(...p)), { r: 0.035, seg: 500 }); st.s.add(r);
  const burst = K.particles(500, [1.2, 1.2, 1.2], { col: 0xff6b78, k: 2.5, size: 0.09 }); burst.position.set(7, 4.5, 3); st.s.add(burst);
  WD.isl = { ...st, isl, r, burst, hq };
}
function buildLogo() {
  const st = K.stage({ floorCol: 0x05070f, key: 1.1, keyPos: [-4, 6, 8], rim: 1.4, rimPos: [6, 4, -6], fog: [0x05070f, 10, 30], env: 0.35, shadowBox: 6 });
  const L = K.logo3d({ size: 2.4 }); L.position.set(0, 3.0, 0); st.s.add(L);
  const word = K.text3d('MY CONNECT', { size: 0.58, depth: 0.16, face: M.plastic(0xf3f4fa, { roughness: 0.3 }), side: M.plastic(0x2a38b5) }); word.position.set(0, 0.55, 0.2); st.s.add(word);
  const P = K.particles(2600, [26, 14, 18], { col: 0x8f9cff, k: 2.2, size: 0.05, seed: 7 }); st.s.add(P);
  const sweep = new THREE.PointLight(0xffffff, 0, 6, 1.5); st.s.add(sweep);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.02, 8, 200), M.emit(0x7a89ff, 1.4)); ring.position.copy(L.position); st.s.add(ring);
  WD.logo = { ...st, L, word, P, sweep, ring };
}
function buildBoard() {
  const st = K.stage({ floorCol: 0x070b18, key: 0.9, keyPos: [3, 9, 6], fog: [0x070b18, 14, 34], env: 0.25, shadowBox: 10 });
  const hub = K.logo3d({ size: 1.3 }); hub.position.set(0, 1.0, 0); st.s.add(hub);
  const port = (x, z, c) => { const g = new THREE.Group(); g.position.set(x, 0, z); g.add(mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.3, 40), M.plastic(0x1a2252))); g.add(mesh(new THREE.TorusGeometry(0.44, 0.03, 8, 60), M.emit(c, 2), { p: [0, 0.31, 0], r: [-Math.PI / 2, 0, 0], cast: false })); g.add(K.glow(1.6, c, 0.5).translateY(0.4)); st.s.add(g); return g; };
  const pin = port(-4.2, 2.4, 0xf0a30a), pout = port(4.2, 2.4, 0x7a89ff);
  const bs = [['Chennai HQ', -4.5, -4.5], ['Bengaluru', 0, -6], ['Coimbatore', 4.5, -4.5]].map(([n, x, z], i) => { const T = K.tower({ h: 2.2 + i * 0.2, w: 0.9, seed: i + 4 }); T.position.set(x, 0, z); st.s.add(T); return { n, T, x, z }; });
  const rin = K.ribbon(K.arc3([-4.2, 0.4, 2.4], [-0.5, 1.0, 0.2], 1.2), { r: 0.04 }); st.s.add(rin);
  const rout = K.ribbon(K.arc3([0.5, 1.0, 0.2], [4.2, 0.4, 2.4], 1.2), { r: 0.04, col: 0x7a89ff, headCol: 0xc9d2ff, k: 2.2 }); st.s.add(rout);
  const rb = bs.map(b => { const r = K.ribbon(K.arc3([0, 1.0, -0.4], [b.x, 1.0, b.z + 0.5], 1.4), { r: 0.035, col: 0x7a89ff, headCol: 0xc9d2ff, k: 2.2 }); st.s.add(r); return r; });
  WD.board = { ...st, hub, pin, pout, bs, rin, rout, rb };
}
function buildDesk() {
  const st = K.stage({ floorCol: 0x0a0e1c, key: 1.0, keyPos: [-3, 8, 6], rim: 1.2, fog: [0x070b18, 10, 26], env: 0.3, shadowBox: 6 });
  const lap = K.laptop3d(tex('signin'), { open: 0.18 }); st.s.add(lap);
  const scr = lap.userData.screen;
  const lifts = {
    err: makeLift(scr, 'signin_error.form', 'signin_error', { col: 0xff6b78 }),
    tel: makeLift(scr, 'telephony.numbers', 'telephony'),
    ext: makeLift(scr, 'people_added.ext', 'people_added', { col: 0x3ddc97, pad: 16 }),
    dlg: makeLift(scr, 'people_added.dialog', 'people_added'),
    mod: makeLift(scr, 'disposition_filled.modal', 'disposition_filled'),
    toast: makeLift(scr, 'saved_toast.toast', 'saved_toast', { col: 0x3ddc97 }),
    hist: makeLift(scr, 'lead_timeline.history', 'lead_timeline', { col: 0x3ddc97, maxH: 560 }),
    rec: makeLift(scr, 'recordings.table', 'recordings', { maxH: 300 }),
    audit: makeLift(scr, 'audit.row', 'audit'),
    i404: makeLift(scr, 'isolation_404.alert', 'isolation_404', { col: 0xff6b78, pad: 18 }),
    goal: makeLift(scr, 'campaign_form.goal', 'campaign_form', { pad: 8 }),
    odock: makeLift(scr, 'out_calling.dock', 'out_calling'),
    tdock: makeLift(scr, 'call_transfer.dock', 'call_transfer'),
  };
  // the four role dashboards, as glass slabs in an arc
  const roles = [['dash_super', 'Super Admin', 'Arvind · every branch'], ['dash_branch', 'Branch Admin', 'Lakshmi · Chennai HQ'], ['dash_tl', 'Team Leader', 'Meena · her team'], ['dash_priya', 'Employee', 'Priya · her own work']];
  const cards = roles.map(([k], i) => { const p = K.panel(tex(k), 2.4, 1.35); st.s.add(p); return p; });
  const crew = [K.person({ top: 0xeeeef2, bottom: 0x232838, hairStyle: 'short', skin: 'a', glasses: true }), K.person({ top: 0x0d8a5e, bottom: 0x1d2438, hairStyle: 'long', skin: 'b', bindi: true }), K.person({ top: 0x8b3a8f, bottom: 0x1d2438, hairStyle: 'bun', skin: 'c' }), PRIYA()];
  crew.forEach(P => st.s.add(P.root));
  // CSV file + lead cards + the team who receive them
  const csv = new THREE.Group(); csv.add(mesh(rbox(0.8, 1.0, 0.08, 0.05), M.plastic(0xf4f6fb))); csv.add(mesh(rbox(0.8, 0.26, 0.09, 0.03), M.plastic(0x1e7a46), { p: [0, -0.32, 0.005] }));
  const csvL = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.2), new THREE.MeshBasicMaterial({ map: K.labelTex([['leads.csv', 120, '#fff', 800]], { w: 768, h: 220 }), transparent: true, toneMapped: false })); csvL.position.set(0, -0.32, 0.06); csv.add(csvL); st.s.add(csv);
  const team = people4(); team.forEach(([, P]) => st.s.add(P.root));
  const cardsL = []; for (let i = 0; i < 12; i++) { const c = mesh(rbox(0.42, 0.26, 0.02, 0.03), M.plastic(0xf4f6fb)); c.add(mesh(rbox(0.3, 0.035, 0.021, 0.01), M.plastic(i % 3 ? 0x3949d6 : 0xf0a30a), { p: [-0.04, 0.06, 0.001] })); st.s.add(c); cardsL.push(c); }
  const ph = K.phone3d(null, { size: 1.0, glow: 0x7a89ff }); ph.visible = false; st.s.add(ph);
  WD.desk = { ...st, lap, scr, lifts, cards, roles, crew, csv, team, cardsL, ph };
}
function buildMap() {
  const st = K.stage({ floorCol: 0x05070f, key: 0.9, keyPos: [4, 12, 8], fog: [0x05070f, 12, 32], env: 0.25, shadowBox: 9 });
  const map = K.indiaMap({ scale: 0.36, depth: 0.35, mat: M.plastic(0x1a2252, { roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5, envMapIntensity: 0.3 }) }); st.s.add(map); const top = map.userData.top;
  const sc = 0.36, cp = n => { const [x, z] = K.cityPos(n, sc); return [x, top, z]; };
  const towers = ['chennai', 'bengaluru', 'coimbatore'].map((c, i) => { const T = K.tower({ h: 0.7 + (i ? 0 : 0.35), w: 0.32, seed: i + 2 }); T.position.set(...cp(c)); st.s.add(T); return T; });
  const [cx, , cz] = cp('chennai');
  const callIn = K.ribbon(K.arc3([cx + 6, 7, cz + 4], [cx, top + 1.1, cz], 1.0, 40), { r: 0.03, seg: 400, headK: 1.4 }); st.s.add(callIn);
  const pulse = new THREE.Mesh(new THREE.TorusGeometry(1, 0.02, 8, 80), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.3, 0.15), transparent: true, toneMapped: false, depthWrite: false })); pulse.rotation.x = -Math.PI / 2; pulse.position.set(cx, top + 0.02, cz); st.s.add(pulse);
  const aria = K.aria3d(); aria.scale.setScalar(0.7); aria.position.set(cx - 1.2, top + 3.2, cz - 0.6); aria.visible = false; st.s.add(aria);
  const targets = ['chennai', 'madurai', 'tiruchirappalli', 'salem', 'coimbatore', 'bengaluru', 'mysuru', 'kochi', 'thiruvananthapuram', 'hyderabad', 'vijayawada', 'visakhapatnam'];
  const camp = targets.map((n, i) => { const r = K.ribbon(K.arc3([cx - 1.2, top + 3.0, cz - 0.6], cp(n), 0.8, 30), { r: 0.022, col: 0x7a89ff, headCol: 0xc9d2ff, k: 2.0 }); r.visible = false; st.s.add(r); const d = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), M.emit(0x3ddc97, 2.4)); d.position.set(...cp(n)); d.visible = false; st.s.add(d); return { r, d }; });
  WD.map = { ...st, map, towers, callIn, pulse, aria, camp, cx, cz, top };
}
function deskUnit(P, monTex) { const g = new THREE.Group(); g.add(K.desk()); const mon = K.monitor3d(monTex, { w: 1.1 }); mon.position.set(0, 0.775, -0.2); g.add(mon); const ch = K.chair(); ch.position.set(0, 0, 0.62); ch.rotation.y = Math.PI; g.add(ch); P.root.position.set(0, 0.0, 0.55); P.root.rotation.y = Math.PI; g.add(P.root); return { g, mon }; }
function buildDuo() {
  const st = K.stage({ floorCol: 0x070b18, key: 1.0, keyPos: [2, 9, 7], rim: 1.3, fog: [0x070b18, 12, 30], env: 0.26, shadowBox: 8 });
  // left: Ishita's shop corner; right: Priya's desk. Both on round plinths.
  const plinth = (x, c) => { const p = mesh(new THREE.CylinderGeometry(2.3, 2.4, 0.18, 64), M.plastic(c, { roughness: 0.35 }), { p: [x, 0.09, 0] }); st.s.add(p); st.s.add(mesh(new THREE.TorusGeometry(2.35, 0.02, 8, 120), M.emit(0x5a6cff, 1.1), { p: [x, 0.18, 0], r: [-Math.PI / 2, 0, 0], cast: false })); };
  plinth(-3.2, 0x2a1a12); plinth(3.2, 0x141a33);
  const shop = new THREE.Group(); shop.position.set(-3.2, 0.18, 0); st.s.add(shop);
  shop.add(mesh(rbox(2.2, 0.95, 0.8, 0.05), M.plastic(0x6b3f24, { roughness: 0.45 }), { p: [0, 0.475, 0.6] }));
  for (let k = 0; k < 4; k++) shop.add(mesh(new THREE.TorusGeometry(0.09, 0.025, 10, 28), M.metal(0xffc35a, 0.2), { p: [-0.6 + k * 0.4, 1.0, 0.6], r: [1.0, 0, 0] }));
  const I = ISHITA(); I.root.position.set(0, 0, -0.3); shop.add(I.root);
  const priya = PRIYA(); const du = deskUnit(priya, tex('call_live')); du.g.position.set(3.0, 0.18, 0.1); du.g.rotation.y = Math.PI / 2 - 0.35; st.s.add(du.g);
  const holo = K.panel(tex('call_live'), 2.4, 1.35); holo.position.set(3.4, 2.75, -0.6); holo.rotation.y = -0.25; st.s.add(holo);
  const link = K.ribbon(K.arc3([-2.9, 1.95, -0.2], [2.5, 1.55, 0.3], 1.6, 40), { r: 0.03, seg: 400, headK: 3 }); st.s.add(link);
  const outR = K.ribbon(K.arc3([2.5, 1.55, 0.3], [-2.9, 1.95, -0.2], 1.6, 40), { r: 0.03, seg: 400, col: 0x7a89ff, headCol: 0xc9d2ff, k: 2.4 }); st.s.add(outR);
  const badge = K.panel(K.labelTex([['+91 44 4000 2000', 120, '#c9d2ff', 500, 'PlexMono']], { w: 1400, h: 220 }), 2.0, 0.32, { frame: 0x141a33 }); badge.visible = false; st.s.add(badge);
  WD.duo = { ...st, I, priya, mon: holo, link, outR, badge };
}
function buildTrans() {
  const st = K.stage({ floorCol: 0x0c1020, key: 0.9, keyPos: [3, 9, 7], fog: [0x070b18, 10, 26], env: 0.25, shadowBox: 7 });
  const pr = PRIYA(), ar = K.person({ top: 0x2f6f8f, bottom: 0x23283a, hairStyle: 'short', skin: 'a' });
  const a = deskUnit(pr, tex('call_transfer')), b = deskUnit(ar, tex('dash_priya'));
  a.g.position.set(-2.0, 0, 0); a.g.rotation.y = -Math.PI / 2 + 0.3; b.g.position.set(2.0, 0, -0.4); b.g.rotation.y = Math.PI / 2 - 0.3; st.s.add(a.g); st.s.add(b.g);
  const ha = K.panel(tex('call_transfer'), 2.1, 1.18); ha.position.set(-2.3, 2.55, -0.9); ha.rotation.y = 0.2; st.s.add(ha);
  const hb = K.panel(tex('dash_priya'), 2.1, 1.18); hb.position.set(2.3, 2.55, -1.3); hb.rotation.y = -0.2; st.s.add(hb);
  const r = K.ribbon(K.arc3([-1.55, 1.4, 0.25], [1.55, 1.4, -0.15], 1.2), { r: 0.03, col: 0x7a89ff, headCol: 0xc9d2ff, k: 2.4 }); st.s.add(r);
  WD.trans = { ...st, pr, ar, r, monA: a.mon };
}
function lock3d(c = 0x3949d6) { const g = new THREE.Group(); g.add(mesh(rbox(1.0, 0.8, 0.35, 0.12), M.plastic(c, { roughness: 0.25, clearcoat: 1 }))); const sh = mesh(new THREE.TorusGeometry(0.32, 0.075, 16, 40, Math.PI), M.metal(0xc9cfdd, 0.2), { p: [0, 0.4, 0] }); g.add(sh); g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.38, 20), M.plastic(0x0c1122), { p: [0, 0.02, 0], r: [Math.PI / 2, 0, 0] })); g.userData.sh = sh; return g; }
function buildVault() {
  const st = K.stage({ floorCol: 0x070b18, key: 1.0, keyPos: [-4, 8, 7], rim: 1.4, fog: [0x070b18, 10, 28], env: 0.3, shadowBox: 7 });
  const scr = K.panel(tex('recordings'), 4.4, 2.475); scr.position.set(0, 1.9, -0.6); st.s.add(scr);
  const glass = mesh(rbox(5.0, 3.1, 1.6, 0.1), M.glass(0x9aa6ff, { opacity: 0.12 }), { p: [0, 1.75, -0.4], cast: false }); st.s.add(glass);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(5.0, 3.1, 1.6)), new THREE.LineBasicMaterial({ color: new THREE.Color(0.8, 0.9, 2.4), toneMapped: false })); edges.position.copy(glass.position); st.s.add(edges);
  const lk = lock3d(); lk.position.set(0, 0.55, 0.9); st.s.add(lk);
  const lifts = { rec: makeLift(scr.userData.screen, 'recordings.table', 'recordings', { maxH: 300 }), audit: makeLift(scr.userData.screen, 'audit.row', 'audit') };
  WD.vault = { ...st, scr, lk, lifts, glass, edges };
}
function buildIso() {
  const st = K.stage({ floor: false, key: 1.0, keyPos: [4, 10, 8], fog: [0x070b18, 14, 34], env: 0.25, shadowBox: 9 });
  const a = island('Chennai', -3.2, 0, 1), b = island('Bengaluru', 3.2, 0, 2); st.s.add(a); st.s.add(b);
  const wall = mesh(new THREE.PlaneGeometry(0.02, 1), M.glass(0xff6b78, { opacity: 0.0 }), { cast: false }); st.s.add(wall);
  const field = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 4.2, 1, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { t: { value: 0 }, hit: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float t, hit; varying vec2 vUv; void main(){ float g = smoothstep(0.5, 0.0, abs(vUv.x - 0.5)) * 0.25; float lines = step(0.92, fract(vUv.y * 22.0 + t * 0.6)) * 0.35; float ring = exp(-pow(length(vUv - vec2(0.5, 0.45)) * 3.0 - hit * 2.0, 2.0) * 30.0) * (1.0 - hit); vec3 c = vec3(1.2, 0.35, 0.45) * (g + lines * 0.6 + ring * 2.0); gl_FragColor = vec4(c, (g + lines * 0.4 + ring) * 0.9); }' }));
  field.position.set(0, 1.6, 0); field.rotation.y = Math.PI / 2; st.s.add(field);
  const card = K.panel(tex('leads_branch'), 1.1, 0.62); st.s.add(card);
  WD.iso = { ...st, a, b, field, card };
}
function buildTeam() {
  const st = K.stage({ floorCol: 0x0c1020, key: 0.8, keyPos: [-3, 8, 7], rim: 1.3, fog: [0x070b18, 10, 26], env: 0.28, shadowBox: 7 });
  const wall = K.panel(tex('dash_tl_live'), 6.4, 3.6); wall.position.set(0, 2.4, -2.5); st.s.add(wall);
  const fu = K.panel(tex('followups_tl'), 3.2, 1.8); fu.position.set(4.2, 1.8, -1.2); fu.rotation.y = -0.6; st.s.add(fu);
  const meena = K.person({ top: 0x8b3a8f, bottom: 0x1d2438, hairStyle: 'bun', skin: 'c' }); meena.root.position.set(-1.7, 0, -0.2); meena.root.rotation.y = Math.PI + 0.45; st.s.add(meena.root);
  WD.team = { ...st, wall, fu, meena };
}
function fileTile(ext, c) { const g = new THREE.Group(); g.add(mesh(rbox(1.1, 1.4, 0.12, 0.08), M.plastic(0xf4f6fb, { roughness: 0.3 }))); g.add(mesh(rbox(1.1, 0.42, 0.13, 0.05), M.plastic(c, { roughness: 0.3 }), { p: [0, -0.44, 0.003] }));
  const l = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.3), new THREE.MeshBasicMaterial({ map: K.labelTex([[ext, 150, '#fff', 800]], { w: 768, h: 240 }), transparent: true, toneMapped: false })); l.position.set(0, -0.44, 0.075); g.add(l);
  for (let i = 0; i < 4; i++) g.add(mesh(rbox(0.7 - (i % 2) * 0.2, 0.05, 0.13, 0.02), M.plastic(0xc9cfdd), { p: [-0.05, 0.42 - i * 0.14, 0.003], cast: false })); return g; }
function buildReports() {
  const st = K.stage({ floorCol: 0x0a0e1c, key: 1.0, keyPos: [3, 9, 7], rim: 1.3, fog: [0x070b18, 10, 28], env: 0.3, shadowBox: 8 });
  const ps = ['reports', 'reports_2', 'calls'].map((k, i) => { const p = K.panel(tex(k), 3.6, 2.025); st.s.add(p); return p; });
  const files = [['XLSX', 0x1e7a46], ['CSV', 0x3949d6], ['PDF', 0xc3303d]].map(([e, c]) => { const f = fileTile(e, c); st.s.add(f); return f; });
  WD.rep = { ...st, ps, files };
}
const LAYERS = [
  { y: 4.8, c: 0x1a2252, items: [['Web app', 'React 19 + Vite'], ['Mobile app', 'Flutter'], ['Customer phone', 'Exotel · 2 numbers']] },
  { y: 2.7, c: 0x2a38b5, items: [['API', 'Node.js + Express'], ['Live calls', 'Socket.IO']] },
  { y: 0.6, c: 0x131a3a, items: [['MySQL 8', 'one database'], ['Redis', 'cache + events'], ['Recordings', 'private storage'], ['AI jobs', 'summary · QA · ARIA']] },
];
function buildArch() {
  const st = K.stage({ floorCol: 0x05070f, key: 1.1, keyPos: [-5, 10, 6], rim: 1.5, fog: [0x05070f, 14, 36], env: 0.32, shadowBox: 9 });
  const slabs = LAYERS.map(L => { const g = new THREE.Group(); g.position.y = L.y; st.s.add(g);
    g.add(mesh(rbox(8.4, 0.22, 3.4, 0.1), M.plastic(L.c, { roughness: 0.3, transparent: true, opacity: 0.92 })));
    g.add(mesh(rbox(8.42, 0.02, 3.42, 0.01), M.emit(0x7a89ff, 1.2), { p: [0, 0.11, 0], cast: false }));
    const n = L.items.length, tiles = L.items.map(([a, b], i) => { const t = new THREE.Group(); t.position.set((i - (n - 1) / 2) * (8 / n), 0.32, 0); g.add(t);
      t.add(mesh(rbox(8 / n - 0.25, 0.4, 2.2, 0.08), M.plastic(0x0c1122, { roughness: 0.3 })));
      const lab = new THREE.Mesh(new THREE.PlaneGeometry(8 / n - 0.4, (8 / n - 0.4) * 0.36), new THREE.MeshBasicMaterial({ map: K.labelTex([[a, 120, '#ffffff', 800], [b, 64, '#8b95b5', 500, 'Plex']], { w: 1024, h: 370, ys: [140, 270] }), transparent: true, toneMapped: false }));
      lab.rotation.x = -0.28; lab.position.set(0, 0.62, 0.95); t.add(lab); return t; });
    g.userData.tiles = tiles; return g; });
  const beams = []; for (let i = 0; i < 9; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.2, 8), M.emit(i % 3 ? 0x7a89ff : 0xf0a30a, 2.2)); st.s.add(b); beams.push(b); }
  WD.arch = { ...st, slabs, beams };
}
function shield3d() { const s = new THREE.Shape(); s.moveTo(0, 1.1); s.bezierCurveTo(0.5, 0.95, 0.85, 0.95, 0.95, 0.9); s.lineTo(0.95, 0.1); s.bezierCurveTo(0.95, -0.55, 0.4, -0.95, 0, -1.15); s.bezierCurveTo(-0.4, -0.95, -0.95, -0.55, -0.95, 0.1); s.lineTo(-0.95, 0.9); s.bezierCurveTo(-0.85, 0.95, -0.5, 0.95, 0, 1.1);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 5, curveSegments: 24 }); geo.translate(0, 0, -0.15); return geo; }
function buildSec() {
  const st = K.stage({ floorCol: 0x05070f, key: 1.1, keyPos: [-4, 7, 8], rim: 1.6, rimPos: [5, 4, -6], fog: [0x05070f, 10, 30], env: 0.35, shadowBox: 7 });
  const sh = mesh(shield3d(), M.plastic(0x3949d6, { roughness: 0.25, clearcoat: 1 })); sh.position.set(0, 2.1, 0); sh.scale.setScalar(1.25); st.s.add(sh);
  const lk = lock3d(0xf3f4fa); lk.scale.setScalar(0.62); lk.position.set(0, 2.05, 0.55); st.s.add(lk);
  const l1 = K.text3d('Add a branch,', { size: 0.56, depth: 0.2, face: M.plastic(0xf3f4fa), side: M.plastic(0x2a38b5) });
  const l2 = K.text3d('not a phone number.', { size: 0.56, depth: 0.2, face: M.plastic(0x9aa6ff), side: M.plastic(0x2a38b5) });
  l1.position.set(0, 2.6, 0); l2.position.set(0, 1.4, 0); st.s.add(l1); st.s.add(l2);
  const P = K.particles(1500, [24, 12, 16], { col: 0x8f9cff, k: 1.6, size: 0.045, seed: 3 }); st.s.add(P);
  WD.sec = { ...st, sh, lk, l1, l2, P };
}

// ---------------------------------------------------------------- shots
const S = []; const shot = (id, a, b, draw) => S.push({ id, a, b, draw });

// ===== ACT 1 · HOOK
shot('shop', 0, 5, (E, f, P) => {
  const w = WD.shop, lt = f.lt; bg(E, '#2a170c', '#070302', 0.45); use(E, w);
  camPath(w.cam, f.p, [2.6, 1.7, 4.6], [1.5, 1.75, 3.3], [0.3, 1.25, -0.6], [0.5, 1.5, -0.8]);
  K.pose(w.I, { ...K.POSE.phoneEar, turn: -0.15 }); talkBob(w.I, f.t, lt > 1.2 ? 0.4 : 0);
  w.I.phone.userData.screen.material.color.setScalar(1 + 0.6 * Math.sin(f.t * 8) ** 2);
  K.ribbonAt(w.out, rng(lt, 2.2, 4.6), 0.35);
  P.bloom = 0.45; P.leak = 0.15; P.leakSeed = 2;
  lower(E.fg, 'Ishita Murthy', 'Saraswathi Jewellers, a customer of your Chennai branch', lt, 0.5);
  say(E.fg, 'She calls your branch.', lt, 1.6, 4.4, { y: 200, sz: 56 });
});
shot('missed', 5, 10, (E, f, P) => {
  const w = WD.office, lt = f.lt; bg(E, '#0e1430', '#03040a'); use(E, w);
  camPath(w.cam, f.p, [2.8, 1.8, 4.4], [2.2, 1.6, 3.4], [0.1, 1.1, -0.8], [-0.1, 1.3, -0.9]);
  const ring = lt < 3.2, k = ring ? Math.max(0, Math.sin(f.t * 30)) * (Math.sin(f.t * 3.2) > -0.2 ? 1 : 0) : 0;
  w.ph.userData.hs.position.y = 0.11 + k * 0.02; w.ph.userData.hs.rotation.z = k * 0.08 * Math.sin(f.t * 60);
  w.lamp.intensity = ring ? 2 + 4 * k : 0.2; w.ph.userData.led.material.color.setRGB(ring ? 3 * (0.4 + k) : 0.3, ring ? 1.7 * (0.4 + k) : 0.15, 0.1);
  w.rings.forEach((r, i) => { const q = ((f.t * 0.9 + i / 3) % 1); r.visible = ring; r.position.set(0.45, 0.8, -0.3); r.scale.setScalar(0.2 + q * 1.4); r.material.opacity = (1 - q) * 0.8; });
  const a1 = outBack(rng(lt, 2.9, 3.4)), a2 = outBack(rng(lt, 3.3, 3.8));
  w.t1.visible = a1 > 0; w.t1.position.set(0.55, 1.62, 0.0); w.t1.scale.setScalar(Math.max(0.001, a1) * w.t1.userData.sc); w.t1.rotation.set(0, 0.35, 0);
  w.t2.visible = a2 > 0; w.t2.position.set(0.65, 1.15, 0.1); w.t2.scale.setScalar(Math.max(0.001, a2) * w.t2.userData.sc); w.t2.rotation.set(0, 0.35, 0);
  const cnt = Math.round(lerp(37, 41, rng(lt, 1.0, 3.0)));
  w.n41.visible = false;
  w.aria.visible = false;
  P.bloom = 0.8; P.ca = 0.6 * (ring ? k : 0) * 0.002;
  digitRoll(E.fg, lerp(37, 41, inOutCubic(rng(lt, 1.0, 3.0))), W - 160, 190, 120, rng(lt, 0.8, 1.2));
  txt(E.fg, 'missed calls today', W - 160, 236, { w: 500, sz: 26, col: C.ash, al: 'right', a: rng(lt, 0.9, 1.3) });
  kicker(E.fg, 'Chennai branch · nobody free', 120, 90, lt, 0.3);
});

// ===== ACT 2 · PROBLEM
shot('scattered', 10, 17, (E, f, P) => {
  const w = WD.isl, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  orbit(w.cam, [0, 0, -0.6], 13, lerp(-0.35, 0.15, inOutCubic(f.p)), lerp(7.5, 6.2, f.p), [0, 1.2, -0.6]);
  w.isl.forEach((g, i) => { const a = outBack(rng(lt, 0.2 + i * 0.35, 1.0 + i * 0.35)); g.position.y = lerp(-6, 0, a) + Math.sin(f.t * 0.8 + i) * 0.12; g.visible = a > 0; });
  K.ribbonAt(w.r, 0); w.burst.visible = false;
  P.bloom = 0.8;
  say(E.fg, 'Every branch, its own *numbers*,', lt, 2.6, 6.6, { sz: 58 }); say(E.fg, 'its own *records*.', lt, 3.4, 6.6, { sz: 58, y: H - 40 });
});
shot('cold', 17, 24.5, (E, f, P) => {
  const w = WD.isl, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  orbit(w.cam, [0, 0, -2], 15, lerp(0.15, 0.55, inOutCubic(f.p)), lerp(6.2, 8.5, f.p), [0, 1.8, -3]);
  w.isl.forEach((g, i) => { g.position.y = Math.sin(f.t * 0.8 + i) * 0.12; g.visible = true; });
  const p = rng(lt, 0.3, 4.6); K.ribbonAt(w.r, p, 0.22);
  const red = rng(lt, 3.6, 4.6); w.r.material.color.setRGB(lerp(3, 2.6, red), lerp(1.6, 0.5, red), lerp(0.2, 0.6, red));
  const b = rng(lt, 4.6, 6.0), arr = w.burst.geometry.attributes.position.array, base = w.burst.userData.base, sd = w.burst.userData.seed;
  w.burst.visible = b > 0 && b < 1; for (let i = 0; i < arr.length; i++) arr[i] = base[i] * (0.1 + b * 4) + (i % 3 === 1 ? -b * b * 2 : 0); w.burst.geometry.attributes.position.needsUpdate = true; w.burst.material.opacity = 1 - b;
  w.hq.userData.mat.emissiveIntensity = 0.25 + 0.1 * Math.sin(f.t * 2);
  P.bloom = 0.85;
  say(E.fg, 'Leads go *cold*. The call drops.', lt, 1.2, 4.2, { sz: 58 });
  say(E.fg, 'Head office sees *none* of it.', lt, 4.6, 7.4, { sz: 58, acc: C.dangerSoft });
});

// ===== ACT 3 · REVEAL
shot('drop', 24.5, 30, (E, f, P) => {
  const w = WD.logo, lt = f.lt; bg(E, '#18205a', '#02030a', 0.35); use(E, w);
  camPath(w.cam, f.p, [0, 2.6, 13], [0, 2.3, 9.8], [0, 2.1, 0], [0, 2.05, 0], outCubic);
  const c = outExpo(rng(lt, 0.0, 2.0)), arr = w.P.geometry.attributes.position.array, base = w.P.userData.base, sd = w.P.userData.seed;
  for (let i = 0; i < w.P.userData.n; i++) { const a = sd[i * 3] * TAU, r = 1.25 + sd[i * 3 + 1] * 0.15, tx = Math.cos(a) * r * (Math.abs(Math.cos(a)) > 0.7 ? 1 : 1), ty = 3.0 + Math.sin(a) * r;
    arr[i * 3] = lerp(base[i * 3], tx, c); arr[i * 3 + 1] = lerp(base[i * 3 + 1] + 2, ty, c); arr[i * 3 + 2] = lerp(base[i * 3 + 2], (sd[i * 3 + 2] - 0.5) * 0.4, c); }
  w.P.geometry.attributes.position.needsUpdate = true; w.P.material.opacity = 1 - rng(lt, 1.6, 2.4) * 0.85; w.P.visible = true;
  const s = outBack(rng(lt, 1.5, 2.3), 1.4); w.L.scale.setScalar(Math.max(0.001, s)); w.L.rotation.set(0, lerp(-1.2, 0.18, outCubic(rng(lt, 1.5, 3.2))) + Math.sin(f.t * 0.5) * 0.05, 0);
  w.ring.visible = true; w.ring.scale.setScalar(0.76 + rng(lt, 1.8, 3.2) * 1.8); w.ring.material.color.setRGB(0.8, 0.9, 2.4).multiplyScalar(1 - rng(lt, 1.8, 3.2));
  w.word.userData.letters.forEach((L, i) => { const a = outBack(rng(lt, 2.4 + i * 0.05, 2.9 + i * 0.05)); L.scale.setScalar(Math.max(0.001, a)); L.position.y = (1 - a) * -0.6; L.rotation.x = (1 - a) * 1.2; });
  w.sweep.intensity = 30 * Math.sin(Math.PI * rng(lt, 2.6, 4.2)); w.sweep.position.set(lerp(-4, 4, rng(lt, 2.6, 4.2)), 3.2, 2.2);
  P.bloom = 0.9; P.blueW = 0.35; P.flash = [pulse01(lt, 2.0) * 1.2, 0, 0];
  txt(E.fg, 'One platform. One provider account. Every branch.', W / 2, H - 110, { f: 'Schibsted', w: 700, sz: 40, col: C.bone, al: 'center', a: rng(lt, 3.4, 4.0) });
});
function pulse01(t, t0, len = 0.25) { return t < t0 ? 0 : Math.exp(-(t - t0) / len); }
shot('numbers', 30, 35, (E, f, P) => {
  const w = WD.board, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [0, 6.0, 13.5], [-1.2, 4.6, 12.0], [0, 0.6, -1.0], [0, 0.7, -1.2]);
  w.hub.rotation.y = Math.sin(f.t * 0.6) * 0.15;
  K.ribbonAt(w.rin, rng(lt, 0.3, 1.4), 1); K.ribbonAt(w.rout, rng(lt, 0.9, 2.0), 1);
  w.rb.forEach((r, i) => K.ribbonAt(r, rng(lt, 1.6 + i * 0.2, 2.6 + i * 0.2), 1));
  P.bloom = 0.85; P.blueW = 0.3;
  const g = E.fg, cam = w.cam;
  label3(g, cam, V3(-4.2, 1.2, 2.4), '+91 44 4000 1000', 'Central incoming', rng(lt, 0.4, 0.8), { f: 'PlexMono', col: C.ember, sz: 34 });
  label3(g, cam, V3(4.2, 1.2, 2.4), '+91 44 4000 2000', 'Central outgoing', rng(lt, 1.0, 1.4), { f: 'PlexMono', col: C.lineSoft, sz: 34 });
  w.bs.forEach((b, i) => label3(g, cam, V3(b.x, 2.9 + i * 0.2, b.z), b.n, null, rng(lt, 2.0 + i * 0.2, 2.4 + i * 0.2), { sz: 30 }));
  say(g, 'Two central numbers. *One* in, *one* out.', lt, 2.2, 4.8, { sz: 52, al: 'center', y: H - 90 });
});

// ===== ACT 4 · SETUP (the laptop world)
function deskBase(E, f, P, key) { const w = WD.desk; bg(E, '#131b40', '#03050c', 0.35); use(E, w); screenTex(w.scr, key); for (const L of Object.values(w.lifts)) L.visible = false;
  w.cards.forEach(c => (c.visible = false)); w.crew.forEach(c => (c.root.visible = false)); w.team.forEach(([, c]) => (c.root.visible = false)); w.cardsL.forEach(c => (c.visible = false)); w.csv.visible = false; w.ph.visible = false; w.lap.visible = true; w.lap.position.set(0, 0, 0); w.lap.rotation.set(0, 0, 0); P.bloom = 0.6; return w; }
shot('signin', 35, 38, (E, f, P) => {
  const lt = f.lt, w = deskBase(E, f, P, lt < 1.0 ? 'signin' : 'signin_error');
  camPath(w.cam, f.p, [-2.2, 2.4, 4.6], [-0.4, 1.7, 3.4], [0, 1.1, -1], [0.3, 1.2, -1.1]);
  const sh = lt > 1.0 && lt < 1.4 ? Math.sin((lt - 1.0) * 40) * 0.04 * (1 - (lt - 1.0) / 0.4) : 0; w.lap.position.x = sh;
  liftAt(w.lifts.err, rng(lt, 1.4, 1.9), { z: 0.1, s: 0.12, ry: -0.08 });
  kicker(E.fg, 'Every role signs in to its own view', 120, 90, lt, 0.1);
  if (lt > 1.4) say(E.fg, 'Wrong password? It says *so*.', lt, 1.5, 3.2, { sz: 50 });
});
shot('four', 38, 41, (E, f, P) => {
  const lt = f.lt, w = deskBase(E, f, P, 'dash_super'); w.lap.visible = false;
  camPath(w.cam, f.p, [0, 2.1, 9.6], [0, 1.9, 8.6], [0, 1.55, 0], [0, 1.5, 0]);
  w.cards.forEach((c, i) => { const a = outBack(rng(lt, 0.1 + i * 0.18, 0.7 + i * 0.18)); c.visible = a > 0; const ang = (i - 1.5) * 0.36; c.position.set(Math.sin(ang) * 6.2, 2.15 + (1 - a) * 2, 6.2 - Math.cos(ang) * 6.2 - 1.2); c.rotation.set(0, -ang + (1 - a) * 1.4, 0); c.scale.setScalar(Math.max(0.001, a)); });
  w.crew.forEach((P2, i) => { const a = rng(lt, 0.6 + i * 0.18, 1.0 + i * 0.18); P2.root.visible = a > 0; const ang = (i - 1.5) * 0.36; P2.root.position.set(Math.sin(ang) * 4.6, 0, 6.2 - Math.cos(ang) * 4.6 - 0.2); P2.root.rotation.y = -ang + 0.0; P2.root.scale.setScalar(Math.max(0.001, 1.05 * outBack(a)));
    K.pose(P2, i === 3 ? K.POSE.wave : i === 0 ? K.POSE.arms : K.POSE.idle); });
  w.roles.forEach(([, r, s], i) => { const ang = (i - 1.5) * 0.36; label3(E.fg, w.cam, V3(Math.sin(ang) * 6.2, 3.1, 6.2 - Math.cos(ang) * 6.2 - 1.2), r, s, rng(lt, 0.7 + i * 0.18, 1.1 + i * 0.18), { sz: 34 }); });
  kicker(E.fg, 'Four dashboards, one per role', 120, 90, lt, 0.1);
});
shot('telephony', 41, 45, (E, f, P) => {
  const lt = f.lt, w = deskBase(E, f, P, 'telephony');
  camPath(w.cam, f.p, [1.6, 2.2, 4.4], [0.6, 1.9, 3.4], [0, 1.2, -1], [-0.1, 1.45, -1.1]);
  liftAt(w.lifts.tel, rng(lt, 0.8, 1.4), { z: 0.09, s: 0.1, rx: -0.05 });
  kicker(E.fg, 'Central telephony', 120, 90, lt, 0.1);
  say(E.fg, 'Only the *Super Admin* controls it.', lt, 1.6, 3.8, { sz: 52 });
});
shot('extension', 45, 49, (E, f, P) => {
  const lt = f.lt, w = deskBase(E, f, P, 'people_added');
  camPath(w.cam, f.p, [-1.4, 2.0, 4.0], [-0.6, 1.8, 3.2], [0, 1.2, -1], [0.0, 1.2, -1.1]);
  liftAt(w.lifts.dlg, rng(lt, 0.4, 0.9), { z: 0.05, s: 0.04 }); liftAt(w.lifts.ext, rng(lt, 1.1, 1.6), { z: 0.14, s: 0.35, ry: 0.06 });
  kicker(E.fg, 'New employee: Deepak Rao', 120, 90, lt, 0.1);
  say(E.fg, 'Extension generated *on the spot*.', lt, 1.7, 3.8, { sz: 52 });
});
shot('leads', 49, 55, (E, f, P) => {
  const lt = f.lt, w = deskBase(E, f, P, lt < 2.2 ? 'import' : 'leads_branch');
  camPath(w.cam, f.p, [-0.5, 2.6, 6.4], [1.2, 2.4, 7.2], [0.2, 1.2, -0.8], [1.4, 1.0, -0.4]);
  const fly = rng(lt, 0.3, 1.8); w.csv.visible = fly > 0 && fly < 1; w.csv.position.set(lerp(-3.5, 0, inOutCubic(fly)), lerp(3.2, 1.2, inOutCubic(fly)) + Math.sin(fly * Math.PI) * 0.8, lerp(2, -0.9, inOutCubic(fly))); w.csv.rotation.set(0, lerp(1.2, 0, fly), lerp(-0.4, 0, fly)); w.csv.scale.setScalar(lerp(1, 0.4, inCubic(fly)));
  w.team.forEach(([n, P2], i) => { const a = outBack(rng(lt, 2.4 + i * 0.15, 2.9 + i * 0.15)); P2.root.visible = a > 0; P2.root.position.set(2.6 + i * 0.95, 0, 0.6 - i * 0.55); P2.root.rotation.y = -0.55; P2.root.scale.setScalar(Math.max(0.001, a) * 1.0); K.pose(P2, i === 0 ? K.POSE.wave : K.POSE.idle);
    label3(E.fg, w.cam, V3(2.6 + i * 0.95, 1.85, 0.6 - i * 0.55), n, null, rng(lt, 2.6 + i * 0.15, 3.0 + i * 0.15), { sz: 26 }); });
  w.cardsL.forEach((c, i) => { const k = i % 4, q = rng(lt, 3.0 + i * 0.12, 3.8 + i * 0.12); c.visible = q > 0 && q < 1.0 || (q >= 1 && i < 4); const tgt = [2.6 + k * 0.95, 1.15, 0.6 - k * 0.55 + 0.3];
    c.position.set(lerp(0.2, tgt[0], inOutCubic(q)), lerp(1.4, tgt[1], inOutCubic(q)) + Math.sin(q * Math.PI) * 0.7, lerp(-1.0, tgt[2], inOutCubic(q))); c.rotation.set(0, -1.2 * q, Math.sin(q * 6) * 0.2); });
  kicker(E.fg, lt < 2.2 ? 'Import leads from Excel or CSV' : 'Assigned, shared out, or reassigned', 120, 90, lt, 0.1);
});

// ===== ACT 5 · THE CALL
const GATES = [['Dialled extension', 'none dialled', 0], ['Lead owner', 'no match', 0], ['Free colleague', 'Priya · ext 1009', 1], ['ARIA', 'not needed', 0]];
shot('routing', 55, 61, (E, f, P) => {
  const w = WD.board, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [-6, 4.5, 8], [-3.5, 3.6, 7.2], [0, 1.0, 0], [0.5, 1.0, -0.5]);
  K.ribbonAt(w.rin, rng(lt, 0.2, 1.2), 1); K.ribbonAt(w.rout, 0); w.rb.forEach((r, i) => K.ribbonAt(r, i === 0 ? rng(lt, 3.0, 4.2) : 1, i === 0 ? 1 : 1));
  w.rb.forEach((r, i) => r.material.color.setRGB(...(i === 0 && lt > 3.0 ? [3, 1.6, 0.2] : [0.8, 0.9, 2.4])));
  P.bloom = 0.85;
  // decision gates as a 2D rail (reads clearly; this is logic, not a place)
  const g = E.fg, x0 = 1080, y0 = 200;
  txt(g, 'MY CONNECT finds the right person', x0, y0 - 40, { f: 'Schibsted', w: 800, sz: 40, col: '#fff', a: rng(lt, 0.3, 0.7) });
  GATES.forEach(([a, b, hit], i) => { const p = rng(lt, 0.8 + i * 0.5, 1.2 + i * 0.5), y = y0 + 40 + i * 120, on = hit && lt > 2.4;
    g.save(); g.globalAlpha = p; rr(g, x0, y, 640, 96, 18); g.fillStyle = on ? 'rgba(57,73,214,0.55)' : 'rgba(12,17,34,0.85)'; g.fill(); g.strokeStyle = on ? C.ember : 'rgba(122,137,255,0.35)'; g.lineWidth = on ? 3 : 1.5; g.stroke(); g.restore();
    txt(g, `${i + 1}`, x0 + 32, y + 60, { f: 'PlexMono', w: 500, sz: 30, col: on ? C.ember : C.graphite, a: p });
    txt(g, a, x0 + 80, y + 44, { f: 'Schibsted', w: 700, sz: 32, col: on ? '#fff' : C.ash, a: p }); txt(g, b, x0 + 80, y + 76, { w: 500, sz: 22, col: on ? C.ember : C.graphite, a: p });
    if (on) txt(g, '✓', x0 + 600, y + 62, { f: 'Schibsted', w: 800, sz: 40, col: C.goodSoft, al: 'right', a: rng(lt, 2.0, 2.3) }); });
  txt(g, 'Then a missed call and a call-back follow-up, if nobody can take it.', x0, y0 + 540, { w: 500, sz: 22, col: C.ash, a: rng(lt, 3.0, 3.4) });
});
shot('flight', 61, 66, (E, f, P) => {
  const w = WD.map, lt = f.lt; bg(E, '#101838', '#020309'); use(E, w);
  camPath(w.cam, f.p, [w.cx + 7, 9, w.cz + 9], [w.cx + 2.5, 4.2, w.cz + 4.6], [w.cx - 1, 0, w.cz - 1.5], [w.cx, 0.6, w.cz]);
  K.ribbonAt(w.callIn, rng(lt, 0.2, 2.4), 0.5); w.aria.visible = false; w.camp.forEach(c => { c.r.visible = false; c.d.visible = false; });
  const q = rng(lt, 2.4, 4.4); w.pulse.visible = q > 0; w.pulse.scale.setScalar(0.1 + q * 1.6); w.pulse.material.opacity = 1 - q;
  w.towers[0].userData.mat.emissiveIntensity = 1.2 + 1.5 * pulse01(lt, 2.4, 0.6);
  P.bloom = 0.6; P.blueW = 0.25;
  label3(E.fg, w.cam, V3(w.cx, w.top + 1.5, w.cz), 'Chennai HQ', 'Priya is free to answer', rng(lt, 2.4, 2.8), { sz: 34 });
  say(E.fg, 'To a *free* colleague in Chennai.', lt, 2.8, 4.8, { sz: 52 });
});
shot('talk', 66, 75, (E, f, P) => {
  const w = WD.duo, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [-1.5, 3.4, 9.5], [1.2, 3.0, 8.2], [0, 1.3, 0], [0.4, 1.3, 0]);
  screenTex(w.mon.userData.screen, lt < 1.5 ? 'call_incoming' : 'call_live');
  K.pose(w.I, K.POSE.phoneEar); talkBob(w.I, f.t, lt > 2 && Math.sin(f.t * 0.9) > 0 ? 1 : 0.2);
  K.pose(w.priya, K.POSE.headsetTalk); talkBob(w.priya, f.t + 1.3, lt > 2 && Math.sin(f.t * 0.9) <= 0 ? 1 : 0.2);
  K.ribbonAt(w.link, rng(lt, 0.2, 1.6), 1); w.outR.visible = false; w.badge.visible = false;
  P.bloom = 0.8;
  const g = E.fg; label3(g, w.cam, V3(-3.2, 2.6, 0), 'Ishita', 'customer', rng(lt, 0.6, 1.0), { sz: 30 }); label3(g, w.cam, V3(2.6, 2.05, 0.4), 'Priya · ext 1009', 'Chennai HQ', rng(lt, 0.8, 1.2), { sz: 30 });
  wave2(g, W / 2 - 160, 210, 320, 60, f.t, rng(lt, 1.6, 2.0)); recDot(g, W / 2 - 50, 300, f.t, rng(lt, 2.0, 2.4));
  say(g, 'Answered. *Recorded* automatically.', lt, 2.6, 8.4, { sz: 54, al: 'center', y: H - 80 });
});
shot('outcome', 75, 84, (E, f, P) => {
  const lt = f.lt, w = deskBase(E, f, P, lt < 3.6 ? 'disposition' : 'disposition_filled');
  camPath(w.cam, f.p, [0, 2.4, 5.2], [-0.8, 2.0, 3.6], [0, 1.2, -1], [0, 1.3, -1.1]);
  if (lt > 3.6) liftAt(w.lifts.mod, rng(lt, 3.8, 4.5), { z: 0.07, s: 0.06, ry: 0.05 });
  kicker(E.fg, 'The call ends. The outcome form opens by itself.', 120, 90, lt, 0.1);
  say(E.fg, 'It can’t be *skipped*.', lt, 1.0, 3.4, { sz: 54 });
  say(E.fg, 'No new call goes out until it’s *saved*.', lt, 5.0, 8.6, { sz: 54 });
});
shot('saved', 84, 90, (E, f, P) => {
  const lt = f.lt, w = deskBase(E, f, P, lt < 1.8 ? 'saved_toast' : 'lead_timeline');
  camPath(w.cam, f.p, [1.6, 2.1, 4.2], [0.4, 2.0, 3.6], [0.3, 1.3, -1], [-0.2, 1.3, -1.1]);
  if (lt < 1.8) liftAt(w.lifts.toast, rng(lt, 0.2, 0.7), { z: 0.12, s: 0.4 }); else liftAt(w.lifts.hist, rng(lt, 2.0, 2.6), { z: 0.08, s: 0.08, ry: 0.05 });
  kicker(E.fg, 'Outcome, lead status, follow-up', 120, 90, lt, 0.1);
  say(E.fg, 'All saved to the CRM, *together*.', lt, 2.6, 5.6, { sz: 54 });
});
shot('outgoing', 90, 96, (E, f, P) => {
  const w = WD.duo, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [3.5, 3.0, 8.0], [0.5, 3.4, 9.0], [1.0, 1.3, 0], [0, 1.4, 0]);
  screenTex(w.mon.userData.screen, 'out_calling');
  K.pose(w.I, K.POSE.phoneEar); K.pose(w.priya, K.POSE.headsetTalk); talkBob(w.priya, f.t, 0.6);
  K.ribbonAt(w.link, 0); const q = rng(lt, 0.4, 2.8); K.ribbonAt(w.outR, q, 1);
  w.badge.visible = q > 0.05; if (w.badge.visible) { const h = w.outR.userData.curve.getPointAt(Math.min(0.999, q)); w.badge.position.set(h.x, h.y + 0.45, h.z); w.badge.lookAt(w.cam.position); w.badge.scale.setScalar(outBack(rng(lt, 0.4, 0.9))); }
  P.bloom = 0.8;
  kicker(E.fg, 'Calling out', 120, 90, lt, 0.1);
  say(E.fg, 'The customer sees the *central number*.', lt, 2.8, 5.6, { sz: 52 }); say(E.fg, 'Never a personal one.', lt, 3.4, 5.6, { sz: 40, y: H - 40, col: C.ash });
});
shot('transfer', 96, 100, (E, f, P) => {
  const w = WD.trans, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [0, 2.8, 7.6], [0.4, 2.5, 6.8], [0, 1.5, -0.4], [0, 1.5, -0.5]);
  K.pose(w.pr, K.POSE.headsetTalk); K.pose(w.ar, K.POSE.typing); talkBob(w.pr, f.t, 0.5);
  K.ribbonAt(w.r, rng(lt, 0.8, 2.4), 1);
  P.bloom = 0.8;
  label3(E.fg, w.cam, V3(-1.5, 1.85, 0.3), 'Priya', null, rng(lt, 0.2, 0.6), { sz: 30 }); label3(E.fg, w.cam, V3(1.5, 1.85, -0.1), 'Arjun', null, rng(lt, 0.4, 0.8), { sz: 30 });
  tag(E.fg, 'Transfers: shown in the simulator', lt);
  say(E.fg, 'Need a colleague? *Transfer* the call.', lt, 1.0, 3.6, { sz: 52 });
});

// ===== ACT 6 · CONTROL
shot('menus', 100, 106, (E, f, P) => {
  const lt = f.lt, w = deskBase(E, f, P, 'dash_priya'); w.lap.visible = false;
  camPath(w.cam, f.p, [0, 2.3, 6.4], [0, 2.1, 5.6], [0, 1.9, 0], [0, 1.9, 0]);
  const L = w.cards[3], R = w.cards[1];
  for (const [c, x, k, ry] of [[L, -1.5, 'dash_priya', 0.25], [R, 1.5, 'dash_branch', -0.25]]) { c.visible = true; c.scale.setScalar(1); screenTex(c.userData.screen, k); c.position.set(x, 1.9, 0); c.rotation.set(0, ry * (1 - rng(lt, 0.5, 1.5)), 0); }
  P.bloom = 0.6;
  // the two menus, side by side: Recordings appears only for admins
  const g = E.fg, cam = w.cam;
  label3(g, cam, V3(-1.5, 2.85, 0), 'Employee', 'Priya', rng(lt, 0.4, 0.8), { sz: 32 }); label3(g, cam, V3(1.5, 2.85, 0), 'Branch Admin', 'Lakshmi', rng(lt, 0.5, 0.9), { sz: 32 });
  const [rx, ry, rw, rh] = bx('dash_branch.rec'); const pt = (c, px, py) => { const v = V3((px / 2400 - 0.5) * 2.4, (0.5 - py / 1350) * 1.35, 0.01).applyMatrix4(c.matrixWorld).project(cam); return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H]; };
  cam.updateMatrixWorld(); R.updateMatrixWorld(true); L.updateMatrixWorld(true);
  const [ax, ay] = pt(R, rx, ry), [bx2, by2] = pt(R, rx + rw, ry + rh), a = rng(lt, 1.6, 2.0);
  g.save(); g.globalAlpha = a; g.strokeStyle = C.goodSoft; g.lineWidth = 3; g.shadowColor = C.goodSoft; g.shadowBlur = 16; rr(g, ax - 6, ay - 6, bx2 - ax + 12, by2 - ay + 12, 8); g.stroke(); g.restore();
  const [nx, ny, nw, nh] = bx('dash_priya.nav'), [cx1, cy1] = pt(L, nx, ny), [cx2, cy2] = pt(L, nx + nw, ny + nh), a2 = rng(lt, 2.2, 2.6);
  g.save(); g.globalAlpha = a2; g.setLineDash([8, 8]); g.strokeStyle = C.dangerSoft; g.lineWidth = 3; rr(g, cx1, cy1 - 4, cx2 - cx1, cy2 - cy1 + 8, 8); g.stroke(); g.restore();
  txt(g, 'No Recordings item', (cx1 + cx2) / 2, cy2 + 44, { w: 600, sz: 24, col: C.dangerSoft, al: 'center', a: a2 });
  say(g, 'Employees never *hear* recordings.', lt, 3.0, 5.8, { sz: 54, al: 'center', y: H - 70 });
});
shot('vault', 106, 111, (E, f, P) => {
  const w = WD.vault, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [-2.4, 2.4, 6.6], [1.4, 2.2, 5.4], [0, 1.5, -0.4], [0, 1.7, -0.5]);
  screenTex(w.scr.userData.screen, lt < 2.6 ? 'recordings' : 'audit');
  const open = rng(lt, 0.6, 1.2); w.lk.userData.sh.position.y = 0.4 + 0.12 * Math.sin(Math.PI * open); w.lk.rotation.y = Math.sin(f.t * 0.7) * 0.2;
  liftAt(w.lifts.rec, lt < 2.6 ? rng(lt, 1.0, 1.5) : 0, { z: 0.06, s: 0.05 }); liftAt(w.lifts.audit, rng(lt, 2.9, 3.4), { z: 0.08, s: 0.08 });
  P.bloom = 0.7;
  kicker(E.fg, lt < 2.6 ? 'Recordings · authorised admins only' : 'Every play is logged', 120, 90, lt, lt < 2.6 ? 0.1 : 2.6);
});
shot('isolation', 111, 115, (E, f, P) => {
  const w = WD.iso, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [0, 4.5, 9.5], [-0.8, 3.8, 8.4], [0, 1.4, 0], [0, 1.4, 0]);
  w.a.position.y = Math.sin(f.t * 0.8) * 0.1; w.b.position.y = Math.sin(f.t * 0.8 + 1) * 0.1;
  const q = rng(lt, 0.4, 1.4), back = rng(lt, 1.4, 2.4); const x = q < 1 ? lerp(3.0, 0.25, inCubic(q)) : lerp(0.25, 3.0, outCubic(back));
  w.card.position.set(x, 1.7 + Math.sin(q * Math.PI) * 0.3, 0.3); w.card.rotation.set(0, -0.2, back * 0.3);
  w.field.material.uniforms.t.value = f.t; w.field.material.uniforms.hit.value = rng(lt, 1.35, 2.2);
  P.bloom = 0.8; P.ca = pulse01(lt, 1.4, 0.2) * 0.004;
  label3(E.fg, w.cam, V3(3.2, 0.2, 1.6), 'A Bengaluru lead', 'opened from Chennai', rng(lt, 0.2, 0.6), { sz: 26 });
  txt(E.fg, 'Not found.', W / 2, 300, { f: 'Schibsted', w: 800, sz: 72, col: C.dangerSoft, al: 'center', a: rng(lt, 1.45, 1.7) * (1 - rng(lt, 3.6, 3.9)) });
  say(E.fg, 'Each branch sees *only its own*.', lt, 2.0, 3.9, { sz: 54, al: 'center', y: H - 80 });
});
shot('team', 115, 120, (E, f, P) => {
  const w = WD.team, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [-2.6, 1.6, 4.4], [0.6, 2.0, 5.6], [0, 1.8, -2], [0.6, 2.0, -2]);
  K.pose(w.meena, { ...K.POSE.present, turn: 0.2 });
  P.bloom = 0.6;
  kicker(E.fg, 'Team leaders watch their team live', 120, 90, lt, 0.1);
  say(E.fg, 'What’s *pending*. What *converted*.', lt, 1.6, 4.6, { sz: 54 });
});

// ===== ACT 7 · REPORTS
shot('reports', 120, 128, (E, f, P) => {
  const w = WD.rep, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [-1.5, 2.8, 8.8], [1.2, 2.4, 7.0], [0, 1.8, 0], [0.4, 1.8, 0]);
  w.ps.forEach((p, i) => { const a = outBack(rng(lt, 0.2 + i * 0.5, 0.9 + i * 0.5)); p.visible = a > 0; p.position.set((i - 1) * 2.6, 1.9 + (1 - a) * -2, -i * 0.9 + 0.6); p.rotation.set(0, (1 - i) * 0.35 + (1 - a) * 0.8, 0); p.scale.setScalar(Math.max(0.001, a)); });
  w.files.forEach(x => (x.visible = false));
  P.bloom = 0.6;
  kicker(E.fg, 'Reports', 120, 90, lt, 0.1);
  say(E.fg, 'By *branch*, by *employee*, by *date*.', lt, 2.0, 7.4, { sz: 54 });
});
shot('export', 128, 135, (E, f, P) => {
  const w = WD.rep, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  camPath(w.cam, f.p, [0, 2.4, 8.4], [0, 2.2, 7.6], [0, 1.8, 0], [0, 1.9, 0]);
  w.ps.forEach((p, i) => { p.visible = i === 0; p.position.set(0, 1.9, -1.6); p.rotation.set(0, 0, 0); p.scale.setScalar(1); });
  w.files.forEach((x, i) => { const q = rng(lt, 0.6 + i * 0.3, 1.6 + i * 0.3); x.visible = q > 0; x.position.set(lerp(0, (i - 1) * 2.0, outCubic(q)), lerp(1.9, 2.0, q) + Math.sin(f.t * 1.3 + i) * 0.06, lerp(-1.6, 1.4, outCubic(q))); x.rotation.set(0, lerp(Math.PI, 0, outCubic(q)) + Math.sin(f.t * 0.8 + i) * 0.1, 0); x.scale.setScalar(lerp(0.3, 1, outBack(q))); });
  P.bloom = 0.6;
  say(E.fg, 'Excel, CSV or PDF. *One* click.', lt, 2.2, 6.4, { sz: 56, al: 'center', y: H - 90 });
});

// ===== ACT 8 · ARIA (illustration: not yet run on a live line)
shot('aria', 135, 143, (E, f, P) => {
  const w = WD.office, lt = f.lt; bg(E, '#0e1430', '#03040a'); use(E, w);
  camPath(w.cam, f.p, [2.6, 1.7, 3.8], [1.8, 1.7, 3.0], [0.2, 1.2, -0.6], [0.4, 1.45, -0.4]);
  w.t1.visible = w.t2.visible = w.n41.visible = false;
  const ring = lt < 2.2, k = ring ? Math.max(0, Math.sin(f.t * 30)) : 0; w.ph.userData.hs.position.y = 0.11 + k * 0.02; w.lamp.intensity = ring ? 2 + 4 * k : 0;
  w.rings.forEach((r, i) => { const q = ((f.t * 0.9 + i / 3) % 1); r.visible = ring; r.position.set(0.45, 0.8, -0.3); r.scale.setScalar(0.2 + q * 1.4); r.material.opacity = (1 - q) * 0.8; });
  const up = outCubic(rng(lt, 2.0, 3.4)); w.aria.visible = up > 0; w.aria.position.set(0.45, 0.9 + up * 0.75, -0.3); w.aria.scale.setScalar(0.32 * Math.max(0.001, up)); K.ariaTick(w.aria, f.t, lt > 3.4 ? 0.9 : 0.3);
  P.bloom = 0.85; P.blueW = 0.35;
  tag(E.fg, 'Illustration · ARIA is built, not yet on a live line', lt);
  const g = E.fg, items = [['Priya', 'busy'], ['Lead owner', 'on a call'], ['Free colleague', 'none']];
  items.forEach(([a, b], i) => { const p = rng(lt, 0.4 + i * 0.4, 0.8 + i * 0.4); txt(g, '×', 120, 300 + i * 70, { f: 'Schibsted', w: 800, sz: 40, col: C.dangerSoft, a: p }); txt(g, a, 170, 300 + i * 70, { f: 'Schibsted', w: 700, sz: 34, col: C.bone, a: p }); txt(g, b, 170 + measure(g, a, { f: 'Schibsted', w: 700, sz: 34 }) + 16, 300 + i * 70, { w: 500, sz: 26, col: C.ash, a: p }); });
  say(g, 'Nobody free? *ARIA* picks up.', lt, 2.2, 5.0, { sz: 56, y: 130 });
  if (lt > 4.2) { const s = '“Shall I book a call-back for Monday?”'; txt(g, typeOn(s, rng(lt, 4.4, 6.4)), W - 120, H - 120, { f: 'Schibsted', w: 600, sz: 40, col: C.lineSoft, al: 'right', a: rng(lt, 4.2, 4.6) }); }
});
shot('campaign', 143, 149, (E, f, P) => {
  const lt = f.lt, w = deskBase(E, f, P, 'campaign_form');
  camPath(w.cam, f.p, [-1.4, 2.4, 4.6], [-0.3, 2.0, 3.6], [0, 1.2, -1], [-0.4, 1.0, -1.1]);
  liftAt(w.lifts.goal, rng(lt, 0.4, 0.9), { z: 0.14, s: 0.3 });
  kicker(E.fg, 'Super Admin · ARIA campaigns', 120, 90, lt, 0.1);
  const msg = 'Introduce our billing software to jewellery stores';
  { const a = rng(lt, 0.9, 1.1); E.fg.save(); E.fg.globalAlpha = a * 0.85; rr(E.fg, W / 2 - 560, 150, 1120, 90, 20); E.fg.fillStyle = '#f4f6fb'; E.fg.fill(); E.fg.restore(); txt(E.fg, 'Conversation goal', W / 2 - 530, 140, { w: 600, sz: 22, col: C.ash, a }); txt(E.fg, typeOn(msg, rng(lt, 1.0, 3.4)) + (Math.floor(f.t * 2) % 2 ? '|' : ''), W / 2 - 530, 207, { f: 'Schibsted', w: 700, sz: 38, col: C.ink, a }); }
  say(E.fg, 'Describe a campaign. Set *calling hours*.', lt, 3.6, 5.8, { sz: 50 });
});
shot('review', 149, 155, (E, f, P) => {
  const lt = f.lt;
  if (lt < 3.2) {
    const w = WD.map; bg(E, '#101838', '#020309'); use(E, w);
    camPath(w.cam, lt / 3.2, [w.cx + 3, 7.5, w.cz + 7.5], [w.cx + 1.5, 6.0, w.cz + 6.4], [w.cx - 1.5, 0.8, w.cz - 1], [w.cx - 1.2, 1.0, w.cz - 1]);
    K.ribbonAt(w.callIn, 0); w.pulse.visible = false; w.aria.visible = true; K.ariaTick(w.aria, f.t, 0.8);
    w.camp.forEach((c, i) => { const q = rng(lt, 0.2 + i * 0.12, 1.1 + i * 0.12); c.r.visible = q > 0; K.ribbonAt(c.r, q, 0.5); c.d.visible = q >= 1; c.d.scale.setScalar(1 + pulse01(lt, 1.1 + i * 0.12, 0.3) * 2); });
    P.bloom = 0.6; P.blueW = 0.3;
    tag(E.fg, 'Illustration', lt);
    say(E.fg, 'ARIA calls the list, and *qualified* leads come back.', lt, 0.4, 3.0, { sz: 48 });
  } else {
    const w = WD.rep; bg(E, '#121a3c', '#03050c'); use(E, w);
    camPath(w.cam, (lt - 3.2) / 2.8, [0, 2.2, 5.6], [0.3, 2.1, 4.8], [0, 1.9, 0], [0, 1.9, 0]);
    w.ps.forEach((p, i) => { p.visible = i === 0; screenTex(p.userData.screen, i === 0 ? 'quality' : 'reports'); p.position.set(0, 1.9, 0); p.rotation.set(0, Math.sin(f.t * 0.3) * 0.06, 0); p.scale.setScalar(1); }); w.files.forEach(x => (x.visible = false));
    P.bloom = 0.6;
    kicker(E.fg, 'Every recorded call: transcribed, summarised, scored', 120, 90, lt, 3.3);
  }
});

// ===== ACT 9 · HOW IT IS BUILT
shot('arch', 155, 163, (E, f, P) => {
  const w = WD.arch, lt = f.lt; bg(E, '#121a3c', '#03050c'); use(E, w);
  orbit(w.cam, [0, 2.6, 0], 14.5, lerp(-0.5, -0.12, inOutCubic(f.p)), lerp(7.8, 7.0, f.p), [0, 3.1, 0]);
  w.slabs.forEach((g, i) => { const a = outBack(rng(lt, 0.2 + i * 0.5, 0.9 + i * 0.5)); g.visible = a > 0; g.position.y = LAYERS[i].y + (1 - a) * 4; g.userData.tiles.forEach((t, j) => { t.scale.setScalar(Math.max(0.001, outBack(rng(lt, 0.7 + i * 0.5 + j * 0.1, 1.2 + i * 0.5 + j * 0.1)))); }); });
  w.beams.forEach((b, i) => { const on = lt > 2.2; b.visible = on; const x = ((i % 3) - 1) * 2.6, y = 1.2 + ((f.t * 1.4 + i * 0.37) % 1) * 3.4; b.position.set(x + (i > 5 ? 0.6 : 0), y, (Math.floor(i / 3) - 1) * 0.6); });
  P.bloom = 0.8; P.blueW = 0.3;
  kicker(E.fg, 'How it is built · MERN, from the suggested stack', 120, 90, lt, 0.1);
});
shot('security', 163, 172, (E, f, P) => {
  const w = WD.sec, lt = f.lt; bg(E, '#18205a', '#02030a', 0.38); use(E, w);
  camPath(w.cam, f.p, [0, 2.1, 11.5], [0, 2.0, 10.4], [0, 2.0, 0], [0, 2.0, 0]);
  const sh = rng(lt, 0.0, 5.4), out = rng(lt, 5.2, 5.8);
  w.sh.visible = w.lk.visible = out < 1; w.sh.rotation.y = lerp(-0.9, 0.3, outCubic(rng(lt, 0, 1.2))) + Math.sin(f.t * 0.6) * 0.08; w.lk.rotation.y = w.sh.rotation.y; const s = (1 - out) * outBack(rng(lt, 0, 0.8)); w.sh.scale.setScalar(1.25 * Math.max(0.001, s)); w.lk.scale.setScalar(0.62 * Math.max(0.001, s));
  w.sh.position.x = w.lk.position.x = lerp(0, -3.4, outCubic(rng(lt, 0.8, 1.6)));
  for (const [L, t0] of [[w.l1, 5.8], [w.l2, 6.4]]) { L.visible = lt > t0; L.userData.letters.forEach((c, i) => { const a = outBack(rng(lt, t0 + i * 0.03, t0 + 0.5 + i * 0.03)); c.scale.setScalar(Math.max(0.001, a)); c.rotation.y = (1 - a) * 1.4; }); }
  P.bloom = 0.8; P.blueW = 0.35;
  const g = E.fg, items = ['Role-based access', 'Branch isolation on every query', 'Private recordings', 'Full audit trail'];
  items.forEach((s2, i) => { const p = rng(lt, 1.2 + i * 0.8, 1.6 + i * 0.8) * (1 - out); if (p <= 0) return; const y = 360 + i * 110;
    g.save(); g.globalAlpha = p; g.fillStyle = C.goodSoft; g.beginPath(); g.arc(900, y - 16, 18, 0, TAU); g.fill(); g.strokeStyle = '#06210f'; g.lineWidth = 4; g.beginPath(); g.moveTo(891, y - 16); g.lineTo(898, y - 8); g.lineTo(910, y - 24); g.stroke(); g.restore();
    txt(g, s2, 940 + (1 - outCubic(p)) * 30, y, { f: 'Schibsted', w: 800, sz: 50, col: '#fff', a: p }); });
});

// ===== ACT 10 · CLOSE
shot('title', 172, 177, (E, f, P) => {
  const w = WD.logo, lt = f.lt; bg(E, '#18205a', '#02030a', 0.35); use(E, w);
  camPath(w.cam, f.p, [-3.5, 2.6, 10.5], [0, 2.3, 9.8], [0, 2.1, 0], [0, 2.05, 0], outCubic);
  w.P.visible = true; const arr = w.P.geometry.attributes.position.array, base = w.P.userData.base; for (let i = 0; i < arr.length; i++) arr[i] = base[i] + (i % 3 === 1 ? Math.sin(f.t * 0.2 + i) * 0.3 : 0); w.P.geometry.attributes.position.needsUpdate = true; w.P.material.opacity = 0.35;
  w.L.scale.setScalar(1); w.L.rotation.set(0, lerp(-0.6, 0.15, outCubic(rng(lt, 0, 2.2))), 0);
  w.ring.visible = true; w.ring.scale.setScalar(lerp(0.5, 0.72, outCubic(rng(lt, 0.2, 1.6)))); w.ring.material.color.setRGB(0.6, 0.7, 2.0);
  w.word.userData.letters.forEach((L, i) => { const a = outBack(rng(lt, 0.8 + i * 0.05, 1.3 + i * 0.05)); L.scale.setScalar(Math.max(0.001, a)); L.position.y = (1 - a) * -0.6; L.rotation.x = (1 - a) * 1.2; });
  w.sweep.intensity = 30 * Math.sin(Math.PI * rng(lt, 1.6, 3.4)); w.sweep.position.set(lerp(-4, 4, rng(lt, 1.6, 3.4)), 3.2, 2.2);
  P.bloom = 0.9; P.blueW = 0.35;
  txt(E.fg, 'Every call, accounted for.', W / 2, H - 110, { f: 'Schibsted', w: 700, sz: 52, col: C.lineSoft, al: 'center', a: rng(lt, 2.0, 2.6) });
});
shot('end', 177, 180, (E, f, P) => {
  const w = WD.logo, lt = f.lt; bg(E, '#121a3c', '#02030a', 0.35); use(E, w);
  aimEnd(w.cam); w.P.visible = false; w.word.visible = false; w.ring.visible = false; w.L.scale.setScalar(0.4); w.L.position.set(-4.1, 3.37, 0); w.L.rotation.set(0, 0.25 + Math.sin(f.t * 0.5) * 0.05, 0); w.sweep.intensity = 0;
  const g = E.fg, a = rng(lt, 0.1, 0.5);
  txt(g, 'MY CONNECT', 330, 352, { f: 'Schibsted', w: 800, sz: 84, col: '#fff', a, ls: -2 });
  txt(g, 'Try the live demo', 220, 480, { w: 500, sz: 30, col: C.ash, a });
  txt(g, 'myconnect-cnvl.onrender.com', 220, 540, { f: 'PlexMono', w: 500, sz: 42, col: C.lineSoft, a });
  txt(g, 'Team ATMEN', 220, 700, { f: 'Schibsted', w: 700, sz: 40, col: C.bone, a: rng(lt, 0.4, 0.8) });
  txt(g, 'Innovex · CS-03 · Enterprise Telecalling ERP & CRM · sponsored by OK BOZ', 220, 750, { sz: 24, col: C.ash, a: rng(lt, 0.5, 0.9) });
  if (IM.qr) { g.save(); g.globalAlpha = rng(lt, 0.3, 0.7); rr(g, 1330, 260, 380, 380, 24); g.fillStyle = '#fff'; g.fill(); g.drawImage(IM.qr, 1350, 280, 340, 340); g.restore(); txt(g, 'Scan to open', 1520, 690, { w: 500, sz: 24, col: C.ash, al: 'center', a: rng(lt, 0.5, 0.9) }); }
  P.fade = inCubic(rng(lt, 2.4, 3.0)); P.bloom = 0.6;
});
function aimEnd(cam) { cam.position.set(0, 2.2, 10); cam.lookAt(0, 2.2, 0); }
// restore shared state the end shot changes, before other shots of the logo world
for (const s of S) if (s.id === 'drop' || s.id === 'title') { const d = s.draw; s.draw = (E, f, P) => { const w = WD.logo; w.word.visible = true; w.L.position.set(0, 3.0, 0); d(E, f, P); }; }

// ---------------------------------------------------------------- timeline API
// Impact beats: [time, strength, flash]. Sound design uses the same list.
export const HITS = [[7.95, 1, 0], [8.35, 0.7, 0], [26.5, 1.2, 0.6], [31.0, 0.5, 0], [32.0, 0.5, 0], [36.4, 0.5, 0], [46.1, 0.4, 0],
  [63.4, 0.9, 0.3], [84.4, 0.9, 0.4], [86.0, 0.4, 0], [112.45, 0.9, 0.2], [168.2, 1.0, 0.4], [173.6, 1.2, 0.7]];
export const CHAPTERS = [[10.0, 'The problem'], [35.0, 'Set up once'], [55.0, 'One call'], [100.0, 'In control'], [120.0, 'Reports'], [135.0, 'ARIA'], [155.0, 'Under the hood']];
// Chapter card: word slams in on a band, holds, then rolls up and out with blur (shotcraft vertical-word-roll-blur).
function chapterCard(g, s, d) {
  if (d < 0 || d > 1.5) return; const inp = outCubic(rng(d, 0, 0.3)), out = rng(d, 1.05, 1.45), band = (1 - inCubic(out)) * inp;
  g.save(); g.globalAlpha = 0.72 * band; g.fillStyle = '#05070f'; const bh = 230 * band; g.fillRect(0, H / 2 - bh / 2, W, bh);
  g.globalAlpha = inp * (1 - out); g.filter = `blur(${(1 - inp) * 14 + out * 16}px)`; g.font = '800 132px Schibsted'; g.textAlign = 'center'; g.fillStyle = '#fff';
  g.fillText(s, W / 2 + (1 - inp) * 60, H / 2 + 46 - out * 90); g.filter = 'none';
  g.globalAlpha = inp * (1 - out); g.fillStyle = C.ember; const lw = g.measureText(s).width * inp; g.fillRect(W / 2 - lw / 2, H / 2 + 76 - out * 90, lw, 6);
  g.restore();
}
const TXL = [
  [5, 'zoom', 0.5], [10, 'fade', 0.8], [17, 'whip', 0.4], [24.5, 'flash', 0.3], [30, 'zoom', 0.5],
  [35, 'streak', 0.5], [38, 'zoom', 0.4], [41, 'whip', 0.4], [45, 'whip', 0.4], [49, 'zoom', 0.4],
  [55, 'streak', 0.6], [61, 'zoom', 0.5], [66, 'whip', 0.45], [75, 'zoom', 0.5], [84, 'flash', 0.3], [90, 'whip', 0.4], [96, 'whip', 0.4],
  [100, 'fade', 0.7], [106, 'whip', 0.4], [111, 'zoom', 0.5], [115, 'whip', 0.4],
  [120, 'streak', 0.6], [128, 'zoom', 0.5], [135, 'fade', 0.8], [143, 'zoom', 0.5], [149, 'whip', 0.4],
  [155, 'streak', 0.6], [163, 'zoom', 0.5], [172, 'fade', 0.8], [177, 'fade', 0.6],
].map(([t, type, dur]) => ({ t, type, dur }));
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
  globalFx(E, t, P) {
    P.grain = Math.max(P.grain, 0.03); P.vig = Math.max(P.vig, 0.55);
    let pz = 0, sx = 0, sy = 0;
    for (const [th, k, fl] of HITS) { const d = t - th; if (d < -0.12 || d > 1.2) continue;
      const fr = d * 60, attack = d < 0 ? Math.pow(1 + d / 0.12, 3) : 1;
      pz += k * 0.07 * attack * (d < 0 ? 1 : Math.exp(-d * 5.5));
      const sh = d < 0 ? 0 : Math.exp(-0.15 * fr) * k * 0.006; sx += sh * Math.sin(2 * Math.PI * 0.11 * fr); sy += sh * Math.sin(2 * Math.PI * 0.13 * fr + 1.3);
      if (fl && d >= 0) P.flash = [P.flash[0] + fl * Math.exp(-d * 9), 0, 0]; }
    P.pz = pz; P.po = [sx, sy];
    for (const [tc, word] of CHAPTERS) chapterCard(E.fg, word, t - tc);
  },
};
