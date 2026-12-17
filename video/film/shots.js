// MY CONNECT — 3:00 submission film. Shot list on the 120 BPM grid (1 bar = 2 s). Every frame is a pure function of t.
// Direction: ../DIRECTION.md · Narration: ../VOICEOVER_SCRIPT.md
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  W, H, C, clamp, lerp, rng, outExpo, inExpo, outCubic, inCubic, inOutCubic, outBack, smooth, mulberry32, fmt, pulse,
  txt, measure, slam, stagger, typeOn, glowLine, ring, cursor, ripple,
} from './lib.js';
import { halo, glowSphere, tube, revealTube, project } from './world.js';

export const DURATION = 180;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- media (real captures from the preview database)
const SHOTS_APP = ['signin', 'signin_error', 'dash_super', 'dash_branch', 'dash_tl', 'dash_priya', 'dash_tl_live', 'branches', 'telephony',
  'people_added', 'import', 'leads_branch', 'night_map', 'night_dashboard', 'call_incoming', 'call_live', 'call_transfer', 'disposition',
  'disposition_filled', 'saved_toast', 'lead_timeline', 'out_calling', 'recordings', 'audit', 'isolation_404', 'followups_tl', 'reports',
  'reports_2', 'quality', 'campaign_form', 'campaigns', 'compliance', 'calls', 'landing'];
const IMG = {};
export async function init(E) {
  await Promise.all([
    ...SHOTS_APP.map(async k => { const im = new Image(); im.src = `/media/app/${k}.png`; await im.decode(); IMG[k] = im; }),
    (async () => { const im = new Image(); im.src = '/media/qr.png'; await im.decode(); IMG.qr = im; })(),
    (async () => { BOX = await (await fetch('/media/app/boxes.json')).json(); })(),
  ]);
  for (const k of ['dash_super', 'dash_branch', 'dash_tl', 'dash_priya']) { const t = new THREE.Texture(IMG[k]); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.needsUpdate = true; TEX[k] = t; }
  buildOffice(E); buildBoard(); buildDeck(); buildOrb(); buildRingTitle();
}
const TEX = {};
let BOX = {};
const bx = k => BOX[k] || [0, 0, 10, 10];
const W3 = {};

