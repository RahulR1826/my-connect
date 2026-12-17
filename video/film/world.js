// three.js builders for the 3D shots. All state is set per frame from t (no simulation).
import * as THREE from 'three';
import { mulberry32, hatch, W, H } from './lib.js';

export const HOT = new THREE.Color(5.0, 1.1, 0.12);     // orange above 1.0 → blooms
export const EMBER = new THREE.Color(2.2, 0.75, 0.2);
export const BONE = new THREE.Color(0.86, 0.81, 0.73);

const texCache = new Map();
export function hatchTexture(style, base = '#141416', line = '#8a857d', a = 0.55, size = 512) {
  const key = [style, base, line, a].join();
  if (texCache.has(key)) return texCache.get(key);
  const cv = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const c = cv.getContext('2d'); c.fillStyle = base; c.fillRect(0, 0, size, size);
  hatch(c, style, 0, 0, size, size, line, a, style * 7);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  texCache.set(key, t); return t;
}

// Geological block: layers stacked downward from y=0. thick[] in world units.
export function makeBlock({ thick, width = 40, depth = 16, styles = [2, 1, 3, 5, 6, 2, 4, 7, 1], tones }) {
  const g = new THREE.Group(); const layers = [];
  let y = 0;
  thick.forEach((h, i) => {
    const tone = tones?.[i] ?? ['#17171a', '#131315', '#19181a', '#121214', '#1a1917', '#141416', '#18171a', '#131313', '#161618'][i % 9];
    const tex = hatchTexture(styles[i % styles.length], tone, '#8f8a82', 0.5).clone(); tex.needsUpdate = true;
    tex.repeat.set(width / 6, h / 6);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0.0, color: 0xffffff });
    const topMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(tone).multiplyScalar(0.7), roughness: 1 });
    const geo = new THREE.BoxGeometry(width, h, depth);
    const m = new THREE.Mesh(geo, [mat, mat, topMat, topMat, mat, mat]);
    m.position.y = y - h / 2; g.add(m);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x9c978f, transparent: true, opacity: 0.35 }));
    m.add(edges);
    layers.push({ mesh: m, top: y, bot: y - h, mat });
    y -= h;
  });
  return { group: g, layers, depth: -y };
}

export function tube(points, radius, color, segs = 200) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  const geo = new THREE.TubeGeometry(curve, segs, radius, 8, false);
  const mat = new THREE.MeshBasicMaterial({ color });
  const m = new THREE.Mesh(geo, mat); m.userData.curve = curve; return m;
}
// Reveal a tube from its start to fraction p (drawRange on index buffer).
export function revealTube(m, p) {
  const idx = m.geometry.index.count; const segs = m.geometry.parameters.tubularSegments;
  const per = idx / segs; m.geometry.setDrawRange(0, Math.max(0, Math.floor(segs * Math.min(1, p)) * per));
}

export function glowSphere(r, color) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), new THREE.MeshBasicMaterial({ color }));
  return m;
}
// Soft sprite halo (additive).
let haloTex = null;
export function halo(size, color = new THREE.Color(1.0, 0.3, 0.07), opacity = 1) {
  if (!haloTex) {
    const cv = Object.assign(document.createElement('canvas'), { width: 128, height: 128 }); const c = cv.getContext('2d');
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.2, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, 128, 128); haloTex = new THREE.CanvasTexture(cv);
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
  s.scale.set(size, size, 1); return s;
}

// A floating screen showing a media texture, with a thin frame.
export function screen(tex, w = 16, h = 9) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(0.9, 0.9, 0.9), toneMapped: false });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); g.add(plane);
  const frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w * 1.004, h * 1.006)), new THREE.LineBasicMaterial({ color: 0x5e5b57 }));
  frame.position.z = 0.01; g.add(frame);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.1, h * 1.12), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 }));
  shadow.position.set(0.3, -0.4, -0.2); g.add(shadow);
  g.userData = { plane, mat, w, h }; return g;
}
export function setUV(screenGroup, u0, v0, u1, v1) { // crop the texture shown on a screen (0..1 uv, v from top)
  const t = screenGroup.userData.mat.map; t.offset.set(u0, 1 - v1); t.repeat.set(u1 - u0, v1 - v0);
}

export function project(v, cam) {
  cam.updateMatrixWorld(); const p = v.clone().project(cam); return [(p.x * 0.5 + 0.5) * W, (-p.y * 0.5 + 0.5) * H, p.z];
}

