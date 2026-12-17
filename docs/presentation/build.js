// Builds MY_CONNECT_Presentation.pptx. Run with NODE_PATH pointing at a folder that has pptxgenjs, react, react-dom, react-icons and sharp.
const path = require('path'), fs = require('fs');
const pptxgen = require('pptxgenjs');
const React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
const Lu = require('react-icons/lu');
const sharp = require('sharp');
const { applyTheme } = require(process.env.PPTX_SKILL + '/scripts/apply_theme.js');

const A = f => path.join(__dirname, 'assets', f);
const OUT = path.join(__dirname, 'MY_CONNECT_Presentation.pptx');

const HEX = { bg: '0E1530', card: '1B2550', card2: '25306A', white: 'FFFFFF', muted: 'AEB8DE', ind: '6375FF', amb: 'F5B83D', mint: '34D399', coral: 'FF6B6B', deep: '3949D6', sky: '7DD3FC', violet: 'B39DFF' };
const THEME = {
  name: 'MY CONNECT Night', headFontFace: 'Arial', bodyFontFace: 'Calibri',
  colors: { dk1: HEX.bg, lt1: HEX.white, dk2: HEX.card, lt2: HEX.muted, accent1: HEX.ind, accent2: HEX.amb, accent3: HEX.mint, accent4: HEX.coral, accent5: HEX.deep, accent6: HEX.sky, hlink: HEX.sky, folHlink: HEX.violet },
};

const pres = new pptxgen();
pres.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5
pres.title = 'MY CONNECT: Enterprise Telecalling ERP and CRM'; pres.author = 'Team ATMEN'; pres.company = 'Team ATMEN';
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
const C = pres.SchemeColor;
const BG = C.text1, CARD = C.text2, WHITE = C.background1, MUTED = C.background2, IND = C.accent1, AMB = C.accent2, MINT = C.accent3, CORAL = C.accent4, DEEP = C.accent5, SKY = C.accent6;

const FOOT = { x: 0.6, y: 7.0, w: 8, h: 0.3, fontSize: 10, color: MUTED };
pres.defineSlideMaster({
  title: 'CONTENT', background: { color: BG },
  objects: [
    { text: { text: 'MY CONNECT  |  Team ATMEN  |  Innovex CS-03, sponsored by OK BOZ', options: { ...FOOT, isTextBox: true, margin: 0 } } },
    { placeholder: { options: { name: 'title', type: 'title', x: 0.6, y: 0.38, w: 12.1, h: 0.8, fontSize: 32, bold: true, color: WHITE, valign: 'middle', margin: 0 }, text: '' } },
  ],
  slideNumber: { x: 12.2, y: 7.0, w: 0.5, h: 0.3, fontSize: 10, color: MUTED, align: 'right' },
});
pres.defineSlideMaster({ title: 'COVER', background: { color: BG }, objects: [] });

// ── helpers ───────────────────────────────────────────────────────────────
const iconCache = new Map();
async function icon(name, hex = 'FFFFFF') {
  const key = name + hex;
  if (!iconCache.has(key)) {
    const Ic = Lu[name]; if (!Ic) throw new Error('Missing icon ' + name);
    const svg = renderToStaticMarkup(React.createElement(Ic, { size: 256, color: '#' + hex }));
    iconCache.set(key, 'image/png;base64,' + (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64'));
  }
  return iconCache.get(key);
}
const T = (s, text, o) => s.addText(text, { isTextBox: true, margin: 0, fontSize: 14, color: WHITE, valign: 'top', ...o });
const box = (s, x, y, w, h, o = {}) => s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: o.r ?? 0.12, fill: { color: o.fill || CARD }, line: o.line ? { color: o.line, width: o.lw || 1.25 } : { type: 'none' }, objectName: o.name });
async function tile(s, name, x, y, size, fill = IND, ic = 'FFFFFF') {
  box(s, x, y, size, size, { fill, r: size * 0.26 });
  const p = size * 0.24; s.addImage({ data: await icon(name, ic), x: x + p, y: y + p, w: size - 2 * p, h: size - 2 * p });
}
function shot(s, file, x, y, w, h, o = {}) {
  const pad = 0.06; box(s, x, y, w, h, { fill: o.frame || C.accent5, r: 0.1 });
  s.addImage({ path: A(file), x: x + pad, y: y + pad, w: w - 2 * pad, h: h - 2 * pad, sizing: { type: 'cover', w: w - 2 * pad, h: h - 2 * pad }, altText: o.alt || file });
}
const pill = (s, text, x, y, w, o = {}) => { box(s, x, y, w, o.h || 0.38, { fill: o.fill || CARD, r: (o.h || 0.38) / 2, line: o.line }); T(s, text, { x, y, w, h: o.h || 0.38, align: 'center', valign: 'middle', fontSize: o.size || 13, bold: o.bold ?? true, color: o.color || WHITE }); };
function slide(title, notes) { const s = pres.addSlide({ masterName: 'CONTENT' }); s.addText(title, { placeholder: 'title' }); if (notes) s.addNotes(notes); return s; }
const link = (s, x1, y1, x2, y2, line) => s.addShape(pres.shapes.LINE, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 0.001, h: Math.abs(y2 - y1) || 0.001, flipV: (x2 - x1) * (y2 - y1) < 0, line });
const arrow = (s, x, y, w, color = MUTED) => s.addShape(pres.shapes.LINE, { x, y, w, h: 0, line: { color, width: 2, endArrowType: 'triangle' } });
const CHART_TXT = { catAxisLabelColor: HEX.muted, valAxisLabelColor: HEX.muted, catAxisLabelFontFace: '+mn-lt', valAxisLabelFontFace: '+mn-lt', dataLabelFontFace: '+mn-lt', titleFontFace: '+mj-lt', legendFontFace: '+mn-lt' };

