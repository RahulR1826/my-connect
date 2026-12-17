// Shared 2D helpers, easing, palette. Everything is a pure function of time.
export const W = 1920, H = 1080, FPS = 60;
export const C = {
  // MY CONNECT design tokens (frontend/src/mc/styles.css) + the night console
  ink: '#121a33', ink2: '#3b4461', muted: '#667089', faint: '#9aa2b8', surface: '#f3f5f9', panel: '#ffffff', rule: '#dfe3ec',
  line: '#3949d6', lineStrong: '#2a38b5', lineSoft: '#7a89ff', lineWash: '#ebeefe',
  signal: '#f0a30a', ember: '#ffc24a', good: '#0d8a5e', goodSoft: '#3ddc97', danger: '#c3303d', dangerSoft: '#ff6b78',
  night: '#070b18', night2: '#0c1122', night3: '#131a2e', nightRule: '#263051', bone: '#e6e9f4', ash: '#8b95b5', graphite: '#4a5578',
};
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const rng = (t, a, b) => clamp((t - a) / (b - a));
export const outExpo = x => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
export const inExpo = x => (x <= 0 ? 0 : Math.pow(2, 10 * x - 10));
export const outCubic = x => 1 - Math.pow(1 - x, 3);
export const inCubic = x => x * x * x;
export const inOutCubic = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
export const inOutQuint = x => (x < 0.5 ? 16 * x ** 5 : 1 - Math.pow(-2 * x + 2, 5) / 2);
export const outBack = (x, k = 1.7) => 1 + (k + 1) * Math.pow(x - 1, 3) + k * Math.pow(x - 1, 2);
export const smooth = x => x * x * (3 - 2 * x);
export function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const fmt = n => Math.round(n).toLocaleString('en-US');
export const pulse = (t, t0, len = 0.25) => (t < t0 ? 0 : Math.exp(-(t - t0) / len));

export async function loadFonts(base = '/node_modules/@fontsource/') {
  const faces = [
    ['Schibsted', 'schibsted-grotesk/files/schibsted-grotesk-latin-500-normal.woff2', '500'],
    ['Schibsted', 'schibsted-grotesk/files/schibsted-grotesk-latin-600-normal.woff2', '600'],
    ['Schibsted', 'schibsted-grotesk/files/schibsted-grotesk-latin-700-normal.woff2', '700'],
    ['Schibsted', 'schibsted-grotesk/files/schibsted-grotesk-latin-800-normal.woff2', '800'],
    ['Plex', 'ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2', '400'],
    ['Plex', 'ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2', '500'],
    ['Plex', 'ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2', '600'],
    ['Plex', 'ibm-plex-sans/files/ibm-plex-sans-latin-700-normal.woff2', '700'],
    ['PlexMono', 'ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2', '400'],
    ['PlexMono', 'ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2', '500'],
  ];
  await Promise.all(faces.map(async ([fam, file, weight, style = 'normal']) => {
    const f = new FontFace(fam, `url(${base}${file})`, { weight, style }); await f.load(); document.fonts.add(f);
  }));
}

