// MY CONNECT film v2 — 3D kit: PBR materials, light rigs, characters, logo, 3D type, devices, sets.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
export const TAU = Math.PI * 2;
export let ENV = null;
let FONT = null, GLYPH = null;
export let INDIA = null;

export async function kitInit(E) {
  E.r.shadowMap.enabled = true; E.r.shadowMap.type = THREE.PCFShadowMap;
  const pm = new THREE.PMREMGenerator(E.r); ENV = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  const j = u => fetch(u).then(r => r.json());
  [FONT, GLYPH, INDIA] = await Promise.all([j('/media/font3d.json'), j('/media/logo_glyph.json'), j('/media/india.json')]);
}

// ---------------------------------------------------------------- materials
const col = c => (c instanceof THREE.Color ? c : new THREE.Color(c));
export const M = {
  plastic: (c, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(c), roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.35, envMapIntensity: 0.7, ...o }),
  matte: (c, o = {}) => new THREE.MeshStandardMaterial({ color: col(c), roughness: 0.8, envMapIntensity: 0.5, ...o }),
  fabric: (c, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(c), roughness: 0.9, sheen: 1, sheenRoughness: 0.5, sheenColor: col(c).clone().lerp(new THREE.Color(1, 1, 1), 0.35), envMapIntensity: 0.45, ...o }),
  skin: (c, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(c), roughness: 0.48, sheen: 0.6, sheenRoughness: 0.4, sheenColor: new THREE.Color(1, 0.75, 0.6), clearcoat: 0.15, envMapIntensity: 0.55, ...o }),
  metal: (c, r = 0.28, o = {}) => new THREE.MeshStandardMaterial({ color: col(c), metalness: 1, roughness: r, envMapIntensity: 1.1, ...o }),
  glass: (c = 0xffffff, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(c), roughness: 0.06, metalness: 0, transparent: true, opacity: 0.22, clearcoat: 1, envMapIntensity: 1.4, depthWrite: false, ...o }),
  emit: (c, k = 1) => new THREE.MeshBasicMaterial({ color: col(c).clone().multiplyScalar(k), toneMapped: false }),
  screen: tex => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: new THREE.Color(0.95, 0.95, 0.95) }),
};
export function texOf(im, o = {}) {
  const t = im instanceof HTMLCanvasElement ? new THREE.CanvasTexture(im) : new THREE.Texture(im);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.needsUpdate = true;
  if (o.crop) { const [x, y, w, h] = o.crop, W = im.width, H = im.height; t.repeat.set(w / W, h / H); t.offset.set(x / W, 1 - (y + h) / H); }
  return t;
}
const shadowy = (m, cast = true, recv = true) => { m.castShadow = cast; m.receiveShadow = recv; return m; };
export function mesh(g, m, o = {}) { const x = new THREE.Mesh(g, m); shadowy(x, o.cast ?? true, o.recv ?? true); if (o.p) x.position.set(...o.p); if (o.r) x.rotation.set(...o.r); if (o.s) (typeof o.s === 'number' ? x.scale.setScalar(o.s) : x.scale.set(...o.s)); return x; }
export const rbox = (w, h, d, r = 0.05, seg = 4) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));

// ---------------------------------------------------------------- scenes, light rigs, floors
export function stage(o = {}) {
  const s = new THREE.Scene(); s.environment = ENV; s.environmentIntensity = o.env ?? 0.28;
  if (o.fog !== false) { const f = o.fog ?? [0x070b18, 14, 34]; s.fog = new THREE.Fog(f[0], f[1], f[2]); }
  const cam = new THREE.PerspectiveCamera(o.fov ?? 32, 16 / 9, 0.05, 400);
  s.add(new THREE.HemisphereLight(new THREE.Color(o.sky ?? 0x9aa6ff).lerp(new THREE.Color(0xdfe3ee), 0.7), o.ground ?? 0x0a0d1a, Math.max(0.24, (o.hemi ?? 0.16) * 1.4)));
  const key = new THREE.DirectionalLight(new THREE.Color(o.keyCol ?? 0xfff1e0).lerp(new THREE.Color(0xfff6ec), 0.75), Math.max(1.1, o.key ?? 1.25)); key.position.set(...(o.keyPos ?? [6, 10, 7])); key.castShadow = true;
  const sb = o.shadowBox ?? 8; Object.assign(key.shadow.camera, { left: -sb, right: sb, top: sb, bottom: -sb, near: 0.5, far: 60 }); key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 4;
  s.add(key); s.add(key.target);
  const fill = new THREE.DirectionalLight(0xe8ecf6, 0.35); fill.position.set(-8, 4, 9); s.add(fill);
  const rim = new THREE.DirectionalLight(o.rimCol ?? 0x6f7dff, (o.rim ?? 1.1) * 0.6); rim.position.set(...(o.rimPos ?? [-7, 5, -8])); s.add(rim);
  if (o.floor !== false) {
    const fl = mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshPhysicalMaterial({ color: col(o.floorCol ?? 0x0c1122), roughness: Math.max(0.7, o.floorRough ?? 0.45), clearcoat: 0.08, clearcoatRoughness: 0.6, envMapIntensity: 0.1 }), { cast: false, r: [-Math.PI / 2, 0, 0] });
    s.add(fl); s.userData.floor = fl;
  }
  return { s, cam, key, rim };
}
export function aim(cam, pos, look) { cam.position.set(...pos); cam.lookAt(...look); }

