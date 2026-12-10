// Phase 7: smart lead intelligence. Explainable rules, not a black box.
//
// Each lead gets a points score built from named signals (the latest call outcome, unanswered attempts in a row,
// customer mood across recent calls, follow-ups due, how fresh the lead is, where it came from, deal size). Every
// signal that counts is listed with its points, so anyone can see why a lead is hot, warm or cold.
// The score is NOT a probability of buying: no model was trained and no accuracy is claimed. Rules come first;
// predictive ML only makes sense later, with labelled outcomes and an offline evaluation.
//
// People can accept the suggestion or keep / choose their own priority (with a reason). Every decision is
// stored in lead_priority_decisions and the audit log, which is also how the suggestions are measured.
import { getDb, newId, nowIso, tx } from '../db/index.js';
import { addInteraction } from '../repositories/leadRepository.js';
import { httpError } from '../utils/httpError.js';

export const RULES_VERSION = 'lead-rules-v1';
const CLOSED = ['converted', 'lost', 'dnd'];
const UNANSWERED = ['no_answer', 'busy', 'switched_off'];
const HOUR = 3600000; const DAY = 24 * HOUR;
export const BASE_POINTS = 30;
export const BANDS = { hot: 60, warm: 30 }; // >= 60 hot, >= 30 warm, otherwise cold

const LAST_OUTCOME = {
  converted: null, // closed: handled before scoring
  interested: { points: 30, text: 'Last call: customer was interested' },
  callback_requested: { points: 25, text: 'Last call: customer asked for a call back' },
  information_shared: { points: 10, text: 'Last call: information was shared' },
  not_interested: { points: -40, text: 'Last call: customer was not interested' },
  wrong_number: { points: -40, text: 'Last call: wrong number' },
};

const priorityOf = score => (score >= BANDS.hot ? 'hot' : score >= BANDS.warm ? 'warm' : 'cold');

/** Everything the rules look at for one lead, read in one place so the "data used" list is honest. */
async function signalsFor(db, lead, now) {
  const calls = (await db.prepare(`SELECT disposition, status, answered_at, ai_sentiment, started_at, mode FROM calls
    WHERE lead_id = ? AND (disposition IS NOT NULL OR status IN ('completed','missed','busy','failed')) ORDER BY started_at DESC LIMIT 20`).all(lead.id));
  const last = calls.find(c => c.disposition);
  let unansweredInRow = 0;
  for (const c of calls) { if (c.answered_at || (c.disposition && !UNANSWERED.includes(c.disposition))) break; unansweredInRow++; }
  const moods = calls.filter(c => c.ai_sentiment).slice(0, 3).map(c => c.ai_sentiment);
  const connected = calls.filter(c => c.answered_at).length;
  const fu = (await db.prepare(`SELECT scheduled_at FROM follow_ups WHERE lead_id = ? AND status = 'pending' ORDER BY scheduled_at LIMIT 1`).get(lead.id));
  return {
    lastDisposition: last?.disposition || null, lastCallAt: calls[0]?.started_at || null, lastByAria: Boolean(last?.mode?.startsWith('ai_')),
    unansweredInRow, recentMoods: moods, connectedCalls: connected, totalCalls: calls.length,
    nextFollowUpAt: fu?.scheduled_at || null,
    ageDays: Math.floor((now - Date.parse(lead.created_at)) / DAY),
    source: lead.source, dealValue: lead.deal_value || null, status: lead.status,
  };
}

/**
 * The recommendation for one lead row (from the leads table).
 * Returns { priority, score, urgency, nextAction, reasons: [{ text, points }], dataUsed, confidence, limitations }.
 */