export function txt(c, s, x, y, o = {}) {
  const { f = 'Plex', w = 400, sz = 24, col = C.bone, a = 1, al = 'left', bl = 'alphabetic', ls = 0, it = false, glow = 0 } = o;
  if (a <= 0) return 0;
  c.save();
  c.font = `${it ? 'italic ' : ''}${w} ${sz}px ${f}`;
  c.fillStyle = col; c.globalAlpha *= a; c.textAlign = al; c.textBaseline = bl; c.letterSpacing = `${ls}px`;
  if (glow) { c.shadowColor = col; c.shadowBlur = glow * 0.35; }
  c.fillText(s, x, y);
  const m = c.measureText(s).width; c.restore(); return m;
}
export function measure(c, s, o = {}) {
  const { f = 'Plex', w = 400, sz = 24, ls = 0, it = false } = o;
  c.save(); c.font = `${it ? 'italic ' : ''}${w} ${sz}px ${f}`; c.letterSpacing = `${ls}px`;
  const m = c.measureText(s).width; c.restore(); return m;
}
// Display type rising into a mask; p 0..1 in, q 0..1 out (slides up and away).
export function slam(c, s, x, y, sz, p, o = {}, q = 0) {
  if (p <= 0 || q >= 1) return;
  const e = outExpo(p), eo = inCubic(q);
  const al = o.al || 'left';
  const wdt = measure(c, s, { f: 'Schibsted', w: 800, sz, ls: -sz * 0.03, ...o });
  const x0 = al === 'center' ? x - wdt / 2 : al === 'right' ? x - wdt : x;
  c.save(); c.beginPath(); c.rect(x0 - 30, y - sz * 1.05, wdt + 60, sz * 1.35); c.clip();
  txt(c, s, x, y + (1 - e) * sz * 1.1 - eo * sz * 1.2, { f: 'Schibsted', w: 800, sz, ls: -sz * 0.03, ...o });
  c.restore();
}
// Per-character stagger reveal.
export function stagger(c, s, x, y, sz, t, t0, per = 0.03, o = {}) {
  let cx = x;
  const oo = { f: 'Schibsted', w: 800, sz, ls: -sz * 0.02, ...o };
  if (o.al === 'center') { cx = x - measure(c, s, oo) / 2; }
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]; const cw = measure(c, ch, oo);
    const p = rng(t, t0 + i * per, t0 + i * per + 0.35);
    if (p > 0) {
      c.save(); c.beginPath(); c.rect(cx - 4, y - sz * 1.05, cw + 8, sz * 1.35); c.clip();
      txt(c, ch, cx, y + (1 - outExpo(p)) * sz, { ...oo, al: 'left' }); c.restore();
    }
    cx += cw;
  }
}
export const typeOn = (s, p) => s.slice(0, Math.floor(s.length * clamp(p) + 1e-6));
export function scramble(s, p, seed = 1) {
  const n = Math.floor(s.length * clamp(p)); const r = mulberry32(seed + Math.floor(p * 40));
  const glyphs = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789#%/';
  return s.slice(0, n) + (p < 1 ? [...s.slice(n, n + 4)].map(ch => (ch === ' ' ? ' ' : glyphs[Math.floor(r() * glyphs.length)])).join('') : '');
}

