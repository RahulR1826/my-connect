// Captures stills of the real MY CONNECT app for the film, from the local preview (throwaway database, demo data).
//   node capture.mjs            → media/app/*.png   (1600×900 at 1.5×, so 2400×1350)
// Needs the backend-preview (5002) and frontend-preview (3002) servers running. Never points at the live site.
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const BASE = 'http://localhost:3002';
const OUT = 'media/app/'; fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? process.argv[2].split(',') : null;
const want = n => !only || only.includes(n);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(...a);

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const ctx = async () => {
  const c = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.5, permissions: ['microphone'] });
  const p = await c.newPage(); p.on('pageerror', e => log('[page error]', e.message)); return p;
};
const shot = async (p, name, opt = {}) => { await p.screenshot({ path: `${OUT}${name}.png`, ...opt }); log('saved', name); };
const go = async (p, url, settle = 1800) => { await p.goto(BASE + url, { waitUntil: 'networkidle' }).catch(() => {}); await sleep(settle); };
const theme = (p, t) => p.evaluate(v => localStorage.setItem('mc-theme', v), t);
const btn = (p, text) => p.locator('button', { hasText: text }).first();
async function login(p, name) {
  await go(p, '/login', 1200);
  await p.locator('button', { hasText: name }).first().click();
  await p.waitForURL('**/dashboard', { timeout: 20000 }); await sleep(1500);
  await theme(p, 'light'); await go(p, '/dashboard', 2600);
}
const BOXES_F = OUT + 'boxes.json';
const BOXES = fs.existsSync(BOXES_F) ? JSON.parse(fs.readFileSync(BOXES_F, 'utf8')) : {};
// finder kinds: ['sel', css] · ['text', css, text] (smallest element matching css that contains text) · ['texts', css, [t1, t2]]
async function box(p, key, finder) {
  const r = await p.evaluate(([kind, css, arg]) => {
    let el = null;
    if (kind === 'sel') el = [...document.querySelectorAll(css)].find(e => e.getBoundingClientRect().width > 0);
    else { const want = kind === 'text' ? [arg] : arg; const all = [...document.querySelectorAll(css)].filter(e => want.every(w => e.textContent.includes(w)) && e.getBoundingClientRect().width > 0);
      all.sort((a, b) => { const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return ra.width * ra.height - rb.width * rb.height; }); el = all[0]; }
    if (!el) return null; const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(v => Math.round(v * 1.5));
  }, finder);
  if (r) { BOXES[key] = r; fs.writeFileSync(BOXES_F, JSON.stringify(BOXES, null, 1)); } else log('  (no box for', key + ')');
}
const step = async (name, fn) => { if (!want(name)) return; try { await fn(); } catch (e) { log(`!! ${name}:`, e.message.split('\n')[0]); } };

const admin = await ctx(), branch = await ctx(), tl = await ctx(), priya = await ctx(), phone = await ctx();

// ---- public pages
await step('landing', async () => { await go(admin, '/', 3200); await admin.mouse.move(1180, 360); await sleep(900); await shot(admin, 'landing'); });
await step('signin', async () => {
  await go(admin, '/login', 1500); await shot(admin, 'signin');
  await admin.fill('input[type=email], input[name=email], input[autocomplete=username]', 'priya@myconnect.demo').catch(() => {});
  await admin.fill('input[type=password]', 'wrong-password');
  await admin.keyboard.press('Enter'); await sleep(140); await shot(admin, 'signin_shake'); await sleep(900); await shot(admin, 'signin_error'); await box(admin, 'signin_error.form', ['sel', 'form']);
});
await step('phone_idle', async () => { await go(phone, '/phone', 1500); await shot(phone, 'phone_idle'); });

// ---- sign in every role
await login(admin, 'Arvind Kumar'); await login(branch, 'Lakshmi Narayanan'); await login(tl, 'Meena Krishnan'); await login(priya, 'Priya Raman');

