// CRM API: leads (Customer 360), import, assignment/distribution, notes, follow-ups.
import { Router } from 'express';
import multer from 'multer';
import { requireRole } from '../auth/index.js';
import * as leads from '../repositories/leadRepository.js';
import * as followUps from '../repositories/followUpRepository.js';
import { MAX_IMPORT_BYTES, parseLeadFile } from '../services/leadImportService.js';
import { audit } from '../services/auditService.js';
import { notifyAssigned } from '../services/pushService.js';
import { notify, notifyLeadsAssigned } from '../services/notificationService.js';
import { getBrief, queueBriefUpdate, updateBrief } from '../services/customerBriefService.js';
import { decidePriority, decisionStats, recommendLead, recommendMany } from '../ai/leadIntelligence.js';
import { handle, httpError } from '../utils/httpError.js';
import { email, idList, isoDate, money, onlyKeys, oneOf, pagination, phone, text } from '../utils/validate.js';

const router = Router();
const ADMINS = ['super_admin', 'branch_admin'];
const MANAGERS = [...ADMINS, 'team_leader'];
const PRIORITIES = ['hot', 'warm', 'cold'];
const STRATEGIES = ['round_robin', 'least_loaded', 'workload'];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMPORT_BYTES, files: 1 } });

// ── Leads ────────────────────────────────────────────────────────────────────
router.get('/leads', handle(async (req, res) => {
  const q = req.query;
  const { page, pageSize, offset } = pagination(q);
  const result = (await leads.listLeads(req.scope, {
    status: oneOf(q.status, 'status', leads.LEAD_STATUSES),
    open: q.open === 'true',
    priority: oneOf(q.priority, 'priority', PRIORITIES),
    source: text(q.source, 'source', { max: 30 }),
    teamId: text(q.teamId, 'teamId', { max: 64 }),
    assignedTo: text(q.assignedTo, 'assignedTo', { max: 64 }),
    q: text(q.q, 'Search', { max: 80 }),
    due: oneOf(q.due, 'due', ['overdue', 'today']),
    sort: oneOf(q.sort, 'sort', ['recent', 'name', 'priority', 'follow_up', 'created']),
  }, { pageSize, offset }));
  res.json({ ...result, page, pageSize });
}));

// ── Phase 7: explainable priority suggestions ────────────────────────────────
const recView = (lead, rec) => ({
  leadId: lead.id, leadName: lead.name, company: lead.company || null, current: lead.priority, assigneeName: lead.assignee_name || null, ...rec,
});

/** Open leads whose suggested priority differs from the one set, highest score first. */
router.get('/leads/recommendations', handle(async (req, res) => {
  const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 300));
  const all = await recommendMany((await leads.openLeadsInScope(req.scope, { limit, branchId: text(req.query.branchId, 'branchId', { max: 64 }) })));
  const changes = all.filter(x => x.rec.priority !== x.lead.priority).map(x => recView(x.lead, x.rec)).sort((a, b) => b.score - a.score);
  res.json({ checked: all.length, suggestions: changes.slice(0, 50), total: changes.length, now: all.filter(x => x.rec.urgency === 'now').length });
}));

/** How suggestions were used in the last 90 days, and how each suggested band turned out. */
router.get('/leads/recommendations/stats', requireRole(...MANAGERS), handle(async (req, res) => {
  const w = leads.leadScopeSql(req.scope);
  res.json((await decisionStats(w.sql, w.params)));
}));

router.get('/leads/:id/recommendation', handle(async (req, res) => {
  const lead = (await leads.findVisibleLead(req.scope, req.params.id));
  res.json(recView(lead, (await recommendLead(lead))));
}));

router.post('/leads/:id/recommendation', handle(async (req, res) => {
  const lead = (await leads.findVisibleLead(req.scope, req.params.id));
  const b = req.body || {};
  onlyKeys(b, ['decision', 'priority', 'reason'], 'Priority decision');
  const decision = oneOf(b.decision, 'Decision', ['accept', 'override'], { required: true });
  const result = (await decidePriority(req.user, lead, {
    decision,
    priority: decision === 'override' ? oneOf(b.priority, 'Priority', PRIORITIES, { required: true }) : undefined,
    reason: text(b.reason, 'Reason', { max: 300 }),
  }));
  (await audit(req, result.decision === 'accept' ? 'lead.priority_suggestion_accepted' : 'lead.priority_suggestion_overridden', {
    entity: 'lead', entityId: lead.id, branchId: lead.branch_id, detail: { recommended: result.recommended, previous: result.previous, chosen: result.priority },
  }));
  res.json({ ...result, recommendation: recView({ ...lead, priority: result.priority }, (await recommendLead({ ...lead, priority: result.priority }))) });
}));

router.get('/leads/:id', handle(async (req, res) => res.json((await leads.getLeadDetail(req.scope, req.params.id)))));

