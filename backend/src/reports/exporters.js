// Render a report table to CSV, Excel or PDF. All three share one formatter so the
// numbers match what the screen shows.
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

/** Datetimes are printed in the viewer's timezone (tz = minutes east of UTC). */
export function formatCell(value, type, { tz = 330, pdf = false } = {}) {
  if (value === null || value === undefined || value === '') return '';
  switch (type) {
    case 'int': return String(value);
    case 'percent': return `${value}%`;
    case 'duration': {
      const s = Math.round(value);
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
      return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
    }
    case 'money': return `${pdf ? 'Rs ' : '₹'}${Math.round(value).toLocaleString('en-IN')}`;
    case 'datetime': {
      const d = new Date(new Date(value).getTime() + tz * 60000);
      if (Number.isNaN(d.getTime())) return '';
      const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
      let h = d.getUTCHours(); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12;
      return `${String(d.getUTCDate()).padStart(2, '0')} ${mon} ${d.getUTCFullYear()}, ${h}:${String(d.getUTCMinutes()).padStart(2, '0')} ${ap}`;
    }
    default: return String(value);
  }
}

const summaryText = (s, tz, pdf) => (s.type ? formatCell(s.value, s.type, { tz, pdf }) : String(s.value));

/** Spreadsheet apps execute cells starting with = + - @ — neutralise them (CSV injection). */
function safeCsv(text) {
  let t = String(text);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function toCsv(report, meta) {
  const lines = [report.columns.map(c => safeCsv(c.label)).join(',')];
  for (const row of report.rows) {
    lines.push(report.columns.map(c => {
      const v = row[c.key];
      // Keep numbers numeric so spreadsheets can sum them; durations as seconds would confuse, so format those.
      if (['int', 'percent'].includes(c.type) && typeof v === 'number') return String(v);
      if (c.type === 'money' && typeof v === 'number') return String(Math.round(v));
      return safeCsv(formatCell(v, c.type, meta));
    }).join(','));
  }
  return Buffer.from(`﻿${lines.join('\r\n')}\r\n`, 'utf8');
}

export async function toXlsx(report, meta) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MY CONNECT';
  wb.created = new Date();
  const ws = wb.addWorksheet(report.title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 4 }] });
  const n = report.columns.length;

  ws.mergeCells(1, 1, 1, n);
  ws.getCell(1, 1).value = report.title;
  ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: 'FF18212B' } };
  ws.mergeCells(2, 1, 2, n);
  ws.getCell(2, 1).value = meta.subtitle;
  ws.getCell(2, 1).font = { size: 10, color: { argb: 'FF69747F' } };
  ws.mergeCells(3, 1, 3, n);
  ws.getCell(3, 1).value = report.summary.map(s => `${s.label}: ${summaryText(s, meta.tz, false)}`).join('    ');
  ws.getCell(3, 1).font = { size: 10, bold: true, color: { argb: 'FF0E7C66' } };

  const header = ws.getRow(4);
  report.columns.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.label;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF18212B' } };
    cell.alignment = { vertical: 'middle', horizontal: ['int', 'percent', 'duration', 'money'].includes(c.type) ? 'right' : 'left' };
  });
  header.height = 20;

  report.rows.forEach((row, r) => {
    const xr = ws.getRow(5 + r);
    report.columns.forEach((c, i) => {
      const cell = xr.getCell(i + 1);
      const v = row[c.key];
      if (v === null || v === undefined || v === '') return;
      if (c.type === 'int') { cell.value = Number(v); cell.numFmt = '0'; }
      else if (c.type === 'percent') { cell.value = Number(v) / 100; cell.numFmt = '0.0%'; }
      else if (c.type === 'duration') { cell.value = Number(v) / 86400; cell.numFmt = '[h]:mm:ss'; }
      else if (c.type === 'money') { cell.value = Number(v); cell.numFmt = '"₹"#,##,##0'; }
      else if (c.type === 'datetime') { cell.value = new Date(new Date(v).getTime() + meta.tz * 60000); cell.numFmt = 'dd mmm yyyy, h:mm AM/PM'; }
      else cell.value = String(v);
    });
    if (r % 2 === 1) xr.eachCell(cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF6F7F4' } }; });
  });

  report.columns.forEach((c, i) => {
    const longest = Math.max(c.label.length, ...report.rows.slice(0, 300).map(r => formatCell(r[c.key], c.type, meta).length));
    ws.getColumn(i + 1).width = Math.min(c.wide ? 60 : 36, Math.max(8, longest + 2));
  });
  if (report.rows.length) ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + report.rows.length, column: n } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** A4 landscape table with a repeating header row and page numbers. */