await step('dashboards', async () => {
  await shot(admin, 'dash_super'); await shot(branch, 'dash_branch'); await shot(tl, 'dash_tl'); await shot(priya, 'dash_priya');
  await box(branch, 'dash_branch.rec', ['text', 'aside a, nav a', 'Recordings']); await box(branch, 'dash_branch.nav', ['sel', 'aside nav, nav']); await box(priya, 'dash_priya.nav', ['sel', 'aside nav, nav']);
});
await step('setup', async () => {
  await go(admin, '/branches', 2000); await shot(admin, 'branches');
  await go(admin, '/telephony', 2200); await shot(admin, 'telephony'); await box(admin, 'telephony.numbers', ['texts', 'main *', ['+91 44 4000 1000', '+91 44 4000 2000']]);
  await go(branch, '/people', 2000); await shot(branch, 'people');
  await btn(branch, 'Add person').click(); await sleep(900); await shot(branch, 'people_add');
  const stamp = Date.now() % 1000;
  await branch.getByLabel('Full name').first().fill('Deepak Rao');
  await branch.getByLabel('Work email').first().fill(`deepak.r${stamp}@myconnect.demo`);
  await shot(branch, 'people_add_filled');
  await branch.locator('form button[type=submit], dialog button[type=submit]').first().click(); await sleep(2200);
  await shot(branch, 'people_added'); await box(branch, 'people_added.dialog', ['sel', '[role=dialog], .mc-modal']); await box(branch, 'people_added.ext', ['text', '[role=dialog] *, .mc-modal *', 'Extension']);
  await go(branch, '/leads/import', 2000); await shot(branch, 'import');
  await go(branch, '/leads', 2200); await shot(branch, 'leads_branch'); await box(branch, 'leads_branch.table', ['sel', 'table']);
});

// ---- the call: the customer phone calls the central incoming number with the number of one of Priya's leads
let leadPhone = null, leadName = null;
async function clearPending(p) {
  const d = p.locator('.mc-modal, [role=dialog]').first();
  if (await d.isVisible().catch(() => false)) {
    await d.locator('[role=radiogroup] label, [role=radiogroup] button, [role=radio]').first().click().catch(() => {});
    await d.locator('input[type=checkbox]').first().uncheck().catch(() => {});
    await p.locator('button', { hasText: 'Save to CRM' }).first().click().catch(() => {}); await sleep(1500); log('  cleared a pending outcome');
  }
}
await step('call', async () => {
  await go(priya, '/leads', 2200);
  const row = await priya.evaluate(() => { const tr = document.querySelector('tbody tr'); return tr ? tr.innerText : null; });
  log('first lead row:', row?.replace(/\s+/g, ' ').slice(0, 120));
  const m = row && row.match(/\+?\d[\d\s-]{8,}\d/); leadPhone = m ? m[0] : '+91 98211 32966'; leadName = row?.split('\n')[0]?.trim();
  await go(priya, '/dashboard', 2200); await clearPending(priya);
  await priya.selectOption('select[aria-label="Your availability"]', 'available'); await sleep(1500);
  await go(phone, '/phone', 1200);
  await phone.fill('input[type=tel]', leadPhone); await phone.locator('input[type=checkbox]').first().check().catch(() => {});
  await btn(phone, 'Use this number').click(); await sleep(1200); await shot(phone, 'phone_keypad');
  await phone.locator('button[aria-label="Call"], button:has-text("Call")').first().click(); await sleep(400); await shot(phone, 'phone_calling');
  await priya.locator('[aria-label="Incoming call"]').waitFor({ timeout: 15000 }); await sleep(600); await shot(priya, 'call_incoming'); await box(priya, 'call_incoming.dock', ['sel', '.mc-dock-card']);
  await btn(priya, 'Answer').click(); await sleep(3800); await shot(priya, 'call_live'); await shot(phone, 'phone_live'); await box(priya, 'call_live.dock', ['sel', '.mc-dock-card']);
  await btn(priya, 'Transfer').click(); await sleep(700); await shot(priya, 'call_transfer'); await box(priya, 'call_transfer.dock', ['sel', '.mc-dock-card']); await btn(priya, 'Back').click(); await sleep(500);
  await btn(priya, 'Hang up').click(); await sleep(1800); await shot(priya, 'disposition'); await box(priya, 'disposition.modal', ['sel', '.mc-modal, [role=dialog]']);
  const dlg = priya.locator('[role=dialog], .mc-modal').first();
  await dlg.locator('[role=radiogroup] button, [role=radiogroup] [role=radio], [role=radiogroup] label').filter({ hasText: /interest/i }).first().click().catch(async () => { await dlg.locator('[role=radiogroup] button, [role=radio]').first().click(); });
  await dlg.locator('textarea').first().fill('Wants a quotation for 40 seats. Call back on Monday with pricing.');
  await dlg.locator('input[type=checkbox]').first().check().catch(() => {}); await sleep(500); await dlg.locator('input[type=datetime-local]').first().fill('2026-12-14T10:30').catch(() => {}); await dlg.locator('input[placeholder^="e.g. Share"]').first().fill('Send the quotation').catch(() => {});
  await sleep(500); await shot(priya, 'disposition_filled'); await box(priya, 'disposition_filled.modal', ['sel', '.mc-modal, [role=dialog]']);
  await btn(priya, 'Save to CRM').click(); await sleep(250); await shot(priya, 'saved_toast'); await box(priya, 'saved_toast.toast', ['text', 'div, [role=status]', 'Saved to the CRM']); await sleep(2000);
});
await step('timeline', async () => {
  await go(priya, '/leads', 2000);
  await priya.locator('tbody tr').first().click(); await sleep(2400); await shot(priya, 'lead_timeline'); await box(priya, 'lead_timeline.history', ['text', 'section, .mc-panel, .mc-card', 'Interaction history']);
  await priya.evaluate(() => scrollTo({ top: 600, behavior: 'instant' })); await sleep(800); await shot(priya, 'lead_timeline_2');
});
await step('outgoing', async () => {
  await priya.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await sleep(400);
  await priya.locator('button', { hasText: /^Call / }).first().click(); await sleep(2500);
  await shot(priya, 'out_calling'); await box(priya, 'out_calling.dock', ['sel', '.mc-dock-card']); await shot(phone, 'phone_incoming_out');
  await phone.locator('button[aria-label="Decline"]').first().click().catch(() => {}); await sleep(1500);
  await priya.keyboard.press('Escape'); await sleep(500);
  const d = priya.locator('[role=dialog], .mc-modal').first();
  if (await d.isVisible().catch(() => false)) { await d.locator('[role=radiogroup] button, [role=radio]').first().click().catch(() => {}); await btn(priya, 'Save to CRM').click().catch(() => {}); await sleep(1200); }
});

