// Builds ../MY_CONNECT_Teammate_Guide.pdf from guide.html (two passes: the second fills in contents page numbers).
import { createRequire } from 'node:module'; import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath, pathToFileURL } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url)); const require = createRequire(path.join(dir, '../../video/package.json'));
const { chromium } = require('playwright-core');
const out = path.join(dir, '../MY_CONNECT_Teammate_Guide.pdf'), tmp = path.join(dir, '_build.html');
const src = fs.readFileSync(path.join(dir, 'guide.html'), 'utf8').replace('GLYPH_D', JSON.parse(fs.readFileSync(path.join(dir, '../../video/media/logo_glyph.json'), 'utf8')).d);
const secs = [...src.matchAll(/<section id="(s\d+)"[^>]*data-d="([^"]+)"><h1>([^<]+)<\/h1>/g)].map(m => ({ id: m[1], d: m[2], t: m[3] }));
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
let pages = {};
for (let pass = 0; pass < 2; pass++) {
  fs.writeFileSync(tmp, src.replace('TOC_ROWS', secs.map((s, i) => `<li><a href="#${s.id}"><span class="n">${i + 1}</span><span class="t">${s.t}</span><span class="d">${s.d}</span><span class="p">${pages[s.id] || ''}</span></a></li>`).join(''))
    .replace(/(<section id="s(\d+)"[^>]*><h1>)/g, '$1$2. '));
  const p = await b.newPage(); await p.goto(pathToFileURL(tmp).href, { waitUntil: 'networkidle' }); await p.evaluate(() => document.fonts.ready);
  await p.pdf({ path: out, preferCSSPageSize: true, printBackground: true, tagged: true, outline: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: '<div style="width:100%;padding:0 17mm;font:8px Arial;color:#6b7492;display:flex;justify-content:space-between"><span>MY CONNECT teammate guide, Team ATMEN</span><span class="pageNumber"></span></div>' });
  await p.close();
  const text = execFileSync('pdftotext', ['-layout', out, '-']).toString().split('\f');
  for (const [i, s] of secs.entries()) pages[s.id] = text.findIndex((t, n) => n > 1 && t.split('\n').some(l => l.trim() === `${i + 1}. ${s.t.replace(/&amp;/g, '&')}`)) + 1;
}
await b.close(); fs.unlinkSync(tmp); console.log(pages);