// ---------------------------------------------------------------- 2D helpers
function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
function nightBg(c, t, o = {}) {
  const g = c.createRadialGradient(W * (o.cx ?? 0.5), H * (o.cy ?? 0.42), 50, W * 0.5, H * 0.5, W * 0.75);
  g.addColorStop(0, o.inner || '#141c38'); g.addColorStop(1, o.outer || C.night); c.fillStyle = g; c.fillRect(0, 0, W, H);
  if (o.grid !== false) { // faint dot grid, drifting
    c.save(); c.fillStyle = 'rgba(122,137,255,0.10)'; const s = 48, dx = (t * 6) % s;
    for (let x = -s + dx; x < W + s; x += s) for (let y = 24; y < H; y += s) c.fillRect(x, y, 2, 2);
    c.restore();
  }
}
function lightBg(c) { const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#f6f7fb'); g.addColorStop(1, '#e8ebf3'); c.fillStyle = g; c.fillRect(0, 0, W, H); }
// A screen capture as a floating window. sx,sy,sw,sh crop in source pixels (2400×1350 captures).
function screenCard(c, im, x, y, w, o = {}) {
  const [sx, sy, sw, sh] = o.crop || [0, 0, im.width, im.height];
  const h = w * sh / sw, r = o.r ?? 16;
  c.save(); c.globalAlpha *= o.a ?? 1;
  c.shadowColor = 'rgba(3,6,20,0.55)'; c.shadowBlur = 60; c.shadowOffsetY = 28;
  rr(c, x, y, w, h, r); c.fillStyle = '#0c1122'; c.fill();
  c.shadowColor = 'transparent'; c.save(); rr(c, x, y, w, h, r); c.clip(); c.drawImage(im, sx, sy, sw, sh, x, y, w, h); c.restore();
  c.strokeStyle = o.stroke || 'rgba(122,137,255,0.35)'; c.lineWidth = 1.5; rr(c, x + 0.5, y + 0.5, w - 1, h - 1, r); c.stroke();
  c.restore();
  return { x, y, w, h, k: w / sw, sx, sy, map: (px, py) => [x + (px - sx) * w / sw, y + (py - sy) * w / sw] };
}
// Spotlight: dims everything but one rounded rect, draws an indigo outline.
function focus(c, x, y, w, h, a, o = {}) {
  if (a <= 0) return; const r = o.r ?? 14;
  c.save(); c.globalAlpha = a * (o.dim ?? 0.62); c.fillStyle = C.night;
  c.beginPath(); c.rect(0, 0, W, H); c.roundRect(x, y, w, h, r); c.fill('evenodd');
  c.globalAlpha = a; c.strokeStyle = o.col || C.lineSoft; c.lineWidth = 3; c.shadowColor = o.col || C.lineSoft; c.shadowBlur = 18;
  rr(c, x, y, w, h, r); c.stroke(); c.restore();
}
// Spotlight on a recorded element box (capture pixels), through a screen card.
function focusBox(c, card, key, a, o = {}) {
  const [x, y, w, h] = bx(key), pad = o.pad ?? 12, hh = o.maxH ? Math.min(h, o.maxH) : h;
  const [X, Y] = card.map(x - pad, y - pad); focus(c, X, Y, (w + pad * 2) * card.k, (hh + pad * 2) * card.k, a, o);
  return [X, Y, (w + pad * 2) * card.k, (hh + pad * 2) * card.k];
}
// Kinetic caption: one line of display type, lower third, rises into a mask.
function caption(c, s, lt, tIn, tOut, o = {}) {
  const p = rng(lt, tIn, tIn + 0.5), q = rng(lt, tOut, tOut + 0.3); if (p <= 0 || q >= 1) return;
  const sz = o.sz || 64, x = o.x ?? 120, y = o.y ?? H - 120;
  if (o.plate) { const w = measure(c, s, { f: 'Schibsted', w: 800, sz, ls: -sz * 0.03 }); c.save(); c.globalAlpha = outCubic(p) * (1 - q) * 0.85; c.fillStyle = C.night; rr(c, x - 28, y - sz * 1.05, w + 56, sz * 1.5, 14); c.fill(); c.restore(); }
  slam(c, s, x, y, sz, p, { col: o.col || C.bone, al: o.al || 'left' }, q);
}
function kicker(c, s, x, y, lt, tIn, o = {}) { // small label above a caption
  const a = rng(lt, tIn, tIn + 0.4) * (1 - rng(lt, o.out ?? 99, (o.out ?? 99) + 0.3)); if (a <= 0) return;
  c.save(); c.globalAlpha = a; c.fillStyle = o.col || C.lineSoft; c.beginPath(); c.arc(x + 6, y - 7, 5, 0, TAU); c.fill(); c.restore();
  txt(c, s, x + 22, y, { w: 600, sz: o.sz || 22, col: o.col || C.lineSoft, a });
}
function pill(c, s, x, y, o = {}) {
  const sz = o.sz || 22, w = measure(c, s, { w: 600, sz }) + sz * 1.6, h = sz * 1.9, a = o.a ?? 1; if (a <= 0) return w;
  c.save(); c.globalAlpha *= a; rr(c, x, y - h * 0.68, w, h, h / 2); c.fillStyle = o.bg || 'rgba(57,73,214,0.18)'; c.fill();
  if (o.stroke !== false) { c.strokeStyle = o.stroke || 'rgba(122,137,255,0.55)'; c.lineWidth = 1.5; c.stroke(); }
  c.restore(); txt(c, s, x + sz * 0.8, y, { w: 600, sz, col: o.col || C.bone, a }); return w;
}
function tag(c, s, a) { // the honesty tag for illustrated scenes
  if (a <= 0) return; pill(c, s, W - 300, 92, { sz: 18, a, bg: 'rgba(240,163,10,0.14)', stroke: 'rgba(240,163,10,0.6)', col: C.ember });
}
function check(c, x, y, r, p, col = C.goodSoft) {
  if (p <= 0) return; c.save();
  c.globalAlpha = clamp(p * 3); c.fillStyle = 'rgba(13,138,94,0.22)'; c.beginPath(); c.arc(x, y, r * outBack(clamp(p * 2)), 0, TAU); c.fill();
  c.strokeStyle = col; c.lineWidth = r * 0.16; c.lineCap = 'round'; c.lineJoin = 'round'; c.shadowColor = col; c.shadowBlur = 14;
  const q = clamp((p - 0.2) / 0.6), pts = [[x - r * 0.42, y + r * 0.02], [x - r * 0.1, y + r * 0.33], [x + r * 0.45, y - r * 0.3]];
  c.beginPath(); c.moveTo(...pts[0]);
  if (q < 0.4) c.lineTo(lerp(pts[0][0], pts[1][0], q / 0.4), lerp(pts[0][1], pts[1][1], q / 0.4));
  else { c.lineTo(...pts[1]); const k = (q - 0.4) / 0.6; c.lineTo(lerp(pts[1][0], pts[2][0], k), lerp(pts[1][1], pts[2][1], k)); }
  c.stroke(); c.restore();
}
// Quadratic arc as points, for calls flying between nodes.
function arcPts(a, b, lift, n = 48) {
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2 - lift, pts = [];
  for (let i = 0; i <= n; i++) { const t = i / n; pts.push([(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * mx + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * my + t * t * b[1]]); }
  return pts;
}
// A call: an indigo trail with an amber spark at its head.
function callLine(c, pts, p, o = {}) {
  if (p <= 0) return; const n = Math.max(2, Math.floor(pts.length * clamp(p)));
  const tail = o.tail ?? 1, i0 = Math.max(0, Math.floor(n - pts.length * tail));
  glowLine(c, pts.slice(i0, n), o.col || C.lineSoft, o.w || 4, 22, o.a ?? 1);
  if (p < 1 || o.keepHead) { const h = pts[n - 1]; headSpark(c, h[0], h[1], o.s || 1, o.a ?? 1); }
}
function headSpark(c, x, y, s = 1, a = 1) {
  c.save(); c.globalAlpha = a;
  const g = c.createRadialGradient(x, y, 0, x, y, 60 * s); g.addColorStop(0, 'rgba(255,210,120,0.9)'); g.addColorStop(0.25, 'rgba(240,163,10,0.35)'); g.addColorStop(1, 'rgba(240,163,10,0)');
  c.fillStyle = g; c.beginPath(); c.arc(x, y, 60 * s, 0, TAU); c.fill();
  c.fillStyle = '#fff6e0'; c.shadowColor = C.signal; c.shadowBlur = 20; c.beginPath(); c.arc(x, y, 6 * s, 0, TAU); c.fill(); c.restore();
}
function node(c, x, y, r, col, a = 1, o = {}) {
  if (a <= 0) return; c.save(); c.globalAlpha = a;
  const g = c.createRadialGradient(x, y, 0, x, y, r * 3); g.addColorStop(0, col + '66'); g.addColorStop(1, col + '00'); c.fillStyle = g; c.beginPath(); c.arc(x, y, r * 3, 0, TAU); c.fill();
  c.fillStyle = o.fill || C.night2; c.strokeStyle = col; c.lineWidth = 3; c.shadowColor = col; c.shadowBlur = 16; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); c.stroke();
  if (o.core) { c.fillStyle = col; c.beginPath(); c.arc(x, y, r * 0.38, 0, TAU); c.fill(); }
  c.restore();
}

// ---------------------------------------------------------------- characters (flat, geometric; no faces)
// kind: 'customer' (amber phone light) | 'employee' (indigo headset, desk + laptop)
function person(c, x, y, s, o = {}) {
  const a = o.a ?? 1; if (a <= 0) return;
  const lt = o.t || 0, talk = o.talk || 0, kind = o.kind || 'customer';
  const skin = kind === 'customer' ? '#c98d62' : '#a8714f', top = kind === 'customer' ? '#2f6fb0' : '#4b56c9', hair = '#1b1f2e';
  c.save(); c.globalAlpha = a; c.translate(x, y); c.scale(s, s);
  const bob = Math.sin(lt * 2.2) * 2 + talk * Math.sin(lt * 14) * 1.2;
  // body
  c.fillStyle = top; c.beginPath(); c.moveTo(-70, 170); c.quadraticCurveTo(-74, 70, 0, 62 + bob * 0.3); c.quadraticCurveTo(74, 70, 70, 170); c.closePath(); c.fill();
  c.fillStyle = 'rgba(255,255,255,0.08)'; c.beginPath(); c.moveTo(-20, 64); c.lineTo(0, 100); c.lineTo(20, 64); c.closePath(); c.fill();
  // neck + head
  c.fillStyle = skin; c.fillRect(-12, 40 + bob, 24, 26);
  c.beginPath(); c.ellipse(0, 10 + bob, 34, 40, 0, 0, TAU); c.fill();
  c.fillStyle = hair; c.beginPath(); c.ellipse(0, -8 + bob, 36, 28, 0, Math.PI, TAU); c.fill();
  if (kind === 'customer') { c.beginPath(); c.ellipse(-26, 8 + bob, 12, 34, 0.15, 0, TAU); c.fill(); c.beginPath(); c.ellipse(26, 8 + bob, 12, 34, -0.15, 0, TAU); c.fill(); }
  if (kind === 'customer') { // phone at the ear, amber light
    c.fillStyle = skin; c.beginPath(); c.ellipse(46, 60 + bob, 15, 32, -0.4, 0, TAU); c.fill();
    c.fillStyle = '#1b2238'; rr(c, 32, -2 + bob, 20, 44, 6); c.fill();
    const lit = o.ring ?? 1; c.fillStyle = `rgba(240,163,10,${0.35 + 0.65 * lit})`; c.shadowColor = C.signal; c.shadowBlur = 22 * lit; rr(c, 35, 2 + bob, 14, 34, 4); c.fill(); c.shadowBlur = 0;
  } else { // headset
    c.strokeStyle = '#d7dcf5'; c.lineWidth = 6; c.beginPath(); c.arc(0, 6 + bob, 40, Math.PI * 1.05, Math.PI * 1.95); c.stroke();
    c.fillStyle = C.lineSoft; c.shadowColor = C.lineSoft; c.shadowBlur = 16; rr(c, -46, 0 + bob, 14, 26, 6); c.fill(); c.shadowBlur = 0;
    c.strokeStyle = '#d7dcf5'; c.lineWidth = 4; c.beginPath(); c.moveTo(-40, 22 + bob); c.quadraticCurveTo(-36, 44 + bob, -12, 46 + bob); c.stroke();
  }
  c.restore();
}
function waveform(c, x, y, w, h, lt, amp, col, seed = 1) {
  if (amp <= 0.01) return; c.save(); c.strokeStyle = col; c.lineWidth = 4; c.lineCap = 'round'; c.shadowColor = col; c.shadowBlur = 10;
  const n = 28; for (let i = 0; i < n; i++) {
    const v = (0.25 + 0.75 * Math.abs(Math.sin(lt * 9 + i * 0.7 + seed) * Math.sin(lt * 3.3 + i * 1.9 + seed * 2))) * amp;
    const xx = x + (i / (n - 1)) * w; c.beginPath(); c.moveTo(xx, y - h * v / 2); c.lineTo(xx, y + h * v / 2); c.stroke();
  }
  c.restore();
}

// ---------------------------------------------------------------- 3D: the empty branch office (hook)
function stdMat(color, rough = 0.6, metal = 0.1, extra = {}) { return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }); }
function buildOffice(E) {
  const s = new THREE.Scene(); s.fog = new THREE.FogExp2(0x060914, 0.035);
  s.add(new THREE.HemisphereLight(0x3a4a9a, 0x05070f, 0.35));
  const moon = new THREE.DirectionalLight(0x8fa2ff, 1.1); moon.position.set(-14, 12, 6); s.add(moon);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), stdMat(0x0b1020, 0.35, 0.2)); floor.rotation.x = -Math.PI / 2; s.add(floor);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(80, 30), stdMat(0x0d1326, 0.9)); wall.position.set(0, 15, -14); s.add(wall);
  // windows with a cool night glow
  for (let i = 0; i < 5; i++) { const w = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 7), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.07, 0.17) })); w.position.set(-12 + i * 6.2, 6.4, -13.9); s.add(w);
    const mull = new THREE.Mesh(new THREE.BoxGeometry(0.12, 7, 0.1), stdMat(0x05070f)); mull.position.set(-12 + i * 6.2, 6.4, -13.85); s.add(mull); }
  const deskMat = stdMat(0x1a2240, 0.45, 0.15), legMat = stdMat(0x0a0e1c, 0.5, 0.4), chairMat = stdMat(0x121933, 0.7);
  const desks = [];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) {
    const g = new THREE.Group(); g.position.set(-9 + col * 6, 0, -8 + row * 5.5);
    const top = new THREE.Mesh(new RoundedBoxGeometry(4.6, 0.16, 2.2, 2, 0.05), deskMat); top.position.y = 2.4; g.add(top);
    for (const [lx, lz] of [[-2.1, -0.9], [2.1, -0.9], [-2.1, 0.9], [2.1, 0.9]]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.4, 0.1), legMat); l.position.set(lx, 1.2, lz); g.add(l); }
    const mon = new THREE.Mesh(new RoundedBoxGeometry(1.8, 1.1, 0.08, 2, 0.04), stdMat(0x070a14, 0.3, 0.5)); mon.position.set(0, 3.25, -0.6); g.add(mon);
    const ch = new THREE.Mesh(new RoundedBoxGeometry(1.2, 1.4, 0.2, 2, 0.08), chairMat); ch.position.set(0, 2.1, 1.6); g.add(ch);
    const seat = new THREE.Mesh(new RoundedBoxGeometry(1.2, 0.18, 1.1, 2, 0.06), chairMat); seat.position.set(0, 1.45, 1.1); g.add(seat);
    s.add(g); desks.push(g);
  }
  // the ringing desk phone (front-centre desk)
  const ph = new THREE.Group(); ph.position.set(-3 + 0.6, 2.48, 3.0 - 0.2);
  const body = new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.32, 0.9, 3, 0.08), stdMat(0x0e1428, 0.35, 0.3)); body.position.y = 0.16; ph.add(body);
  const hand = new THREE.Mesh(new RoundedBoxGeometry(1.25, 0.22, 0.32, 3, 0.1), stdMat(0x10172d, 0.35, 0.3)); hand.position.set(0, 0.42, -0.24); ph.add(hand);
  const lamp = glowSphere(0.07, new THREE.Color(4, 2.2, 0.2)); lamp.position.set(0.45, 0.34, 0.3); ph.add(lamp);
  const lampHalo = halo(1.6, new THREE.Color(1, 0.6, 0.08), 0.9); lampHalo.position.copy(lamp.position); ph.add(lampHalo);
  const pl = new THREE.PointLight(0xffa21a, 0, 9, 1.6); pl.position.set(0.45, 0.8, 0.3); ph.add(pl);
  s.add(ph);
  const cam = new THREE.PerspectiveCamera(34, W / H, 0.1, 200);
  W3.office = { s, ph, lamp, lampHalo, pl, cam };
}
function ringOn(t) { const k = t % 2.4; return (k < 0.45 || (k > 0.6 && k < 1.05)) ? 1 : 0; } // UK-style double ring

