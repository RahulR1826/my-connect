// GPU film engine v2.
// Per shot: bg canvas → 3D background layer (layer 1, focus-blurred) → 3D main layer (layer 0) → fg canvas.
// 2D layers can be filmed as cards in 3D (post.cam). Two shots render during a transition and are blended.
// Motion-blur accumulation, then one post pass: glow, grade, zoom/whip blur, lens flare, light leak, fringe, vignette, grain.
import * as THREE from 'three';
import { W, H, FPS, clamp, lerp } from './lib.js';

const FSQ = new THREE.PlaneGeometry(2, 2);
const VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
function pass(fs, uniforms, extra = {}) {
  const m = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, ...extra });
  const s = new THREE.Scene(); s.add(new THREE.Mesh(FSQ, m));
  return { m, s, u: uniforms };
}
const rtOpts = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
const TX = { fade: 0, zoom: 1, whip: 2, flash: 3, luma: 4, cut: 5, whipv: 6, streak: 7, glitch: 8 };
export const POST0 = () => ({ pz: 0, po: [0, 0], shoulder: 0.6, bloom: 1, exposure: 1, duo: 0, ca: 0, vig: 0.55, grain: 0.035, zoomBlur: 0, whip: 0, fade: 0, contrast: 1.04, sat: 1,
  flash: [0, 0, 0], zc: [0.5, 0.5], blueW: 0, whiteW: 0, flare: [0.5, 0.5, 0], leak: 0, leakSeed: 0, bgBlur: 0, blur3d: 0, cam: null });

