import { normalizeNumber } from './twilioService.js';

// RFC 4180 quoting, escaped quotes, CRLF, BOM and embedded newlines.
export function parseContacts(csv) {
  const rows = parseCsvRows(csv);
  const headers = (rows.shift() || []).map(h => h.toLowerCase().replace(/[\s_-]/g, ''));
  const phoneIndex = headers.findIndex(h => ['phone', 'phonenumber', 'mobile', 'number'].includes(h));
  if (phoneIndex < 0) throw Object.assign(new Error('CSV needs a phone column (name,phone,company,role)'), { status: 400 });
  const seen = new Set(), contacts = [], errors = [];
  rows.forEach((r, i) => {
    const phone = normalizeNumber(r[phoneIndex]);
    if (!phone) { errors.push(`Row ${i + 2}: invalid phone number`); return; }
    if (seen.has(phone)) { errors.push(`Row ${i + 2}: duplicate phone number`); return; }
    seen.add(phone);
    const get = k => r[headers.indexOf(k)] || '';
    contacts.push({ phone, name: get('name') || get('customername') || 'there', company: get('company'), role: get('role') });
  });
  if (contacts.length > 10000) throw Object.assign(new Error('Import at most 10,000 contacts at once'), { status: 400 });
  return { contacts, errors, totalRows: rows.length };
}

/** Generic RFC 4180 parser: returns non-empty rows as arrays of trimmed fields (header row included). */
export function parseCsvRows(csv) {
  if (typeof csv !== 'string' || csv.length > 5_000_000) throw Object.assign(new Error('CSV must be text under 5 MB'), { status: 400 });
  const rows = []; let row = [], field = '', quoted = false;
  const input = csv.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '"') {
      if (quoted && input[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (c === ',' && !quoted) { row.push(field.trim()); field = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && input[i + 1] === '\n') i++;
      row.push(field.trim()); if (row.some(Boolean)) rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (quoted) throw Object.assign(new Error('CSV contains an unclosed quoted field'), { status: 400 });
  row.push(field.trim()); if (row.some(Boolean)) rows.push(row);
  return rows;
}