// ---------------------------------------------------------------- 3D: the switchboard (reveal + numbers)
function buildBoard() {
  const s = new THREE.Scene(); s.fog = new THREE.FogExp2(0x070b18, 0.02);
  s.add(new THREE.AmbientLight(0x8090ff, 0.25));
  const key = new THREE.DirectionalLight(0xc8d0ff, 1.2); key.position.set(-10, 14, 18); s.add(key);
  const slab = new THREE.Mesh(new RoundedBoxGeometry(30, 15, 0.8, 4, 0.5), stdMat(0x111a36, 0.35, 0.35)); slab.position.z = -1.2; s.add(slab);
  const slab2 = new THREE.Mesh(new RoundedBoxGeometry(30.6, 15.6, 0.4, 4, 0.5), stdMat(0x0b1226, 0.5, 0.2)); slab2.position.z = -2.0; s.add(slab2);
  // hub + two ports + three branches
  const hub = V3(-2, 0, 0.2), inP = V3(-11, 3.2, 0.2), outP = V3(-11, -3.2, 0.2);
  const br = { chn: V3(8.5, 4.5, 0.2), blr: V3(9.5, 0, 0.2), cbe: V3(8.5, -4.5, 0.2) };
  const mk = (pts, col, r = 0.055) => { const m = tube(pts.map(v => [v.x, v.y, v.z]), r, col, 160); s.add(m); return m; };
  const IND = new THREE.Color(0.55, 0.65, 1.9), AMB = new THREE.Color(1.9, 1.05, 0.12);
  const lines = {
    in: mk([inP, V3(-7, 3.2, 0.2), V3(-4, 1.2, 0.2), hub], AMB), out: mk([outP, V3(-7, -3.2, 0.2), V3(-4, -1.2, 0.2), hub], IND),
    chn: mk([hub, V3(2, 1.5, 0.2), V3(5, 4.5, 0.2), br.chn], IND), blr: mk([hub, V3(3, 0, 0.2), br.blr], IND), cbe: mk([hub, V3(2, -1.5, 0.2), V3(5, -4.5, 0.2), br.cbe], IND),
  };
  const dots = {};
  const dot = (v, col, r) => { const g = new THREE.Group(); g.position.copy(v); g.add(glowSphere(r, col)); const h = halo(r * 6, col.clone().multiplyScalar(0.22), 0.7); g.add(h); s.add(g); return g; };
  dots.hub = dot(hub, new THREE.Color(1.3, 1.45, 3.2), 0.42); dots.in = dot(inP, AMB, 0.3); dots.out = dot(outP, IND, 0.3);
  for (const k of Object.keys(br)) dots[k] = dot(br[k], IND, 0.28);
  const pulses = [0, 1, 2, 3, 4].map(() => { const g = new THREE.Group(); g.add(glowSphere(0.13, new THREE.Color(3.2, 2, 0.4))); g.add(halo(1.5, new THREE.Color(1, 0.6, 0.12), 0.7)); s.add(g); return g; });
  const cam = new THREE.PerspectiveCamera(32, W / H, 0.1, 200);
  W3.board = { s, lines, dots, pulses, cam, pos: { hub, inP, outP, ...br } };
}

// ---------------------------------------------------------------- 3D: four dashboards as a deck of cards
function buildDeck() {
  const s = new THREE.Scene();
  s.add(new THREE.AmbientLight(0xffffff, 0.9));
  const cards = ['dash_super', 'dash_branch', 'dash_tl', 'dash_priya'].map(k => {
    const g = new THREE.Group();
    const back = new THREE.Mesh(new RoundedBoxGeometry(16.4, 9.4, 0.12, 3, 0.3), new THREE.MeshBasicMaterial({ color: 0x1a2240 })); back.position.z = -0.08; g.add(back);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(16, 9), new THREE.MeshBasicMaterial({ map: TEX[k], toneMapped: false })); g.add(m);
    s.add(g); return g;
  });
  const cam = new THREE.PerspectiveCamera(30, W / H, 0.1, 200);
  W3.deck = { s, cards, cam };
}

// ---------------------------------------------------------------- 3D: ARIA, an orb with a speaking ring
function buildOrb() {
  const s = new THREE.Scene();
  const core = glowSphere(1.3, new THREE.Color(0.35, 0.45, 1.35)); s.add(core);
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1.75, 48, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 0.45, 1.6), transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false })); s.add(shell);
  s.add(halo(8, new THREE.Color(0.25, 0.32, 0.9), 0.35));
  const N = 96, bars = [];
  for (let i = 0; i < N; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1, 0.06), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.7, 1.9) })); const a = (i / N) * TAU; m.position.set(Math.cos(a) * 2.6, Math.sin(a) * 2.6, 0); m.rotation.z = a - Math.PI / 2; s.add(m); bars.push(m); }
  const rings = [0, 1, 2].map(i => { const m = new THREE.Mesh(new THREE.TorusGeometry(3.4 + i * 0.9, 0.015, 8, 160), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.45, 0.6, 1.5), transparent: true, opacity: 0.45 })); s.add(m); return m; });
  const cam = new THREE.PerspectiveCamera(32, W / H, 0.1, 200);
  W3.orb = { s, core, shell, bars, rings, cam };
}
function orbFrame(E, t, speak, o = {}) {
  const O = W3.orb;
  O.bars.forEach((b, i) => { const v = 0.25 + speak * (0.4 + 1.4 * Math.abs(Math.sin(t * 7 + i * 0.45) * Math.sin(t * 2.3 + i * 0.13))); b.scale.y = v; });
  O.core.scale.setScalar(1 + 0.05 * Math.sin(t * 3) + speak * 0.04 * Math.sin(t * 17));
  O.rings.forEach((r, i) => { r.rotation.x = 1.1 + 0.2 * Math.sin(t * 0.5 + i); r.rotation.y = t * (0.25 + i * 0.1); });
  const g = O.s; g.position.set(0, 0, 0);
  O.cam.position.set(o.x ?? 0, o.y ?? 0, o.z ?? 16); O.cam.lookAt(o.lx ?? 0, 0, 0);
  E.scene3d = O.s; E.camera = O.cam;
}

// ---------------------------------------------------------------- 3D: closing ring
function buildRingTitle() {
  const s = new THREE.Scene();
  const pts = []; for (let i = 0; i <= 200; i++) { const a = -Math.PI / 2 + (i / 200) * TAU; pts.push([Math.cos(a) * 7.6, Math.sin(a) * 7.6, 0]); }
  const ringM = tube(pts, 0.06, new THREE.Color(0.6, 0.72, 2.2), 400); s.add(ringM);
  const head = new THREE.Group(); head.add(glowSphere(0.2, new THREE.Color(5, 3, 0.6))); head.add(halo(3, new THREE.Color(1, 0.6, 0.12), 1)); s.add(head);
  const cam = new THREE.PerspectiveCamera(32, W / H, 0.1, 200); cam.position.set(0, 0, 30); cam.lookAt(0, 0, 0);
  W3.ring = { s, ringM, head, pts, cam };
}

// ---------------------------------------------------------------- shots
const S = [];
const shot = (id, a, b, draw) => S.push({ id, a, b, draw });

// ===== ACT 1 · HOOK (0–10)
shot('office', 0, 5, (E, f, P) => {
  const O = W3.office, t = f.t, on = ringOn(t) * (t < 4.6 ? 1 : 0);
  O.lamp.material.color.setRGB(0.4 + 3.6 * on, 0.25 + 2 * on, 0.05 + 0.15 * on); O.lampHalo.material.opacity = 0.15 + 0.85 * on; O.pl.intensity = 30 * on;
  O.ph.children[1].position.y = 0.42 + on * 0.025 * Math.sin(t * 90);
  const e = inOutCubic(f.p); O.cam.position.set(lerp(-1.5, -2.1, e), lerp(7.5, 5.2, e), lerp(16, 9.2, e)); O.cam.lookAt(-2.4, 2.6, 2.6);
  E.scene3d = O.s; E.camera = O.cam; P.bloom = 1.3; P.vig = 0.8; P.grain = 0.04;
  const c = E.fg; // inset: the customer calling
  const a = rng(f.lt, 1.0, 1.6);
  if (a > 0) { c.save(); c.globalAlpha = a; rr(c, 96, H - 380, 420, 290, 20); c.fillStyle = 'rgba(12,17,34,0.86)'; c.fill(); c.strokeStyle = 'rgba(240,163,10,0.5)'; c.lineWidth = 1.5; c.stroke(); c.clip();
    person(c, 220, H - 300, 0.9, { kind: 'customer', t, ring: on }); c.restore();
    txt(c, 'Ishita Murthy', 330, H - 290, { f: 'Schibsted', w: 700, sz: 26, col: C.bone, a });
    txt(c, 'Calling Chennai HQ', 330, H - 258, { sz: 20, col: C.ash, a });
    txt(c, 'Ringing…', 330, H - 212, { w: 600, sz: 20, col: C.ember, a: a * (0.5 + 0.5 * on) });
  }
});
shot('missed', 5, 10, (E, f, P) => {
  const O = W3.office, t = f.t; O.lamp.material.color.setRGB(0.25, 0.12, 0.04); O.lampHalo.material.opacity = 0.05; O.pl.intensity = 0;
  O.cam.position.set(-2.3, lerp(4.9, 4.6, f.p), lerp(8.6, 7.6, f.p)); O.cam.lookAt(-2.4, 2.6, 2.6);
  E.scene3d = O.s; E.camera = O.cam; P.bloom = 0.9; P.vig = 0.85; P.sat = lerp(1, 0.6, f.p); P.exposure = 0.85;
  const c = E.fg, lt = f.lt;
  slam(c, 'Missed.', 120, 560, 190, rng(lt, 0.9, 1.4), { col: C.bone });
  slam(c, 'Again.', 120, 760, 190, rng(lt, 2.2, 2.7), { col: C.dangerSoft });
  const p = rng(lt, 2.4, 4.6), n = Math.round(1 + 46 * outCubic(p));
  if (lt > 2.4) { txt(c, 'Missed calls today', W - 520, 520, { w: 500, sz: 26, col: C.ash, a: rng(lt, 2.4, 2.8) });
    txt(c, String(n), W - 520, 680, { f: 'Schibsted', w: 800, sz: 170, col: C.dangerSoft, a: rng(lt, 2.4, 2.8) }); }
});

