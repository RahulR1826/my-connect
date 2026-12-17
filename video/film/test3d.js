// Asset test reel for kit3d: one asset per second.
import * as THREE from 'three';
import { loadFonts } from './lib.js';
import * as K from './kit3d.js';
export const DURATION = 10;
const S = []; const shot = (id, a, b, draw) => S.push({ id, a, b, draw });
const IM = {};
function bg(E, c1 = '#141c3c', c2 = '#070b18') { const g = E.bg.createRadialGradient(960, 440, 50, 960, 540, 1300); g.addColorStop(0, c1); g.addColorStop(1, c2); E.bg.fillStyle = g; E.bg.fillRect(0, 0, 1920, 1080); }
export async function init(E) {
  await K.kitInit(E);
  for (const k of ['dash_priya', 'signin', 'call_incoming']) { const im = new Image(); im.src = `/media/app/${k}.png`; await im.decode(); IM[k] = im; }
  // 0 characters
  { const st = K.stage({ floorCol: 0x10152a, shadowBox: 4 });
    const ppl = [
      K.person({ top: 0xd99a1e, bottom: 0x6a1630, hairStyle: 'bun', skin: 'b', dress: true, sash: 0xb0243f, bindi: true }),
      K.person({ top: 0x3949d6, bottom: 0x1d2438, hairStyle: 'braid', skin: 'c', headset: true }),
      K.person({ top: 0xeeeef2, bottom: 0x232838, hairStyle: 'short', skin: 'a', glasses: true }),
      K.person({ top: 0x0d8a5e, bottom: 0x1d2438, hairStyle: 'long', skin: 'd' }),
    ];
    ppl.forEach((P, i) => { P.root.position.set(-2.1 + i * 1.4, 0, 0); P.root.rotation.y = 0.25 - i * 0.12; K.pose(P, [K.POSE.phoneEar, K.POSE.wave, K.POSE.present, K.POSE.arms][i]); st.s.add(P.root); });
    K.aim(st.cam, [0, 1.3, 5.6], [0, 0.85, 0]); S.push({ id: 'ppl', a: 0, b: 1, draw: (E, f, P) => { bg(E); E.scene3d = st.s; E.camera = st.cam; } }); }
  // 1 logo
  { const st = K.stage({ floor: false }); const L = K.logo3d({ size: 2 }); st.s.add(L); K.aim(st.cam, [0, 0, 7], [0, 0, 0]);
    S.push({ id: 'logo', a: 1, b: 2, draw: (E, f, P) => { bg(E, '#1a2256'); L.rotation.set(-0.15, 0.45, 0); E.scene3d = st.s; E.camera = st.cam; } }); }
  // 2 3D type
  { const st = K.stage({ floorCol: 0x0c1122 }); const T = K.text3d('Missed. Again.', { size: 0.9, depth: 0.3, face: K.M.plastic(0xffffff), side: K.M.plastic(0x3949d6) }); T.position.set(0, 0.0, 0); T.rotation.y = -0.2; st.s.add(T);
    K.aim(st.cam, [0, 1.6, 9], [0, 0.4, 0]); S.push({ id: 'type', a: 2, b: 3, draw: (E, f, P) => { bg(E); E.scene3d = st.s; E.camera = st.cam; } }); }
  // 3 office
  { const st = K.stage({ floorCol: 0x1a1f2e, fog: [0x070b18, 10, 22], key: 0.6, keyCol: 0x9aa6ff, shadowBox: 9 }); const O = K.officeSet(); st.s.add(O);
    const ph = K.deskPhone(); ph.position.set(0.5, 0.775, -2.0); st.s.add(ph); const lamp = new THREE.PointLight(0xf0a30a, 4, 4, 2); lamp.position.set(0.5, 1.2, -1.9); st.s.add(lamp);
    K.aim(st.cam, [2.5, 2.1, 3.6], [0.2, 0.9, -1.8]); S.push({ id: 'office', a: 3, b: 4, draw: (E, f, P) => { bg(E, '#0e1328'); E.scene3d = st.s; E.camera = st.cam; } }); }
  // 4 shop + Ishita
  { const st = K.stage({ floorCol: 0x2a1a12, key: 1.2, keyCol: 0xffd2a0, rimCol: 0xffa860, shadowBox: 5 }); st.s.add(K.shopSet());
    const I = K.person({ top: 0xd99a1e, bottom: 0x6a1630, hairStyle: 'bun', skin: 'b', dress: true, sash: 0xb0243f, bindi: true, phone: true }); I.root.position.set(0.4, 0, -1.2); K.pose(I, K.POSE.phoneEar); st.s.add(I.root);
    K.aim(st.cam, [1.6, 1.8, 4.2], [0, 1.3, -0.8]); S.push({ id: 'shop', a: 4, b: 5, draw: (E, f, P) => { bg(E, '#2a1a10', '#0d0806'); E.scene3d = st.s; E.camera = st.cam; } }); }
  // 5 India + towers
  { const st = K.stage({ floorCol: 0x080c1a, key: 1.4, shadowBox: 8 }); const map = K.indiaMap(); st.s.add(map);
    [['chennai', 0], ['bengaluru', 1], ['coimbatore', 2]].forEach(([c, i]) => { const [x, z] = K.cityPos(c); const T = K.tower({ h: 0.9 + i * 0.15, w: 0.3, seed: i + 2 }); T.position.set(x, map.userData.top, z); st.s.add(T); });
    const [cx, cz] = K.cityPos('chennai'); const r = K.ribbon(K.arc3([cx, 0.4, cz], [cx - 3, 0.4, cz - 3], 2)); K.ribbonAt(r, 0.7, 0.4); st.s.add(r);
    K.aim(st.cam, [0, 7, 6], [0.5, 0, 1]); S.push({ id: 'india', a: 5, b: 6, draw: (E, f, P) => { bg(E); E.scene3d = st.s; E.camera = st.cam; P.blueW = 0.4; } }); }
  // 6 ARIA
  { const st = K.stage({ floor: false }); const A = K.aria3d(); st.s.add(A); K.aim(st.cam, [0, 0, 8], [0, 0, 0]);
    S.push({ id: 'aria', a: 6, b: 7, draw: (E, f, P) => { bg(E, '#141a40'); K.ariaTick(A, f.t, 0.8); E.scene3d = st.s; E.camera = st.cam; P.blueW = 0.4; } }); }
  // 7 devices
  { const st = K.stage({ floorCol: 0x0c1122, shadowBox: 5 }); const lp = K.laptop3d(K.texOf(IM.signin)); lp.position.set(-0.6, 0, 0); lp.rotation.y = 0.3; st.s.add(lp);
    const ph = K.phone3d(K.texOf(IM.call_incoming, { crop: [1700, 500, 700, 1350 - 500] })); ph.position.set(2.0, 1.0, 0.6); ph.rotation.set(0, -0.4, 0.05); st.s.add(ph);
    K.aim(st.cam, [0.5, 2.6, 6.5], [0.3, 1.0, 0]); S.push({ id: 'dev', a: 7, b: 8, draw: (E, f, P) => { bg(E); E.scene3d = st.s; E.camera = st.cam; } }); }
}
export const film = { shots: S, at(t) { return S.find(s => t >= s.a && t < s.b) || S[S.length - 1]; }, active(t) { return { a: this.at(t) }; } };