// ---------------------------------------------------------------- 3D type from the Schibsted Grotesk outlines
const svgl = new SVGLoader();
const glyphCache = {};
function glyphGeo(weight, ch, depth, bevel) {
  const k = `${weight}|${ch}|${depth}|${bevel}`; if (glyphCache[k]) return glyphCache[k];
  const F = FONT[weight], g = F.g[ch]; if (!g || !g[1]) return (glyphCache[k] = null);
  const data = svgl.parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${g[1]}"/></svg>`);
  const shapes = data.paths.flatMap(p => p.toShapes(true));
  const u = F.upm, geo = new THREE.ExtrudeGeometry(shapes, { depth: depth * u, bevelEnabled: bevel > 0, bevelThickness: bevel * u, bevelSize: bevel * u * 0.6, bevelSegments: 3, curveSegments: 8 });
  geo.scale(1 / u, 1 / u, 1 / u); geo.computeVertexNormals();
  return (glyphCache[k] = geo);
}
// Returns a group of letter meshes (each centred on its own advance), sized so cap height ≈ size.
export function text3d(str, o = {}) {
  const w8 = o.weight ?? '800', F = FONT[w8], size = o.size ?? 1, depth = o.depth ?? 0.18, bevel = o.bevel ?? 0.012, ls = o.ls ?? -0.02;
  const face = o.face ?? M.plastic(0xffffff), side = o.side ?? face;
  const grp = new THREE.Group(); const sc = size / 0.72; let x = 0; const letters = [];
  for (const ch of str) {
    const g = F.g[ch]; const adv = (g ? g[0] : F.upm * 0.3) / F.upm;
    const geo = glyphGeo(w8, ch, depth, bevel);
    if (geo) { const m = mesh(geo, [face, side]); m.position.x = x; const L = new THREE.Group(); L.add(m); L.userData = { x0: x, adv, ch }; letters.push(L); grp.add(L); }
    x += adv + ls;
  }
  const wtot = x - ls, off = o.align === 'left' ? 0 : o.align === 'right' ? -wtot : -wtot / 2;
  for (const L of letters) { const m = L.children[0]; L.position.x = L.userData.x0 + off + L.userData.adv / 2; m.position.x = -L.userData.adv / 2; m.position.z = -depth / 2; }
  grp.scale.setScalar(sc); grp.userData = { letters, width: wtot * sc, sc };
  return grp;
}

// ---------------------------------------------------------------- the MY CONNECT mark (from the Flutter app: indigo tile + call-split arrow)
function rrShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s;
}
export function logo3d(o = {}) {
  const g = new THREE.Group(), size = o.size ?? 2, d = size * 0.22;
  const tileGeo = new THREE.ExtrudeGeometry(rrShape(size, size, size * 0.25), { depth: d, bevelEnabled: true, bevelThickness: size * 0.05, bevelSize: size * 0.05, bevelSegments: 6, curveSegments: 24 });
  tileGeo.translate(0, 0, -d / 2);
  const tileMat = o.tileMat ?? M.plastic(0x3949d6, { roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.0 });
  const tile = mesh(tileGeo, tileMat); g.add(tile);
  const data = svgl.parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${GLYPH.d}"/></svg>`);
  const shapes = data.paths.flatMap(p => p.toShapes(true));
  const u = GLYPH.upm, gd = size * 0.09;
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: gd * u / (size * 0.6), bevelEnabled: true, bevelThickness: 6, bevelSize: 4, bevelSegments: 3, curveSegments: 12 });
  geo.computeBoundingBox(); const bb = geo.boundingBox, cx = (bb.min.x + bb.max.x) / 2, cy = (bb.min.y + bb.max.y) / 2;
  geo.translate(-cx, -cy, 0); const k = (size * 0.6) / u * (u / Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y)) * 0.78; geo.scale(k, k, k);
  const glyph = mesh(geo, o.glyphMat ?? M.plastic(0xffffff, { roughness: 0.22, clearcoat: 1, envMapIntensity: 1.0 })); glyph.position.z = d / 2 + size * 0.05; g.add(glyph);
  g.userData = { tile, glyph, tileMat };
  return g;
}