// Report page texture (DDR-like), deterministic.
export function pageTexture(seed, highlight = false) {
  const cv = Object.assign(document.createElement('canvas'), { width: 360, height: 468 }); const c = cv.getContext('2d');
  const r = mulberry32(seed);
  c.fillStyle = '#EEE9DF'; c.fillRect(0, 0, 360, 468);
  c.fillStyle = 'rgba(10,10,11,0.8)'; c.fillRect(22, 24, 190, 9); c.fillRect(22, 42, 120, 5);
  c.fillRect(22, 58, 316, 2);
  for (let k = 0; k < 22; k++) { c.fillStyle = `rgba(10,10,11,${0.25 + r() * 0.2})`; c.fillRect(22, 78 + k * 17, (316) * (0.35 + r() * 0.65), 4); }
  if (highlight) { c.fillStyle = 'rgba(255,77,18,0.55)'; c.fillRect(18, 78 + 9 * 17 - 6, 320, 14); }
  c.strokeStyle = 'rgba(10,10,11,0.3)'; c.strokeRect(0.5, 0.5, 359, 467);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

// ------------------------------------------------------------------ photoreal rock (procedural PBR maps)
function vnoise(seed) {
  const P = new Uint8Array(512); const r = mulberry32(seed); for (let i = 0; i < 256; i++) P[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [P[i], P[j]] = [P[j], P[i]]; } for (let i = 0; i < 256; i++) P[i + 256] = P[i];
  const R = new Float32Array(256); for (let i = 0; i < 256; i++) R[i] = r();
  const f = t => t * t * (3 - 2 * t);
  return (x, y) => { // periodic 256
    const xi = Math.floor(x) & 255, yi = Math.floor(y) & 255, xf = x - Math.floor(x), yf = y - Math.floor(y);
    const a = R[P[P[xi] + yi]], b = R[P[P[xi + 1] + yi]], c = R[P[P[xi] + yi + 1]], d = R[P[P[xi + 1] + yi + 1]];
    const u = f(xf), v = f(yf); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
const ROCK = { // base sRGB, grain, bedding, roughness
  alluvium: { c: [92, 80, 66], c2: [58, 50, 42], grain: 0.9, bed: 0.15, pebbles: 1, rough: 0.95 },
  clay: { c: [96, 84, 74], c2: [66, 60, 58], grain: 0.35, bed: 0.35, mottle: 1, rough: 0.9 },
  sand: { c: [132, 116, 92], c2: [96, 84, 66], grain: 1.0, bed: 0.55, cross: 1, rough: 0.92 },
  silt: { c: [104, 98, 90], c2: [72, 68, 64], grain: 0.55, bed: 0.8, rough: 0.9 },
  coal: { c: [34, 32, 32], c2: [16, 15, 16], grain: 0.25, bed: 0.9, cleat: 1, rough: 0.78 },
  shale: { c: [62, 62, 64], c2: [36, 36, 40], grain: 0.2, bed: 1.0, rough: 0.8 },
  lime: { c: [150, 146, 136], c2: [112, 108, 100], grain: 0.45, bed: 0.3, fossil: 1, rough: 0.85 },
  marl: { c: [118, 110, 100], c2: [86, 80, 74], grain: 0.4, bed: 0.6, rough: 0.88 },
};
const rockCache = new Map();
export function rockMaps(kind, seed = 1, size = 512) {
  const key = kind + seed; if (rockCache.has(key)) return rockCache.get(key);
  const K = ROCK[kind]; const n = vnoise(seed * 31 + 7), n2 = vnoise(seed * 17 + 3), rr = mulberry32(seed * 91);
  const hgt = new Float32Array(size * size);
  const col = document.createElement('canvas'); col.width = col.height = size; const cc = col.getContext('2d'); const ci = cc.createImageData(size, size);
  const fbm = (x, y, o) => { let s = 0, a = 0.5, fq = 1; for (let i = 0; i < o; i++) { s += a * n(x * fq, y * fq); fq *= 2.03; a *= 0.5; } return s; };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size * 8, v = y / size * 8;
    let h = fbm(u, v, 5);
    const warp = fbm(u * 0.5 + 3, v * 0.5, 3) * 3;
    const bed = Math.sin((v * 6 + warp * (K.cross ? 1.6 : 0.6) + (K.cross ? u * 0.8 * Math.sin(Math.floor(v * 1.5)) : 0)) * Math.PI) * 0.5 + 0.5;
    const lam = Math.pow(Math.abs(Math.sin((v * 40 + warp * 2) * Math.PI)), 6);
    const grain = n2(x * 0.9, y * 0.9) * K.grain;
    let t = 0.45 * h + 0.35 * bed * K.bed + 0.25 * grain + 0.15 * lam * K.bed;
    if (K.mottle) t += (fbm(u * 0.7, v * 0.7, 3) - 0.5) * 0.6;
    if (K.cleat) t += (Math.abs(Math.sin(u * 9 + warp)) < 0.04 ? -0.5 : 0);
    t = Math.min(1, Math.max(0, t));
    const i4 = (y * size + x) * 4, k = t;
    ci.data[i4] = K.c2[0] + (K.c[0] - K.c2[0]) * k; ci.data[i4 + 1] = K.c2[1] + (K.c[1] - K.c2[1]) * k; ci.data[i4 + 2] = K.c2[2] + (K.c[2] - K.c2[2]) * k; ci.data[i4 + 3] = 255;
    hgt[y * size + x] = 0.6 * h + 0.3 * grain + 0.2 * lam * K.bed;
  }
  cc.putImageData(ci, 0, 0);
  if (K.pebbles || K.fossil) { for (let i = 0; i < (K.pebbles ? 160 : 70); i++) { const x = rr() * size, y = rr() * size, s = K.pebbles ? 3 + rr() * 9 : 2 + rr() * 5; cc.fillStyle = `rgba(${K.pebbles ? 150 : 200},${K.pebbles ? 140 : 196},${K.pebbles ? 128 : 186},${0.35 + rr() * 0.4})`; cc.beginPath(); cc.ellipse(x, y, s, s * (0.5 + rr() * 0.5), rr() * 3, 0, 7); cc.fill(); } }
  if (K.cleat) { cc.strokeStyle = 'rgba(120,118,120,0.35)'; cc.lineWidth = 1; for (let i = 0; i < 40; i++) { const x = rr() * size; cc.beginPath(); cc.moveTo(x, 0); cc.lineTo(x + (rr() - 0.5) * 30, size); cc.stroke(); } }
  // normal map from height (sobel), roughness map
  const nor = document.createElement('canvas'); nor.width = nor.height = size; const nc = nor.getContext('2d'); const ni = nc.createImageData(size, size);
  const rou = document.createElement('canvas'); rou.width = rou.height = size; const rc = rou.getContext('2d'); const ri = rc.createImageData(size, size);
  const H_ = (x, y) => hgt[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (H_(x + 1, y) - H_(x - 1, y)) * 6, dy = (H_(x, y + 1) - H_(x, y - 1)) * 6; const l = Math.hypot(dx, dy, 1);
    const i4 = (y * size + x) * 4; ni.data[i4] = (-dx / l * 0.5 + 0.5) * 255; ni.data[i4 + 1] = (dy / l * 0.5 + 0.5) * 255; ni.data[i4 + 2] = (1 / l * 0.5 + 0.5) * 255; ni.data[i4 + 3] = 255;
    const rg = Math.min(1, Math.max(0.05, K.rough + (H_(x, y) - 0.5) * 0.3)) * 255; ri.data[i4] = ri.data[i4 + 1] = ri.data[i4 + 2] = rg; ri.data[i4 + 3] = 255;
  }
  nc.putImageData(ni, 0, 0); rc.putImageData(ri, 0, 0);
  const mk = (cv, srgb) => { const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const out = { map: mk(col, true), normalMap: mk(nor), roughnessMap: mk(rou) };
  rockCache.set(key, out); return out;
}
export function rockMaterial(kind, seed, rx, ry, extra = {}) {
  const m = rockMaps(kind, seed);
  const cl = o => { const t = o.clone(); t.needsUpdate = true; t.repeat.set(rx, ry); return t; };
  return new THREE.MeshStandardMaterial({ map: cl(m.map), normalMap: cl(m.normalMap), roughnessMap: cl(m.roughnessMap), normalScale: new THREE.Vector2(1.4, 1.4), roughness: 1, metalness: 0, ...extra });
}
// Photoreal geological block with a rough cut face (front face displaced).
export function makeRockBlock({ thick, kinds, width = 44, depth = 14 }) {
  const g = new THREE.Group(); const layers = []; let y = 0; const nz = vnoise(77);
  thick.forEach((h, i) => {
    const geo = new THREE.BoxGeometry(width, h, depth, 96, Math.max(4, Math.round(h * 4)), 1);
    const p = geo.attributes.position;
    for (let k = 0; k < p.count; k++) { if (p.getZ(k) > depth / 2 - 0.01) { const x = p.getX(k), yy = p.getY(k) + y - h / 2; p.setZ(k, p.getZ(k) + (nz(x * 0.35, yy * 0.35) - 0.5) * 0.9 + (nz(x * 1.7 + 9, yy * 1.7) - 0.5) * 0.25); } }
    geo.computeVertexNormals();
    const mat = rockMaterial(kinds[i % kinds.length], i + 1, width / 7, h / 7);
    const m = new THREE.Mesh(geo, mat); m.position.y = y - h / 2; g.add(m);
    layers.push({ mesh: m, top: y, bot: y - h, mat }); y -= h;
  });
  return { group: g, layers, depth: -y };
}
// Drifting dust motes (additive soft points), moved by the shot.
let dotTex = null;
export function dust(n = 900, box = [60, 40, 30], color = 0xd8c8b0, size = 0.08, seed = 5) {
  if (!dotTex) { const cv = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }); const c = cv.getContext('2d'); const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = gr; c.fillRect(0, 0, 64, 64); dotTex = new THREE.CanvasTexture(cv); }
  const r = mulberry32(seed); const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = (r() - 0.5) * box[0]; pos[i * 3 + 1] = (r() - 0.5) * box[1]; pos[i * 3 + 2] = (r() - 0.5) * box[2]; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ map: dotTex, color, size, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  pts.userData.box = box; return pts;
}
export function driftDust(pts, t, v = [0.15, 0.05, 0.1]) { const b = pts.userData.box; pts.position.set(((t * v[0]) % 2) * 0.5, Math.sin(t * 0.3) * 0.4 + t * v[1] % 1, (t * v[2]) % 1); pts.rotation.y = t * 0.01; }
// Handheld camera sway (deterministic).
export function sway(cam, t, amp = 1, seed = 0) {
  const s = (f, p) => Math.sin(t * f + p + seed) * 0.5 + Math.sin(t * f * 2.3 + p * 1.7 + seed) * 0.3 + Math.sin(t * f * 5.1 + p * 3.1) * 0.08;
  cam.rotation.x += s(0.9, 1.3) * 0.004 * amp; cam.rotation.y += s(0.7, 4.1) * 0.005 * amp; cam.rotation.z += s(0.5, 2.2) * 0.003 * amp;
}
// Rock core column (stacked cylinders) — used for ALIGN.
export function coreColumn(kinds, r = 1.6) {
  const g = new THREE.Group();
  const segs = kinds.map((k, i) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 48, 4), rockMaterial(k, 10 + i, 2, 0.6)); g.add(m); return m; });
  return { g, segs };
}