export class Engine {
  constructor(canvas) {
    this.r = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    this.r.setPixelRatio(1); this.r.setSize(W, H, false);
    this.r.autoClear = false;
    this.cam2 = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.bgCanvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
    this.fgCanvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
    this.bg = this.bgCanvas.getContext('2d'); this.fg = this.fgCanvas.getContext('2d');
    this.bgTex = new THREE.CanvasTexture(this.bgCanvas); this.fgTex = new THREE.CanvasTexture(this.fgCanvas);
    for (const t of [this.bgTex, this.fgTex]) { t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.anisotropy = 8; }
    const ms = { type: THREE.HalfFloatType, samples: 4, depthBuffer: true };
    this.rt3d = new THREE.WebGLRenderTarget(W, H, ms);
    this.rt3dB = new THREE.WebGLRenderTarget(W, H, ms);
    this.rtBgCard = new THREE.WebGLRenderTarget(W, H, { ...ms, samples: 4 });
    this.rtFgCard = new THREE.WebGLRenderTarget(W, H, { ...ms, samples: 4 });
    this.rtH = [new THREE.WebGLRenderTarget(W / 2, H / 2, rtOpts), new THREE.WebGLRenderTarget(W / 2, H / 2, rtOpts)];
    this.rtH2 = [new THREE.WebGLRenderTarget(W / 2, H / 2, rtOpts), new THREE.WebGLRenderTarget(W / 2, H / 2, rtOpts)];
    this.rtA = new THREE.WebGLRenderTarget(W, H, rtOpts);
    this.rtBshot = new THREE.WebGLRenderTarget(W, H, rtOpts);
    this.rtComp = new THREE.WebGLRenderTarget(W, H, rtOpts);
    this.rtAcc = new THREE.WebGLRenderTarget(W, H, rtOpts);
    this.rtB = [2, 4, 8, 16].map(d => [new THREE.WebGLRenderTarget(W / d, H / d, rtOpts), new THREE.WebGLRenderTarget(W / d, H / d, rtOpts)]);
    this.rtOut = new THREE.WebGLRenderTarget(W, H, { type: THREE.UnsignedByteType, depthBuffer: false });
    this.pixels = new Uint8Array(W * H * 4);

    // card camera: 2D layers filmed as planes in perspective
    this.cardScene = new THREE.Scene();
    this.cardCam = new THREE.PerspectiveCamera(30, W / H, 0.1, 200);
    this.cardMat = new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false, depthTest: false, depthWrite: false });
    this.cardMesh = new THREE.Mesh(new THREE.PlaneGeometry(16, 9), this.cardMat); this.cardScene.add(this.cardMesh);

    this.pComp = pass(`uniform sampler2D bg, s3b, s3, fg; uniform float use3, use3b, fgPremul; varying vec2 vUv;
      void main(){ vec3 c = texture2D(bg, vUv).rgb;
        if (use3b > 0.5) { vec4 d = texture2D(s3b, vUv); c = c * (1.0 - clamp(d.a,0.,1.)) + d.rgb; }
        if (use3 > 0.5) { vec4 d = texture2D(s3, vUv); c = c * (1.0 - clamp(d.a,0.,1.)) + d.rgb; }
        vec4 f = texture2D(fg, vUv);
        c = fgPremul > 0.5 ? c * (1.0 - f.a) + f.rgb : c * (1.0 - f.a) + f.rgb * f.a;
        gl_FragColor = vec4(c, 1.0); }`,
      { bg: { value: null }, s3b: { value: null }, s3: { value: null }, fg: { value: null }, use3: { value: 0 }, use3b: { value: 0 }, fgPremul: { value: 0 } });
    this.pTrans = pass(`uniform sampler2D A, B; uniform float q, kind; varying vec2 vUv;
      vec3 whipS(sampler2D T, vec2 uv, float off, float amt){ vec3 s = vec3(0.0); for (int i = 0; i < 16; i++) { float k = float(i) / 15.0 - 0.5; s += texture2D(T, uv + vec2(off + k * amt, 0.0)).rgb; } return s / 16.0; }
      vec3 zoomS(sampler2D T, vec2 uv, float sc, float amt){ vec3 s = vec3(0.0); for (int i = 0; i < 12; i++) { float k = float(i) / 11.0; s += texture2D(T, 0.5 + (uv - 0.5) / (sc * (1.0 + amt * k))).rgb; } return s / 12.0; }
      void main(){
        vec2 uv = vUv; vec3 a, b, c; float m = smoothstep(0.0, 1.0, q);
        if (kind < 0.5) { c = mix(texture2D(A, uv).rgb, texture2D(B, uv).rgb, m); }
        else if (kind < 1.5) { float e = sin(3.14159 * q);
          a = zoomS(A, uv, 1.0 + 1.6 * q * q, 0.18 * e); b = zoomS(B, uv, 0.55 + 0.45 * smoothstep(0.0, 1.0, q), 0.18 * e);
          c = mix(a, b, smoothstep(0.35, 0.7, q)) + vec3(0.45, 0.55, 1.0) * pow(e, 6.0) * 0.35; }
        else if (kind < 2.5) { float e = sin(3.14159 * q); float s = smoothstep(0.0, 1.0, q);
          a = whipS(A, uv, s * 0.9, 0.35 * e); b = whipS(B, uv, (s - 1.0) * 0.9, 0.35 * e); c = mix(a, b, smoothstep(0.4, 0.6, q)); }
        else if (kind < 3.5) { float e = 1.0 - abs(2.0 * q - 1.0); c = mix(texture2D(A, uv).rgb, texture2D(B, uv).rgb, step(0.5, q)) + vec3(0.9, 0.95, 1.6) * pow(e, 3.0); }
        else if (kind < 4.5) { vec3 bb = texture2D(B, uv).rgb; float l = dot(bb, vec3(0.3, 0.5, 0.2)); float th = 1.2 - q * 1.5;
          c = mix(texture2D(A, uv).rgb, bb, smoothstep(th, th + 0.25, l + q * 0.3)); }
        else if (kind < 5.5) { c = q < 0.5 ? texture2D(A, uv).rgb : texture2D(B, uv).rgb; }
        else if (kind > 6.5 && kind < 7.5) { float d = uv.x * 1.15 + uv.y * 0.45; float edge = q * 1.9 - 0.2;
          vec3 a2 = texture2D(A, uv + vec2(0.03 * smoothstep(0.3, 0.0, abs(d - edge)), 0.0)).rgb;
          c = mix(texture2D(B, uv).rgb, a2, smoothstep(edge - 0.015, edge + 0.015, d)) + vec3(0.55, 0.65, 1.6) * exp(-abs(d - edge) * 55.0) * sin(3.14159 * q); }
        else if (kind > 7.5) { float e = sin(3.14159 * q); vec2 blk = floor(uv * vec2(6.0, 22.0)); float rn = fract(sin(dot(blk + floor(q * 14.0), vec2(12.9898, 78.233))) * 43758.5453);
          vec2 u2 = uv + vec2((rn - 0.5) * 0.18 * e, 0.0); bool useB = rn < smoothstep(0.2, 0.8, q);
          vec3 cr = useB ? vec3(texture2D(B, u2 + vec2(0.008 * e, 0.0)).r, texture2D(B, u2).g, texture2D(B, u2 - vec2(0.008 * e, 0.0)).b)
                         : vec3(texture2D(A, u2 + vec2(0.008 * e, 0.0)).r, texture2D(A, u2).g, texture2D(A, u2 - vec2(0.008 * e, 0.0)).b);
          c = cr + vec3(0.4, 0.5, 1.0) * step(0.97, rn) * e * 0.6; }
        else { float e = sin(3.14159 * q); float s = smoothstep(0.0, 1.0, q); vec3 sa = vec3(0.0), sb = vec3(0.0);
          for (int i = 0; i < 16; i++) { float k = float(i) / 15.0 - 0.5; sa += texture2D(A, uv + vec2(0.0, s * 0.9 + k * 0.35 * e)).rgb; sb += texture2D(B, uv + vec2(0.0, (s - 1.0) * 0.9 + k * 0.35 * e)).rgb; }
          c = mix(sa / 16.0, sb / 16.0, smoothstep(0.4, 0.6, q)); }
        gl_FragColor = vec4(c, 1.0); }`, { A: { value: this.rtA.texture }, B: { value: this.rtBshot.texture }, q: { value: 0 }, kind: { value: 0 } });
    this.pAcc = pass(`uniform sampler2D src; uniform float w; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(src, vUv).rgb * w, 1.0); }`,
      { src: { value: this.rtComp.texture }, w: { value: 1 } },
      { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });
    this.pExtract = pass(`uniform sampler2D src; uniform float blueW, whiteW; varying vec2 vUv;
      void main(){ vec3 c = texture2D(src, vUv).rgb;
        if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0); c = clamp(c, 0.0, 64.0);
        float warm = smoothstep(0.25, 0.6, min(c.r, c.g * 1.4) - c.b * 1.6) * c.r;
        float cool = smoothstep(0.15, 0.5, c.b - max(c.r * 1.3, c.g * 0.9)) * c.b * blueW;
        float hot = max(dot(c, vec3(0.2126,0.7152,0.0722)) - 1.02, 0.0) + whiteW * max(dot(c, vec3(0.2126,0.7152,0.0722)) - 0.8, 0.0);
        gl_FragColor = vec4(c * (warm * 0.12 + cool + hot), 1.0); }`, { src: { value: null }, blueW: { value: 0 }, whiteW: { value: 0 } });
    this.pBlur = pass(`uniform sampler2D src; uniform vec2 dir; varying vec2 vUv;
      void main(){ vec4 s = texture2D(src, vUv) * 0.2270270270;
        s += texture2D(src, vUv + dir * 1.3846153846) * 0.3162162162; s += texture2D(src, vUv - dir * 1.3846153846) * 0.3162162162;
        s += texture2D(src, vUv + dir * 3.2307692308) * 0.0702702703; s += texture2D(src, vUv - dir * 3.2307692308) * 0.0702702703;
        gl_FragColor = s; }`, { src: { value: null }, dir: { value: new THREE.Vector2() } });
    this.pFinal = pass(`uniform sampler2D acc, b1, b2, b3, b4; uniform float pz; uniform vec2 po; uniform float shoulder, bloom, exposure, duo, ca, vig, grain, seed, zoomBlur, whip, fade, contrast, sat, leak, leakSeed, time;
      uniform vec3 flash, flare; uniform vec2 zc; varying vec2 vUv;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)) + seed) * 43758.5453); }
      vec3 samp(vec2 uv){
        if (ca > 0.0) { vec2 d = (uv - 0.5) * ca; return vec3(texture2D(acc, uv + d).r, texture2D(acc, uv).g, texture2D(acc, uv - d).b); }
        return texture2D(acc, uv).rgb; }
      void main(){
        vec2 uv = 0.5 + (vUv - 0.5) / (1.0 + pz) + po; vec3 c = vec3(0.0);
        if (zoomBlur > 0.0 || whip != 0.0) {
          for (int i = 0; i < 12; i++) { float k = float(i) / 11.0;
            vec2 u = zc + (uv - zc) * (1.0 - zoomBlur * k) + vec2(whip * (k - 0.5), 0.0); c += samp(u); }
          c /= 12.0;
        } else c = samp(uv);
        vec3 bl = texture2D(b1, uv).rgb * 0.55 + texture2D(b2, uv).rgb * 0.7 + texture2D(b3, uv).rgb * 0.9 + texture2D(b4, uv).rgb * 1.1;
        if (any(isnan(bl)) || any(isinf(bl))) bl = vec3(0.0);
        if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
        c += bl * bloom;
        // anamorphic lens flare: horizontal streak + ghosts toward the centre
        if (flare.z > 0.0) {
          vec2 fp = flare.xy; vec2 d = uv - fp; d.x *= 1.7778;
          float streak = exp(-abs(d.y) * 260.0) * exp(-abs(d.x) * 2.2);
          float core = exp(-dot(d, d) * 900.0);
          vec3 fc = vec3(1.0, 0.42, 0.12) * (streak * 0.7 + core * 0.0);
          for (int k = 1; k <= 4; k++) { float fk = float(k); vec2 gp = fp + (vec2(0.5) - fp) * (fk * 0.55); vec2 g = uv - gp; g.x *= 1.7778;
            float rr = 0.012 + 0.018 * fk; fc += vec3(1.0, 0.55, 0.25) * smoothstep(rr, rr * 0.55, length(g)) * (0.05 / fk); }
          c += fc * flare.z; }
        // light leak: two soft warm blobs drifting across the frame
        if (leak > 0.0) {
          vec2 p1 = vec2(fract(0.1 + leakSeed * 0.37 + time * 0.07), 0.2 + 0.3 * sin(leakSeed * 3.1 + time * 0.3));
          vec2 p2 = vec2(1.0 - fract(0.4 + leakSeed * 0.21 + time * 0.05), 0.75 + 0.2 * cos(leakSeed + time * 0.2));
          vec2 a1 = (uv - p1) * vec2(1.0, 1.6), a2 = (uv - p2) * vec2(1.0, 1.4);
          c += (vec3(1.0, 0.45, 0.16) * exp(-dot(a1, a1) * 7.0) + vec3(1.0, 0.7, 0.42) * exp(-dot(a2, a2) * 10.0)) * leak * 0.45; }
        c *= exposure;
        float l = dot(c, vec3(0.2126,0.7152,0.0722));
        float lc = pow(max(l, 0.0), 1.35);
        vec3 dt = mix(vec3(0.002,0.002,0.0025), vec3(0.030,0.026,0.024), smoothstep(0.0, 0.12, lc));
        dt = mix(dt, vec3(0.16,0.09,0.05), smoothstep(0.12, 0.35, lc));
        dt = mix(dt, vec3(0.85,0.24,0.05), smoothstep(0.35, 0.7, lc));
        dt = mix(dt, vec3(0.95,0.88,0.78), smoothstep(0.7, 1.0, lc));
        c = mix(c, dt, duo);
        c = mix(vec3(dot(c, vec3(0.2126,0.7152,0.0722))), c, sat);
        c = max(c + flash, 0.0);
        c = c / (1.0 + max(c - 0.9, 0.0) * shoulder);
        vec3 s = pow(clamp(c, 0.0, 1.0), vec3(1.0/2.2));
        s = (s - 0.5) * contrast + 0.5;
        float v = smoothstep(1.25, 0.35, length((uv - 0.5) * vec2(1.25, 1.0)));
        s *= mix(1.0, v, vig);
        float g = hash(uv * vec2(1920.0,1080.0)) + hash(uv * vec2(1917.0,1083.0) + 3.1) - 1.0;
        s += g * grain;
        s *= (1.0 - fade);
        gl_FragColor = vec4(clamp(s, 0.0, 1.0), 1.0); }`,
      { acc: { value: this.rtAcc.texture }, b1: { value: this.rtB[0][0].texture }, b2: { value: this.rtB[1][0].texture }, b3: { value: this.rtB[2][0].texture }, b4: { value: this.rtB[3][0].texture },
        pz: { value: 0 }, po: { value: new THREE.Vector2() }, shoulder: { value: 0.6 }, bloom: { value: 1 }, exposure: { value: 1 }, duo: { value: 0 }, ca: { value: 0 }, vig: { value: 0.55 }, grain: { value: 0.035 }, seed: { value: 0 }, time: { value: 0 },
        zoomBlur: { value: 0 }, whip: { value: 0 }, fade: { value: 0 }, contrast: { value: 1 }, sat: { value: 1 }, leak: { value: 0 }, leakSeed: { value: 0 },
        flash: { value: new THREE.Vector3() }, flare: { value: new THREE.Vector3() }, zc: { value: new THREE.Vector2(0.5, 0.5) } });
    this.pBlit = pass(`uniform sampler2D src; varying vec2 vUv; void main(){ gl_FragColor = texture2D(src, vUv); }`, { src: { value: this.rtOut.texture } });
    this.media = {};
  }

  // ---- media ----
  async addVideo(name, url) {
    const v = document.createElement('video'); v.src = url; v.muted = true; v.preload = 'auto'; v.playsInline = true; v.crossOrigin = 'anonymous';
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('video ' + url)); });
    const tex = new THREE.VideoTexture(v); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    this.media[name] = { el: v, tex, type: 'video', dur: v.duration, t: -1 };
  }
  async addImage(name, url) {
    const im = new Image(); im.src = url; await im.decode();
    const tex = new THREE.Texture(im); tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true; tex.anisotropy = 8;
    this.media[name] = { el: im, tex, type: 'image' };
  }
  async seek(name, t) {
    const m = this.media[name]; if (!m || m.type !== 'video') return;
    t = clamp(t, 0, m.dur - 0.04);
    if (Math.abs(m.t - t) < 1e-3) return;
    m.t = t;
    await new Promise(res => { const done = () => { m.el.removeEventListener('seeked', done); res(); }; m.el.addEventListener('seeked', done); m.el.currentTime = t; });
    m.tex.needsUpdate = true;
  }

  // blur an RGBA texture at half resolution; amount ~ pixels of radius / 4
  blurTex(src, amount, bank) {
    const r = this.r; const [a, b] = bank;
    this.pBlit.u.src.value = src; r.setRenderTarget(a); r.render(this.pBlit.s, this.cam2);
    const passes = Math.min(4, Math.max(1, Math.ceil(amount / 2)));
    const step = amount / passes;
    for (let i = 0; i < passes; i++) {
      this.pBlur.u.src.value = a.texture; this.pBlur.u.dir.value.set(step / a.width, 0); r.setRenderTarget(b); r.render(this.pBlur.s, this.cam2);
      this.pBlur.u.src.value = b.texture; this.pBlur.u.dir.value.set(0, step / a.height); r.setRenderTarget(a); r.render(this.pBlur.s, this.cam2);
    }
    return a.texture;
  }
  renderCard(tex, rt, cam, opaque) {
    const c = this.cardCam, m = this.cardMesh;
    const d = 9 / 2 / Math.tan((c.fov / 2) * Math.PI / 180);
    c.position.set(cam.x || 0, cam.y || 0, d * (cam.z || 1)); c.rotation.set(0, 0, 0); c.lookAt(cam.lx || 0, cam.ly || 0, 0);
    m.rotation.set(cam.rx || 0, cam.ry || 0, cam.rz || 0); m.scale.setScalar(cam.s || 1);
    this.cardMat.map = tex; this.cardMat.transparent = !opaque; this.cardMat.needsUpdate = true;
    const r = this.r; r.setRenderTarget(rt); r.setClearColor(opaque ? 0x070b18 : 0x000000, opaque ? 1 : 0); r.clear(); r.render(this.cardScene, c);
    return rt.texture;
  }

  // draw one shot at time ts into target; returns its post settings
  composeShot(sh, ts, target) {
    const f = { t: ts, lt: ts - sh.a, dur: sh.b - sh.a, p: clamp((ts - sh.a) / (sh.b - sh.a), -0.1, 1.1) };
    this.bg.setTransform(1, 0, 0, 1, 0, 0); this.fg.setTransform(1, 0, 0, 1, 0, 0);
    this.bg.globalAlpha = 1; this.fg.globalAlpha = 1; this.bg.globalCompositeOperation = 'source-over'; this.fg.globalCompositeOperation = 'source-over';
    this.bg.fillStyle = '#070b18'; this.bg.fillRect(0, 0, W, H); this.fg.clearRect(0, 0, W, H);
    this.scene3d = null; this.camera = null;
    const post = POST0();
    sh.draw(this, f, post);
    this.film.globalFx?.(this, ts, post, sh);
    this.bgTex.needsUpdate = true; this.fgTex.needsUpdate = true;
    const r = this.r, u = this.pComp.u;
    u.bg.value = post.cam && post.camBg !== false ? this.renderCard(this.bgTex, this.rtBgCard, post.cam, true) : this.bgTex;
    u.use3.value = 0; u.use3b.value = 0;
    if (this.scene3d) {
      const cam = this.camera;
      if (post.bgBlur > 0) {
        cam.layers.set(1); r.setRenderTarget(this.rt3dB); r.setClearColor(0x000000, 0); r.clear(); r.render(this.scene3d, cam);
        u.s3b.value = this.blurTex(this.rt3dB.texture, post.bgBlur, this.rtH2); u.use3b.value = 1;
        cam.layers.set(0);
      } else { cam.layers.enable(0); cam.layers.enable(1); }
      r.setRenderTarget(this.rt3d); r.setClearColor(0x000000, 0); r.clear(); r.render(this.scene3d, cam);
      cam.layers.enableAll();
      u.s3.value = post.blur3d > 0 ? this.blurTex(this.rt3d.texture, post.blur3d, this.rtH) : this.rt3d.texture; u.use3.value = 1;
    }
    if (post.cam) { u.fg.value = this.renderCard(this.fgTex, this.rtFgCard, { ...post.cam, s: 1 }, false); u.fgPremul.value = 1; }
    else { u.fg.value = this.fgTex; u.fgPremul.value = 0; }
    r.setRenderTarget(target); r.render(this.pComp.s, this.cam2);
    return post;
  }

  async renderFrame(t, film, samples = 1, shutter = 0.5) {
    this.film = film;
    const act = film.active(t);
    for (const [sh] of [[act.a], ...(act.b ? [[act.b]] : [])]) if (sh.prepare) for (const [n, ct] of sh.prepare(t - sh.a, this) || []) await this.seek(n, ct);
    const r = this.r;
    r.setRenderTarget(this.rtAcc); r.setClearColor(0x000000, 1); r.clear();
    let post = null;
    for (let i = 0; i < samples; i++) {
      const ts = Math.max(0, samples > 1 ? t + ((i + 0.5) / samples - 0.5) * shutter / FPS : t);
      const ac = film.active(ts);
      if (!ac.b) post = this.composeShot(ac.a, ts, this.rtComp);
      else {
        const pa = this.composeShot(ac.a, ts, this.rtA), pb = this.composeShot(ac.b, ts, this.rtBshot);
        const q = ac.q, m = q * q * (3 - 2 * q);
        post = { ...pb };
        for (const k of Object.keys(pa)) if (typeof pa[k] === 'number') post[k] = lerp(pa[k], pb[k], m);
        post.flash = pa.flash.map((v, j) => lerp(v, pb.flash[j], m)); post.flare = m < 0.5 ? pa.flare : pb.flare;
        this.pTrans.u.q.value = q; this.pTrans.u.kind.value = TX[ac.type] ?? 0;
        r.setRenderTarget(this.rtComp); r.render(this.pTrans.s, this.cam2);
      }
      this.pAcc.u.w.value = 1 / samples;
      r.setRenderTarget(this.rtAcc); r.render(this.pAcc.s, this.cam2);
    }
    this.pExtract.u.src.value = this.rtAcc.texture; this.pExtract.u.blueW.value = post.blueW; this.pExtract.u.whiteW.value = post.whiteW;
    r.setRenderTarget(this.rtB[0][0]); r.render(this.pExtract.s, this.cam2);
    for (let k = 0; k < 4; k++) {
      const [a, b] = this.rtB[k];
      if (k > 0) { this.pBlit.u.src.value = this.rtB[k - 1][0].texture; r.setRenderTarget(a); r.render(this.pBlit.s, this.cam2); }
      this.pBlur.u.src.value = a.texture; this.pBlur.u.dir.value.set(1 / a.width, 0); r.setRenderTarget(b); r.render(this.pBlur.s, this.cam2);
      this.pBlur.u.src.value = b.texture; this.pBlur.u.dir.value.set(0, 1 / a.height); r.setRenderTarget(a); r.render(this.pBlur.s, this.cam2);
    }
    const u = this.pFinal.u;
    for (const k of ['shoulder', 'bloom', 'exposure', 'duo', 'ca', 'vig', 'grain', 'zoomBlur', 'whip', 'fade', 'contrast', 'sat', 'leak', 'leakSeed']) u[k].value = post[k];
    { const fl = Math.max(post.flash[0], 0) * 0.16; u.flash.value.set(fl, fl * 0.78, fl * 0.62); } u.zc.value.set(...post.zc); u.pz.value = post.pz || 0; u.po.value.set(...(post.po || [0, 0]));
    u.flare.value.set(post.flare[0], 1 - post.flare[1], post.flare[2]); u.time.value = t;
    u.seed.value = (Math.floor(t * FPS) % 997) * 0.731;
    r.setRenderTarget(this.rtOut); r.render(this.pFinal.s, this.cam2);
    this.pBlit.u.src.value = this.rtOut.texture;
    r.setRenderTarget(null); r.render(this.pBlit.s, this.cam2);
  }
  readPixels() { this.r.readRenderTargetPixels(this.rtOut, 0, 0, W, H, this.pixels); return this.pixels; }
}