// ---------------------------------------------------------------- stylised 3D people (designer-toy proportions, no faces beyond eyes)
const SKIN = { a: 0x8d5a3b, b: 0xa86f4c, c: 0xc48a63, d: 0x6e4430 };
function limb(r, len, m) { const g = new THREE.Group(); const x = mesh(new THREE.CapsuleGeometry(r, len, 6, 14), m); x.position.y = -len / 2 - r * 0.4; g.add(x); return g; }
export function person(o = {}) {
  const skinM = M.skin(SKIN[o.skin ?? 'b']), topM = M.fabric(o.top ?? 0x3949d6), botM = M.fabric(o.bottom ?? 0x1d2438), hairM = M.plastic(o.hair ?? 0x17120f, { roughness: 0.5, clearcoat: 0.45, clearcoatRoughness: 0.35 });
  const sleeveM = o.sleeves === 'short' ? skinM : topM;
  const root = new THREE.Group(), hips = new THREE.Group(); hips.position.y = 0.78; root.add(hips);
  // body: one soft rounded torso, pelvis in trouser colour
  hips.add(mesh(rbox(0.4, 0.2, 0.3, 0.09), o.dress ? topM : botM, { p: [0, 0.0, 0] }));
  hips.add(mesh(new THREE.CapsuleGeometry(0.2, 0.2, 10, 24), topM, { p: [0, 0.27, 0], s: [1.1, 1, 0.8] }));
  if (o.dress) hips.add(mesh(new THREE.CylinderGeometry(0.21, 0.32, 0.46, 32, 1, true), topM, { p: [0, -0.13, 0], s: [1, 1, 0.85] }));
  if (o.sash) hips.add(mesh(rbox(0.09, 0.62, 0.42, 0.04), M.fabric(o.sash), { p: [0.02, 0.3, 0.0], r: [0, 0, 0.62], s: [1, 1, 1] }));
  const chest = new THREE.Group(); chest.position.y = 0.38; hips.add(chest);
  chest.add(mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.1, 14), skinM, { p: [0, 0.08, 0] }));
  if (o.collar) chest.add(mesh(new THREE.TorusGeometry(0.08, 0.025, 8, 20), M.fabric(o.collar), { p: [0, 0.04, 0.01], r: [Math.PI / 2, 0, 0] }));
  const head = new THREE.Group(); head.position.y = 0.3; chest.add(head);
  head.add(mesh(new THREE.SphereGeometry(0.2, 40, 30), skinM, { s: [1, 1.06, 0.98] }));
  for (const s of [-1, 1]) head.add(mesh(new THREE.SphereGeometry(0.045, 12, 10), skinM, { p: [s * 0.195, -0.01, -0.01], s: [0.5, 1, 0.8] })); // ears
  const eyeM = M.plastic(0x0b0d14, { roughness: 0.08, clearcoat: 1 }), browM = M.plastic(o.hair ?? 0x17120f, { roughness: 0.6 });
  for (const s of [-1, 1]) {
    head.add(mesh(new THREE.SphereGeometry(0.022, 14, 12), eyeM, { p: [s * 0.068, 0.02, 0.185], s: [1, 1.3, 0.6], cast: false }));
    head.add(mesh(new THREE.CapsuleGeometry(0.008, 0.04, 4, 8), browM, { p: [s * 0.07, 0.075, 0.18], r: [0, 0, Math.PI / 2 + s * 0.12], cast: false }));
    head.add(mesh(new THREE.SphereGeometry(0.03, 12, 10), M.skin(0xd9776b, { transparent: true, opacity: 0.35 }), { p: [s * 0.11, -0.04, 0.16], s: [1, 0.6, 0.4], cast: false }));
  }
  head.add(mesh(new THREE.SphereGeometry(0.022, 12, 10), skinM, { p: [0, -0.015, 0.2], s: [0.9, 0.8, 0.8], cast: false }));
  const smile = mesh(new THREE.TorusGeometry(0.035, 0.007, 6, 16, Math.PI), M.plastic(0x5a2a22, { roughness: 0.6 }), { p: [0, -0.06, 0.188], r: [0, 0, Math.PI], cast: false }); head.add(smile);
  // hair
  const hs = o.hairStyle ?? 'short';
  head.add(mesh(new THREE.SphereGeometry(0.212, 40, 24, 0, TAU, 0, Math.PI * 0.5), hairM, { p: [0, 0.02, -0.025], r: [-0.5, 0, 0], s: [1.04, 1.08, 1.08] }));
  head.add(mesh(new THREE.SphereGeometry(0.2, 32, 20), hairM, { p: [0, 0.03, -0.06], s: [1.04, 1.02, 0.9] }));
  if (hs === 'short') head.add(mesh(new THREE.CapsuleGeometry(0.05, 0.2, 6, 12), hairM, { p: [0.03, 0.16, 0.12], r: [0, 0, Math.PI / 2 + 0.25], s: [1, 1, 0.7] }));
  if (hs === 'bun') head.add(mesh(new THREE.SphereGeometry(0.095, 20, 16), hairM, { p: [0, 0.12, -0.2] }));
  if (hs === 'long') head.add(mesh(new THREE.CapsuleGeometry(0.17, 0.28, 8, 20), hairM, { p: [0, -0.18, -0.09], s: [1.08, 1, 0.5] }));
  if (hs === 'braid') { head.add(mesh(new THREE.CapsuleGeometry(0.05, 0.36, 6, 12), hairM, { p: [0, -0.24, -0.17], r: [0.18, 0, 0] })); head.add(mesh(new THREE.SphereGeometry(0.03, 10, 8), M.fabric(0xf0a30a), { p: [0, -0.44, -0.13] })); }
  if (o.glasses) { const gm = M.metal(0x2a2f3d, 0.3); for (const s of [-1, 1]) head.add(mesh(new THREE.TorusGeometry(0.042, 0.006, 6, 20), gm, { p: [s * 0.068, 0.02, 0.19], cast: false })); }
  if (o.bindi) head.add(mesh(new THREE.SphereGeometry(0.011, 10, 8), M.plastic(0xb0243f), { p: [0, 0.07, 0.195], cast: false }));
  // arms: shoulder → elbow → hand, with joints so nothing gaps
  const arm = s => {
    const sh = new THREE.Group(); sh.position.set(s * 0.25, 0.02, 0); chest.add(sh);
    sh.add(mesh(new THREE.SphereGeometry(0.078, 16, 12), topM));
    const up = new THREE.Group(); up.add(mesh(new THREE.CapsuleGeometry(0.07, 0.16, 6, 14), topM, { p: [0, -0.12, 0] })); sh.add(up);
    const el = new THREE.Group(); el.position.y = -0.25; sh.add(el);
    el.add(mesh(new THREE.SphereGeometry(0.066, 14, 10), sleeveM));
    el.add(mesh(new THREE.CapsuleGeometry(0.062, 0.14, 6, 14), sleeveM, { p: [0, -0.11, 0] }));
    const hand = mesh(new THREE.SphereGeometry(0.068, 16, 12), skinM, { p: [0, -0.25, 0], s: [0.85, 1.05, 0.8] }); el.add(hand);
    return { sh, el, hand };
  };
  const L = arm(1), R = arm(-1);
  const leg = s => {
    const hp = new THREE.Group(); hp.position.set(s * 0.1, -0.02, 0); hips.add(hp);
    hp.add(mesh(new THREE.CapsuleGeometry(0.088, 0.2, 6, 14), botM, { p: [0, -0.15, 0] }));
    const kn = new THREE.Group(); kn.position.y = -0.33; hp.add(kn);
    kn.add(mesh(new THREE.SphereGeometry(0.079, 14, 10), botM));
    kn.add(mesh(new THREE.CapsuleGeometry(0.076, 0.2, 6, 14), botM, { p: [0, -0.15, 0] }));
    kn.add(mesh(rbox(0.14, 0.09, 0.26, 0.045), M.plastic(o.shoe ?? 0x15171f, { roughness: 0.4 }), { p: [0, -0.36, 0.05] }));
    return { hp, kn };
  };
  const LL = leg(1), RL = leg(-1);
  const P = { root, hips, chest, head, L, R, LL, RL, smile, mats: { skinM, topM, botM, hairM } };
  if (o.headset) {
    const hm = M.plastic(0x1a1d27, { roughness: 0.35 });
    head.add(mesh(new THREE.TorusGeometry(0.222, 0.016, 8, 40, Math.PI), hm, { p: [0, 0.02, -0.01] }));
    for (const s of [-1, 1]) head.add(mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.045, 20), hm, { p: [s * 0.215, -0.01, -0.01], r: [0, 0, Math.PI / 2] }));
    head.add(mesh(new THREE.CapsuleGeometry(0.01, 0.17, 4, 8), hm, { p: [-0.17, -0.1, 0.1], r: [Math.PI / 2.3, 0.75, 0] }));
    head.add(mesh(new THREE.SphereGeometry(0.022, 10, 8), M.emit(0x7a89ff, 1.4), { p: [-0.1, -0.14, 0.17] }));
  }
  if (o.phone) { const ph = phone3d(null, { size: 0.17 }); ph.position.set(0, -0.27, 0.04); R.el.add(ph); P.phone = ph; }
  return P;
}
// Pose: values in radians. sit = 0..1 blends standing → seated.
export function pose(P, o = {}) {
  const s = o.sit ?? 0;
  P.hips.position.y = 0.78 - s * 0.3; P.hips.rotation.x = o.lean ?? 0;
  for (const [Lg, k] of [[P.LL, 1], [P.RL, -1]]) { Lg.hp.rotation.x = -s * 1.45 + (o.step ?? 0) * k; Lg.kn.rotation.x = s * 1.45 - Math.max(0, (o.step ?? 0) * k) * 0.6; }
  const A = (a, v = [0, 0, 0, 0]) => { a.sh.rotation.set(v[0], v[3] ?? 0, v[1]); a.el.rotation.set(v[2], 0, 0); };
  A(P.L, o.armL ?? [0.08, 0.12, -0.15]); A(P.R, o.armR ?? [0.08, -0.12, -0.15]);
  P.head.rotation.set(o.nod ?? 0, o.turn ?? 0, o.tilt ?? 0); P.chest.rotation.set(o.bend ?? 0, o.twist ?? 0, 0);
}
export const POSE = {
  idle: { armL: [0.05, 0.1, -0.1], armR: [0.05, -0.1, -0.1] },
  phoneEar: { armR: [-0.35, -0.55, -2.35, 0.5], armL: [0.05, 0.1, -0.2], tilt: 0.12 },
  typing: { sit: 1, armL: [-0.95, 0.12, -0.75], armR: [-0.95, -0.12, -0.75], nod: 0.12 },
  headsetTalk: { sit: 1, armL: [-0.95, 0.12, -0.75], armR: [-0.6, -0.5, -2.0, 0.4], nod: 0.05 },
  wave: { armR: [0, -2.4, -0.4], armL: [0.05, 0.1, -0.1] },
  present: { armR: [-0.9, -0.5, -0.5], armL: [0.05, 0.1, -0.15], turn: -0.2 },
  arms: { armL: [-0.5, 0.45, -1.9, -0.6], armR: [-0.5, -0.45, -1.9, 0.6] },
};