// ===== ACT 2 · THE PROBLEM (10–25)
const BR = [{ n: 'Chennai', x: 420 }, { n: 'Bengaluru', x: 960 }, { n: 'Coimbatore', x: 1500 }];
const TOOLS = [['+91 44 2815 0', 'Spreadsheet', 'Paper register'], ['+91 80 4110 2', 'Personal phone', 'Notebook'], ['+91 422 230 7', 'Spreadsheet v2', 'Group chat']];
function scatter(c, lt, t, grey = 0) {
  BR.forEach((b, i) => {
    const a = rng(lt, 0.2 + i * 0.25, 0.7 + i * 0.25), y0 = 330;
    txt(c, b.n, b.x, y0, { f: 'Schibsted', w: 700, sz: 40, col: C.bone, al: 'center', a });
    TOOLS[i].forEach((tl, k) => {
      const dy = Math.sin(t * 0.8 + i * 2 + k) * 8, x = b.x - 170 + (k % 2) * 40, y = y0 + 60 + k * 120 + dy, aa = rng(lt, 0.5 + i * 0.25 + k * 0.15, 0.9 + i * 0.25 + k * 0.15);
      c.save(); c.globalAlpha = aa * (1 - grey * 0.5); rr(c, x, y, 300, 92, 14); c.fillStyle = 'rgba(19,26,46,0.92)'; c.fill(); c.strokeStyle = k === 0 ? 'rgba(240,163,10,0.45)' : 'rgba(122,137,255,0.25)'; c.lineWidth = 1.5; c.stroke(); c.restore();
      txt(c, k === 0 ? 'Own number' : 'Own records', x + 22, y + 34, { sz: 17, col: C.ash, a: aa });
      txt(c, k === 0 ? tl + '•••' : tl, x + 22, y + 68, { f: k === 0 ? 'PlexMono' : 'Plex', w: 500, sz: 24, col: k === 0 ? C.ember : C.bone, a: aa * (1 - grey * 0.6) });
    });
  });
}
shot('scattered', 10, 17, (E, f, P) => {
  const c = E.bg; nightBg(c, f.t); scatter(c, f.lt, f.t);
  const c2 = E.fg; // dashed links that never connect
  c2.save(); c2.setLineDash([6, 10]); c2.strokeStyle = 'rgba(255,107,120,0.45)'; c2.lineWidth = 2;
  for (let i = 0; i < 2; i++) { const a = rng(f.lt, 2.5 + i * 0.6, 3.2 + i * 0.6); if (a > 0) { const x0 = BR[i].x + 150, x1 = BR[i + 1].x - 170; c2.beginPath(); c2.moveTo(x0, 520); c2.lineTo(lerp(x0, (x0 + x1) / 2 - 20, a), 520); c2.moveTo(x1, 520); c2.lineTo(lerp(x1, (x0 + x1) / 2 + 20, a), 520); c2.stroke(); } }
  c2.restore();
  caption(c2, 'Every branch, its own way of working.', f.lt, 3.6, 6.7, { sz: 58, y: H - 110 });
  P.cam = { z: lerp(1.04, 0.96, f.p), ry: lerp(0.05, -0.05, f.p), rx: 0.03, s: 1.06 };
});
shot('cold', 17, 24.5, (E, f, P) => {
  const c = E.bg; nightBg(c, f.t); scatter(c, 9, f.t, rng(f.lt, 1.5, 4));
  const g = E.fg, lt = f.lt;
  // head office, dark, above
  node(g, 960, 170, 34, C.graphite, rng(lt, 0, 0.5)); txt(g, 'Head office', 960, 108, { w: 600, sz: 22, col: C.ash, al: 'center', a: rng(lt, 0, 0.5) });
  txt(g, 'Sees nothing', 960, 246, { sz: 18, col: C.dangerSoft, al: 'center', a: rng(lt, 1.6, 2.0) });
  // the call bounces between branches, then drops
  const hops = [[260, 950], [BR[0].x, 470], [BR[1].x, 470], [BR[2].x, 470], [BR[1].x + 60, 960]];
  const seg = Math.floor(clamp(lt / 1.1, 0, 3.99)), q = clamp(lt / 1.1 - seg);
  for (let k = 0; k < seg; k++) glowLine(g, arcPts(hops[k], hops[k + 1], 140), 'rgba(122,137,255,0.35)', 2, 8);
  const pts = arcPts(hops[seg], hops[seg + 1], 140); callLine(g, pts, outCubic(q), { tail: 0.6 });
  const labs = ['On hold…', 'Transferred…', 'Wrong branch…', 'Dropped.'];
  txt(g, labs[seg], hops[seg + 1][0], hops[seg + 1][1] - 44, { w: 600, sz: 24, col: seg === 3 ? C.dangerSoft : C.ember, al: 'center', a: rng(q, 0.6, 1) });
  caption(g, 'Separate systems. No central control.', lt, 4.4, 7.2, { sz: 60, y: H - 96, plate: true });
  P.sat = lerp(1, 0.25, rng(lt, 7.0, 7.5)); P.cam = { z: lerp(1.0, 0.95, f.p) + 0.06 * inExpo(rng(lt, 7.0, 7.5)), s: 1.05 };
});

// ===== ACT 3 · REVEAL (24.5–35)
function boardScene(E, f, P, o) {
  const B = W3.board, t = f.t, lt = f.lt;
  const r = o.reveal; for (const [k, m] of Object.entries(B.lines)) revealTube(m, r[k] ?? 1);
  for (const [k, d] of Object.entries(B.dots)) { const v = r[k] ?? (k === 'hub' ? r.hub ?? 1 : 1); d.scale.setScalar(Math.max(0.001, outBack(clamp(v)))); }
  // pulses ride the lines: in-port → hub → branches; out-port → hub
  const routes = [['in', 'chn'], ['in', 'blr'], ['out', 'cbe'], ['in', 'cbe'], ['out', 'chn']];
  B.pulses.forEach((p, i) => {
    const ph = ((t * 0.45 + i * 0.37) % 1), [a, b] = routes[i];
    const c1 = B.lines[a].userData.curve, c2 = B.lines[b].userData.curve; p.visible = (o.pulses ?? 0) > 0;
    p.position.copy(ph < 0.5 ? c1.getPoint(ph * 2) : c2.getPoint((ph - 0.5) * 2));
  });
  const e = inOutCubic(f.p), cm = o.cam(e, lt); B.cam.position.set(...cm.pos); B.cam.lookAt(...cm.look);
  E.scene3d = B.s; E.camera = B.cam; P.bloom = 0.75; P.blueW = 0.35; P.vig = 0.6;
  E.bg.fillStyle = C.night; E.bg.fillRect(0, 0, W, H); nightBg(E.bg, t, { inner: '#16204a' });
}
shot('drop', 24.5, 30, (E, f, P) => {
  const lt = f.lt, w = clamp((lt - 0.5) / 1.1);
  boardScene(E, f, P, { reveal: { in: 0, out: 0, chn: 0, blr: 0, cbe: 0, hub: rng(lt, 1.6, 2.2), in_: 0 }, cam: (e) => ({ pos: [lerp(-4, 0, e), lerp(-3, 0, e), lerp(30, 26, e)], look: [0, 0, 0] }) });
  for (const k of ['in', 'out', 'chn', 'blr', 'cbe', 'hub']) W3.board.dots[k].scale.setScalar(0.001); W3.board.pulses.forEach(p => (p.visible = false));
  const c = E.fg;
  // the call line writes the name: a sweep reveals the wordmark from left to right
  const sz = 168, tw = measure(c, 'MY CONNECT', { f: 'Schibsted', w: 800, sz, ls: -5 }), x0 = W / 2 - tw / 2, y = 600;
  c.save(); c.beginPath(); c.rect(0, 0, x0 + tw * outCubic(w) + 4, H); c.clip();
  txt(c, 'MY CONNECT', x0, y, { f: 'Schibsted', w: 800, sz, ls: -5, col: '#ffffff' }); c.restore();
  if (w > 0 && w < 1) { const hx = x0 + tw * outCubic(w); glowLine(c, [[-40, y - 200], [hx, y - 60]], C.lineSoft, 4, 22); headSpark(c, hx, y - 60, 1.3); }
  txt(c, 'One platform for every branch, every call.', W / 2, 700, { w: 500, sz: 34, col: C.ash, al: 'center', a: rng(lt, 2.0, 2.6) });
  P.flash = [Math.max(0, 1 - lt / 0.35) * 3, 0, 0];
});
shot('numbers', 30, 35, (E, f, P) => {
  const lt = f.lt;
  boardScene(E, f, P, { pulses: 1, reveal: { in: rng(lt, 0.1, 0.8), out: rng(lt, 0.5, 1.2), chn: rng(lt, 1.2, 1.9), blr: rng(lt, 1.4, 2.1), cbe: rng(lt, 1.6, 2.3) },
    cam: (e) => ({ pos: [lerp(-4, 1.5, e), lerp(-4, -1.5, e), lerp(38, 35, e)], look: [lerp(-1, 0.5, e), 0, 0] }) });
  const B = W3.board; ['in', 'out'].forEach((k, i) => B.dots[k].scale.setScalar(outBack(rng(lt, i * 0.4, 0.4 + i * 0.4))));
  ['chn', 'blr', 'cbe'].forEach((k, i) => B.dots[k].scale.setScalar(Math.max(0.001, outBack(rng(lt, 1.8 + i * 0.2, 2.2 + i * 0.2)))));
  const c = E.fg, cam = B.cam;
  const lab = (v, s1, s2, col, a, dy) => { const [x, y] = project(v, cam);
    txt(c, s2, x, y + dy - 40, { w: 500, sz: 22, col: C.ash, al: 'center', a }); txt(c, s1, x, y + dy, { f: 'PlexMono', w: 500, sz: 34, col, al: 'center', a }); };
  lab(B.pos.inP, '+91 44 4000 1000', 'Central incoming', C.ember, rng(lt, 0.3, 0.7), -46);
  lab(B.pos.outP, '+91 44 4000 2000', 'Central outgoing', C.lineSoft, rng(lt, 0.7, 1.1), 86);
  [['chn', 'Chennai HQ'], ['blr', 'Bengaluru'], ['cbe', 'Coimbatore']].forEach(([k, n], i) => { const [x, y] = project(B.pos[k], cam); txt(c, n, x + 40, y + 8, { f: 'Schibsted', w: 700, sz: 28, col: C.bone, a: rng(lt, 2.0 + i * 0.2, 2.4 + i * 0.2) }); });
  pill(c, 'One provider account · two numbers · every branch', W / 2 - 330, H - 110, { sz: 24, a: rng(lt, 2.8, 3.3) });
});

