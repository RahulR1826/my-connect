export const ROLE_LABEL = { super_admin: 'Super Admin', branch_admin: 'Branch Admin', team_leader: 'Team Leader', employee: 'Employee' };

export const STATUS_LABEL = {
  new: 'New', contacted: 'Contacted', interested: 'Interested', follow_up: 'Follow-up',
  converted: 'Converted', lost: 'Lost', dnd: 'Do not call',
};
export const LEAD_STATUSES = Object.keys(STATUS_LABEL);
export const PRIORITY_LABEL = { hot: 'Hot', warm: 'Warm', cold: 'Cold' };
export const SOURCE_LABEL = { excel_import: 'Excel import', csv_import: 'CSV import', inbound_call: 'Inbound call', manual: 'Added manually', ai_campaign: 'AI campaign' };
export const AGENT_LABEL = { available: 'Available', ringing: 'Ringing', on_call: 'On a call', wrap_up: 'Wrap-up', break: 'On break', offline: 'Offline' };
export const DISPOSITION_LABEL = {
  interested: 'Interested', callback_requested: 'Callback requested', information_shared: 'Information shared',
  converted: 'Converted', not_interested: 'Not interested', wrong_number: 'Wrong number', dnd_requested: 'Do not call again',
  no_answer: 'No answer', busy: 'Busy', switched_off: 'Switched off',
};
export const CALL_STATUS_LABEL = { initiated: 'Dialling', ringing: 'Ringing', answered: 'Answered', completed: 'Answered', missed: 'Missed', failed: 'Failed', busy: 'Busy', transferred: 'Transferred', canceled: 'Cancelled' };
export const PROVIDER_LABEL = { simulator: 'Built-in simulator', twilio: 'Twilio', exotel: 'Exotel', plivo: 'Plivo' };

/** +919876543210 → +91 98765 43210; +914440001000 → +91 44 4000 1000 */
export function phone(p) {
  if (!p) return '';
  const m = /^\+91(\d{10})$/.exec(p);
  if (!m) return p;
  const d = m[1];
  return /^[6-9]/.test(d) ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : `+91 ${d.slice(0, 2)} ${d.slice(2, 6)} ${d.slice(6)}`;
}

export function duration(sec = 0) {
  sec = Math.round(sec || 0);
  if (sec < 60) return `${sec}s`;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}h ${m}m` : `${m}m ${String(s).padStart(2, '0')}s`;
}

const dtf = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const df = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const tf = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

export const dateTime = iso => (iso ? dtf.format(new Date(iso)) : '');
export const date = iso => (iso ? df.format(new Date(iso)) : '');
export const time = iso => (iso ? tf.format(new Date(iso)) : '');

export function relative(iso) {
  if (!iso) return '';
  const diff = new Date(iso).getTime() - Date.now();
  const abs = Math.abs(diff), min = 60000, hr = 3600000, day = 86400000;
  const fmt = (n, unit) => (diff < 0 ? `${n} ${unit}${n === 1 ? '' : 's'} ago` : `in ${n} ${unit}${n === 1 ? '' : 's'}`);
  if (abs < min) return diff < 0 ? 'just now' : 'in a moment';
  if (abs < hr) return fmt(Math.round(abs / min), 'minute');
  if (abs < day) return fmt(Math.round(abs / hr), 'hour');
  if (abs < 7 * day) return fmt(Math.round(abs / day), 'day');
  return date(iso);
}

/** When is this follow-up, in words a telecaller scans quickly. */
export function dueLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  const startToday = new Date(now); startToday.setHours(0, 0, 0, 0);
  const startTomorrow = new Date(startToday.getTime() + 86400000);
  const startAfter = new Date(startToday.getTime() + 2 * 86400000);
  if (d < now) return `Overdue, ${relative(iso)}`;
  if (d < startTomorrow) return `Today, ${time(iso)}`;
  if (d < startAfter) return `Tomorrow, ${time(iso)}`;
  return dateTime(iso);
}

export const inr = n => (n == null ? '' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n));
export const num = n => new Intl.NumberFormat('en-IN').format(n || 0);
export const initials = name => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0].toUpperCase()).join('');

/** Local start of today / N days ago, as ISO, for dashboard ranges. */
export function rangeFor(key) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const to = new Date(start.getTime() + 86400000).toISOString();
  const days = { today: 0, '7d': 6, '30d': 29 }[key] ?? 0;
  return { from: new Date(start.getTime() - days * 86400000).toISOString(), to };
}

/** datetime-local input value for a Date. */
export function toLocalInput(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