export async function recommendLead(lead, { db = getDb(), now = Date.now() } = {}) {
  const s = (await signalsFor(db, lead, now));
  const reasons = [];
  const add = (points, text) => reasons.push({ text, points });

  if (CLOSED.includes(lead.status)) {
    const label = { converted: 'converted', lost: 'lost', dnd: 'on Do Not Call' }[lead.status];
    return {
      version: RULES_VERSION, priority: 'cold', score: 0, urgency: 'none', closed: true,
      nextAction: lead.status === 'dnd' ? 'Do not call this customer.' : lead.status === 'converted' ? 'No sales call needed. Hand over to account management if they need help.' : 'No calls planned. Reopen the lead only if the customer gets back in touch.',
      reasons: [{ text: `Lead is ${label}`, points: 0 }], dataUsed: s, confidence: 'high', limitations: 'Closed leads are not scored.',
    };
  }

  let score = BASE_POINTS;
  const out = LAST_OUTCOME[s.lastDisposition];
  if (out) { score += out.points; add(out.points, `${out.text}${s.lastByAria ? ' (ARIA call)' : ''}`); }
  if (s.unansweredInRow >= 1) {
    const p = -Math.min(25, s.unansweredInRow * 5);
    score += p; add(p, `${s.unansweredInRow} call${s.unansweredInRow > 1 ? 's' : ''} in a row not answered`);
  }
  const pos = s.recentMoods.filter(m => m === 'positive').length;
  const neg = s.recentMoods.filter(m => m === 'negative').length;
  if (pos) { score += pos * 8; add(pos * 8, `Customer sounded positive on ${pos} of the last ${s.recentMoods.length} reviewed calls`); }
  if (neg) { score -= neg * 8; add(-neg * 8, `Customer sounded negative on ${neg} of the last ${s.recentMoods.length} reviewed calls`); }
  if (s.connectedCalls >= 2) { score += 5; add(5, `Talked to us ${s.connectedCalls} times`); }

  let urgency = 'this_week';
  if (s.nextFollowUpAt) {
    const due = Date.parse(s.nextFollowUpAt) - now;
    if (due < 0) { score += 15; urgency = 'now'; add(15, 'A follow-up is overdue'); }
    else if (due < DAY) { score += 10; urgency = 'today'; add(10, 'A follow-up is due within 24 hours'); }
  }
  if (!s.lastCallAt && s.ageDays <= 2) { score += 15; add(15, 'New lead, not called yet: call while the interest is fresh'); if (urgency === 'this_week') urgency = 'today'; }
  if (!s.lastCallAt && s.ageDays > 14) { score -= 10; add(-10, `Never called in ${s.ageDays} days`); }
  if (s.lastCallAt && !s.nextFollowUpAt && (now - Date.parse(s.lastCallAt)) > 21 * DAY) { score -= 10; add(-10, 'No contact for over three weeks'); }
  if (s.source === 'inbound_call') { score += 10; add(10, 'The customer called us'); }
  if (s.dealValue && s.dealValue >= 100000) { score += 5; add(5, 'Deal value of 1 lakh or more'); }

  score = Math.max(0, Math.min(100, score));
  const priority = priorityOf(score);
  if (urgency === 'this_week' && priority === 'hot') urgency = 'today';
  if (urgency === 'this_week' && priority === 'cold') urgency = 'no_rush';

  let nextAction;
  if (s.lastDisposition === 'callback_requested' && s.nextFollowUpAt) nextAction = urgency === 'now' ? 'Call back now: the time the customer asked for has passed.' : 'Call back at the time the customer asked for.';
  else if (urgency === 'now') nextAction = 'Call now: the follow-up is overdue.';
  else if (s.lastDisposition === 'interested') nextAction = 'Call to agree the next step (quote, demo or visit) while they are interested.';
  else if (s.unansweredInRow >= 3) nextAction = 'Try a different time of day, or send an SMS or WhatsApp before calling again.';
  else if (!s.lastCallAt) nextAction = 'Make the first call.';
  else if (s.lastDisposition === 'information_shared') nextAction = 'Check whether the customer went through what was shared and has questions.';
  else if (priority === 'cold') nextAction = 'Low priority: keep in a later calling list.';
  else nextAction = 'Call to move the conversation forward.';

  const data = s.totalCalls + (s.recentMoods.length ? 1 : 0);
  const confidence = data >= 4 ? 'high' : data >= 1 ? 'medium' : 'low';
  return {
    version: RULES_VERSION, priority, score, urgency, closed: false, nextAction, reasons, dataUsed: s, confidence,
    limitations: confidence === 'low'
      ? 'Little history yet: based mostly on how new the lead is and where it came from.'
      : 'A points score from fixed rules. It is not a probability of buying, and it does not know about conversations outside MY CONNECT.',
  };
}