// ---------------------------------------------------------------- devices
export function phone3d(tex, o = {}) {
  const k = o.size ?? 1, g = new THREE.Group();
  g.add(mesh(rbox(0.75 * k, 1.56 * k, 0.085 * k, 0.11 * k, 5), M.metal(o.body ?? 0x2a2f3d, 0.35)));
  const sm = tex ? M.screen(tex) : M.emit(o.glow ?? 0x7a89ff, 1.4);
  const sc = mesh(new THREE.PlaneGeometry(0.69 * k, 1.5 * k), sm, { p: [0, 0, 0.0435 * k], cast: false }); g.add(sc);
  g.userData.screen = sc; return g;
}
export function laptop3d(tex, o = {}) {
  const g = new THREE.Group(), al = M.metal(0x9aa0ad, 0.32);
  g.add(mesh(rbox(3.3, 0.11, 2.25, 0.05), al, { p: [0, 0.055, 0] }));
  g.add(mesh(new THREE.PlaneGeometry(1.1, 0.7), M.matte(0x7d838f), { p: [0, 0.111, 0.6], r: [-Math.PI / 2, 0, 0], cast: false }));
  g.add(mesh(new THREE.PlaneGeometry(2.9, 1.05), M.matte(0x1a1d24), { p: [0, 0.111, -0.4], r: [-Math.PI / 2, 0, 0], cast: false }));
  const lid = new THREE.Group(); lid.position.set(0, 0.11, -1.1); g.add(lid);
  lid.add(mesh(rbox(3.3, 2.1, 0.07, 0.05), al, { p: [0, 1.05, -0.035] }));
  lid.add(mesh(new THREE.PlaneGeometry(3.24, 2.04), M.matte(0x07080c, { roughness: 0.2 }), { p: [0, 1.05, 0.001], cast: false }));
  const sc = mesh(new THREE.PlaneGeometry(3.1, 3.1 * 9 / 16), tex ? M.screen(tex) : M.emit(0x222a44), { p: [0, 1.06, 0.004], cast: false }); lid.add(sc);
  lid.rotation.x = -(o.open ?? 0.22);
  g.userData = { lid, screen: sc }; return g;
}
export function monitor3d(tex, o = {}) {
  const g = new THREE.Group(), dark = M.plastic(0x1a1e29, { roughness: 0.4 });
  g.add(mesh(rbox(0.5, 0.03, 0.32, 0.015), dark, { p: [0, 0.015, 0] }));
  g.add(mesh(rbox(0.07, 0.42, 0.05, 0.02), dark, { p: [0, 0.22, -0.06] }));
  const w = o.w ?? 1.25, h = w * 9 / 16;
  g.add(mesh(rbox(w + 0.04, h + 0.04, 0.04, 0.015), dark, { p: [0, 0.3 + h / 2, -0.03] }));
  const sc = mesh(new THREE.PlaneGeometry(w, h), tex ? M.screen(tex) : M.emit(0x161b2e, 1), { p: [0, 0.3 + h / 2, -0.008], cast: false }); g.add(sc);
  g.userData = { screen: sc, h }; return g;
}
export function deskPhone(o = {}) {
  const g = new THREE.Group(), dk = M.plastic(0x1e2230, { roughness: 0.35 });
  g.add(mesh(rbox(0.42, 0.08, 0.3, 0.03), dk, { p: [0, 0.04, 0], r: [-0.12, 0, 0] }));
  const hs = new THREE.Group(); hs.position.set(-0.12, 0.11, 0); g.add(hs);
  hs.add(mesh(new THREE.CapsuleGeometry(0.035, 0.26, 6, 12), dk, { r: [Math.PI / 2, 0, 0] }));
  for (const z of [-0.15, 0.15]) hs.add(mesh(new THREE.SphereGeometry(0.05, 14, 10), dk, { p: [0, -0.01, z], s: [1, 0.7, 1] }));
  for (let i = 0; i < 9; i++) g.add(mesh(rbox(0.035, 0.012, 0.03, 0.006), M.plastic(0x8a91a6), { p: [0.04 + (i % 3) * 0.05, 0.09 - Math.floor(i / 3) * 0.006, -0.05 + Math.floor(i / 3) * 0.05], r: [-0.12, 0, 0], cast: false }));
  const led = mesh(new THREE.SphereGeometry(0.018, 12, 10), M.emit(0xf0a30a, 3), { p: [0.15, 0.1, -0.11] }); g.add(led);
  g.userData = { hs, led }; return g;
}