// ------------------------------------------------------------------ devices + control room
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
export function envMap(renderer) { const pm = new THREE.PMREMGenerator(renderer); return pm.fromScene(new RoomEnvironment(), 0.04).texture; }
const metal = (c = 0x2b2c30, r = 0.32) => new THREE.MeshStandardMaterial({ color: c, metalness: 0.75, roughness: r });
function screenMat(tex) { return new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(0.92, 0.92, 0.92), toneMapped: false }); }
function keysTexture() {
  const cv = Object.assign(document.createElement('canvas'), { width: 1024, height: 700 }); const c = cv.getContext('2d');
  c.fillStyle = '#1d1e21'; c.fillRect(0, 0, 1024, 700);
  for (let row = 0; row < 6; row++) for (let k = 0; k < 14; k++) { c.fillStyle = '#0f1012'; c.fillRect(60 + k * 65, 40 + row * 62, 56, 52); }
  c.fillStyle = '#26272b'; c.fillRect(340, 440, 340, 220); return new THREE.CanvasTexture(cv);
}
export function laptop(tex, open = 1.95) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new RoundedBoxGeometry(14, 0.5, 9.6, 4, 0.25), metal()); base.position.y = 0.25; g.add(base);
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(13.2, 9.0), new THREE.MeshStandardMaterial({ map: keysTexture(), roughness: 0.7 })); deck.rotation.x = -Math.PI / 2; deck.position.y = 0.51; g.add(deck);
  const hinge = new THREE.Group(); hinge.position.set(0, 0.5, -4.7); g.add(hinge);
  const lid = new THREE.Mesh(new RoundedBoxGeometry(14, 9.2, 0.3, 4, 0.2), metal(0x232427)); lid.position.set(0, 4.6, 0); hinge.add(lid);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(13.1, 7.37), screenMat(tex)); scr.position.set(0, 4.75, 0.16); hinge.add(scr);
  hinge.rotation.x = -(open - Math.PI / 2);
  g.userData = { scr, hinge }; return g;
}
export function tablet(tex) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new RoundedBoxGeometry(12.4, 7.6, 0.36, 5, 0.45), metal(0x1b1c1f, 0.4)); g.add(body);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(11.6, 6.52), screenMat(tex)); scr.position.z = 0.19; g.add(scr);
  g.userData = { scr }; return g;
}
export function monitor(tex) {
  const g = new THREE.Group();
  const panel = new THREE.Mesh(new RoundedBoxGeometry(20.4, 11.9, 0.6, 4, 0.2), metal(0x151618, 0.45)); panel.position.y = 8.5; g.add(panel);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(19.6, 11.02), screenMat(tex)); scr.position.set(0, 8.5, 0.31); g.add(scr);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(1.2, 5, 0.8), metal()); neck.position.set(0, 2.5, -0.8); g.add(neck);
  const foot = new THREE.Mesh(new RoundedBoxGeometry(7, 0.35, 5, 3, 0.15), metal()); foot.position.set(0, 0.18, -0.8); g.add(foot);
  g.userData = { scr }; return g;
}
function traceTexture(seed, hot) {
  const cv = Object.assign(document.createElement('canvas'), { width: 800, height: 450 }); const c = cv.getContext('2d'); const r = mulberry32(seed);
  c.fillStyle = '#0c0d10'; c.fillRect(0, 0, 800, 450);
  for (let k = 0; k < 4; k++) { const y0 = 70 + k * 100; c.strokeStyle = k === 0 && hot ? '#ff5a1c' : '#9c978f'; c.lineWidth = 2.2; c.beginPath();
    for (let x = 20; x <= 780; x += 6) c.lineTo(x, y0 + Math.sin(x * 0.02 + k + seed) * 18 + (r() - 0.5) * 14); c.stroke();
    c.fillStyle = '#5e5b57'; c.fillRect(20, y0 + 40, 760, 1); }
  c.fillStyle = '#eee9df'; c.font = '700 22px monospace'; c.fillText(hot ? 'eRTMAC · LIVE' : 'OFFSET WELLS', 24, 36);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// Dark control room: desk (layer 0) + back wall of glowing screens and ceiling strips (layer 1, focus-blurred).
export function controlRoom(renderer) {
  const s = new THREE.Scene(); s.environment = envMap(renderer); s.environmentIntensity = 0.35; s.fog = new THREE.FogExp2(0x07070a, 0.012);
  s.add(new THREE.AmbientLight(0xffffff, 0.08));
  const key = new THREE.SpotLight(0xfff0e0, 260, 90, 0.6, 0.6, 1.2); key.position.set(-14, 26, 22); key.target.position.set(0, 0, 0); s.add(key, key.target);
  const warm = new THREE.PointLight(0xff6a2a, 60, 60, 1.6); warm.position.set(18, 6, -8); s.add(warm);
  const desk = new THREE.Mesh(new THREE.BoxGeometry(90, 1, 34), new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.28, metalness: 0.1 })); desk.position.y = -0.5; s.add(desk);
  const wall = new THREE.Group(); wall.position.z = -26; s.add(wall);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(200, 80), new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.9 })); back.position.set(0, 10, -2); back.layers.set(1); wall.add(back);
  for (let i = 0; i < 8; i++) {
    const x = (i % 4 - 1.5) * 21, y = 9 + Math.floor(i / 4) * 12.5;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(20, 11.25), new THREE.MeshBasicMaterial({ map: traceTexture(i + 3, i === 1 || i === 6), color: new THREE.Color(0.7, 0.7, 0.7), toneMapped: false }));
    m.position.set(x, y, 0); m.layers.set(1); wall.add(m);
  }
  for (let i = 0; i < 5; i++) { const l = new THREE.Mesh(new THREE.BoxGeometry(18, 0.3, 0.8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.5, 1.35) })); l.position.set((i - 2) * 22, 26, -10 + i * 3); l.layers.set(1); s.add(l); }
  const d = dust(700, [120, 40, 60], 0xd8c8b0, 0.09, 9); d.position.y = 8; s.add(d);
  return { s, desk, wall, dust: d, warm };
}

export function lights(scene, amb = 0.25) {
  scene.add(new THREE.AmbientLight(0xffffff, amb));
  const d = new THREE.DirectionalLight(0xfff3e6, 1.4); d.position.set(-20, 30, 40); scene.add(d);
  const d2 = new THREE.DirectionalLight(0x6f7a8a, 0.35); d2.position.set(30, 10, -20); scene.add(d2);
  return d;
}