// ===== ACT 4 · SETUP BY ROLE (35–55)
function appShot(E, f, P, im, o = {}) {
  const c = E.bg; nightBg(c, f.t, { inner: '#172152' });
  const w = o.w || 1560, x = (W - w) / 2, y = o.y ?? 110;
  const card = screenCard(c, IMG[im], x + (o.dx || 0), y, w, { crop: o.crop });
  P.cam = o.cam ? o.cam(f.p, f.lt) : { rx: lerp(0.08, 0.02, inOutCubic(f.p)), ry: lerp(-0.1, 0.06, inOutCubic(f.p)), z: lerp(1.03, 0.94, f.p), s: 1.08 };
  P.camBg = true;
  return card;
}
shot('signin', 35, 38, (E, f, P) => {
  const lt = f.lt, wrong = lt < 1.3, shake = wrong ? Math.sin(rng(lt, 0.5, 0.8) * Math.PI * 6) * 18 * (1 - rng(lt, 0.5, 0.8)) : 0;
  const card = appShot(E, f, P, wrong ? 'signin_error' : 'dash_priya', { dx: shake });
  const g = E.fg;
  if (wrong) focusBox(g, card, 'signin_error.form', rng(lt, 0.2, 0.5) * (1 - rng(lt, 1.1, 1.3)), { col: C.dangerSoft, pad: 18 });
  else check(g, W / 2, H / 2, 90, rng(lt, 1.35, 2.2) * (1 - rng(lt, 2.4, 2.8)));
  kicker(g, 'Individual login for every person', 120, 90, lt, 0.2);
});
shot('four', 38, 41, (E, f, P) => {
  const D = W3.deck, lt = f.lt, names = [['Super Admin', 'Every branch'], ['Branch Admin', 'Chennai HQ only'], ['Team Leader', 'Own team'], ['Employee', 'Own leads and calls']];
  D.cards.forEach((g, i) => {
    const k = clamp(lt / 0.65 - i * 0.9); // each card flips in on the beat
    const fan = (i - 1.5);
    g.position.set(lerp(fan * 4.4, fan * 9.3, outExpo(rng(lt, 0, 0.6))), lerp(-14, fan * 0.3, outExpo(k)), lerp(-10, -i * 0.4, outExpo(k)));
    g.rotation.set(lerp(-0.9, -0.08, outExpo(k)), lerp(0.6, fan * -0.18, outExpo(k)), lerp(0.2, fan * -0.03, outExpo(k)));
    g.scale.setScalar(0.56);
  });
  D.cam.position.set(0, 1.5, lerp(36, 33, f.p)); D.cam.lookAt(0, 0, 0);
  E.scene3d = D.s; E.camera = D.cam; nightBg(E.bg, f.t, { inner: '#16204a' }); P.bloom = 0.6;
  const c = E.fg; D.cards.forEach((g, i) => { const k = rng(lt, i * 0.585 + 0.4, i * 0.585 + 0.8); const [x, y] = project(V3(g.position.x, g.position.y - 3.0, g.position.z), D.cam);
    txt(c, names[i][0], x, y + 20, { f: 'Schibsted', w: 700, sz: 28, col: C.bone, al: 'center', a: k }); txt(c, names[i][1], x, y + 54, { sz: 20, col: C.ash, al: 'center', a: k }); });
  kicker(c, 'Separate dashboards for every role', 120, 90, lt, 0.1);
});
shot('telephony', 41, 45, (E, f, P) => {
  const lt = f.lt, card = appShot(E, f, P, 'telephony', { cam: p => ({ rx: 0.04, ry: lerp(0.08, -0.04, inOutCubic(p)), z: lerp(1.02, 0.86, inOutCubic(p)), x: lerp(0, -1.2, inOutCubic(p)), y: lerp(0, 1.0, inOutCubic(p)), s: 1.1 }) });
  const g = E.fg; focusBox(g, card, 'telephony.numbers', rng(lt, 0.8, 1.3), { pad: 14 });
  caption(g, 'Only the Super Admin controls telephony.', lt, 1.4, 3.7, { sz: 56, plate: true });
});
shot('extension', 45, 49, (E, f, P) => {
  const lt = f.lt, card = appShot(E, f, P, 'people_added', { cam: p => ({ rx: 0.03, ry: lerp(-0.06, 0.04, p), z: lerp(1.0, 0.84, outExpo(rng(p * 4, 1.0, 2.2))), s: 1.1 }) });
  const g = E.fg; focusBox(g, card, 'people_added.ext', rng(lt, 1.0, 1.4), { pad: 16, col: C.goodSoft });
  kicker(g, 'Branch Admin · Chennai HQ', 120, 90, lt, 0.2);
  caption(g, 'Extension generated on the spot.', lt, 1.3, 3.7, { sz: 56, plate: true });
});
shot('leads', 49, 55, (E, f, P) => {
  const lt = f.lt, im = lt < 2.2 ? 'import' : 'leads_branch';
  const card = appShot(E, f, P, im, { ...(lt < 2.2 ? {} : { w: 1240, dx: -250 }), cam: p => ({ rx: 0.05, ry: lerp(0.1, -0.06, inOutCubic(p)), z: lerp(1.0, 0.93, p), s: 1.08 }) });
  const g = E.fg;
  if (lt < 2.2) { // a CSV drops into the uploader
    const p = outExpo(rng(lt, 0.3, 1.0)), [x, y] = card.map(1200, 560);
    c2file(g, lerp(x - 60, x - 60, p), lerp(-160, y - 70, p), 'leads.csv', '#0d8a5e', rng(lt, 0.3, 0.5) * (1 - rng(lt, 1.8, 2.1)));
    kicker(g, 'Import from Excel or CSV', 120, 90, lt, 0.2);
  } else { // rows fan out to people: round robin
    const people = ['Priya', 'Arjun', 'Divya', 'Deepak'], [lx, ly] = card.map(1200, 700);
    people.forEach((n, i) => { const a = rng(lt, 2.6 + i * 0.2, 3.0 + i * 0.2), px = W - 360, py = 290 + i * 150;
      c3avatar(g, px, py, n, a); const pts = arcPts([lx, ly + i * 60], [px - 50, py], -60, 30); callLine(g, pts, rng(lt, 2.5 + i * 0.25, 3.2 + i * 0.25), { w: 3, tail: 0.5 }); });
    kicker(g, 'Assign · distribute · reassign', 120, 90, lt, 2.3);
  }
});
function c2file(c, x, y, name, col, a, sc = 1) {
  if (a <= 0) return; if (sc !== 1) { c.save(); c.translate(x, y); c.scale(sc, sc); c2file(c, 0, 0, name, col, a); c.restore(); return; } c.save(); c.globalAlpha = a; c.shadowColor = 'rgba(0,0,0,0.4)'; c.shadowBlur = 24; rr(c, x, y, 130, 160, 12); c.fillStyle = '#fff'; c.fill(); c.shadowBlur = 0;
  c.fillStyle = col; rr(c, x, y + 100, 130, 60, [0, 0, 12, 12]); c.fill(); c.restore();
  txt(c, name, x + 65, y + 140, { w: 700, sz: 20, col: '#fff', al: 'center', a });
  for (let i = 0; i < 4; i++) { c.save(); c.globalAlpha = a; c.fillStyle = '#d6dbe8'; c.fillRect(x + 18, y + 22 + i * 18, 94 - (i % 2) * 24, 8); c.restore(); }
}
function c3avatar(c, x, y, n, a) {
  if (a <= 0) return; c.save(); c.globalAlpha = a; c.fillStyle = C.line; c.shadowColor = C.lineSoft; c.shadowBlur = 16; c.beginPath(); c.arc(x, y, 40, 0, TAU); c.fill(); c.restore();
  txt(c, n[0], x, y + 12, { f: 'Schibsted', w: 700, sz: 34, col: '#fff', al: 'center', a }); txt(c, n, x + 60, y + 10, { w: 600, sz: 26, col: C.bone, a });
}