// ---- control and security
await step('control', async () => {
  await go(branch, '/recordings', 2400); await shot(branch, 'recordings'); await box(branch, 'recordings.table', ['sel', 'table']);
  await go(branch, '/audit', 2200); await shot(branch, 'audit'); await box(branch, 'audit.row', ['sel', 'tbody tr']);
  await go(tl, '/follow-ups', 2200); await shot(tl, 'followups_tl');
  await go(tl, '/dashboard', 2400); await shot(tl, 'dash_tl_live');
  // a Bengaluru lead, opened by the Chennai admin: the scope filter answers "not found"
  const blr = await admin.evaluate(async () => { const r = await fetch('/api/leads?limit=200', { credentials: 'include' }); const j = await r.json(); const a = j.leads || j.items || j.rows || j; return (Array.isArray(a) ? a : []).find(l => /beng|blr/i.test(JSON.stringify(l.branch || l.branchName || l.branch_name || l.branchId || '')))?.id || null; });
  log('bengaluru lead:', blr);
  if (blr) { await go(branch, `/leads/${blr}`, 2200); await shot(branch, 'isolation_404'); await box(branch, 'isolation_404.alert', ['text', 'main *', 'not found']); }
});

// ---- reports, night console, map, AI
await step('reports', async () => {
  await go(admin, '/reports', 2800); await shot(admin, 'reports');
  await admin.evaluate(() => scrollTo({ top: 700, behavior: 'instant' })); await sleep(900); await shot(admin, 'reports_2');
  await go(admin, '/calls', 2200); await shot(admin, 'calls');
});
await step('night', async () => {
  await theme(admin, 'dark'); await go(admin, '/dashboard', 3000); await shot(admin, 'night_dashboard');
  await admin.evaluate(() => { const el = document.querySelector('.mc-geo-stage'); if (el) scrollTo({ top: scrollY + el.getBoundingClientRect().top - 70, behavior: 'instant' }); }); await sleep(1500);
  await shot(admin, 'night_map');
  await theme(admin, 'light');
});
await step('ai', async () => {
  await go(admin, '/quality', 2600); await shot(admin, 'quality');
  await go(admin, '/ai/campaigns', 3000); await shot(admin, 'campaigns');
  const c = admin.locator('button', { hasText: /new campaign|create campaign|campaign/i }).first(); await c.click().catch(() => {}); await sleep(1500);
  await shot(admin, 'campaign_form'); await box(admin, 'campaign_form.goal', ['sel', 'input[placeholder^="e.g. Qualify"]']); await box(admin, 'campaign_form.form', ['sel', 'form']);
  await admin.evaluate(() => scrollTo({ top: 900, behavior: 'instant' })); await sleep(700); await shot(admin, 'campaign_form_2');
  await go(admin, '/compliance', 2400); await shot(admin, 'compliance');
});

log('lead used for the call:', leadName, leadPhone);
await browser.close();
