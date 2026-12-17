// GPU render driver: headless Chrome on the RTX 4060 (WebGL via ANGLE/D3D11) draws each frame,
// raw RGBA frames stream over a WebSocket into ffmpeg (h264_nvenc).
//   node render.mjs stills 1.5,9,31      → out/stills/*.png
//   node render.mjs video [--from a --to b] [--samples 4] [--out out/x.mp4] [--audio audio/mix.wav]
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ffmpeg = 'D:/sih_2nd_ps_video/node_modules/ffmpeg-static/ffmpeg.exe';
const ROOT = path.resolve('.');            // D:\myconnect\video
const argv = process.argv.slice(2);
const mode = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'video';
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const W = 1920, H = 1080, FPS = 60, DUR = 180;

// static server with Range support (video seeking)
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(p).size, type = types[path.extname(p)] || 'application/octet-stream';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) { const a = m[1] ? +m[1] : 0, b = m[2] ? +m[2] : size - 1;
    res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${a}-${b}/${size}`, 'accept-ranges': 'bytes', 'content-length': b - a + 1 });
    return fs.createReadStream(p, { start: a, end: b }).pipe(res); }
  res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' }); fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, r));
const wss = new WebSocketServer({ port: 0 }); await new Promise(r => wss.on('listening', r));
const conn = new Promise(r => wss.on('connection', ws => { ws.once('message', () => r(ws)); }));

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-angle=d3d11', '--force_high_performance_gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('console', m => { if (['error', 'warning'].includes(m.type())) console.error('[page]', m.text()); });
page.on('pageerror', e => console.error('[page error]', e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/film/index.html?ws=${wss.address().port}&film=${opt('film', 'shots')}`);
const ws = await conn;
console.log('GPU:', await page.evaluate(() => { const g = window.E.r.getContext(); const e = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(e.UNMASKED_RENDERER_WEBGL); }));
const frame = (t, samples) => new Promise((res, rej) => {
  ws.once('message', (d, isBin) => { if (!isBin) return rej(new Error(d.toString())); res(Buffer.from(d)); });
  ws.send(JSON.stringify({ t, samples, shutter: 0.5 }));
});

fs.mkdirSync('out', { recursive: true });
if (mode === 'stills') {
  const dir = opt('dir', 'out/stills'); fs.mkdirSync(dir, { recursive: true });
  for (const t of (argv[1] || '1').split(',').map(Number)) {
    const buf = await frame(t, Number(opt('samples', 1)));
    await new Promise(r => { const p = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', '-', '-vf', 'vflip', '-frames:v', '1', `${dir}/t${t.toFixed(2).padStart(6, '0')}.png`]); p.on('close', r); p.stdin.end(buf); });
    console.log('still', t);
  }
} else {
  const from = Number(opt('from', 0)), to = Number(opt('to', DUR)), samples = Number(opt('samples', 4));
  const out = opt('out', 'out/myconnect_film.mp4'), audio = opt('audio', null);
  const args = ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
    ...(audio ? ['-ss', String(from), '-t', String(to - from), '-i', audio] : []),
    '-vf', 'vflip,format=yuv420p', '-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', opt('cq', '17'), '-b:v', '0', '-profile:v', 'high',
    ...(audio ? ['-c:a', 'aac', '-b:a', '320k', '-shortest'] : []), '-movflags', '+faststart', out];
  const ff = spawn(ffmpeg, args, { stdio: ['pipe', 'inherit', 'inherit'] });
  const n0 = Math.round(from * FPS), n1 = Math.round(to * FPS), t0 = Date.now();
  for (let i = n0; i < n1; i++) {
    const buf = await frame(i / FPS, samples);
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if ((i - n0) % 120 === 0) { const el = (Date.now() - t0) / 1000, done = i - n0 + 1; console.log(`frame ${i}/${n1}  ${el.toFixed(0)} s  eta ${((n1 - i) * el / done / 60).toFixed(1)} min`); }
  }
  ff.stdin.end(); await new Promise(r => ff.on('close', r)); console.log('wrote', out);
}
await browser.close(); wss.close(); server.close();