// ===== ACT 5 · THE CALL (55–100)
shot('routing', 55, 61, (E, f, P) => {
  const c = E.bg, lt = f.lt; nightBg(c, f.t);
  const g = E.fg;
  person(g, 230, 420, 1.15, { kind: 'customer', t: f.t, ring: 1 });
  txt(g, 'Ishita Murthy', 230, 660, { f: 'Schibsted', w: 700, sz: 30, col: C.bone, al: 'center' });
  txt(g, 'dials +91 44 4000 1000', 230, 700, { f: 'PlexMono', sz: 22, col: C.ember, al: 'center', a: rng(lt, 0.3, 0.7) });
  const steps = [['Dialled extension', 'none dialled', false], ['Lead owner', 'Priya Raman · ext 1009', true], ['Free colleague', 'not needed', false]];
  const port = [640, 470]; node(g, port[0], port[1], 34, C.signal, rng(lt, 0.4, 0.8), { core: true });
  txt(g, 'Central incoming', port[0], port[1] + 74, { w: 600, sz: 20, col: C.ash, al: 'center', a: rng(lt, 0.4, 0.8) });
  callLine(g, arcPts([320, 400], port, 80), rng(lt, 0.4, 1.1), { tail: 0.7 });
  steps.forEach(([s1, s2, win], i) => {
    const x = 860 + i * 340, y = 470, on = rng(lt, 1.4 + i * 0.7, 1.7 + i * 0.7), lit = win ? on : on * 0.35;
    c.save(); rr(c, x, y - 90, 300, 180, 18); c.fillStyle = win && on > 0.5 ? 'rgba(57,73,214,0.28)' : 'rgba(19,26,46,0.9)'; c.fill();
    c.strokeStyle = win && on > 0.5 ? C.lineSoft : 'rgba(122,137,255,0.25)'; c.lineWidth = win && on > 0.5 ? 3 : 1.5; if (win) { c.shadowColor = C.lineSoft; c.shadowBlur = 24 * on; } c.stroke(); c.restore();
    txt(g, `${i + 1}`, x + 26, y - 40, { f: 'Schibsted', w: 800, sz: 30, col: win ? C.lineSoft : C.graphite });
    txt(g, s1, x + 26, y + 6, { f: 'Schibsted', w: 700, sz: 30, col: C.bone, a: 0.4 + 0.6 * lit });
    txt(g, s2, x + 26, y + 46, { sz: 21, col: win ? C.ember : C.ash, a: on });
    if (i < 2) glowLine(g, [[x + 300, y], [x + 340, y]], 'rgba(122,137,255,0.5)', 2, 6, rng(lt, 1.2 + i * 0.7, 1.5 + i * 0.7));
  });
  glowLine(g, [[port[0] + 34, port[1]], [860, 470]], 'rgba(122,137,255,0.5)', 2, 6, rng(lt, 1.0, 1.3));
  caption(g, 'MY CONNECT finds the right person.', lt, 3.0, 5.7, { sz: 56 });
});
const CHN = [1308, 746], EXCH = [1514, 646]; // pixel positions in night_map.png (2400×1350)
shot('flight', 61, 66, (E, f, P) => {
  const lt = f.lt, c = E.bg; nightBg(c, f.t, { inner: '#141d44' });
  const w = 2300, card = screenCard(c, IMG.night_map, (W - w) / 2 + 160, -260, w, { crop: [440, 100, 1900, 1068] });
  P.cam = { rx: lerp(0.32, 0.22, f.p), ry: lerp(-0.1, 0.02, f.p), z: lerp(0.98, 0.86, inOutCubic(f.p)), y: lerp(0.4, 0.8, f.p), s: 1.05 };
  const g = E.fg, a = card.map(...EXCH), b = card.map(...CHN);
  callLine(g, arcPts(a, b, 220), rng(lt, 0.4, 1.6), { w: 5, s: 1.5, tail: 0.55 });
  ripple(g, b[0], b[1], rng(lt, 1.6, 2.6), C.lineSoft, 120); ring(g, b[0], b[1], rng(lt, 1.7, 2.9), 260, C.ember, 3);
  if (lt > 2.4) { // inset: Priya's screen rings
    const [dx, dy, dw, dh] = bx('call_incoming.dock'); const ins = screenCard(g, IMG.call_incoming, 1240, 560, 560, { crop: [dx - 30, dy - 30, dw + 60, dh + 60], a: rng(lt, 2.4, 2.8), stroke: 'rgba(240,163,10,0.7)' });
    txt(g, 'Priya’s line rings', ins.x, ins.y - 24, { f: 'Schibsted', w: 700, sz: 30, col: C.bone, a: rng(lt, 2.5, 2.9) });
  }
  P.bloom = 1.2; P.blueW = 0.5;
});
shot('talk', 66, 75, (E, f, P) => {
  const lt = f.lt, c = E.bg; nightBg(c, f.t);
  // left: the two of them talking; right: the real call screen
  const g = E.fg, sp = Math.floor(lt / 1.6) % 2; // alternate speakers
  c.save(); rr(c, 90, 150, 760, 760, 28); c.fillStyle = 'rgba(12,17,34,0.85)'; c.fill(); c.strokeStyle = 'rgba(122,137,255,0.25)'; c.lineWidth = 1.5; c.stroke(); c.restore();
  person(c, 300, 380, 1.15, { kind: 'customer', t: f.t, talk: sp === 0 ? 1 : 0.1, ring: 0.3 });
  person(c, 640, 380, 1.15, { kind: 'employee', t: f.t + 1, talk: sp === 1 ? 1 : 0.1 });
  txt(c, 'Ishita', 300, 640, { f: 'Schibsted', w: 700, sz: 28, col: C.bone, al: 'center' }); txt(c, 'Priya · ext 1009', 640, 640, { f: 'Schibsted', w: 700, sz: 28, col: C.bone, al: 'center' });
  waveform(c, 180, 730, 240, 90, f.t, sp === 0 ? 1 : 0.15, C.ember, 1); waveform(c, 520, 730, 240, 90, f.t, sp === 1 ? 1 : 0.15, C.lineSoft, 2);
  const card = screenCard(c, IMG.call_live, 920, 230, 900, { crop: [1200, 0, 1200, 1350] });
  const [fx, fy, fw] = focusBox(g, card, 'call_live.dock', rng(lt, 0.8, 1.3), { dim: 0.45 });
  const rec = 0.5 + 0.5 * Math.sin(f.t * 6); g.save(); g.fillStyle = C.dangerSoft; g.shadowColor = C.dangerSoft; g.shadowBlur = 18 * rec; g.globalAlpha = rng(lt, 1.0, 1.4); g.beginPath(); g.arc(fx + fw - 18, fy - 22, 10, 0, TAU); g.fill(); g.restore();
  txt(g, 'Recording', fx + fw - 36, fy - 14, { w: 600, sz: 22, col: C.dangerSoft, al: 'right', a: rng(lt, 1.0, 1.4) });
  caption(g, 'Recorded automatically.', lt, 1.4, 8.4, { sz: 60, y: H - 90 });
  P.cam = { rx: 0.03, ry: lerp(0.05, -0.04, f.p), z: lerp(1.0, 0.95, f.p), s: 1.06 };
});
shot('outcome', 75, 84, (E, f, P) => {
  const lt = f.lt, im = lt < 4 ? 'disposition' : 'disposition_filled';
  const card = appShot(E, f, P, im, { cam: p => ({ rx: 0.02, ry: lerp(-0.05, 0.03, p), z: lerp(0.96, 0.8, inOutCubic(rng(p * 9, 0.4, 3.0))), y: lerp(0, 0.3, p), s: 1.1 }) });
  const g = E.fg; focusBox(g, card, im + '.modal', rng(lt, 0.6, 1.0), { dim: 0.35, pad: 6 });
  kicker(g, 'The call ended', 120, 90, lt, 0.1);
  caption(g, 'Opens by itself. Can’t be skipped.', lt, 1.0, 7.0, { sz: 58, plate: true });
});
shot('saved', 84, 90, (E, f, P) => {
  const lt = f.lt, im = lt < 1.6 ? 'saved_toast' : 'lead_timeline';
  const card = appShot(E, f, P, im, { cam: p => ({ rx: 0.04, ry: lerp(0.06, -0.04, p), z: lerp(1.0, 0.9, p), s: 1.08 }) });
  const g = E.fg;
  if (lt < 1.6) { const [x, y, w, h] = focusBox(g, card, 'saved_toast.toast', rng(lt, 0.1, 0.4), { col: C.goodSoft, pad: 10 }); check(g, x - 70, y + h / 2, 52, rng(lt, 0.1, 1.0)); }
  else {
    focusBox(g, card, 'lead_timeline.history', rng(lt, 1.9, 2.3), { col: C.goodSoft, maxH: 620 });
    caption(g, 'Outcome, status, follow-up: saved together.', lt, 2.2, 5.6, { sz: 54, plate: true });
  }
  P.flash = [pulse(lt, 0.25, 0.3) * 1.2, 0, 0];
});
shot('outgoing', 90, 96, (E, f, P) => {
  const lt = f.lt, card = appShot(E, f, P, 'out_calling', { cam: p => ({ rx: 0.03, ry: lerp(-0.04, 0.05, p), z: lerp(0.98, 0.84, inOutCubic(p)), x: lerp(0, 1.4, inOutCubic(p)), y: lerp(0, -0.8, inOutCubic(p)), s: 1.08 }) });
  const g = E.fg; focusBox(g, card, 'out_calling.dock', rng(lt, 0.8, 1.2));
  kicker(g, 'Calling out', 120, 90, lt, 0.1);
  { const a = rng(lt, 1.5, 1.9); g.save(); g.globalAlpha = a * 0.9; rr(g, 80, H - 330, 1000, 250, 22); g.fillStyle = C.night; g.fill(); g.restore(); }
  slam(g, '+91 44 4000 2000', 120, H - 210, 96, rng(lt, 1.6, 2.1), { f: 'PlexMono', w: 500, col: C.lineSoft, ls: -2 });
  txt(g, 'Never a personal number.', 124, H - 130, { f: 'Schibsted', w: 700, sz: 44, col: C.bone, a: rng(lt, 2.2, 2.7) });
});
shot('transfer', 96, 100, (E, f, P) => {
  const lt = f.lt, card = appShot(E, f, P, 'call_transfer', { cam: p => ({ rx: 0.03, ry: lerp(0.04, -0.04, p), z: lerp(0.95, 0.85, p), x: lerp(0.8, 1.6, p), y: lerp(-0.4, -0.9, p), s: 1.08 }) });
  const g = E.fg; focusBox(g, card, 'call_transfer.dock', rng(lt, 0.4, 0.8));
  { const a = rng(lt, 0.2, 0.5); g.save(); g.globalAlpha = a * 0.9; rr(g, 150, 420, 380, 500, 22); g.fillStyle = C.night; g.fill(); g.restore(); }
  // the line hops desk to desk
  c3avatar(g, 260, 520, 'Priya', rng(lt, 0.3, 0.6)); c3avatar(g, 260, 800, 'Arjun', rng(lt, 0.6, 0.9));
  callLine(g, arcPts([260, 560], [260, 760], -120, 30), rng(lt, 1.2, 2.0), { tail: 0.6 });
  kicker(g, 'Transfer to a colleague (simulator)', 120, 90, lt, 0.1);
});

