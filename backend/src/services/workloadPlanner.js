// Phase 7: workload-aware lead distribution. An optional strategy next to round-robin and least-loaded.
//
// For each lead (hot first), every eligible person gets penalty points; the lowest total gets the lead:
//   open leads ×1, overdue follow-ups ×3, follow-ups due in the next 24 hours ×1,
//   hot leads already held ×2 (only when placing a hot lead, so hot leads are spread out),
//   on a break +5, offline +10 (people who are working now are preferred, but nobody is skipped for it),
//   spoke to this customer before −25 (continuity), when that option is on.
// Fairness: nobody above `maxOpenLeads` gets more, and nobody gets more than an even share of this run plus
// `maxExtraPerRun`. A lead nobody can take stays unassigned, with the reason shown.
// Language and skill tags are not used: MY CONNECT does not record them yet.
// Every assignment carries its reasons, which are shown to admins and written to the lead's timeline.
export const DEFAULT_FAIRNESS = { maxOpenLeads: 60, maxExtraPerRun: 2, preferContinuity: true };
const OPEN = "('new','contacted','interested','follow_up')";
const STATUS_PENALTY = { available: 0, on_call: 0, ringing: 0, wrap_up: 0, break: 5, offline: 10 };
const STATUS_LABEL = { available: 'available now', on_call: 'on a call now', ringing: 'taking a call now', wrap_up: 'wrapping up a call', break: 'on a break', offline: 'offline' };

export function cleanFairness(f = {}) {
  const out = { ...DEFAULT_FAIRNESS };
  const int = (v, lo, hi, label) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw Object.assign(new Error(`${label} must be ${lo} to ${hi}`), { status: 400 });
    return n;
  };
  if (f.maxOpenLeads !== undefined) out.maxOpenLeads = int(f.maxOpenLeads, 1, 1000, 'Most open leads per person');
  if (f.maxExtraPerRun !== undefined) out.maxExtraPerRun = int(f.maxExtraPerRun, 0, 50, 'Extra leads above an even share');
  if (f.preferContinuity !== undefined) out.preferContinuity = Boolean(f.preferContinuity);
  return out;
}

/** Current workload for each person in the pool. */
export async function loadOf(db, pool, now = new Date()) {
  const iso = now.toISOString(); const soon = new Date(now.getTime() + 86400000).toISOString();
  const q = {
    open: db.prepare(`SELECT COUNT(*) n FROM leads WHERE assigned_to = ? AND status IN ${OPEN}`),
    hot: db.prepare(`SELECT COUNT(*) n FROM leads WHERE assigned_to = ? AND status IN ${OPEN} AND priority = 'hot'`),
    overdue: db.prepare(`SELECT COUNT(*) n FROM follow_ups WHERE employee_id = ? AND status = 'pending' AND scheduled_at < ?`),
    soon: db.prepare(`SELECT COUNT(*) n FROM follow_ups WHERE employee_id = ? AND status = 'pending' AND scheduled_at >= ? AND scheduled_at < ?`),
  };
  const load = new Map();
  for (const u of pool) {
    load.set(u.id, {
      openLeads: (await q.open.get(u.id)).n, hotLeads: (await q.hot.get(u.id)).n,
      overdue: (await q.overdue.get(u.id, iso)).n, dueSoon: (await q.soon.get(u.id, iso, soon)).n,
      status: u.agent_status || 'offline',
    });
  }
  return load;
}

const spread = (load, pool) => {
  const v = pool.map(u => load.get(u.id).openLeads);
  return { min: Math.min(...v), max: Math.max(...v), gap: Math.max(...v) - Math.min(...v) };
};

/**
 * Plans who gets each lead. Pure apart from reads; the caller writes the plan.
 * Returns { plan: [{ lead, agent, reasons, penalty }], unplaced: [{ lead, reason }], load, before, after }.
 */
export async function planWorkload(db, pool, leads, fairness = DEFAULT_FAIRNESS, now = new Date()) {
  const load = await loadOf(db, pool, now);
  const before = spread(load, pool);
  const share = Math.ceil(leads.length / pool.length) + fairness.maxExtraPerRun;
  const tally = new Map(pool.map(u => [u.id, 0]));
  const talkedTo = db.prepare(`SELECT DISTINCT employee_id FROM calls WHERE lead_id = ? AND employee_id IS NOT NULL AND answered_at IS NOT NULL`);
  const rank = { hot: 0, warm: 1, cold: 2 };
  const ordered = [...leads].sort((a, b) => (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1));
  const plan = []; const unplaced = [];

  for (const lead of ordered) {
    const known = fairness.preferContinuity ? new Set((await talkedTo.all(lead.id)).map(r => r.employee_id)) : new Set();
    const options = [];
    for (const u of pool) {
      const l = load.get(u.id);
      const owns = lead.assigned_to === u.id; // the lead is already in their count: judge them without it
      const open = l.openLeads - (owns ? 1 : 0);
      if (open >= fairness.maxOpenLeads || tally.get(u.id) >= share) continue;
      const hotPenalty = lead.priority === 'hot' ? (l.hotLeads - (owns && lead.priority === 'hot' ? 1 : 0)) * 2 : 0;
      const continuity = known.has(u.id) || (owns && fairness.preferContinuity);
      const penalty = open + l.overdue * 3 + l.dueSoon + hotPenalty + (STATUS_PENALTY[l.status] ?? 10) - (continuity ? 25 : 0);
      options.push({ u, l: { ...l, openLeads: open }, penalty, known: known.has(u.id), owns });
    }
    if (!options.length) { unplaced.push({ lead, reason: `Everyone is at their limit (${fairness.maxOpenLeads} open leads, or their share of this batch)` }); continue; }
    options.sort((a, b) => a.penalty - b.penalty || a.l.openLeads - b.l.openLeads || Number(a.u.extension) - Number(b.u.extension));
    const best = options[0];
    const reasons = [];
    if (best.owns) reasons.push('already owns this lead');
    else if (best.known) reasons.push('has spoken to this customer before');
    reasons.push(`${best.l.openLeads} open lead${best.l.openLeads === 1 ? '' : 's'}${options.length > 1 && best.l.openLeads <= Math.min(...options.map(o => o.l.openLeads)) ? ' (the fewest)' : ''}`);
    reasons.push(best.l.overdue ? `${best.l.overdue} overdue follow-up${best.l.overdue === 1 ? '' : 's'}` : 'no overdue follow-ups');
    if (lead.priority === 'hot') reasons.push(`${best.l.hotLeads} hot lead${best.l.hotLeads === 1 ? '' : 's'} already`);
    reasons.push(STATUS_LABEL[best.l.status] || best.l.status);
    plan.push({ lead, agent: best.u, reasons, penalty: best.penalty, runnerUp: options[1] ? { name: options[1].u.name, penalty: options[1].penalty } : null });
    const live = load.get(best.u.id);
    if (!best.owns) {
      live.openLeads++; if (lead.priority === 'hot') live.hotLeads++;
      const prev = lead.assigned_to && load.get(lead.assigned_to);
      if (prev) { prev.openLeads--; if (lead.priority === 'hot') prev.hotLeads--; }
    }
    tally.set(best.u.id, tally.get(best.u.id) + 1);
  }
  return { plan, unplaced, load, tally, before, after: spread(load, pool) };
}