// Customer memory: the running brief, for the lead page and the call panel.
router.get('/leads/:id/brief', handle(async (req, res) => res.json({ brief: (await getBrief(req.scope, req.params.id)) })));
router.post('/leads/:id/brief/refresh', handle(async (req, res) => {
  (await getBrief(req.scope, req.params.id)); // same visibility rule as reading it
  const outcome = (await updateBrief(req.params.id));
  res.json({ outcome, brief: (await getBrief(req.scope, req.params.id)) });
}));

function leadFields(b, { partial }) {
  const req = !partial;
  return {
    name: b.name !== undefined || req ? text(b.name, 'Name', { required: true, max: 100 }) : undefined,
    phone: b.phone !== undefined || req ? phone(b.phone, 'Phone', { required: true }) : undefined,
    email: b.email !== undefined ? email(b.email, 'Email') : undefined,
    company: b.company !== undefined ? text(b.company, 'Company', { max: 120 }) : undefined,
    city: b.city !== undefined ? text(b.city, 'City', { max: 60 }) : undefined,
    priority: b.priority !== undefined ? oneOf(b.priority, 'Priority', PRIORITIES, { required: true }) : undefined,
    notes: b.notes !== undefined ? text(b.notes, 'Notes', { max: 2000 }) : undefined,
    dealValue: b.dealValue !== undefined ? money(b.dealValue, 'Deal value') : undefined,
  };
}

router.post('/leads', handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'phone', 'email', 'company', 'city', 'priority', 'notes', 'dealValue', 'branchId', 'assignedTo'], 'Lead');
  const lead = (await leads.createLead(req.scope, {
    ...leadFields(b, { partial: false }),
    branchId: text(b.branchId, 'Branch', { max: 64 }),
    assignedTo: text(b.assignedTo, 'Assignee', { max: 64 }),
    source: 'manual',
  }));
  (await audit(req, 'lead.created', { entity: 'lead', entityId: lead.id, branchId: lead.branchId }));
  res.status(201).json({ lead });
}));

router.patch('/leads/:id', handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'phone', 'email', 'company', 'city', 'priority', 'notes', 'dealValue', 'status'], 'Lead');
  const lead = (await leads.updateLead(req.scope, req.params.id, {
    ...leadFields(b, { partial: true }),
    status: b.status !== undefined ? oneOf(b.status, 'Status', leads.LEAD_STATUSES, { required: true }) : undefined,
  }));
  if (b.status !== undefined) (await audit(req, 'lead.status_changed', { entity: 'lead', entityId: lead.id, branchId: lead.branchId, detail: { status: lead.status } }));
  res.json({ lead });
}));

router.post('/leads/:id/notes', handle(async (req, res) => {
  const note = (await leads.addNote(req.scope, req.params.id, text(req.body?.notes, 'Note', { required: true, max: 2000 })));
  queueBriefUpdate(req.params.id);
  res.status(201).json({ interaction: note });
}));

// Assign or reassign a set of leads to one person (admins may pass assigneeId: null to unassign).
router.post('/leads/assign', requireRole(...MANAGERS), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['leadIds', 'assigneeId'], 'Assignment');
  const assigneeId = b.assigneeId === null ? null : text(b.assigneeId, 'Assignee', { required: true, max: 64 });
  const result = (await leads.assignLeads(req.scope, idList(b.leadIds, 'leadIds'), assigneeId));
  (await audit(req, 'lead.assigned', { entity: 'lead', detail: { count: result.assigned, assigneeId } }));
  if (assigneeId && assigneeId !== req.user.id) {
    // One bell per lead: a customer handed over from someone else gets its own "is now your customer" note pointing
    // at the brief (up to 10); every other lead is counted in the usual "new leads for you" note.
    const handover = (result.handedOver || []).slice(0, 10);
    notifyAssigned([[assigneeId, result.assigned]]);
    (await notifyLeadsAssigned([[assigneeId, result.assigned - handover.length]]));
    for (const l of handover) {
      try {
        (await notify(assigneeId, { kind: 'lead_handover', title: `${String(l.name).slice(0, 70)} is now your customer`,
          body: 'Read their customer brief before you call, so they don\'t have to repeat themselves.', link: `/leads/${l.id}`,
          dedupeKey: `handover:${l.id}:${assigneeId}:${Date.now()}` }));
      } catch { /* the bell is best-effort; the assignment itself succeeded */ }
    }
  }
  res.json(result);
}));