/** Recommendations for many visible leads, newest activity first. Only open leads. */
export async function recommendMany(leads, opts = {}) {
  const db = getDb(); const now = Date.now();
  const out = [];
  for (const l of leads) out.push({ lead: l, rec: await recommendLead(l, { db, now, ...opts }) });
  return out;
}

/**
 * Accept the suggested priority, or keep / choose another one with a reason. Recorded either way.
 * `lead` must already be scope-checked by the caller.
 */
export async function decidePriority(user, lead, { decision, priority, reason }) {
  const db = getDb();
  return (await tx(async () => {
    const fresh = (await db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id));
    const rec = (await recommendLead(fresh, { db }));
    if (rec.closed) throw httpError(409, 'Closed leads have no priority suggestion');
    const chosen = decision === 'accept' ? rec.priority : priority;
    if (!['hot', 'warm', 'cold'].includes(chosen)) throw httpError(400, 'Choose hot, warm or cold');
    const why = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (decision === 'override' && chosen !== rec.priority && why.length < 5) throw httpError(400, 'Say why you are not following the suggestion');
    const kind = chosen === rec.priority ? 'accept' : 'override';
    const now = nowIso();
    (await db.prepare(`INSERT INTO lead_priority_decisions (id, lead_id, branch_id, recommended, previous, chosen, decision, score, reasons, reason, rules_version, decided_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId(), fresh.id, fresh.branch_id, rec.priority, fresh.priority, chosen, kind, rec.score,
      JSON.stringify(rec.reasons), why || null, RULES_VERSION, user.id, now));
    if (chosen !== fresh.priority) {
      (await db.prepare('UPDATE leads SET priority = ?, updated_at = ? WHERE id = ?').run(chosen, now, fresh.id));
      (await addInteraction(db, {
        leadId: fresh.id, branchId: fresh.branch_id, employeeId: user.id, type: 'status_change',
        notes: `Priority changed from ${fresh.priority} to ${chosen} (${kind === 'accept' ? 'suggestion accepted' : `suggestion was ${rec.priority}: ${why}`})`,
      }));
    }
    return { decision: kind, recommended: rec.priority, previous: fresh.priority, priority: chosen, score: rec.score };
  }));
}

/** How suggestions are used and how each band converts afterwards, for the leads a viewer can see. */
export async function decisionStats(scopeSql, params) {
  const db = getDb();
  const rows = (await db.prepare(`SELECT d.decision, d.recommended, d.chosen, l.status FROM lead_priority_decisions d JOIN leads l ON l.id = d.lead_id
    WHERE ${scopeSql} AND d.created_at >= ?`).all(...params, new Date(Date.now() - 90 * DAY).toISOString()));
  const byBand = Object.fromEntries(['hot', 'warm', 'cold'].map(b => [b, { recommended: 0, converted: 0, lost: 0 }]));
  for (const r of rows) { const b = byBand[r.recommended]; if (!b) continue; b.recommended++; if (r.status === 'converted') b.converted++; if (['lost', 'dnd'].includes(r.status)) b.lost++; }
  const accepted = rows.filter(r => r.decision === 'accept').length;
  return { decisions: rows.length, accepted, overridden: rows.length - accepted, acceptanceRate: rows.length ? Math.round((accepted / rows.length) * 100) : null, byBand, windowDays: 90 };
}