// ---------------------------------------------------------------- furniture & sets
export function desk(o = {}) {
  const g = new THREE.Group(), top = M.plastic(o.top ?? 0xd9d4ca, { roughness: 0.5, clearcoat: 0.3 }), leg = M.metal(0x2a2f3d, 0.4);
  g.add(mesh(rbox(1.8, 0.05, 0.85, 0.02), top, { p: [0, 0.75, 0] }));
  for (const x of [-0.82, 0.82]) g.add(mesh(rbox(0.05, 0.73, 0.7, 0.015), leg, { p: [x, 0.365, 0] }));
  return g;
}
export function chair(o = {}) {
  const g = new THREE.Group(), seat = M.fabric(o.col ?? 0x262c45), base = M.metal(0x2a2f3d, 0.35);
  g.add(mesh(rbox(0.5, 0.08, 0.48, 0.035), seat, { p: [0, 0.48, 0] }));
  g.add(mesh(rbox(0.48, 0.55, 0.07, 0.035), seat, { p: [0, 0.82, -0.22], r: [-0.08, 0, 0] }));
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.38, 10), base, { p: [0, 0.26, 0] }));
  for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; g.add(mesh(rbox(0.3, 0.03, 0.05, 0.012), base, { p: [Math.cos(a) * 0.14, 0.05, Math.sin(a) * 0.14], r: [0, -a, 0] })); }
  return g;
}
// City at night through windows: a canvas texture of blurred lights.
export function cityTex(seed = 3, warm = 0.5) {
  const c = Object.assign(document.createElement('canvas'), { width: 1024, height: 512 }), x = c.getContext('2d');
  const gr = x.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, '#0a1030'); gr.addColorStop(0.7, '#151b45'); gr.addColorStop(1, '#2a2350'); x.fillStyle = gr; x.fillRect(0, 0, 1024, 512);
  let s = seed; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 26; i++) { const w = 30 + r() * 80, h = 120 + r() * 300, bx = r() * 1024; x.fillStyle = `rgba(14,18,40,${0.8 + r() * 0.2})`; x.fillRect(bx, 512 - h, w, h);
    for (let k = 0; k < h / 14; k++) for (let j = 0; j < w / 12; j++) if (r() < 0.35) { x.fillStyle = r() < warm ? 'rgba(255,196,120,0.85)' : 'rgba(150,170,255,0.75)'; x.fillRect(bx + 3 + j * 12, 512 - h + 6 + k * 14, 6, 7); } }
  x.filter = 'blur(2px)'; x.drawImage(c, 0, 0); return texOf(c);
}
export function officeSet(o = {}) {
  const g = new THREE.Group(), n = o.rows ?? 3, wallM = M.matte(o.wall ?? 0x161b2c, { roughness: 0.9 });
  const back = mesh(new THREE.PlaneGeometry(26, 7), wallM, { p: [0, 3.5, -4.2], cast: false }); g.add(back);
  const city = cityTex(o.seed ?? 5); city.wrapS = THREE.RepeatWrapping;
  for (let i = -3; i <= 3; i++) { const w = mesh(new THREE.PlaneGeometry(3.2, 2.4), new THREE.MeshBasicMaterial({ map: city, color: new THREE.Color(0.55, 0.55, 0.6), toneMapped: false }), { p: [i * 3.6, 2.6, -4.18], cast: false });
    w.material = w.material.clone(); w.material.map = city.clone(); w.material.map.offset.x = (i + 3) * 0.13; w.material.map.repeat.x = 0.35; w.material.map.needsUpdate = true; g.add(w);
    g.add(mesh(rbox(0.14, 2.6, 0.12, 0.02), M.matte(0x0d1120), { p: [i * 3.6 + 1.67, 2.6, -4.1] })); }
  const desks = [];
  for (let r = 0; r < n; r++) for (let c = -1; c <= 1; c++) {
    const dg = new THREE.Group(); dg.position.set(c * 2.6, 0, -2.2 + r * 2.1); dg.add(desk()); const mon = monitor3d(null); mon.position.set(0, 0.775, -0.18); dg.add(mon);
    const ch = chair(); ch.position.set(0.1, 0, 0.75); ch.rotation.y = Math.PI + (c * 0.15); dg.add(ch); g.add(dg); desks.push({ g: dg, mon, ch });
  }
  for (let i = -1; i <= 1; i++) g.add(mesh(rbox(3.6, 0.05, 0.25, 0.02), M.emit(0xc9d2ff, o.ceil ?? 0.6), { p: [i * 2.6, 3.9, 0], cast: false }));
  g.userData = { desks }; return g;
}
// Ishita's jewellery shop: warm counter, a glass case with gold.
export function shopSet() {
  const g = new THREE.Group(), wood = M.plastic(0x6b3f24, { roughness: 0.45, clearcoat: 0.5 }), cream = M.matte(0xe9dcc4), gold = M.metal(0xffc35a, 0.2);
  g.add(mesh(new THREE.PlaneGeometry(14, 6), M.matte(0x3a2418, { roughness: 0.95 }), { p: [0, 3, -2.6], cast: false }));
  for (const x of [-3.6, 0, 3.6]) { // arched niches with lit shelves
    g.add(mesh(rbox(2.2, 2.6, 0.3, 0.12), M.matte(0x22140d), { p: [x, 2.3, -2.5] }));
    for (const y of [1.6, 2.4]) { g.add(mesh(rbox(1.9, 0.05, 0.3, 0.02), cream, { p: [x, y, -2.32] })); g.add(mesh(new THREE.PlaneGeometry(1.8, 0.04), M.emit(0xffc070, 2.2), { p: [x, y + 0.6, -2.33], cast: false }));
      for (let k = 0; k < 4; k++) g.add(mesh(new THREE.TorusGeometry(0.07, 0.022, 10, 24), gold, { p: [x - 0.6 + k * 0.4, y + 0.11, -2.3], r: [0.1, 0, 0] })); }
  }
  const counter = new THREE.Group(); g.add(counter);
  counter.add(mesh(rbox(4.2, 1.0, 1.0, 0.05), wood, { p: [0, 0.5, 0] }));
  counter.add(mesh(rbox(4.2, 0.5, 0.95, 0.03), M.glass(0xfff3df, { opacity: 0.16 }), { p: [0, 1.27, 0], cast: false }));
  counter.add(mesh(rbox(4.0, 0.03, 0.9, 0.01), M.fabric(0x5a1020), { p: [0, 1.03, 0] }));
  for (let k = 0; k < 7; k++) counter.add(mesh(new THREE.TorusGeometry(0.11, 0.03, 12, 32), gold, { p: [-1.5 + k * 0.5, 1.1, 0], r: [Math.PI / 2 - 0.6, 0, 0] }));
  for (let k = 0; k < 3; k++) counter.add(mesh(new THREE.TorusGeometry(0.2, 0.018, 10, 40), gold, { p: [-1.2 + k * 1.2, 1.12, 0.22], r: [Math.PI / 2 - 0.4, 0, 0] }));
  const lamp = new THREE.PointLight(0xffb560, 6, 8, 1.6); lamp.position.set(0, 2.6, 0.5); g.add(lamp);
  return g;
}