// ===== ACT 6 · CONTROL AND SECURITY (100–120), half-time
shot('menus', 100, 106, (E, f, P) => {
  const lt = f.lt, c = E.bg; nightBg(c, f.t);
  const crop = [0, 0, 364, 820];
  const L = screenCard(c, IMG.dash_priya, 480, 170, 330, { crop }), R = screenCard(c, IMG.dash_branch, 1110, 170, 330, { crop });
  const g = E.fg;
  txt(g, 'Employee', L.x + L.w / 2, 120, { f: 'Schibsted', w: 700, sz: 32, col: C.bone, al: 'center' }); txt(g, 'Branch Admin', R.x + R.w / 2, 120, { f: 'Schibsted', w: 700, sz: 32, col: C.bone, al: 'center' });
  const [rx, ry, rw, rh] = bx('dash_branch.rec'), [X, Y] = R.map(rx, ry); focus(g, X, Y, rw * R.k, rh * R.k, rng(lt, 1.0, 1.4), { dim: 0.25, col: C.goodSoft, r: 10 });
  const [nx, ny, nw, nh] = bx('dash_priya.nav'), [NX, NY] = L.map(nx, ny); // the employee's whole menu: no Recordings anywhere
  g.save(); g.globalAlpha = rng(lt, 1.6, 2.0); g.setLineDash([8, 8]); g.strokeStyle = C.dangerSoft; g.lineWidth = 3; rr(g, NX + 4, NY - 6, nw * L.k - 8, nh * L.k + 12, 12); g.stroke(); g.restore();
  txt(g, 'No Recordings item.', NX + nw * L.k / 2, NY + nh * L.k + 60, { w: 600, sz: 26, col: C.dangerSoft, al: 'center', a: rng(lt, 1.8, 2.2) });
  txt(g, 'Not in the menu, not in the data.', NX + nw * L.k / 2, NY + nh * L.k + 96, { sz: 22, col: C.ash, al: 'center', a: rng(lt, 1.9, 2.3) });
  caption(g, 'Employees never hear recordings.', lt, 2.4, 5.7, { sz: 56, x: W / 2, al: 'center', y: H - 70 });
});
shot('vault', 106, 111, (E, f, P) => {
  const lt = f.lt, im = lt < 2.6 ? 'recordings' : 'audit';
  const card = appShot(E, f, P, im, { cam: p => ({ rx: 0.04, ry: lerp(0.06, -0.05, p), z: lerp(0.98, 0.9, p), s: 1.08 }) });
  const g = E.fg;
  if (lt < 2.6) { focusBox(g, card, 'recordings.table', rng(lt, 0.6, 1.0), { maxH: 330 }); kicker(g, 'Authorised admins only', 120, 90, lt, 0.2); }
  else { focusBox(g, card, 'audit.row', rng(lt, 2.8, 3.2)); kicker(g, 'Every play is logged', 120, 90, lt, 2.7); }
});
shot('isolation', 111, 115, (E, f, P) => {
  const lt = f.lt, card = appShot(E, f, P, 'isolation_404', { cam: p => ({ rx: 0.03, ry: lerp(-0.05, 0.03, p), z: lerp(1.0, 0.86, inOutCubic(p)), y: lerp(0, 0.9, inOutCubic(p)), s: 1.08 }) });
  const g = E.fg; focusBox(g, card, 'isolation_404.alert', rng(lt, 0.6, 1.0), { col: C.dangerSoft, pad: 18 });
  kicker(g, 'Chennai admin opens a Bengaluru lead', 120, 90, lt, 0.1);
  caption(g, 'Each branch sees only its own.', lt, 1.2, 3.7, { sz: 58, plate: true });
});
shot('team', 115, 120, (E, f, P) => {
  const lt = f.lt, im = lt < 2.5 ? 'dash_tl_live' : 'followups_tl';
  appShot(E, f, P, im, { cam: p => ({ rx: 0.05, ry: lerp(0.08, -0.06, p), z: lerp(1.0, 0.92, p), s: 1.08 }) });
  kicker(E.fg, lt < 2.5 ? 'Team Leader · live team board' : 'Follow-ups and pending work', 120, 90, lt, lt < 2.5 ? 0.1 : 2.6);
});

// ===== ACT 7 · REPORTS (120–135)
shot('reports', 120, 128, (E, f, P) => {
  const lt = f.lt, im = lt < 4 ? 'reports' : 'reports_2';
  appShot(E, f, P, im, { cam: p => ({ rx: 0.05, ry: lerp(-0.08, 0.06, p), z: lerp(1.0, 0.9, p), s: 1.08 }) });
  const g = E.fg, words = ['Answered', 'Missed', 'Failed', 'Duration', 'Conversions', 'Follow-ups'];
  words.forEach((w, i) => pill(g, w, 120 + i * 270, H - 90, { sz: 24, a: rng(lt, 0.6 + i * 0.25, 1.0 + i * 0.25) }));
  kicker(g, 'Branch-wise and employee-wise', 120, 90, lt, 0.1);
});
shot('export', 128, 135, (E, f, P) => {
  const lt = f.lt, c = E.bg;
  if (lt < 4.2) {
    nightBg(c, f.t); const files = [['Excel', '#0d8a5e', 'report.xlsx'], ['CSV', '#3949d6', 'report.csv'], ['PDF', '#c3303d', 'report.pdf']];
    const g = E.fg; files.forEach(([n, col, fn], i) => { const p = outExpo(rng(lt, 0.4 + i * 0.35, 1.2 + i * 0.35)); const x = lerp(W / 2 - 110, 440 + i * 420, p), y = lerp(H + 40, 250, p) + Math.sin(f.t * 1.4 + i) * 8;
      c2file(g, x, y, fn, col, p, 1.7); txt(g, n, x + 110, y + 340, { f: 'Schibsted', w: 800, sz: 44, col: C.bone, al: 'center', a: p }); });
    caption(g, 'Export in one click.', lt, 1.6, 3.8, { sz: 64, x: W / 2, al: 'center', y: H - 140 });
  } else {
    appShot(E, f, P, 'night_dashboard', { cam: p => ({ rx: lerp(0.3, 0.04, outExpo(rng(p * 7, 4.2, 5.2))), ry: -0.05, z: lerp(1.0, 0.92, p), s: 1.08 }) });
    kicker(E.fg, 'The night console', 120, 90, lt, 4.4);
  }
});

// ===== ACT 8 · ARIA (135–155), illustrated
shot('aria', 135, 143, (E, f, P) => {
  const lt = f.lt, wake = rng(lt, 2.4, 3.2);
  orbFrame(E, f.t, wake * (0.4 + 0.6 * Math.abs(Math.sin(f.t * 1.3))), { x: lerp(-9, -8, f.p), z: lerp(27, 25, f.p), lx: -8 });
  W3.orb.s.visible = true; W3.orb.core.material.color.setRGB(0.12 + 0.3 * wake, 0.15 + 0.38 * wake, 0.4 + 1.0 * wake);
  nightBg(E.bg, f.t, { inner: '#141a40' }); P.bloom = 0.85; P.blueW = 0.45;
  const g = E.fg, steps = ['Priya · busy', 'Lead owner · on a call', 'Free colleague · none', 'ARIA'];
  steps.forEach((s, i) => { const on = rng(lt, 0.3 + i * 0.55, 0.6 + i * 0.55), last = i === 3, x = 120, y = 330 + i * 120;
    c4step(g, x, y, s, on, last ? 'ok' : 'fail'); });
  txt(g, 'When nobody is free', 120, 220, { f: 'Schibsted', w: 800, sz: 60, col: C.bone, a: rng(lt, 0.1, 0.5) });
  if (lt > 3.2) { const lines = ['“Hello, this is ARIA from Saraswathi…”', '“Shall I book a call-back for Monday?”', '“I can connect you to a person now.”'];
    const k = Math.min(2, Math.floor((lt - 3.2) / 1.5)); txt(g, lines[k], 1330, 960, { w: 500, sz: 30, col: C.bone, al: 'center', a: rng(lt - 3.2 - k * 1.5, 0, 0.3), it: true }); }
  tag(g, 'Illustration', rng(lt, 2.2, 2.6));
});
function c4step(c, x, y, s, on, kind) {
  if (on <= 0) return; const ok = kind === 'ok', col = ok ? C.lineSoft : C.dangerSoft;
  c.save(); c.globalAlpha = on; rr(c, x, y - 44, 560, 76, 16); c.fillStyle = ok ? 'rgba(57,73,214,0.3)' : 'rgba(19,26,46,0.9)'; c.fill(); c.strokeStyle = ok ? C.lineSoft : 'rgba(255,107,120,0.35)'; c.lineWidth = ok ? 3 : 1.5; if (ok) { c.shadowColor = C.lineSoft; c.shadowBlur = 22; } c.stroke(); c.restore();
  txt(c, ok ? '→' : '✕', x + 26, y + 6, { w: 700, sz: 30, col, a: on }); txt(c, s, x + 70, y + 6, { f: ok ? 'Schibsted' : 'Plex', w: ok ? 800 : 500, sz: ok ? 34 : 28, col: ok ? '#fff' : C.ash, a: on });
}
shot('campaign', 143, 149, (E, f, P) => {
  const lt = f.lt, card = appShot(E, f, P, 'campaign_form', { cam: p => ({ rx: 0.04, ry: lerp(-0.05, 0.05, p), z: lerp(0.95, 0.86, p), y: lerp(0.3, -0.2, p), s: 1.08 }) });
  const g = E.fg, msg = 'Introduce our billing software to jewellery stores';
  const [fx, fy, fw, fh] = focusBox(g, card, 'campaign_form.goal', rng(lt, 0.4, 0.8), { pad: 8 });
  g.save(); g.fillStyle = '#fff'; g.globalAlpha = rng(lt, 0.6, 0.8); rr(g, fx + 10, fy + 10, fw - 20, fh - 20, 8); g.fill(); g.restore();
  txt(g, typeOn(msg, rng(lt, 0.8, 3.2)) + (Math.floor(f.t * 2) % 2 ? '|' : ''), fx + 24, fy + fh / 2 + 9, { w: 500, sz: Math.min(26, fh * 0.42), col: C.ink, a: rng(lt, 0.6, 0.8) });
  ['Calling hours 09:00–21:00', 'Kill switch', 'Skips Do Not Call'].forEach((s, i) => pill(g, s, 120 + i * 420, H - 90, { sz: 24, a: rng(lt, 3.4 + i * 0.3, 3.8 + i * 0.3) }));
  kicker(g, 'Super Admin · AI campaigns', 120, 90, lt, 0.1);
});
shot('review', 149, 155, (E, f, P) => {
  const lt = f.lt;
  if (lt < 2.8) {
    orbFrame(E, f.t, 0.7, { x: 0, z: lerp(30, 32, f.p) }); W3.orb.core.material.color.setRGB(0.42, 0.53, 1.4); nightBg(E.bg, f.t, { inner: '#141a40' }); P.bloom = 0.85; P.blueW = 0.45;
    const g = E.fg, ctr = [W / 2, H / 2];
    for (let i = 0; i < 7; i++) { const a = -1.1 + i * 0.37, end = [ctr[0] + Math.cos(a) * 760, ctr[1] + Math.sin(a) * 400];
      callLine(g, arcPts([ctr[0] + Math.cos(a) * 250, ctr[1] + Math.sin(a) * 250], end, 40, 30), rng(lt, 0.2 + i * 0.12, 1.0 + i * 0.12), { w: 3, tail: 0.5, keepHead: true, s: 0.7 });
      node(g, end[0], end[1], 16, [C.goodSoft, C.ember, C.lineSoft][i % 3], rng(lt, 1.0 + i * 0.12, 1.3 + i * 0.12), { core: true }); }
    tag(g, 'Illustration', 1);
  } else {
    const card = appShot(E, f, P, 'quality', { cam: p => ({ rx: 0.04, ry: lerp(0.06, -0.05, p), z: lerp(0.98, 0.9, p), s: 1.08 }) });
    kicker(E.fg, 'Every recorded call: transcribed, summarised, scored', 120, 90, lt, 2.9);
  }
});