router.post('/leads/distribute', requireRole(...MANAGERS), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['branchId', 'leadIds', 'strategy', 'teamId', 'employeeIds', 'limit', 'maxOpenLeads', 'maxExtraPerRun', 'preferContinuity', 'dryRun'], 'Distribution');
  if (b.dryRun === true && b.strategy !== 'workload') throw httpError(400, 'A preview is only available for workload-aware distribution');
  const result = (await leads.distributeLeads(req.scope, {
    branchId: text(b.branchId, 'Branch', { max: 64 }),
    leadIds: b.leadIds !== undefined ? idList(b.leadIds, 'leadIds') : undefined,
    employeeIds: b.employeeIds !== undefined ? idList(b.employeeIds, 'employeeIds', { max: 500 }) : undefined,
    teamId: text(b.teamId, 'Team', { max: 64 }),
    strategy: oneOf(b.strategy, 'Strategy', STRATEGIES, { fallback: 'round_robin' }),
    limit: b.limit !== undefined ? Math.min(5000, Math.max(1, Number(b.limit) || 0)) : undefined,
    fairness: { maxOpenLeads: b.maxOpenLeads, maxExtraPerRun: b.maxExtraPerRun, preferContinuity: b.preferContinuity },
    dryRun: b.dryRun === true,
  }));
  if (result.dryRun) return res.json(result);
  (await audit(req, 'lead.distributed', { entity: 'lead', detail: { count: result.distributed, strategy: result.strategy, balance: result.balance, unplaced: result.unplaced?.length, conflicts: result.conflicts?.length } }));
  const counts = new Map();
  if (result.assignments) for (const a of result.assignments) counts.set(a.employeeId, (counts.get(a.employeeId) || 0) + 1);
  else for (const p of result.perEmployee || []) counts.set(p.employeeId, p.assigned);
  counts.delete(req.user.id);
  notifyAssigned(counts);
  (await notifyLeadsAssigned(counts));
  res.json(result);
}));

// Excel/CSV import. Send dryRun=true first to preview errors and duplicates.
router.post('/leads/import', requireRole(...ADMINS), upload.single('file'), handle(async (req, res) => {
  if (!req.file) throw httpError(400, 'Attach an Excel (.xlsx) or CSV file in the "file" field');
  const b = req.body || {};
  const parsed = await parseLeadFile(req.file.buffer, req.file.originalname, req.file.mimetype);
  const strategy = oneOf(b.strategy || undefined, 'Strategy', [...STRATEGIES, 'none'], { fallback: 'none' });
  const result = (await leads.importLeads(req.scope, {
    branchId: text(b.branchId, 'Branch', { max: 64 }),
    rows: parsed.rows, errors: parsed.errors, totalRows: parsed.totalRows,
    source: parsed.format === 'xlsx' ? 'excel_import' : 'csv_import',
    dryRun: b.dryRun === 'true' || b.dryRun === true,
    assignTo: text(b.assignTo, 'Assignee', { max: 64 }),
    distribute: strategy === 'none' ? null : { strategy, teamId: text(b.teamId, 'Team', { max: 64 }) },
  }));
  if (!result.dryRun) {
    (await audit(req, 'lead.imported', { entity: 'lead', branchId: result.branchId, detail: { file: req.file.originalname, imported: result.imported, duplicates: result.duplicates.length, errors: result.errors.length } }));
  }
  res.status(result.dryRun ? 200 : 201).json({ ...result, format: parsed.format, fileName: req.file.originalname });
}));

// ── Follow-ups ───────────────────────────────────────────────────────────────
router.get('/follow-ups', handle(async (req, res) => {
  const q = req.query;
  const { page, pageSize, offset } = pagination(q, { defaultSize: 50 });
  const result = (await followUps.listFollowUps(req.scope, {
    status: oneOf(q.status, 'status', ['pending', 'completed', 'missed', 'canceled']),
    range: oneOf(q.range, 'range', ['overdue', 'today', 'upcoming']),
    employeeId: text(q.employeeId, 'employeeId', { max: 64 }),
    leadId: text(q.leadId, 'leadId', { max: 64 }),
  }, { pageSize, offset }));
  res.json({ ...result, page, pageSize });
}));

router.post('/follow-ups', handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['leadId', 'scheduledAt', 'purpose', 'employeeId'], 'Follow-up');
  const scheduledAt = isoDate(b.scheduledAt, 'Scheduled time', { required: true });
  if (new Date(scheduledAt).getTime() < Date.now() - 5 * 60 * 1000) throw httpError(400, 'Schedule the follow-up in the future');
  const followUp = (await followUps.createFollowUp(req.scope, {
    leadId: text(b.leadId, 'Lead', { required: true, max: 64 }),
    scheduledAt,
    purpose: text(b.purpose, 'Purpose', { max: 300 }),
    employeeId: text(b.employeeId, 'Employee', { max: 64 }),
  }));
  res.status(201).json({ followUp });
}));

router.patch('/follow-ups/:id', handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['status', 'outcome', 'scheduledAt'], 'Follow-up');
  const scheduledAt = isoDate(b.scheduledAt, 'Scheduled time');
  if (!b.status && !scheduledAt) throw httpError(400, 'Provide a status or a new scheduled time');
  const followUp = (await followUps.updateFollowUp(req.scope, req.params.id, {
    status: oneOf(b.status, 'Status', ['completed', 'canceled', 'pending']),
    outcome: text(b.outcome, 'Outcome', { max: 1000 }),
    scheduledAt,
  }));
  res.json({ followUp });
}));

export default router;