// ---------------------------------------------------------------- India (outline from the app's own branch map), towers, ribbons, glows
export function indiaShape(scale = 0.18) {
  const pts = INDIA.india.map(([lon, lat]) => new THREE.Vector2((lon - 82) * scale, (lat - 22) * scale));
  return new THREE.Shape(pts);
}
export const geo2 = (lon, lat, scale = 0.18) => [(lon - 82) * scale, -(lat - 22) * scale]; // → (x, z) on the floor
export function indiaMap(o = {}) {
  const g = new THREE.Group(), sc = o.scale ?? 0.18, d = o.depth ?? 0.25;
  const geo = new THREE.ExtrudeGeometry(indiaShape(sc), { depth: d, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 3 });
  const m = mesh(geo, o.mat ?? M.plastic(0x1a2252, { roughness: 0.3, clearcoat: 1, envMapIntensity: 0.6 }), { r: [-Math.PI / 2, 0, 0] }); g.add(m);
  const edge = INDIA.india.map(([lon, lat]) => { const [x, z] = geo2(lon, lat, sc); return new THREE.Vector3(x, d + 0.05, z); }); edge.push(edge[0].clone());
  const tm = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge, false, 'catmullrom', 0.1), 600, 0.018, 6, false), M.emit(0x7a89ff, o.edge ?? 1.6)); g.add(tm);
  g.userData = { top: d + 0.05, sc, edge: tm };
  return g;
}
export function cityPos(name, sc = 0.18) { const c = INDIA.city[name]; return geo2(c[0], c[1], sc); }
export function windowTex(seed = 1, warm = 0.6, lit = 0.55) {
  const c = Object.assign(document.createElement('canvas'), { width: 128, height: 256 }), x = c.getContext('2d');
  x.fillStyle = '#0d1226'; x.fillRect(0, 0, 128, 256); let s = seed * 9973; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let j = 0; j < 22; j++) for (let i = 0; i < 6; i++) { const on = r() < lit; x.fillStyle = on ? (r() < warm ? '#ffcf8a' : '#a9b6ff') : '#151b36'; x.fillRect(6 + i * 20, 6 + j * 11.4, 13, 7); }
  return texOf(c);
}
export function tower(o = {}) {
  const g = new THREE.Group(), h = o.h ?? 3, w = o.w ?? 1.2;
  const t = windowTex(o.seed ?? 1, o.warm ?? 0.6, o.lit ?? 0.55); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, h / 3);
  const mat = new THREE.MeshPhysicalMaterial({ color: 0x9aa4c8, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: o.glow ?? 1.2, map: t, roughness: 0.25, clearcoat: 1, envMapIntensity: 0.6 });
  g.add(mesh(rbox(w, h, w, 0.06), mat, { p: [0, h / 2, 0] }));
  g.add(mesh(rbox(w * 1.5, 0.12, w * 1.5, 0.04), M.plastic(0x1f2747), { p: [0, 0.06, 0] }));
  g.userData = { mat }; return g;
}
export function ribbon(pts, o = {}) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => (p instanceof THREE.Vector3 ? p : new THREE.Vector3(...p))));
  const seg = o.seg ?? 300, m = new THREE.Mesh(new THREE.TubeGeometry(curve, seg, o.r ?? 0.03, 8, false), M.emit(o.col ?? 0xf0a30a, o.k ?? 3));
  m.userData = { curve, total: seg * 8 * 6 };
  const head = new THREE.Mesh(new THREE.SphereGeometry((o.r ?? 0.03) * 2.6, 16, 12), M.emit(o.headCol ?? 0xffd98a, o.headK ?? 3)); m.add(head); m.userData.head = head;
  return m;
}
export function ribbonAt(m, p, tail = 1) { // reveal 0..1, with an optional travelling tail length (fraction)
  p = Math.min(1, Math.max(0, p)); const tot = m.userData.total, a = Math.max(0, p - tail);
  m.geometry.setDrawRange(Math.floor(a * tot / 3) * 3, Math.max(0, Math.floor((p - a) * tot / 3) * 3));
  const h = m.userData.curve.getPointAt(Math.min(0.999, p)); m.userData.head.position.copy(h); m.userData.head.visible = p > 0.001 && p < 0.975; m.visible = p > 0;
}
export const arc3 = (a, b, h = 1.5, n = 24) => { const A = V3(...a), B = V3(...b), out = []; for (let i = 0; i <= n; i++) { const t = i / n, p = A.clone().lerp(B, t); p.y += Math.sin(Math.PI * t) * h; out.push(p); } return out; };
let _glowTex = null;
export function glowTex() {
  if (_glowTex) return _glowTex; const c = Object.assign(document.createElement('canvas'), { width: 128, height: 128 }), x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return (_glowTex = texOf(c));
}
export function glow(size, c = 0x7a89ff, k = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: col(c).clone().multiplyScalar(k), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
  s.scale.setScalar(size); return s;
}
export function particles(n, spread, o = {}) {
  const pos = new Float32Array(n * 3), seed = new Float32Array(n * 3); let s = o.seed ?? 11; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { seed[i * 3 + k] = r(); pos[i * 3 + k] = (r() - 0.5) * spread[k]; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ size: o.size ?? 0.06, map: glowTex(), color: col(o.col ?? 0x9aa6ff).clone().multiplyScalar(o.k ?? 2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, sizeAttenuation: true }));
  p.userData = { seed, base: pos.slice(), n }; return p;
}
// ARIA: a glass sphere with a light core, orbit rings and a ring of waveform bars.
export function aria3d(o = {}) {
  const g = new THREE.Group();
  const shell = mesh(new THREE.SphereGeometry(1, 64, 48), new THREE.MeshPhysicalMaterial({ color: 0x8d9bff, roughness: 0.35, metalness: 0, transparent: true, opacity: 0.22, iridescence: 0.8, iridescenceIOR: 1.3, envMapIntensity: 0.25, specularIntensity: 0.2, depthWrite: false }), { cast: false }); g.add(shell);
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 4), M.emit(0x6f7dff, 1.05)); g.add(core);
  g.add(glow(3.2, 0x4a5cff, 0.45));
  const rings = [];
  for (let i = 0; i < 3; i++) { const r = mesh(new THREE.TorusGeometry(1.35 + i * 0.22, 0.012, 8, 160), M.emit(i === 1 ? 0xf0a30a : 0x7a89ff, i === 1 ? 1.4 : 1.0), { cast: false }); r.rotation.set(Math.PI / 2 + (i - 1) * 0.5, i * 0.7, 0); g.add(r); rings.push(r); }
  const bars = []; const N = 72;
  for (let i = 0; i < N; i++) { const a = i / N * TAU, b = new THREE.Mesh(new THREE.BoxGeometry(0.035, 1, 0.035), M.emit(0xaab4ff, 0.9)); b.position.set(Math.cos(a) * 1.18, Math.sin(a) * 1.18, 0); b.rotation.z = a - Math.PI / 2; g.add(b); bars.push(b); }
  g.userData = { shell, core, rings, bars };
  return g;
}
export function ariaTick(A, t, talk = 0.5) {
  const { core, rings, bars } = A.userData;
  core.scale.setScalar(1 + 0.08 * Math.sin(t * 5) * talk); core.rotation.set(t * 0.3, t * 0.5, 0);
  rings.forEach((r, i) => { r.rotation.z = t * (0.3 + i * 0.15) * (i % 2 ? -1 : 1); });
  bars.forEach((b, i) => { const v = 0.06 + talk * 0.34 * Math.abs(Math.sin(t * 7 + i * 0.61) * Math.sin(t * 3.1 + i * 0.23)); b.scale.y = v; const a = i / bars.length * TAU, r = 1.18 + v / 2; b.position.set(Math.cos(a) * r, Math.sin(a) * r, 0); });
}
// Card in 3D space showing a canvas/image (glass panel with a texture).
export function panel(tex, w, h, o = {}) {
  const g = new THREE.Group();
  g.add(mesh(rbox(w + 0.08, h + 0.08, 0.05, 0.04), M.plastic(o.frame ?? 0x141a30, { roughness: 0.3 }), { p: [0, 0, -0.03] }));
  const sc = mesh(new THREE.PlaneGeometry(w, h), tex ? M.screen(tex) : M.emit(0x222a44), { cast: false }); g.add(sc);
  g.userData = { screen: sc }; return g;
}
export function labelTex(lines, o = {}) { // crisp text texture for 3D labels
  const W = o.w ?? 1024, H = o.h ?? 256, c = Object.assign(document.createElement('canvas'), { width: W, height: H }), x = c.getContext('2d');
  if (o.bg) { x.fillStyle = o.bg; x.beginPath(); x.roundRect(0, 0, W, H, o.r ?? 40); x.fill(); }
  lines.forEach(([s, sz, colr, wt, fam], i) => { x.font = `${wt ?? 700} ${sz}px ${fam ?? 'Schibsted'}`; x.fillStyle = colr ?? '#fff'; x.textAlign = o.al ?? 'center'; x.textBaseline = 'middle';
    x.fillText(s, o.al === 'left' ? (o.pad ?? 40) : W / 2, (o.ys ? o.ys[i] : H / 2)); });
  return texOf(c);
}
