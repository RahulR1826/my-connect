// Parses Excel (.xlsx) and CSV lead files into validated rows with per-row errors.
import ExcelJS from 'exceljs';
import { parseCsvRows } from './csvService.js';
import { normalizeNumber } from './twilioService.js';
import { httpError } from '../utils/httpError.js';

export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

const HEADER_ALIASES = {
  name: ['name', 'customername', 'fullname', 'leadname', 'contactname', 'customer', 'client', 'clientname'],
  phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'mobileno', 'number', 'contact', 'contactnumber', 'phoneno', 'whatsapp'],
  email: ['email', 'emailid', 'emailaddress', 'mail'],
  company: ['company', 'companyname', 'organisation', 'organization', 'business', 'firm'],
  city: ['city', 'location', 'town', 'place'],
  priority: ['priority', 'temperature', 'leadpriority', 'rating'],
  notes: ['notes', 'note', 'remarks', 'remark', 'comment', 'comments', 'description', 'requirement'],
  dealValue: ['dealvalue', 'value', 'amount', 'budget', 'expectedvalue'],
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normHeader = h => String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function detectFormat(filename = '', mimetype = '') {
  const name = filename.toLowerCase();
  if (name.endsWith('.xlsx') || mimetype.includes('spreadsheetml')) return 'xlsx';
  if (name.endsWith('.csv') || mimetype.includes('csv') || mimetype === 'text/plain') return 'csv';
  if (name.endsWith('.xls')) throw httpError(400, 'Old .xls files are not supported. Save the sheet as .xlsx or .csv and upload again.');
  throw httpError(400, 'Upload an Excel (.xlsx) or CSV (.csv) file');
}

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if (value instanceof Date) return value.toISOString();
    if ('result' in value) return cellText(value.result);              // formula
    if ('text' in value) return cellText(value.text);                  // hyperlink
    if (Array.isArray(value.richText)) return value.richText.map(r => r.text).join('');
    return '';
  }
  // Phone numbers typed into Excel arrive as numbers; avoid exponent notation.
  if (typeof value === 'number') return Number.isInteger(value) ? value.toFixed(0) : String(value);
  return String(value).trim();
}

async function readXlsx(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw httpError(400, 'This file could not be read as an Excel workbook'); }
  const sheet = wb.worksheets.find(ws => ws.actualRowCount > 0);
  if (!sheet) throw httpError(400, 'The workbook has no data');
  const rows = [];
  sheet.eachRow({ includeEmpty: false }, row => {
    const values = [];
    for (let c = 1; c <= row.cellCount; c++) values.push(cellText(row.getCell(c).value).trim());
    if (values.some(Boolean)) rows.push(values);
  });
  return rows;
}

/**
 * @returns {{ rows: Array<{rowNumber,name,phone,email,company,city,priority,notes,dealValue}>, errors: Array<{rowNumber,message}>, totalRows: number, format: string }}
 */
export async function parseLeadFile(buffer, filename, mimetype) {
  if (!buffer?.length) throw httpError(400, 'The uploaded file is empty');
  if (buffer.length > MAX_IMPORT_BYTES) throw httpError(400, 'The file must be under 5 MB');
  const format = detectFormat(filename, mimetype);
  const raw = format === 'xlsx' ? await readXlsx(buffer) : parseCsvRows(buffer.toString('utf8'));
  if (raw.length < 2) throw httpError(400, 'The file needs a header row and at least one lead');

  const headers = raw[0].map(normHeader);
  const col = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = headers.findIndex(h => aliases.includes(h));
    if (idx >= 0) col[field] = idx;
  }
  if (col.phone === undefined) {
    throw httpError(400, 'The file needs a phone column (accepted headers: phone, mobile, contact number). Recommended columns: name, phone, email, company, city, priority, notes');
  }

  const dataRows = raw.slice(1);
  if (dataRows.length > MAX_IMPORT_ROWS) throw httpError(400, `Import at most ${MAX_IMPORT_ROWS} leads per file`);

  const rows = [], errors = [], seen = new Map();
  dataRows.forEach((r, i) => {
    const rowNumber = i + 2;
    const get = f => (col[f] === undefined ? '' : (r[col[f]] || '').trim());
    const phone = normalizeNumber(get('phone'));
    if (!phone) { errors.push({ rowNumber, message: `Invalid or missing phone number "${get('phone')}"` }); return; }
    if (seen.has(phone)) { errors.push({ rowNumber, message: `Duplicate of row ${seen.get(phone)} (${phone})` }); return; }
    const email = get('email');
    if (email && !EMAIL_RE.test(email)) { errors.push({ rowNumber, message: `Invalid email "${email}"` }); return; }
    const priorityRaw = get('priority').toLowerCase();
    const priority = ['hot', 'warm', 'cold'].includes(priorityRaw) ? priorityRaw : priorityRaw === 'high' ? 'hot' : priorityRaw === 'low' ? 'cold' : 'warm';
    const dealRaw = get('dealValue').replace(/[₹,\s]|rs\.?|inr/gi, '');
    const dealValue = dealRaw && Number.isFinite(Number(dealRaw)) && Number(dealRaw) >= 0 ? Number(dealRaw) : null;
    seen.set(phone, rowNumber);
    rows.push({
      rowNumber, phone, priority, dealValue,
      name: (get('name') || 'Unknown').slice(0, 100),
      email: email ? email.toLowerCase().slice(0, 160) : null,
      company: get('company').slice(0, 120) || null,
      city: get('city').slice(0, 60) || null,
      notes: get('notes').slice(0, 1000) || null,
    });
  });
  return { rows, errors, totalRows: dataRows.length, format };
}