export function glowLine(c, pts, col = C.signal, width = 2.2, blur = 14, a = 1) {
  if (pts.length < 2 || a <= 0) return;
  c.save(); c.globalAlpha *= a;
  c.strokeStyle = col; c.lineWidth = width; c.lineCap = 'round'; c.lineJoin = 'round';
  if (blur) { c.shadowColor = col; c.shadowBlur = blur; }
  c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.stroke(); c.restore();
}
export function spark(c, x, y, t, s = 1, seed = 7, a = 1) {
  if (a <= 0) return;
  c.save(); c.globalAlpha *= a;
  const g = c.createRadialGradient(x, y, 0, x, y, 90 * s);
  g.addColorStop(0, 'rgba(255,138,61,0.6)'); g.addColorStop(0.25, 'rgba(255,77,18,0.25)'); g.addColorStop(1, 'rgba(255,77,18,0)');
  c.fillStyle = g; c.beginPath(); c.arc(x, y, 90 * s, 0, Math.PI * 2); c.fill();
  const r = mulberry32(Math.floor(t * 24) * 131 + seed);
  c.strokeStyle = C.ember; c.lineWidth = 1.5; c.shadowColor = C.signal; c.shadowBlur = 8;
  for (let i = 0; i < 8; i++) {
    const an = r() * Math.PI * 2, d0 = 6 + r() * 10, d1 = d0 + 6 + r() * 30;
    c.globalAlpha = a * (0.35 + r() * 0.65);
    c.beginPath(); c.moveTo(x + Math.cos(an) * d0 * s, y + Math.sin(an) * d0 * s); c.lineTo(x + Math.cos(an) * d1 * s, y + Math.sin(an) * d1 * s); c.stroke();
  }
  c.globalAlpha = a; c.shadowBlur = 26; c.fillStyle = C.ember; c.beginPath(); c.arc(x, y, 7 * s, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#FFE8D6'; c.shadowBlur = 0; c.beginPath(); c.arc(x, y, 3 * s, 0, Math.PI * 2); c.fill();
  c.restore();
}
export function ring(c, x, y, p, rmax = 220, col = C.signal, w = 2.5) {
  if (p <= 0 || p >= 1) return;
  c.save(); c.strokeStyle = col; c.shadowColor = col; c.shadowBlur = 16;
  c.globalAlpha = (1 - p) * 0.9; c.lineWidth = w * (1 - p) + 0.5;
  c.beginPath(); c.arc(x, y, 12 + rmax * outExpo(p), 0, Math.PI * 2); c.stroke(); c.restore();
}
export function cropMarks(c, a, col = C.bone, m = 56) {
  if (a <= 0) return;
  c.save(); c.strokeStyle = col; c.globalAlpha = a * 0.7; c.lineWidth = 1.5; const L = 34;
  for (const [x, y, sx, sy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) {
    c.beginPath(); c.moveTo(x - sx * 14, y); c.lineTo(x + sx * L, y); c.moveTo(x, y - sy * 14); c.lineTo(x, y + sy * L); c.stroke();
  }
  c.restore();
}
// Corner HUD brackets around a rect.
export function brackets(c, x, y, w, h, col = C.signal, a = 1, L = 24, lw = 2.5) {
  if (a <= 0) return;
  c.save(); c.strokeStyle = col; c.globalAlpha *= a; c.lineWidth = lw; c.shadowColor = col; c.shadowBlur = 10;
  c.beginPath();
  c.moveTo(x, y + L); c.lineTo(x, y); c.lineTo(x + L, y);
  c.moveTo(x + w - L, y); c.lineTo(x + w, y); c.lineTo(x + w, y + L);
  c.moveTo(x + w, y + h - L); c.lineTo(x + w, y + h); c.lineTo(x + w - L, y + h);
  c.moveTo(x + L, y + h); c.lineTo(x, y + h); c.lineTo(x, y + h - L);
  c.stroke(); c.restore();
}
export function chip(c, s, x, y, o = {}) {
  const { col = C.ink, bg = C.signal, sz = 16, a = 1, pad = 10 } = o;
  if (a <= 0) return 0;
  c.save(); c.globalAlpha *= a; c.font = `600 ${sz}px Plex`; c.letterSpacing = '0.5px';
  const w = c.measureText(s).width + pad * 2;
  if (o.fill) { c.fillStyle = bg; c.fillRect(x, y - sz - 6, w, sz + 14); c.fillStyle = col; }
  else { c.strokeStyle = bg; c.lineWidth = 1.5; c.strokeRect(x + 0.5, y - sz - 5.5, w - 1, sz + 13); c.fillStyle = bg === C.signal ? C.ember : bg; }
  c.fillText(s, x + pad, y); c.restore(); return w;
}
export function label(c, idx, word, lt, dark = true) {
  const a = rng(lt, 0.05, 0.35);
  const col = dark ? C.ash : C.graphite;
  txt(c, idx, 96, 92, { f: 'Plex', w: 500, sz: 16, col, a, ls: 2 });
  txt(c, typeOn(word, rng(lt, 0.05, 0.5)), 96 + measure(c, idx + '  ', { f: 'Plex', w: 500, sz: 16, ls: 2 }), 92, { f: 'Plex', w: 700, sz: 16, col: dark ? C.bone : C.ink, a, ls: 3 });
}
// Engraving hatch patterns.
export function hatch(c, style, x0, y0, x1, y1, col, a, seed = 3) {
  c.save(); c.strokeStyle = col; c.fillStyle = col; c.globalAlpha = a; c.lineWidth = 1.2;
  const h = y1 - y0;
  if (style === 1) { c.beginPath(); for (let x = x0 - h; x < x1; x += 11) { c.moveTo(x, y1); c.lineTo(x + h, y0); } c.stroke(); }
  else if (style === 2) { const r = mulberry32(seed); for (let y = y0 + 6; y < y1; y += 12) for (let x = x0 + (Math.floor(y / 12) % 2) * 7; x < x1; x += 14) c.fillRect(x + r() * 3, y, 1.8, 1.8); }
  else if (style === 3) { c.beginPath(); let k = 0; for (let y = y0 + 8; y < y1; y += 10, k++) for (let x = x0 + (k % 2) * 18; x < x1; x += 36) { c.moveTo(x, y); c.lineTo(x + 20, y); } c.stroke(); }
  else if (style === 4) { c.beginPath(); for (let x = x0 - h; x < x1; x += 16) { c.moveTo(x, y1); c.lineTo(x + h, y0); c.moveTo(x, y0); c.lineTo(x + h, y1); } c.stroke(); }
  else if (style === 5) { c.beginPath(); let k = 0; for (let y = y0 + 14; y < y1; y += 14, k++) { c.moveTo(x0, y); c.lineTo(x1, y); for (let x = x0 + (k % 2) * 20; x < x1; x += 40) { c.moveTo(x, y); c.lineTo(x, y - 14); } } c.stroke(); }
  else if (style === 6) { c.beginPath(); for (let y = y0 + 5; y < y1; y += 7) { c.moveTo(x0, y); c.lineTo(x1, y); } c.stroke(); }
  else if (style === 7) { const r = mulberry32(seed + 9); c.beginPath(); for (let i = 0; i < (x1 - x0) * (y1 - y0) / 900; i++) { const x = x0 + r() * (x1 - x0), y = y0 + r() * (y1 - y0); c.moveTo(x, y); c.arc(x, y, 1 + r() * 3, 0, 7); } c.stroke(); }
  c.restore();
}

// ------------------------------------------------------------------ infographic + interaction toolkit
export function countTo(v, p, dec = 0) { const x = v * outCubic(clamp(p)); return dec ? x.toFixed(dec) : fmt(x); }
// Horizontal bar chart. rows: [label, value, max, color, valueText]
export function hbars(c, x, y, w, rows, p, o = {}) {
  const rh = o.rh || 46, bh = o.bh || 14;
  rows.forEach(([lab, v, max, col, vt], i) => {
    const q = clamp(p * (rows.length + 1) - i * 0.7), e = outCubic(q), yy = y + i * rh;
    txt(c, lab, x, yy, { f: 'Plex', w: 500, sz: o.sz || 14, col: C.ash, a: clamp(q * 3) });
    c.save(); c.globalAlpha = clamp(q * 3) * 0.5; c.fillStyle = C.graphite; c.fillRect(x, yy + 8, w, bh); c.restore();
    c.save(); c.fillStyle = col; if (col === C.signal) { c.shadowColor = col; c.shadowBlur = 10; } c.fillRect(x, yy + 8, w * (v / max) * e, bh); c.restore();
    txt(c, vt ? vt(e) : (v * e).toFixed(2), x + w * (v / max) * e + 10, yy + 8 + bh - 1, { f: 'Plex', w: 700, sz: o.sz || 14, col: col === C.signal ? C.signal : C.bone, a: clamp(q * 3) });
  });
}
// Grouped vertical bars. groups: [label, [[value, color, tag], ...]]; values 0..max
export function vbars(c, x, y, w, h, groups, p, o = {}) {
  const max = o.max || 1, gw = w / groups.length;
  c.save(); c.strokeStyle = C.graphite; c.lineWidth = 1; c.beginPath(); c.moveTo(x, y + h); c.lineTo(x + w * outCubic(clamp(p * 3)), y + h); c.stroke(); c.restore();
  groups.forEach(([lab, bars], gi) => {
    const bw = Math.min(70, (gw - 40) / bars.length);
    bars.forEach(([v, col, tag], bi) => {
      const q = clamp(p * 2.2 - gi * 0.35 - bi * 0.15), e = outCubic(q);
      const bx = x + gi * gw + 20 + bi * (bw + 10), bhh = h * (v / max) * e;
      c.save(); c.fillStyle = col; if (col === C.signal) { c.shadowColor = col; c.shadowBlur = 14; } c.fillRect(bx, y + h - bhh, bw, bhh); c.restore();
      txt(c, (v * e).toFixed(o.dec ?? 2), bx + bw / 2, y + h - bhh - 10, { f: 'Schibsted', w: 800, sz: o.vsz || 26, col: col === C.signal ? C.signal : C.bone, al: 'center', a: clamp(q * 3) });
      if (tag) txt(c, tag, bx + bw / 2, y + h + 22, { f: 'Plex', w: 700, sz: 11, col: C.ash, al: 'center', a: clamp(q * 3) });
    });
    txt(c, lab, x + gi * gw + 20, y + h + 44, { f: 'Plex', w: 500, sz: 12, col: C.graphite, a: clamp(p * 3 - gi * 0.3) });
  });
}
// 100 % stacked bar. parts: [[fraction, color, label], ...]
export function stackBar(c, x, y, w, h, parts, p) {
  let acc = 0;
  parts.forEach(([fr, col, lab], i) => {
    const q = clamp(p * parts.length * 1.2 - i * 0.8), e = outCubic(q), ww = w * fr * e;
    c.save(); c.fillStyle = col; c.fillRect(x + w * acc, y, ww, h); c.restore();
    if (lab) txt(c, lab, x + w * acc + 4, y + h + 18, { f: 'Plex', w: 500, sz: 11, col: col === C.signal ? C.signal : C.ash, a: clamp(q * 2) });
    acc += fr;
  });
}
export function ruler(c, x0, y0, x1, y1, p, lab, col = C.ember) {
  const e = outCubic(clamp(p)); const x = lerp(x0, x1, e), y = lerp(y0, y1, e);
  c.save(); c.strokeStyle = col; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x, y); c.stroke();
  const n = 10; for (let i = 0; i <= n * e; i++) { const k = i / n, tx = lerp(x0, x1, k), ty = lerp(y0, y1, k), L = i % 5 === 0 ? 10 : 5; const dx = y1 - y0, dy = x0 - x1, dl = Math.hypot(dx, dy) || 1; c.beginPath(); c.moveTo(tx, ty); c.lineTo(tx + dx / dl * L, ty + dy / dl * L); c.stroke(); }
  c.restore();
  if (lab && p > 0.3) txt(c, lab, (x0 + x) / 2 + 14, (y0 + y) / 2, { f: 'Plex', w: 700, sz: 15, col, a: clamp((p - 0.3) * 3) });
}
// Pointer arrow with press state and a click ripple.
export function cursor(c, x, y, press = 0, a = 1) {
  if (a <= 0) return; const s = 1 - 0.15 * press;
  c.save(); c.globalAlpha *= a; c.translate(x, y); c.scale(s, s);
  c.shadowColor = 'rgba(0,0,0,0.6)'; c.shadowBlur = 10; c.shadowOffsetY = 3;
  c.fillStyle = '#FFFFFF'; c.strokeStyle = '#0A0A0B'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 30); c.lineTo(8, 23); c.lineTo(14, 36); c.lineTo(19, 34); c.lineTo(13, 21); c.lineTo(23, 21); c.closePath(); c.fill(); c.stroke();
  c.restore();
}
export function ripple(c, x, y, p, col = C.signal, r = 46) {
  if (p <= 0 || p >= 1) return;
  c.save(); c.strokeStyle = col; c.lineWidth = 3 * (1 - p) + 1; c.globalAlpha = 1 - p; c.shadowColor = col; c.shadowBlur = 12;
  c.beginPath(); c.arc(x, y, 8 + r * outCubic(p), 0, Math.PI * 2); c.stroke();
  c.globalAlpha = (1 - p) * 0.35; c.fillStyle = col; c.beginPath(); c.arc(x, y, 8 + r * 0.5 * outCubic(p), 0, Math.PI * 2); c.fill(); c.restore();
}
// Finger touch: soft disc + ripple.
export function touch(c, x, y, press, a = 1) {
  if (a <= 0) return; c.save(); c.globalAlpha *= a * (0.55 + 0.35 * press);
  const g = c.createRadialGradient(x, y, 0, x, y, 34); g.addColorStop(0, 'rgba(238,233,223,0.9)'); g.addColorStop(0.5, 'rgba(238,233,223,0.35)'); g.addColorStop(1, 'rgba(238,233,223,0)');
  c.fillStyle = g; c.beginPath(); c.arc(x, y, 34, 0, Math.PI * 2); c.fill();
  c.globalAlpha = a; c.strokeStyle = C.signal; c.lineWidth = 3; c.shadowColor = C.signal; c.shadowBlur = 10; c.beginPath(); c.arc(x, y, 20 - 4 * press, 0, Math.PI * 2); c.stroke();
  c.fillStyle = 'rgba(10,10,11,0.25)'; c.beginPath(); c.arc(x, y, 16 - 4 * press, 0, Math.PI * 2); c.fill(); c.restore();
}
export function reticle(c, x, y, r, t, a = 1, col = C.signal) {
  if (a <= 0) return; c.save(); c.globalAlpha *= a; c.strokeStyle = col; c.lineWidth = 1.5; c.shadowColor = col; c.shadowBlur = 8;
  c.translate(x, y); c.rotate(t * 0.8);
  for (let k = 0; k < 4; k++) { c.beginPath(); c.arc(0, 0, r, k * Math.PI / 2 + 0.25, k * Math.PI / 2 + Math.PI / 2 - 0.25); c.stroke(); }
  c.rotate(-t * 1.6); for (let k = 0; k < 4; k++) { c.rotate(Math.PI / 2); c.beginPath(); c.moveTo(r + 6, 0); c.lineTo(r + 16, 0); c.stroke(); }
  c.restore();
}
// Camera HUD: corner brackets, REC dot, running timecode, info line.
export function hudFrame(c, t, a = 1, info = '') {
  if (a <= 0) return;
  c.save(); c.globalAlpha *= a * 0.75; c.strokeStyle = C.bone; c.lineWidth = 1.5; const m = 40, L = 36;
  for (const [x, y, sx, sy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) { c.beginPath(); c.moveTo(x, y + sy * L); c.lineTo(x, y); c.lineTo(x + sx * L, y); c.stroke(); }
  c.restore();
  const fr = Math.floor(t * 60) % 60, s = Math.floor(t);
  const tc = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}:${String(fr).padStart(2, '0')}`;
  if (Math.floor(t * 2) % 2 === 0) { c.save(); c.globalAlpha *= a; c.fillStyle = C.signal; c.beginPath(); c.arc(W - 250, H - 62, 5, 0, 7); c.fill(); c.restore(); }
  txt(c, 'REC ' + tc, W - 238, H - 57, { f: 'Plex', w: 700, sz: 13, col: C.bone, ls: 2, a: a * 0.8 });
  if (info) txt(c, info, W - 238, H - 80, { f: 'Plex', w: 500, sz: 11, col: C.ash, ls: 2, a: a * 0.7 });
}
export function sparkline(c, x, y, w, h, data, p, col = C.signal) {
  const n = Math.max(2, Math.floor(data.length * clamp(p))); const mx = Math.max(...data), mn = Math.min(...data);
  glowLine(c, data.slice(0, n).map((v, i) => [x + (i / (data.length - 1)) * w, y + h - ((v - mn) / (mx - mn || 1)) * h]), col, 2, col === C.signal ? 10 : 0);
}
export function statTile(c, x, y, w, big, lab, p, o = {}) {
  const q = clamp(p), e = outExpo(q); if (q <= 0) return;
  c.save(); c.globalAlpha = clamp(q * 2); c.translate(0, (1 - e) * 30);
  c.fillStyle = 'rgba(21,21,23,0.9)'; c.fillRect(x, y, w, 118); c.fillStyle = o.col || C.signal; c.fillRect(x, y, w * e, 3);
  txt(c, big, x + 20, y + 66, { f: 'Schibsted', w: 800, sz: o.sz || 46, col: o.col || C.bone });
  txt(c, lab, x + 22, y + 98, { f: 'Plex', w: 700, sz: 12, col: C.ash, ls: 2 });
  c.restore();
}