(async () => {
  // 1 ── Cover ──────────────────────────────────────────────────────────
  {
    const s = pres.addSlide({ masterName: 'COVER' });
    s.addNotes('Open with the pitch: a company with many branches has a number, a spreadsheet and a recording folder in each one. MY CONNECT puts them on one platform. Introduce the team.');
    s.addImage({ data: 'image/png;base64,' + (await sharp(fs.readFileSync(path.join(__dirname, '../../video/media/logo.svg'))).resize(512).png().toBuffer()).toString('base64'), x: 0.6, y: 0.55, w: 0.95, h: 0.95, altText: 'MY CONNECT logo' });
    T(s, 'Innovex CS-03  |  Sponsored by OK BOZ', { x: 1.75, y: 0.72, w: 5, h: 0.6, fontSize: 15, color: MUTED, valign: 'middle' });
    T(s, 'MY CONNECT', { x: 0.6, y: 1.75, w: 6.4, h: 1.0, fontSize: 58, bold: true, fontFace: 'Arial' });
    T(s, 'One platform. One provider. Every branch.', { x: 0.6, y: 2.78, w: 6.4, h: 0.5, fontSize: 22, color: AMB, italic: true });
    T(s, 'Enterprise Telecalling ERP & CRM Platform for multi-branch businesses  |  Theme: Full-Stack Development', { x: 0.6, y: 3.38, w: 5.9, h: 0.7, fontSize: 14, color: MUTED });
    box(s, 0.6, 4.35, 5.9, 2.55, { fill: CARD });
    await tile(s, 'LuUsers', 0.85, 4.6, 0.62, AMB, HEX.bg);
    T(s, [{ text: 'TEAM ATMEN', options: { bold: true, fontSize: 22, charSpacing: 2, breakLine: true } }, { text: 'Team Leader: Rahul R', options: { fontSize: 15, color: AMB, bold: true } }], { x: 1.65, y: 4.55, w: 4.6, h: 0.8 });
    const members = ['Naren Krishna Perumal A', 'Pranav M', 'Sakasrajithan S'];
    for (const [i, m] of members.entries()) {
      await tile(s, 'LuUser', 0.95, 5.55 + i * 0.42, 0.32, IND);
      T(s, [{ text: `Member ${i + 1}:  `, options: { color: MUTED } }, { text: m, options: { bold: true } }], { x: 1.42, y: 5.55 + i * 0.42, w: 4.8, h: 0.32, fontSize: 15, valign: 'middle' });
    }
    shot(s, 'dash_super.jpg', 7.0, 0.75, 5.75, 3.24, { alt: 'Super Admin dashboard' });
    shot(s, 'map.jpg', 8.75, 4.25, 4.0, 2.46, { alt: '3D branch map' });
    shot(s, 'm1.jpg', 7.0, 3.55, 1.5, 3.19, { alt: 'Flutter app, My day', frame: AMB });
  }

  // 2 ── Problem ────────────────────────────────────────────────────────
  {
    const s = slide('Multi-branch calling is broken today', 'Explain the pain in the words of a business owner. Each branch runs on its own phones and spreadsheets, so head office is blind. Point at the diagram: three islands with no link to HQ.');
    const pains = [
      ['LuPhoneOff', 'Scattered numbers', 'Every branch has its own SIMs and numbers. Customers never know whom to call.'],
      ['LuSheet', 'Leads in spreadsheets', 'Customer data lives in Excel files that are copied, lost or out of date.'],
      ['LuCircleHelp', 'Call results forgotten', 'Nobody records what happened on a call, so follow-ups slip.'],
      ['LuEyeOff', 'Head office is blind', 'No one can see missed calls, cold leads or who needs coaching.'],
      ['LuShieldAlert', 'No access control', 'Recordings and customer data are shared freely across branches.'],
    ];
    for (const [i, [ic, h, d]] of pains.entries()) {
      const y = 1.5 + i * 1.06;
      await tile(s, ic, 0.6, y + 0.08, 0.72, CORAL, HEX.bg);
      T(s, [{ text: h, options: { bold: true, fontSize: 17, breakLine: true } }, { text: d, options: { fontSize: 14, color: MUTED } }], { x: 1.55, y, w: 5.0, h: 0.95 });
    }
    // diagram: HQ cut off from three branches
    box(s, 7.0, 1.5, 5.75, 5.25, { fill: CARD });
    T(s, 'How a typical company runs today', { x: 7.3, y: 1.68, w: 5.2, h: 0.35, fontSize: 14, color: MUTED });
    box(s, 8.85, 2.2, 2.05, 0.95, { fill: C.text1, line: CORAL });
    await tile(s, 'LuBuilding', 9.0, 2.37, 0.6, DEEP);
    T(s, [{ text: 'Head office', options: { bold: true, breakLine: true } }, { text: 'No visibility', options: { color: CORAL, fontSize: 12 } }], { x: 9.7, y: 2.37, w: 1.2, h: 0.62, fontSize: 14 });
    const br = ['Chennai', 'Bengaluru', 'Coimbatore'];
    for (const [i, b] of br.entries()) {
      const x = 7.3 + i * 1.83;
      link(s, x + 0.825, 4.1, 9.87, 3.15, { color: CORAL, width: 1.5, dashType: 'dash' });
      await tile(s, 'LuX', (x + 0.825 + 9.87) / 2 - 0.16, 3.47, 0.32, CORAL, HEX.bg);
      box(s, x, 4.1, 1.65, 2.35, { fill: C.text1 });
      T(s, b, { x, y: 4.2, w: 1.65, h: 0.35, align: 'center', bold: true, fontSize: 14 });
      const items = [['LuSmartphone', 'Own SIMs'], ['LuSheet', 'Own Excel'], ['LuFolder', 'Own files']];
      for (const [j, [ic, t]] of items.entries()) {
        await tile(s, ic, x + 0.18, 4.68 + j * 0.56, 0.42, C.accent5);
        T(s, t, { x: x + 0.7, y: 4.68 + j * 0.56, w: 0.95, h: 0.42, fontSize: 12, color: MUTED, valign: 'middle' });
      }
    }
  }

  // 3 ── Solution ───────────────────────────────────────────────────────
  {
    const s = slide('MY CONNECT: one hub for every call and customer', 'The core idea: one provider account and two central numbers serve all branches. Every employee gets an extension. Four roles each see only their part. Demo data: 3 branches, 18 people, 90 leads.');
    // flow row
    await tile(s, 'LuUsers', 0.7, 1.75, 0.9, CARD);
    T(s, 'Customers', { x: 0.45, y: 2.72, w: 1.4, h: 0.3, align: 'center', fontSize: 13, color: MUTED });
    arrow(s, 1.75, 2.2, 0.6);
    box(s, 2.5, 1.55, 2.9, 1.35, { fill: CARD, line: AMB });
    T(s, [{ text: 'Two central numbers', options: { bold: true, breakLine: true, color: AMB } }, { text: 'Incoming  +91 44 4000 1000', options: { breakLine: true } }, { text: 'Outgoing  +91 44 4000 2000' }], { x: 2.7, y: 1.68, w: 2.6, h: 1.1, fontSize: 14 });
    arrow(s, 5.5, 2.2, 0.6);
    box(s, 6.25, 1.45, 2.3, 1.55, { fill: C.accent5 });
    s.addImage({ data: await icon('LuWaypoints', 'FFFFFF'), x: 6.45, y: 1.62, w: 0.55, h: 0.55 });
    T(s, [{ text: 'MY CONNECT', options: { bold: true, fontSize: 17, breakLine: true } }, { text: 'routes, records, saves', options: { fontSize: 13 } }], { x: 6.45, y: 2.25, w: 2.0, h: 0.7 });
    const br = [['Chennai HQ', '40 leads'], ['Bengaluru', '30 leads'], ['Coimbatore', '20 leads']];
    for (const [i, [b, l]] of br.entries()) {
      const y = 1.4 + i * 0.6;
      link(s, 8.6, 2.22, 9.4, y + 0.25, { color: HEX.muted, width: 1.5 });
      box(s, 9.4, y, 3.35, 0.5, { fill: CARD });
      T(s, [{ text: b, options: { bold: true } }, { text: '   ' + l, options: { color: MUTED } }], { x: 9.6, y, w: 3.1, h: 0.5, valign: 'middle', fontSize: 14 });
    }
    T(s, 'Every employee gets a unique extension (1001, 1002 …), a login and the same rules on web and mobile.', { x: 0.7, y: 3.3, w: 12, h: 0.4, fontSize: 15, color: MUTED, italic: true });
    const roles = [
      ['LuCrown', 'Super Admin', 'All branches, telephony, people, all recordings and reports', AMB],
      ['LuBuilding2', 'Branch Admin', 'Own branch: staff, lead import, recordings, reports', IND],
      ['LuUsersRound', 'Team Leader', 'Own team: live status, follow-ups, coaching scores', SKY],
      ['LuHeadset', 'Employee', 'Own leads, calls, follow-ups on web and Flutter app', MINT],
    ];
    for (const [i, [ic, h, d, col]] of roles.entries()) {
      const x = 0.6 + i * 3.08;
      box(s, x, 4.0, 2.88, 2.7, { fill: CARD });
      await tile(s, ic, x + 0.25, 4.25, 0.75, col, HEX.bg);
      T(s, h, { x: x + 0.25, y: 5.15, w: 2.45, h: 0.4, bold: true, fontSize: 18 });
      T(s, d, { x: x + 0.25, y: 5.58, w: 2.45, h: 1.0, fontSize: 14, color: MUTED });
    }
  }

  // 4 ── How a call works ───────────────────────────────────────────────
  {
    const s = slide('How a call works: from ring to record', 'Walk through one incoming call. Routing tries the extension, then the lead owner, then the free colleague who waited longest. The outcome form cannot be dismissed, and the next outgoing call is blocked until it is saved. Everything is saved in one transaction.');
    const steps = [
      ['LuPhoneIncoming', 'Customer calls', 'the one central number'],
      ['LuRoute', 'Smart routing', 'extension, lead owner, next free'],
      ['LuHeadphones', 'Employee talks', 'recording starts by itself'],
      ['LuClipboardCheck', 'Outcome form', 'opens itself, cannot be skipped'],
      ['LuDatabase', 'CRM updated', 'call, lead, timeline, follow-up'],
    ];
    for (const [i, [ic, h, d]] of steps.entries()) {
      const x = 0.6 + i * 2.5;
      box(s, x, 1.45, 2.15, 1.75, { fill: i === 3 ? C.accent5 : CARD });
      await tile(s, ic, x + 0.2, 1.62, 0.6, i === 3 ? AMB : IND, i === 3 ? HEX.bg : 'FFFFFF');
      T(s, String(i + 1), { x: x + 1.55, y: 1.6, w: 0.45, h: 0.5, fontSize: 26, bold: true, color: MUTED, align: 'right' });
      T(s, [{ text: h, options: { bold: true, fontSize: 16, breakLine: true } }, { text: d, options: { fontSize: 13, color: i === 3 ? WHITE : MUTED } }], { x: x + 0.2, y: 2.32, w: 1.85, h: 0.85 });
      if (i < 4) arrow(s, x + 2.17, 2.32, 0.3);
    }
    box(s, 0.6, 3.38, 12.15, 0.45, { fill: C.text1, line: AMB, r: 0.22 });
    T(s, [{ text: 'Nobody free?  ', options: { bold: true, color: AMB } }, { text: 'ARIA, our AI agent, answers if overflow is on. Otherwise a missed call and a call-back task are created, so no customer is forgotten.' }], { x: 0.85, y: 3.38, w: 11.8, h: 0.45, valign: 'middle', fontSize: 14 });
    const pics = [['call_incoming.jpg', 'Incoming call card with caller details'], ['disposition_filled.jpg', 'The outcome form, filled in'], ['lead_timeline.jpg', 'Saved to the customer timeline']];
    for (const [i, [f, cap]] of pics.entries()) {
      const x = 0.6 + i * 4.12;
      shot(s, f, x, 4.03, 3.9, 2.2, { alt: cap });
      T(s, cap, { x, y: 6.3, w: 3.9, h: 0.3, fontSize: 12, color: MUTED });
    }
  }

  // 5 ── Product tour ───────────────────────────────────────────────────
  {
    const s = slide('A live dashboard for every role', 'Show these screens in the live demo. The branch map shows each call travelling from the central lines to the branch that takes it. Leads show owner, extension and next follow-up. Reports export to Excel, CSV and PDF.');
    shot(s, 'map.jpg', 0.6, 1.45, 7.2, 4.43, { alt: '3D branch map of India' });
    T(s, '3D branch map: calls, leads, revenue and conversion per branch, updated live', { x: 0.6, y: 5.98, w: 7.2, h: 0.5, fontSize: 13, color: MUTED });
    shot(s, 'leads_branch.jpg', 8.1, 1.45, 4.65, 2.0, { alt: 'Leads page' });
    T(s, 'Leads with owner, extension, status and next follow-up', { x: 8.1, y: 3.5, w: 4.65, h: 0.3, fontSize: 12, color: MUTED });
    shot(s, 'reports.jpg', 8.1, 3.95, 4.65, 2.0, { alt: 'Reports page' });
    T(s, '7 reports, export to Excel, CSV and PDF', { x: 8.1, y: 6.0, w: 4.65, h: 0.3, fontSize: 12, color: MUTED });
  }

  // 6 ── Mobile ─────────────────────────────────────────────────────────
  {
    const s = slide('In every employee\'s pocket: the Flutter app', 'The Flutter app uses the same server and the same rules. Android is built; iOS needs a Mac to build. Calling from the phone works in Exotel mode; in simulator mode calls are placed from the web app.');
    const ph = [['m1.jpg', 'My day'], ['m2.jpg', 'Leads'], ['m3.jpg', 'Follow-ups'], ['m4.jpg', 'Call history']];
    for (const [i, [f, cap]] of ph.entries()) {
      const x = 0.6 + i * 1.95;
      shot(s, f, x, 1.45, 1.75, 3.72, { alt: cap, frame: i === 0 ? AMB : C.accent5 });
      T(s, cap, { x, y: 5.25, w: 1.75, h: 0.35, fontSize: 14, bold: true, align: 'center' });
    }
    const pts = [
      ['LuSmartphone', 'Same server, same rules', 'One login, one CRM, one set of permissions'],
      ['LuLock', 'Secure by default', 'Login token kept in the phone\'s secure storage'],
      ['LuEyeOff', 'No recordings on the phone', 'Transcripts and audio never reach employees'],
      ['LuBellRing', 'Ready for push alerts', 'Firebase Cloud Messaging built in'],
    ];
    for (const [i, [ic, h, d]] of pts.entries()) {
      const y = 1.45 + i * 1.08;
      await tile(s, ic, 8.6, y, 0.62, i % 2 ? SKY : MINT, HEX.bg);
      T(s, [{ text: h, options: { bold: true, fontSize: 16, breakLine: true } }, { text: d, options: { color: MUTED, fontSize: 14 } }], { x: 9.4, y: y - 0.05, w: 3.4, h: 0.95 });
    }
    pill(s, 'Android built  |  iOS needs a Mac to build', 0.6, 5.85, 7.6, { fill: CARD, color: MUTED, bold: false, size: 14, h: 0.45 });
  }

  // 7 ── Ten rules ──────────────────────────────────────────────────────
  {
    const s = slide('All 10 OK BOZ rules, enforced by the server', 'OK BOZ marked these as mandatory. Our strongest point: the server enforces every one, not just the screen. Hiding a button is never the only protection.');
    const rules = [
      ['Only Super Admin manages telephony', 'Everyone else is refused by the server'],
      ['Exactly two central numbers', 'A third number is rejected'],
      ['No branch numbers or accounts', 'Branches have nowhere to store one'],
      ['Unique login and extension', 'Generated from 1001; duplicates blocked'],
      ['Every answered call recorded', 'Automatic, with no off switch'],
      ['Employees never get recordings', 'Removed from their data; attempts logged'],
      ['Recordings for admins only', 'Super Admin all, Branch Admin own branch'],
      ['Outcome form after every call', 'Next outgoing call blocked until saved'],
      ['Call and follow-up saved to CRM', 'One transaction: all or nothing'],
      ['Branch data isolated', 'Other branches\' records answer "not found"'],
    ];
    for (const [i, [h, d]] of rules.entries()) {
      const col = i % 2, row = Math.floor(i / 2), x = 0.6 + col * 6.15, y = 1.45 + row * 1.06;
      box(s, x, y, 6.0, 0.92, { fill: CARD });
      T(s, String(i + 1).padStart(2, '0'), { x: x + 0.2, y, w: 0.6, h: 0.92, fontSize: 22, bold: true, color: IND, valign: 'middle' });
      T(s, [{ text: h, options: { bold: true, fontSize: 15, breakLine: true } }, { text: d, options: { color: MUTED, fontSize: 13 } }], { x: x + 0.85, y: y + 0.13, w: 4.4, h: 0.7 });
      await tile(s, 'LuCheck', x + 5.38, y + 0.23, 0.46, MINT, HEX.bg);
    }
  }

  // 8 ── Beyond the brief ───────────────────────────────────────────────
  {
    const s = slide('Beyond the brief: six things nobody asked for', 'None of these were required. They are what makes our entry different, so spend time here. ARIA is built and tested with stand-in providers; it has not yet run on a live phone line.');
    const f = [
      ['LuBot', 'ARIA AI voice agent', 'Calls CRM leads in campaigns, books follow-ups for interested customers', AMB, true],
      ['LuPhoneForwarded', 'AI overflow', 'ARIA answers incoming calls when every employee is busy', AMB, true],
      ['LuAudioLines', 'AI call review', 'Transcript, summary, sentiment and a 7-point quality score', IND],
      ['LuWandSparkles', 'Wrap-up copilot', 'Suggests the outcome and next step, with quotes as evidence', IND],
      ['LuFlame', 'Smart lead priority', 'Hot, warm or cold with the reasons shown; clear rules, no black box', SKY],
      ['LuShieldCheck', 'Compliance Centre', 'Do Not Call list, consent, retention, alerts and audit export', MINT],
    ];
    for (const [i, [ic, h, d, col, hot]] of f.entries()) {
      const x = 0.6 + (i % 3) * 4.1, y = 1.45 + Math.floor(i / 3) * 2.68;
      box(s, x, y, 3.9, 2.5, { fill: CARD, line: hot ? AMB : undefined, lw: 1.5 });
      await tile(s, ic, x + 0.3, y + 0.3, 0.8, col, HEX.bg);
      if (hot) pill(s, 'AI', x + 3.0, y + 0.35, 0.65, { fill: AMB, color: BG, size: 12, h: 0.32 });
      T(s, h, { x: x + 0.3, y: y + 1.25, w: 3.4, h: 0.4, bold: true, fontSize: 18 });
      T(s, d, { x: x + 0.3, y: y + 1.68, w: 3.4, h: 0.75, fontSize: 14, color: MUTED });
    }
  }

  // 9 ── ARIA ───────────────────────────────────────────────────────────
  {
    const s = slide('ARIA: an AI caller that follows the rules', 'The Super Admin describes the business and goal in plain words, picks leads from the CRM and previews the list. ARIA calls one lead at a time and writes results back to the same CRM. Every call is checked against five safety rules first. Be honest: built and tested, live line is the next step.');
    shot(s, 'campaign_form.jpg', 0.6, 1.45, 6.4, 3.6, { alt: 'AI campaign setup form' });
    T(s, 'Setting up a campaign in plain words. One red button stops every ARIA call.', { x: 0.6, y: 5.12, w: 6.4, h: 0.35, fontSize: 12, color: MUTED });
    const flow = [['LuMessageSquareText', 'Describe'], ['LuListFilter', 'Pick leads'], ['LuEye', 'Preview'], ['LuBot', 'ARIA calls'], ['LuDatabase', 'CRM updated']];
    for (const [i, [ic, t]] of flow.entries()) {
      const x = 7.35 + i * 1.1;
      await tile(s, ic, x + 0.15, 1.5, 0.6, i === 3 ? AMB : IND, i === 3 ? HEX.bg : 'FFFFFF');
      T(s, t, { x: x - 0.1, y: 2.17, w: 1.1, h: 0.5, fontSize: 12, align: 'center', color: MUTED });
      if (i < 4) arrow(s, x + 0.8, 1.8, 0.25);
    }
    T(s, 'Checked before every single call', { x: 7.35, y: 2.85, w: 5.4, h: 0.4, bold: true, fontSize: 17 });
    const chk = [['LuPower', 'Stop-all switch'], ['LuClock', 'Calling hours 9 am–9 pm'], ['LuBan', 'Do Not Call list'], ['LuGauge', 'Daily call limit'], ['LuCircleCheck', 'Lead still open'], ['LuRepeat', 'Retries only for busy']];
    for (const [i, [ic, t]] of chk.entries()) {
      const x = 7.35 + (i % 2) * 2.75, y = 3.35 + Math.floor(i / 2) * 0.62;
      box(s, x, y, 2.6, 0.5, { fill: CARD, r: 0.25 });
      s.addImage({ data: await icon(ic, HEX.mint), x: x + 0.15, y: y + 0.1, w: 0.3, h: 0.3 });
      T(s, t, { x: x + 0.55, y, w: 2.0, h: 0.5, valign: 'middle', fontSize: 13 });
    }
    box(s, 0.6, 5.75, 12.15, 0.9, { fill: C.text1, line: AMB });
    T(s, [{ text: 'Honest about it:  ', options: { bold: true, color: AMB } }, { text: 'unknown questions go to an approval inbox, "don\'t call me" is always obeyed, and ARIA never claims something was sent or booked when it was not. Built and tested; running on a live line is our next step.' }], { x: 0.85, y: 5.75, w: 11.7, h: 0.9, valign: 'middle', fontSize: 14 });
  }

  // 10 ── AI charts ─────────────────────────────────────────────────────
  {
    const s = slide('AI that explains itself', 'Left: the 7-point quality rubric. The AI judges each check, but our code calculates the score from these fixed weights, and a compliance failure caps it at 40. Right: lead priority is clear rules, not a black box. Base score 30; hot is 60 or more.');
    box(s, 0.6, 1.45, 6.0, 4.6, { fill: CARD });
    s.addChart(pres.charts.DOUGHNUT, [{ name: 'Points', labels: ['Greeting', 'Understood need', 'Explained clearly', 'Handled objections', 'Agreed next step', 'Polite close', 'No false promises'], values: [10, 20, 20, 15, 20, 5, 10] }], {
      x: 0.75, y: 1.55, w: 5.7, h: 4.4, holeSize: 55, chartColors: [HEX.sky, HEX.ind, HEX.violet, HEX.amb, HEX.mint, 'F472B6', HEX.coral],
      showTitle: true, title: 'Call quality score: 100 points', titleColor: HEX.white, titleFontSize: 15,
      showLegend: true, legendPos: 'r', legendColor: HEX.muted, legendFontSize: 12, showValue: true, showPercent: false, dataLabelColor: HEX.bg, dataLabelFontSize: 12, dataLabelFontBold: true, ...CHART_TXT,
    });
    box(s, 6.85, 1.45, 5.9, 4.6, { fill: CARD });
    s.addChart(pres.charts.BAR, [{ name: 'Points', labels: ['Customer interested', 'Asked for a call back', 'Follow-up overdue', 'New, never called', 'Customer called us', 'Deal of ₹1 lakh or more', 'Unanswered calls (max)', 'Not interested'], values: [30, 25, 15, 15, 10, 5, -25, -40] }], {
      x: 7.0, y: 1.55, w: 5.6, h: 4.4, barDir: 'bar', chartColors: [HEX.mint], invertedColors: [HEX.coral],
      showTitle: true, title: 'Lead priority: points per signal', titleColor: HEX.white, titleFontSize: 15,
      showValue: true, dataLabelColor: HEX.white, dataLabelFontSize: 12, dataLabelPosition: 'outEnd', catAxisLabelFontSize: 12, valAxisHidden: true, catAxisLineShow: false, catAxisLabelPos: 'low',
      valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, catAxisOrientation: 'maxMin', barGapWidthPct: 45, ...CHART_TXT,
    });
    const tags = [['LuScale', 'AI judges, our code scores'], ['LuShieldX', 'Compliance miss caps score at 40'], ['LuUserCheck', 'A person always decides']];
    for (const [i, [ic, t]] of tags.entries()) {
      const x = 0.6 + i * 4.1;
      box(s, x, 6.2, 3.9, 0.55, { fill: C.text1, line: IND, r: 0.27 });
      s.addImage({ data: await icon(ic, HEX.amb), x: x + 0.2, y: 6.31, w: 0.33, h: 0.33 });
      T(s, t, { x: x + 0.65, y: 6.2, w: 3.2, h: 0.55, valign: 'middle', fontSize: 14, bold: true });
    }
  }

  // 11 ── Tech stack ────────────────────────────────────────────────────
  {
    const s = slide('Technical approach: the stack', 'The problem statement suggests MERN and Python. We followed MERN with MySQL 8 instead of MongoDB, because the brief requires MySQL and our data is closely linked. Kept the brief\'s Redis, Flutter, Exotel and WebSockets.');
    const layers = [
      ['LuMonitor', 'Web app', ['React 19', 'Vite', 'Tailwind CSS', 'Recharts'], IND],
      ['LuSmartphone', 'Mobile', ['Flutter', 'Android', 'Secure storage'], SKY],
      ['LuServer', 'Server', ['Node.js 24', 'Express', 'Socket.IO'], MINT],
      ['LuDatabase', 'Data', ['MySQL 8', 'Redis', 'Private S3 storage'], AMB],
      ['LuPhone', 'Telephony', ['Exotel', 'WebRTC simulator', 'Twilio (ARIA)'], CORAL],
      ['LuSparkles', 'AI', ['Groq Whisper', 'Open LLM', 'ElevenLabs voice'], IND],
      ['LuCloud', 'Cloud', ['Docker', 'Render', 'Firebase push'], SKY],
    ];
    for (const [i, [ic, h, chips, col]] of layers.entries()) {
      const y = 1.42 + i * 0.72;
      box(s, 0.6, y, 8.1, 0.6, { fill: CARD, r: 0.3 });
      s.addImage({ data: await icon(ic, 'FFFFFF'), x: 0.8, y: y + 0.13, w: 0.34, h: 0.34 });
      T(s, h, { x: 1.3, y, w: 1.4, h: 0.6, valign: 'middle', bold: true, fontSize: 15 });
      let x = 2.75;
      for (const c of chips) { const w = 0.3 + c.length * 0.098; pill(s, c, x, y + 0.11, w, { fill: C.text1, color: WHITE, size: 13, bold: false, h: 0.38, line: col }); x += w + 0.12; }
    }
    box(s, 9.0, 1.42, 3.75, 4.92, { fill: CARD });
    T(s, 'Brief vs ours', { x: 9.25, y: 1.6, w: 3.3, h: 0.4, bold: true, fontSize: 17 });
    const cmp = [['Laravel', 'Node.js + Express', 'MERN, suggested'], ['React / Next.js', 'React', 'Match'], ['MySQL 8 + Redis', 'MySQL 8 + Redis', 'Match'], ['Reverb / WebSockets', 'Socket.IO', 'Match'], ['Exotel or Plivo', 'Exotel', 'Match'], ['AWS or equivalent', 'Docker on Render', 'Equivalent']];
    for (const [i, [b, o, m]] of cmp.entries()) {
      const y = 2.1 + i * 0.7;
      T(s, [{ text: b, options: { color: MUTED, fontSize: 12, breakLine: true } }, { text: o, options: { bold: true, fontSize: 14 } }], { x: 9.25, y, w: 2.2, h: 0.62 });
      T(s, m, { x: 11.3, y, w: 1.3, h: 0.62, fontSize: 12, bold: true, color: m === 'Match' ? MINT : AMB, align: 'right', valign: 'middle' });
    }
    T(s, 'Suggested stack in the problem statement: MERN, Python', { x: 0.6, y: 6.5, w: 12, h: 0.35, fontSize: 13, italic: true, color: MUTED });
  }

  // 12 ── Architecture ──────────────────────────────────────────────────
  {
    const s = slide('Technical approach: architecture', 'One server handles the website, API, live events and calls. Everything that must survive a restart lives outside it: MySQL, Redis and private storage. Every request is checked for identity, role and branch before it touches data.');
    const top = [['LuMonitor', 'Web app', 'React'], ['LuSmartphone', 'Mobile app', 'Flutter'], ['LuPhoneCall', 'Phone network', 'Exotel, Twilio']];
    const bottom = [['LuDatabase', 'MySQL 8', '26 tables'], ['LuZap', 'Redis', 'cache, live events'], ['LuFileLock', 'Private storage', 'call recordings']];
    const col = [0.9, 3.55, 6.2];
    for (const [i, [ic, h, d]] of top.entries()) {
      box(s, col[i], 1.45, 2.4, 0.95, { fill: CARD });
      await tile(s, ic, col[i] + 0.18, 1.62, 0.6, IND);
      T(s, [{ text: h, options: { bold: true, breakLine: true } }, { text: d, options: { color: MUTED, fontSize: 12 } }], { x: col[i] + 0.9, y: 1.6, w: 1.45, h: 0.7, fontSize: 15 });
      s.addShape(pres.shapes.LINE, { x: col[i] + 1.2, y: 2.42, w: 0, h: 0.45, line: { color: HEX.muted, width: 1.5, endArrowType: 'triangle', beginArrowType: 'triangle' } });
    }
    box(s, 0.6, 2.92, 8.3, 2.05, { fill: C.accent5 });
    T(s, 'MY CONNECT server  (Node.js, Express, Socket.IO)', { x: 0.85, y: 3.02, w: 7.8, h: 0.4, bold: true, fontSize: 16 });
    const mods = [['API', 'role and branch checks'], ['Call engine', 'routing, call status'], ['ARIA', 'campaigns, overflow'], ['Jobs', 'recordings, AI review']];
    for (const [i, [h, d]] of mods.entries()) {
      const x = 0.85 + i * 1.98;
      box(s, x, 3.52, 1.82, 1.25, { fill: CARD });
      T(s, [{ text: h, options: { bold: true, fontSize: 15, breakLine: true } }, { text: d, options: { fontSize: 12, color: MUTED } }], { x: x + 0.15, y: 3.65, w: 1.55, h: 1.0 });
    }
    for (const [i, [ic, h, d]] of bottom.entries()) {
      s.addShape(pres.shapes.LINE, { x: col[i] + 1.2, y: 5.0, w: 0, h: 0.45, line: { color: HEX.muted, width: 1.5, endArrowType: 'triangle', beginArrowType: 'triangle' } });
      box(s, col[i], 5.48, 2.4, 0.95, { fill: CARD });
      await tile(s, ic, col[i] + 0.18, 5.65, 0.6, AMB, HEX.bg);
      T(s, [{ text: h, options: { bold: true, breakLine: true } }, { text: d, options: { color: MUTED, fontSize: 12 } }], { x: col[i] + 0.9, y: 5.63, w: 1.45, h: 0.7, fontSize: 15 });
    }
    T(s, 'Every request', { x: 9.35, y: 1.45, w: 3.4, h: 0.45, bold: true, fontSize: 18 });
    const req = [['LuKeyRound', 'Who are you?', 'session checked'], ['LuIdCard', 'What is your role?', 'route allowed?'], ['LuFilter', 'Which branch?', 'query limited to it'], ['LuRadio', 'Push the change', 'dashboards update live']];
    for (const [i, [ic, h, d]] of req.entries()) {
      const y = 2.05 + i * 1.08;
      await tile(s, ic, 9.35, y, 0.62, i === 2 ? MINT : IND, i === 2 ? HEX.bg : 'FFFFFF');
      T(s, [{ text: h, options: { bold: true, fontSize: 15, breakLine: true } }, { text: d, options: { color: MUTED, fontSize: 13 } }], { x: 10.15, y: y - 0.02, w: 2.6, h: 0.75 });
      if (i < 3) s.addShape(pres.shapes.LINE, { x: 9.66, y: y + 0.66, w: 0, h: 0.38, line: { color: HEX.muted, width: 1.25, endArrowType: 'triangle' } });
    }
  }

  // 13 ── Security ──────────────────────────────────────────────────────
  {
    const s = slide('Secure by design', 'Judges are told to look at security. The main idea: the server checks every request. Other branches\' records return "not found", so they cannot even be discovered. We provide tools that support Indian calling and privacy rules; we do not claim certification.');
    const sec = [
      ['LuKeyRound', 'Passwords', 'Salted scrypt hashes; 8 failed tries lock for 15 min'],
      ['LuCookie', 'Sessions', 'Hashed, revocable, HttpOnly cookie, 7-day expiry'],
      ['LuFilter', 'Branch isolation', 'One filter on every query; fails closed'],
      ['LuFileAudio', 'Recordings', 'No public links; role and branch checked; plays logged'],
      ['LuLockKeyhole', 'Provider secrets', 'AES-256-GCM encrypted, shown masked'],
      ['LuWebhook', 'Webhooks', 'Exotel secret token, Twilio signature check'],
      ['LuShieldHalf', 'Web attacks', 'SQL injection, CSRF and XSS protections, strict headers'],
      ['LuScrollText', 'Audit log', 'Telephony, users, plays, exports, compliance'],
    ];
    for (const [i, [ic, h, d]] of sec.entries()) {
      const x = 0.6 + (i % 4) * 3.07, y = 1.45 + Math.floor(i / 4) * 2.0;
      box(s, x, y, 2.9, 1.85, { fill: CARD });
      await tile(s, ic, x + 0.22, y + 0.22, 0.58, i === 2 ? MINT : IND, i === 2 ? HEX.bg : 'FFFFFF');
      T(s, h, { x: x + 0.95, y: y + 0.22, w: 1.85, h: 0.58, valign: 'middle', bold: true, fontSize: 16 });
      T(s, d, { x: x + 0.22, y: y + 0.92, w: 2.5, h: 0.85, fontSize: 13, color: MUTED });
    }
    shot(s, 'isolation_404.jpg', 0.6, 5.5, 3.2, 1.3, { alt: 'Lead not found for another branch' });
    T(s, [{ text: 'Try to open another branch\'s lead?  ', options: { bold: true } }, { text: '"Lead not found". Employees asking for a recording get refused, and the attempt lands in the audit log.', options: { color: MUTED } }], { x: 4.05, y: 5.55, w: 8.7, h: 1.2, fontSize: 15, valign: 'middle' });
  }

  // 14 ── Feasibility ───────────────────────────────────────────────────
  {
    const s = slide('Feasibility and viability', 'Feasible: it is built, deployed and tested, and real Exotel calls worked on a trial account on 8 and 10 December. Viable: one Docker container on any cloud, no special hardware, pay-per-use telephony and AI. Be ready to discuss the risks on the right.');
    const stats = [['7/7', 'modules built'], ['10/10', 'rules enforced'], ['160+', 'back-end tests'], ['2', 'real Exotel call tests']];
    for (const [i, [n, l]] of stats.entries()) {
      const x = 0.6 + i * 1.95;
      box(s, x, 1.45, 1.8, 1.45, { fill: CARD });
      T(s, n, { x, y: 1.55, w: 1.8, h: 0.8, align: 'center', fontSize: 34, bold: true, color: i === 3 ? AMB : WHITE });
      T(s, l, { x: x + 0.1, y: 2.33, w: 1.6, h: 0.5, align: 'center', fontSize: 13, color: MUTED });
    }
    box(s, 0.6, 3.05, 7.65, 3.7, { fill: CARD });
    s.addChart(pres.charts.BAR, [{ name: 'Automated checks', labels: ['Back-end tests', 'AI studio API checks', 'Mobile app tests'], values: [163, 116, 9] }], {
      x: 0.75, y: 3.15, w: 4.0, h: 3.5, barDir: 'col', chartColors: [HEX.ind], showTitle: true, title: 'Automated checks', titleColor: HEX.white, titleFontSize: 14,
      showValue: true, dataLabelColor: HEX.white, dataLabelPosition: 'outEnd', dataLabelFontSize: 13, catAxisLabelFontSize: 11, valAxisHidden: true,
      valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, barGapWidthPct: 60, ...CHART_TXT,
    });
    const ok = ['Live on the cloud with demo data', 'Outgoing and incoming Exotel calls verified on trial', 'Runs as one Docker container anywhere', 'No special hardware: browser and Android', 'Pay-per-use telephony and AI, no PBX box'];
    for (const [i, t] of ok.entries()) {
      const y = 3.3 + i * 0.66;
      s.addImage({ data: await icon('LuCircleCheck', HEX.mint), x: 4.9, y: y + 0.03, w: 0.32, h: 0.32 });
      T(s, t, { x: 5.32, y, w: 2.8, h: 0.6, fontSize: 13 });
    }
    T(s, 'Risks and how we handle them', { x: 8.5, y: 1.45, w: 4.3, h: 0.45, bold: true, fontSize: 17 });
    const risks = [['Telecom KYC', 'Standard Exotel onboarding'], ['Provider outage', 'CRM keeps working; Plivo backup planned'], ['AI mistakes', 'AI only advises; a person decides'], ['Spam complaints', 'DND list, calling hours, daily limits'], ['Growth', 'Data outside the server; Redis to scale out']];
    for (const [i, [r, m]] of risks.entries()) {
      const y = 2.0 + i * 0.95;
      box(s, 8.5, y, 4.25, 0.82, { fill: CARD });
      T(s, [{ text: r, options: { bold: true, color: CORAL, fontSize: 14, breakLine: true } }, { text: m, options: { fontSize: 13 } }], { x: 8.7, y: y + 0.08, w: 3.95, h: 0.7 });
    }
  }

  // 15 ── Impact ────────────────────────────────────────────────────────
  {
    const s = slide('Impact and benefits', 'Talk about each audience. Then the comparison: today a company stitches together a dialler, spreadsheets and a recording folder. MY CONNECT does it in one system, so the result of a call cannot get lost between tools.');
    const aud = [
      ['LuBriefcase', 'Management', 'One live view of every branch, call and lead', AMB],
      ['LuHeadset', 'Employees', 'One screen to call, log and follow up', IND],
      ['LuSmile', 'Customers', 'One number to call, no forgotten call-backs', MINT],
      ['LuTrendingUp', 'Business', 'Fewer missed leads, coaching from real scores', SKY],
    ];
    for (const [i, [ic, h, d, col]] of aud.entries()) {
      const y = 1.45 + i * 1.32;
      box(s, 0.6, y, 5.4, 1.18, { fill: CARD });
      await tile(s, ic, 0.82, y + 0.22, 0.74, col, HEX.bg);
      T(s, [{ text: h, options: { bold: true, fontSize: 17, breakLine: true } }, { text: d, options: { fontSize: 14, color: MUTED } }], { x: 1.8, y: y + 0.17, w: 4.1, h: 0.9 });
    }
    box(s, 6.3, 1.45, 6.45, 5.15, { fill: CARD });
    const head = ['', 'Dialler + Excel', 'MY CONNECT'];
    const rows = [['One number for all branches', 0], ['Calls linked to the customer', 0], ['Outcome always recorded', 0], ['Branch-level data control', 0], ['Recordings locked to admins', 0], ['AI quality review', 0], ['AI calls and overflow', 0]];
    T(s, head[1], { x: 9.55, y: 1.6, w: 1.5, h: 0.45, fontSize: 13, color: MUTED, align: 'center', bold: true });
    box(s, 11.15, 1.55, 1.45, 4.9, { fill: C.accent5, r: 0.12 });
    T(s, head[2], { x: 11.15, y: 1.6, w: 1.45, h: 0.45, fontSize: 13, bold: true, align: 'center' });
    for (const [i, [r]] of rows.entries()) {
      const y = 2.12 + i * 0.6;
      T(s, r, { x: 6.55, y, w: 3.0, h: 0.5, fontSize: 14, valign: 'middle' });
      s.addImage({ data: await icon(i < 1 ? 'LuX' : 'LuX', HEX.coral), x: 10.15, y: y + 0.1, w: 0.3, h: 0.3 });
      s.addImage({ data: await icon('LuCheck', HEX.mint), x: 11.72, y: y + 0.08, w: 0.32, h: 0.32 });
    }
    T(s, 'Supports SDG 8 (decent work and growth) and SDG 9 (industry and innovation)', { x: 0.6, y: 6.75, w: 12, h: 0.25, fontSize: 12, color: MUTED, italic: true });
  }

  // 16 ── Film + live ───────────────────────────────────────────────────
  {
    const s = slide('See it working', 'Play the 3-minute film if the internet is slow, or skip straight to the live demo. Scan the QR code to open the live site. The server sleeps when idle, so open it 10 minutes early.');
    const poster = 'data:image/jpeg;base64,' + fs.readFileSync(A('film_poster.jpg')).toString('base64');
    box(s, 0.6, 1.45, 8.0, 4.56, { fill: C.accent5, r: 0.1 });
    s.addMedia({ type: 'video', path: A('film.mp4'), x: 0.66, y: 1.51, w: 7.88, h: 4.44, cover: poster });
    T(s, 'MY CONNECT, the 3-minute film. Click to play.', { x: 0.6, y: 6.1, w: 8, h: 0.35, fontSize: 13, color: MUTED });
    box(s, 8.95, 1.45, 3.8, 5.0, { fill: CARD });
    box(s, 9.65, 1.7, 2.4, 2.4, { fill: WHITE, r: 0.1 });
    s.addImage({ path: A('qr.png'), x: 9.8, y: 1.85, w: 2.1, h: 2.1, altText: 'QR code for the live site' });
    T(s, 'Scan to see it live', { x: 8.95, y: 4.2, w: 3.8, h: 0.4, align: 'center', bold: true, fontSize: 17 });
    T(s, [{ text: 'myconnect-cnvl.onrender.com', options: { breakLine: true, hyperlink: { url: 'https://myconnect-cnvl.onrender.com' }, color: SKY } }, { text: 'How a call flows, and who sees what', options: { color: MUTED } }], { x: 9.15, y: 4.65, w: 3.4, h: 0.8, align: 'center', fontSize: 14 });
    pill(s, 'Customer phone: /phone', 9.3, 5.65, 3.1, { fill: C.text1, line: AMB, size: 13, color: AMB });
  }

  // 17 ── Roadmap ───────────────────────────────────────────────────────
  {
    const s = slide('What comes next', 'Phase 1 is done. Phase 2 needs accounts and approvals rather than new code. Phase 3 is our roadmap; none of it is built yet, so present it as plans.');
    s.addShape(pres.shapes.LINE, { x: 0.9, y: 2.05, w: 11.6, h: 0, line: { color: HEX.muted, width: 2, dashType: 'dash' } });
    const ph = [
      ['Phase 1: built', 'Done', MINT, ['Web app for 4 roles', 'Exotel calling and recording', 'CRM, reports, exports', 'AI review and ARIA', 'Flutter app for Android']],
      ['Phase 2: go live', 'Needs accounts', AMB, ['Exotel KYC for full calling', 'ARIA on a live line', 'Push notifications (Firebase)', 'iOS build and store release', 'Cloud recording bucket']],
      ['Phase 3: grow', 'Ideas', SKY, ['ARIA in Tamil and Hindi', 'WhatsApp and SMS follow-ups', 'Supervisor listen-in and whisper', 'Plivo as a backup provider', 'Two-step sign-in and SSO']],
    ];
    for (const [i, [h, tag, col, items]] of ph.entries()) {
      const x = 0.6 + i * 4.1;
      s.addShape(pres.shapes.OVAL, { x: x + 0.15, y: 1.82, w: 0.46, h: 0.46, fill: { color: col }, line: { color: BG, width: 3 } });
      T(s, String(i + 1), { x: x + 0.15, y: 1.82, w: 0.46, h: 0.46, align: 'center', valign: 'middle', bold: true, color: BG, fontSize: 15 });
      box(s, x, 2.55, 3.9, 4.2, { fill: CARD, line: i === 0 ? MINT : undefined });
      T(s, h, { x: x + 0.3, y: 2.75, w: 2.6, h: 0.45, bold: true, fontSize: 19 });
      pill(s, tag, x + 2.45, 2.78, 1.25, { fill: col, color: BG, size: 12, h: 0.36 });
      for (const [j, t] of items.entries()) {
        const y = 3.45 + j * 0.62;
        s.addImage({ data: await icon(i === 0 ? 'LuCircleCheck' : i === 1 ? 'LuKeyRound' : 'LuLightbulb', i === 0 ? HEX.mint : i === 1 ? HEX.amb : HEX.sky), x: x + 0.3, y: y + 0.05, w: 0.3, h: 0.3 });
        T(s, t, { x: x + 0.75, y, w: 3.0, h: 0.45, fontSize: 14, valign: 'middle' });
      }
    }
  }

  // 18 ── References ────────────────────────────────────────────────────
  {
    const s = slide('References and links', 'Everything we used is open and documented. The problem statement is the final authority for requirements.');
    const refs = [
      ['LuFileText', 'OK BOZ problem statement CS-03', 'Enterprise Telecalling ERP & CRM Platform, Innovex'],
      ['LuPhone', 'Exotel developer documentation', 'developer.exotel.com: calls, recordings, webhooks'],
      ['LuBan', 'TRAI National Customer Preference Register', 'India\'s Do Not Disturb rules for telemarketing'],
      ['LuScale', 'Digital Personal Data Protection Act, 2023', 'Consent and retention of personal data'],
      ['LuBookOpen', 'Official documentation', 'React, Node.js, Express, MySQL 8, Redis, Flutter, Socket.IO'],
      ['LuSparkles', 'AI providers', 'Groq (Whisper speech-to-text), ElevenLabs voice, Twilio'],
    ];
    for (const [i, [ic, h, d]] of refs.entries()) {
      const y = 1.45 + i * 0.88;
      await tile(s, ic, 0.6, y + 0.04, 0.62, IND);
      T(s, [{ text: h, options: { bold: true, fontSize: 15, breakLine: true } }, { text: d, options: { color: MUTED, fontSize: 13 } }], { x: 1.42, y, w: 6.2, h: 0.8 });
    }
    const links = [['LuGlobe', 'Live demo', 'myconnect-cnvl.onrender.com', 'https://myconnect-cnvl.onrender.com'], ['LuGithub', 'Source code', 'github.com/RahulR1826/my-connect', 'https://github.com/RahulR1826/my-connect'], ['LuSmartphone', 'Customer phone', 'myconnect-cnvl.onrender.com/phone', 'https://myconnect-cnvl.onrender.com/phone']];
    for (const [i, [ic, h, t, url]] of links.entries()) {
      const y = 1.45 + i * 1.72;
      box(s, 8.0, y, 4.75, 1.55, { fill: CARD });
      await tile(s, ic, 8.25, y + 0.25, 0.7, i === 0 ? AMB : IND, i === 0 ? HEX.bg : 'FFFFFF');
      T(s, h, { x: 9.15, y: y + 0.22, w: 3.4, h: 0.4, bold: true, fontSize: 17 });
      T(s, t, { x: 9.15, y: y + 0.65, w: 3.5, h: 0.7, fontSize: 13, color: SKY, hyperlink: { url } });
    }
  }

  // 19 ── Thank you ─────────────────────────────────────────────────────
  {
    const s = pres.addSlide({ masterName: 'COVER' });
    s.addNotes('Close with the tagline and invite questions. Keep the QR on screen so judges can try it.');
    s.addImage({ data: 'image/png;base64,' + (await sharp(fs.readFileSync(path.join(__dirname, '../../video/media/logo.svg'))).resize(512).png().toBuffer()).toString('base64'), x: 0.8, y: 1.0, w: 1.2, h: 1.2, altText: 'MY CONNECT logo' });
    T(s, 'Thank you', { x: 0.8, y: 2.45, w: 7.5, h: 1.2, fontSize: 64, bold: true, fontFace: 'Arial' });
    T(s, 'Every call, accounted for.', { x: 0.8, y: 3.65, w: 7.5, h: 0.6, fontSize: 26, color: AMB, italic: true });
    T(s, 'Questions?', { x: 0.8, y: 4.45, w: 7.5, h: 0.5, fontSize: 20, color: MUTED });
    T(s, [{ text: 'Team ATMEN', options: { bold: true, breakLine: true, fontSize: 18 } }, { text: 'Rahul R (Team Leader)  |  Naren Krishna Perumal A  |  Pranav M  |  Sakasrajithan S', options: { color: MUTED, fontSize: 14 } }], { x: 0.8, y: 5.55, w: 8.5, h: 0.9 });
    box(s, 9.5, 1.6, 3.0, 3.0, { fill: WHITE, r: 0.14 });
    s.addImage({ path: A('qr.png'), x: 9.7, y: 1.8, w: 2.6, h: 2.6, altText: 'QR code for the live site' });
    T(s, 'Try MY CONNECT live', { x: 9.2, y: 4.75, w: 3.6, h: 0.4, align: 'center', bold: true, fontSize: 16 });
    T(s, 'myconnect-cnvl.onrender.com', { x: 9.2, y: 5.15, w: 3.6, h: 0.4, align: 'center', fontSize: 14, color: SKY, hyperlink: { url: 'https://myconnect-cnvl.onrender.com' } });
  }

  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  console.log('wrote', OUT);
})().catch(e => { console.error(e); process.exit(1); });