// ===== ACT 9 · HOW IT IS BUILT (155–172)
const ARCH = [
  { id: 'web', x: 300, y: 300, t: 'Web app', s: 'React 19 + Vite' }, { id: 'mob', x: 300, y: 540, t: 'Mobile app', s: 'Flutter' }, { id: 'ph', x: 300, y: 780, t: 'Customer phone', s: 'Exotel · 2 numbers' },
  { id: 'api', x: 960, y: 420, t: 'API', s: 'Node.js + Express', big: true }, { id: 'ws', x: 960, y: 690, t: 'Live calls', s: 'Socket.IO' },
  { id: 'db', x: 1620, y: 260, t: 'MySQL 8', s: 'one database' }, { id: 'rd', x: 1620, y: 480, t: 'Redis', s: 'cache + events' }, { id: 's3', x: 1620, y: 700, t: 'Recordings', s: 'private S3 bucket' }, { id: 'ai', x: 1620, y: 900, t: 'AI jobs', s: 'summary · QA · ARIA' },
];
const LINKS = [['web', 'api'], ['mob', 'api'], ['ph', 'api'], ['web', 'ws'], ['api', 'db'], ['api', 'rd'], ['ws', 'rd'], ['api', 's3'], ['api', 'ai']];
shot('arch', 155, 163, (E, f, P) => {
  const lt = f.lt, c = E.bg; nightBg(c, f.t);
  const g = E.fg, at = id => ARCH.find(a => a.id === id);
  LINKS.forEach(([a, b], i) => { const A = at(a), B = at(b), p = rng(lt, 1.0 + i * 0.18, 1.7 + i * 0.18); const pts = [[A.x + 170, A.y], [lerp(A.x + 170, B.x - 170, 0.5), A.y], [lerp(A.x + 170, B.x - 170, 0.5), B.y], [B.x - 170, B.y]];
    const all = []; for (let k = 0; k < 3; k++) for (let j = 0; j <= 12; j++) all.push([lerp(pts[k][0], pts[k + 1][0], j / 12), lerp(pts[k][1], pts[k + 1][1], j / 12)]);
    glowLine(g, all.slice(0, Math.max(2, Math.floor(all.length * p))), 'rgba(122,137,255,0.6)', 2.5, 10, p > 0 ? 1 : 0);
    const q = (f.t * 0.6 + i * 0.29) % 1; if (p >= 1) { const h = all[Math.floor(q * (all.length - 1))]; headSpark(g, h[0], h[1], 0.45); } });
  ARCH.forEach((a, i) => { const p = rng(lt, 0.2 + i * 0.12, 0.6 + i * 0.12); if (p <= 0) return; const w = a.big ? 360 : 340, h = a.big ? 150 : 120;
    c.save(); c.globalAlpha = p; rr(c, a.x - w / 2, a.y - h / 2, w, h, 18); c.fillStyle = a.big ? 'rgba(57,73,214,0.32)' : 'rgba(19,26,46,0.95)'; c.fill(); c.strokeStyle = a.big ? C.lineSoft : 'rgba(122,137,255,0.4)'; c.lineWidth = a.big ? 3 : 1.5; c.stroke(); c.restore();
    txt(g, a.t, a.x, a.y - 4, { f: 'Schibsted', w: 800, sz: a.big ? 40 : 32, col: '#fff', al: 'center', a: p }); txt(g, a.s, a.x, a.y + 34, { sz: 21, col: C.ash, al: 'center', a: p }); });
  kicker(g, 'How it is built · MERN, from the suggested stack', 120, 90, lt, 0.1);
  P.cam = { rx: lerp(0.12, 0.03, inOutCubic(f.p)), ry: lerp(-0.06, 0.05, f.p), z: lerp(1.02, 0.95, f.p), s: 1.06 }; P.blueW = 0.4;
});
shot('security', 163, 172, (E, f, P) => {
  const lt = f.lt, c = E.bg; nightBg(c, f.t, { inner: '#172152' });
  const g = E.fg, items = ['Role-based access', 'Branch isolation on every query', 'Private recordings', 'Full audit trail'];
  items.forEach((s, i) => { const p = rng(lt, 0.3 + i * 1.0, 0.8 + i * 1.0), q = rng(lt, 5.6, 6.0); const y = 300 + i * 140;
    if (p > 0 && q < 1) { check(g, 180, y - 22, 34, p); slam(g, s, 250, y, 72, p, { col: C.bone }, q); } });
  slam(g, 'Add a branch,', W / 2, 500, 120, rng(lt, 6.0, 6.5), { col: '#fff', al: 'center' });
  slam(g, 'not a phone number.', W / 2, 650, 120, rng(lt, 6.5, 7.0), { col: C.lineSoft, al: 'center' });
  P.cam = { z: lerp(1.0, 0.95, f.p), s: 1.04 }; P.blueW = 0.5;
});

// ===== ACT 10 · CLOSE (172–180)
shot('title', 172, 177, (E, f, P) => {
  const R = W3.ring, lt = f.lt, p = outCubic(rng(lt, 0.1, 2.0));
  revealTube(R.ringM, p); const h = R.pts[Math.min(R.pts.length - 1, Math.floor(p * (R.pts.length - 1)))]; R.head.position.set(...h); R.head.visible = p < 1;
  R.cam.position.set(0, 0, lerp(31, 29.5, f.p)); E.scene3d = R.s; E.camera = R.cam; nightBg(E.bg, f.t, { inner: '#161f48', grid: false }); P.bloom = 1.3; P.blueW = 0.8;
  const g = E.fg; slam(g, 'MY CONNECT', W / 2, 560, 104, rng(lt, 1.4, 2.0), { col: '#fff', al: 'center', ls: -3 });
  txt(g, 'Every call, accounted for.', W / 2, 640, { f: 'Schibsted', w: 600, sz: 38, col: C.lineSoft, al: 'center', a: rng(lt, 2.2, 2.8) });
});
shot('end', 177, 180, (E, f, P) => {
  const lt = f.lt, c = E.bg; nightBg(c, f.t, { inner: '#161f48', grid: false });
  const g = E.fg, a = rng(lt, 0.1, 0.5);
  txt(g, 'MY CONNECT', 220, 360, { f: 'Schibsted', w: 800, sz: 96, col: '#fff', a, ls: -3 });
  txt(g, 'Try the live demo', 224, 470, { w: 500, sz: 30, col: C.ash, a });
  txt(g, 'myconnect-cnvl.onrender.com', 224, 530, { f: 'PlexMono', w: 500, sz: 42, col: C.lineSoft, a });
  txt(g, 'Team ATMEN', 224, 700, { f: 'Schibsted', w: 700, sz: 40, col: C.bone, a: rng(lt, 0.4, 0.8) });
  txt(g, 'Innovex · CS-03 · Enterprise Telecalling ERP & CRM · sponsored by OK BOZ', 224, 750, { sz: 24, col: C.ash, a: rng(lt, 0.5, 0.9) });
  if (IMG.qr) { g.save(); g.globalAlpha = rng(lt, 0.3, 0.7); rr(g, 1330, 260, 380, 380, 24); g.fillStyle = '#fff'; g.fill(); g.drawImage(IMG.qr, 1350, 280, 340, 340); g.restore();
    txt(g, 'Scan to open', 1520, 690, { w: 500, sz: 24, col: C.ash, al: 'center', a: rng(lt, 0.5, 0.9) }); }
  P.fade = inCubic(rng(lt, 2.4, 3.0));
});

// ---------------------------------------------------------------- timeline API
const TXL = [
  [5, 'cut', 0.1], [10, 'fade', 0.8], [17, 'zoom', 0.5], [24.5, 'flash', 0.3], [30, 'zoom', 0.5],
  [35, 'whip', 0.4], [38, 'zoom', 0.4], [41, 'whip', 0.4], [45, 'zoom', 0.5], [49, 'whip', 0.4],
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
  globalFx(E, t, P, sh) {
    if (P.cam) { const cm = P.cam; cm.z = 1.02 + ((cm.z ?? 1) - 1) * 0.55 + Math.abs(cm.ry || 0) * 0.25 + Math.abs(cm.rx || 0) * 0.15; }
    P.grain = Math.max(P.grain, 0.028); P.vig = Math.max(P.vig, 0.5);
  },
};
