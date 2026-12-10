import { crmDoNotCall } from '../aria/crmBridge.js';
import { isSuppressed, suppress } from '../compliance/suppression.js';
import { randomUUID } from 'crypto';
import { listRecords, putRecord } from '../config/database.js';

export async function getContacts(campaignId) {
  return (await listRecords('contacts')).filter(c => c.campaignId === campaignId).sort((a,b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
export async function importContacts(campaignId, contacts) {
  const saved = await getContacts(campaignId);
  const existing = new Set(saved.map(c => c.phone));
  let order = saved.reduce((max,c,i)=>Math.max(max,c.order ?? i),-1) + 1;
  let imported = 0;
  for (const c of contacts) {
    if (existing.has(c.phone)) continue;
    const id = randomUUID();
    await putRecord('contacts', id, { ...c, id, campaignId, order:order++, status: 'pending', attempts: 0, createdAt: new Date().toISOString() });
    existing.add(c.phone); imported++;
  }
  return imported;
}
export async function updateContact(id, updates) {
  const c = (await listRecords('contacts')).find(c => c.id === id);
  if (c) await putRecord('contacts', id, { ...c, ...updates });
}
// One suppression list (Phase 8): the central suppression_list table, CRM leads marked "do not call" in any
// branch, and ARIA's older DND records (still read, for data stored before the central list existed).
export async function isDoNotCall(phone) { return (await isSuppressed(phone)) || (await crmDoNotCall(phone)) || (await listRecords('dnd')).some(r => r.phone === phone); }
export async function addDoNotCall(phone) {
  if (!phone) return;
  try { (await suppress(phone, { source: 'aria', reason: 'Customer asked ARIA not to call again' })); } catch { /* not a valid number: keep the legacy record only */ }
  await putRecord('dnd', phone, { phone, createdAt: new Date().toISOString() });
}
export function contactStats(contacts) {
  const stats = { total: contacts.length, pending: 0, active: 0, completed: 0, failed: 0, skipped: 0 };
  for (const c of contacts) {
    if (c.status === 'pending') stats.pending++;
    else if (['dialing','queued','ringing','in-progress'].includes(c.status)) stats.active++;
    else if (c.status === 'completed') stats.completed++;
    else if (c.status === 'skipped') stats.skipped++;
    else stats.failed++;
  }
  return stats;
}