export function toPdf(report, meta) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true, info: { Title: report.title, Author: 'MY CONNECT' } });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const INK = '#18212B', MUTED = '#69747F', TEAL = '#0E7C66', RULE = '#DCDFD8';
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = doc.page.height - doc.page.margins.bottom - 18;

    doc.fillColor(TEAL).font('Helvetica-Bold').fontSize(9).text('MY CONNECT', left, 36);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(18).text(report.title, left, 50);
    doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(meta.subtitle, left, 74, { width });

    // Summary strip
    let y = 96;
    const boxW = Math.min(150, width / Math.max(1, report.summary.length));
    report.summary.forEach((s, i) => {
      const x = left + i * boxW;
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(s.label, x, y, { width: boxW - 8 });
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(14).text(summaryText(s, meta.tz, true), x, y + 11, { width: boxW - 8 });
    });
    y += 42;

    // Column widths: proportional to content, wide columns get more.
    const sample = report.rows.slice(0, 200);
    const weights = report.columns.map(c => {
      const len = Math.max(c.label.length, ...sample.map(r => formatCell(r[c.key], c.type, { ...meta, pdf: true }).length));
      return Math.min(c.wide ? 46 : 26, Math.max(5, len)) + 1;
    });
    const total = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map(w => (w / total) * width);
    const numeric = c => ['int', 'percent', 'duration', 'money'].includes(c.type);
    const FS = report.columns.length > 11 ? 7 : 8;

    const drawHeader = () => {
      doc.rect(left, y, width, 18).fill(INK);
      let x = left;
      report.columns.forEach((c, i) => {
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(FS).text(c.label, x + 4, y + 5, { width: widths[i] - 8, align: numeric(c) ? 'right' : 'left', lineBreak: false, ellipsis: true });
        x += widths[i];
      });
      y += 18;
    };
    drawHeader();

    if (!report.rows.length) {
      doc.fillColor(MUTED).font('Helvetica').fontSize(10).text('No records in this period.', left, y + 12);
    }
    report.rows.forEach((row, r) => {
      const cells = report.columns.map(c => formatCell(row[c.key], c.type, { ...meta, pdf: true }));
      doc.font('Helvetica').fontSize(FS);
      const h = Math.max(16, ...cells.map((t, i) => (report.columns[i].wide ? doc.heightOfString(t, { width: widths[i] - 8 }) + 8 : 16)));
      if (y + h > bottom) { doc.addPage(); y = doc.page.margins.top; drawHeader(); }
      if (r % 2 === 1) doc.rect(left, y, width, h).fill('#F6F7F4');
      let x = left;
      cells.forEach((t, i) => {
        const c = report.columns[i];
        doc.fillColor(INK).font('Helvetica').fontSize(FS).text(t, x + 4, y + 4, c.wide ? { width: widths[i] - 8 } : { width: widths[i] - 8, align: numeric(c) ? 'right' : 'left', lineBreak: false, ellipsis: true });
        x += widths[i];
      });
      doc.moveTo(left, y + h).lineTo(left + width, y + h).lineWidth(0.5).strokeColor(RULE).stroke();
      y += h;
    });
    if (report.truncated) doc.fillColor(MUTED).fontSize(8).text(`Showing the first ${report.rows.length} rows. Narrow the dates for the rest.`, left, y + 8);

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      const keep = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // writing inside the margin would otherwise start a new page
      doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
        .text(`${meta.generatedLine}   Page ${i + 1} of ${range.count}`, left, doc.page.height - keep - 4, { width, align: 'right', lineBreak: false });
      doc.page.margins.bottom = keep;
    }
    doc.end();
  });
}
