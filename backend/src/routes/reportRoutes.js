// Dashboards and exportable reports. Branch-scoped through the repositories.
import { Router } from 'express';
import { getDb } from '../db/index.js';
import * as reports from '../repositories/reportRepository.js';
import * as insights from '../repositories/insightRepository.js';
import { requireRole } from '../auth/index.js';
import { reportsFor, runReport } from '../reports/catalog.js';
import { getDepartment } from '../repositories/departmentRepository.js';
import { formatCell, toCsv, toPdf, toXlsx } from '../reports/exporters.js';
import { audit } from '../services/auditService.js';
import { handle, httpError } from '../utils/httpError.js';
import { int, isoDate, onlyKeys, oneOf, text } from '../utils/validate.js';

const router = Router();
const DAY = 86400000;

/** Parse ?from=&to=&tz= (tz = minutes east of UTC, e.g. 330 for IST). Defaults to today in that timezone. */
export function parseRange(query) {
  const tz = int(query.tz, 'tz', { min: -720, max: 840, fallback: 330 });
  let from = isoDate(query.from, 'from');
  let to = isoDate(query.to, 'to');
  if (!from) {
    const localNow = new Date(Date.now() + tz * 60000);
    localNow.setUTCHours(0, 0, 0, 0);
    from = new Date(localNow.getTime() - tz * 60000).toISOString();
  }
  if (!to) to = new Date(new Date(from).getTime() + DAY).toISOString();
  if (from >= to) throw httpError(400, '"from" must be before "to"');
  if (new Date(to) - new Date(from) > 400 * DAY) throw httpError(400, 'Choose a range of at most 400 days');
  return { from, to, tz };
}

// Targets the branch card measures against. Shown to managers as progress meters.
export const DASHBOARD_TARGETS = { answerRate: 80, qaScore: 75, followUpsDone: 90 };

/** Local midnight (as a UTC ISO string) of the day containing `iso`, shifted by `addDays`. */
function localMidnight(iso, tz, addDays = 0) {
  const d = new Date(new Date(iso).getTime() + tz * 60000);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + addDays);
  return new Date(d.getTime() - tz * 60000).toISOString();
}

/** The trend window: 14 days, 12 weeks (from a Monday) or 12 months (from the 1st), ending with today. */
export function trendWindow(bucket, { to, tz }, trendDays) {
  const end = localMidnight(new Date(Date.now()).toISOString(), tz, 1);
  const last = new Date(Math.min(new Date(to).getTime(), new Date(end).getTime()) - 1).toISOString();
  if (bucket === 'week') {
    const local = new Date(new Date(last).getTime() + tz * 60000);
    const sinceMonday = (local.getUTCDay() + 6) % 7;
    return { from: localMidnight(last, tz, -sinceMonday - 7 * 11), to: end, tz };
  }
  if (bucket === 'month') {
    const local = new Date(new Date(last).getTime() + tz * 60000);
    const first = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 11, 1));
    return { from: new Date(first.getTime() - tz * 60000).toISOString(), to: end, tz };
  }
  return { from: localMidnight(last, tz, 1 - trendDays), to: end, tz };
}

router.get('/dashboard', handle(async (req, res) => {
  const range = parseRange(req.query);
  const bucket = oneOf(req.query.trend, 'trend', ['day', 'week', 'month'], { fallback: 'day' });
  const trendDays = int(req.query.trendDays, 'trendDays', { min: 1, max: 90, fallback: 14 });
  const len = new Date(range.to) - new Date(range.from);
  const previous = { from: new Date(new Date(range.from).getTime() - len).toISOString(), to: range.from, tz: range.tz };
  const scope = req.scope;
  const body = {
    range,
    role: scope.role,
    calls: (await reports.callTotals(scope, range)),
    followUps: (await reports.followUpTotals(scope, range)),
    // The same numbers for the period of the same length just before, for the change shown on each tile.
    previous: { range: previous, calls: (await reports.callTotals(scope, previous)), followUps: (await reports.followUpTotals(scope, previous)) },
    trend: (await reports.callTrend(scope, trendWindow(bucket, range, trendDays), bucket)),
    trendBucket: bucket,
    pipeline: (await reports.pipeline(scope)),
    recentCalls: (await reports.recentCalls(scope)),
    activity: (await reports.recentActivity(scope)),
    followUpQueue: (await reports.followUpQueue(scope, localMidnight(new Date().toISOString(), range.tz, 1))),
    targets: DASHBOARD_TARGETS,
    goal: (await insights.monthlyGoal(scope, range.tz)),
    coldLeads: (await insights.coldLeads(scope, { days: int(req.query.coldDays, 'coldDays', { min: 1, max: 60, fallback: 5 }) })),
    sources: (await insights.leadSources(scope)),
    week: (await insights.weekFollowUps(scope, range.tz)),
    heatmap: (await insights.callHeatmap(scope, range)),
    mood: (await insights.customerMood(scope, range)),
  };
  // The assignment queue is for the people who hand out leads in one branch.
  if (scope.role === 'branch_admin' || scope.role === 'team_leader') body.workload = (await insights.teamWorkload(scope, range.tz));
  if (scope.role !== 'employee') body.performance = (await reports.employeePerformance(scope, range));
  if (scope.role === 'super_admin' && !scope.branchId) body.branches = (await reports.branchComparison(range));
  res.json(body);
}));

// Lead funnel over 30 days, 90 days or this year.
router.get('/dashboard/funnel', handle(async (req, res) => {
  const tz = int(req.query.tz, 'tz', { min: -720, max: 840, fallback: 330 });
  const win = oneOf(req.query.window, 'window', insights.FUNNEL_WINDOWS, { fallback: '30d' });
  res.json({ window: win, ...(await insights.leadFunnel(req.scope, insights.funnelWindow(win, tz))) });
}));

// Monthly conversion goal for a branch. Super Admin for any branch, Branch Admin for their own.
router.put('/dashboard/target', requireRole('super_admin', 'branch_admin'), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['branchId', 'monthlyConversions'], 'Target');
  const branchId = req.scope.role === 'super_admin' ? text(b.branchId, 'Branch', { required: true, max: 64 }) : req.scope.branchId;
  if (req.scope.role === 'branch_admin' && b.branchId && b.branchId !== branchId) throw httpError(403, 'You can only set the target for your own branch');
  if (!(await getDb().prepare('SELECT 1 FROM branches WHERE id = ?').get(branchId))) throw httpError(404, 'Branch not found');
  const monthlyConversions = int(b.monthlyConversions, 'Monthly conversions', { min: 1, max: 100000 });
  if (monthlyConversions == null) throw httpError(400, 'Enter a monthly conversions target');
  (await insights.setBranchTarget(branchId, monthlyConversions, req.user.id));
  (await audit(req, 'target.updated', { entity: 'branch', entityId: branchId, branchId, detail: { monthlyConversions } }));
  res.json({ branchId, monthlyConversions });
}));

// ── Reports: preview on screen, download as CSV / Excel / PDF ────────────────
const FORMATS = {
  csv: { type: 'text/csv; charset=utf-8', ext: 'csv', render: toCsv },
  xlsx: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx', render: toXlsx },
  pdf: { type: 'application/pdf', ext: 'pdf', render: toPdf },
};
const PREVIEW_ROWS = 500;

router.get('/reports', (req, res) => res.json({ reports: reportsFor(req.scope.role) }));

router.get('/reports/:key', handle(async (req, res) => {
  const range = parseRange(req.query);
  const format = oneOf(req.query.format, 'format', ['json', ...Object.keys(FORMATS)], { fallback: 'json' });
  // Optional department filter: managers only, and only a department they can see (404 otherwise).
  const departmentId = text(req.query.departmentId, 'departmentId', { max: 64 });
  if (departmentId && req.scope.role === 'employee') throw httpError(403, 'You do not have permission to do this');
  const department = departmentId ? (await getDepartment(req.scope, departmentId)) : null;
  const report = (await runReport(req.params.key, req.scope, range, { departmentId }));

  const db = getDb();
  const branch = req.scope.branchId ? (await db.prepare('SELECT name FROM branches WHERE id = ?').get(req.scope.branchId))?.name : null;
  const team = req.scope.role === 'team_leader' ? (await db.prepare('SELECT name FROM teams WHERE id = ?').get(req.scope.teamId))?.name : null;
  const who = req.scope.role === 'employee' ? `${req.user.name} (ext ${req.user.extension})` : team ? `${team}, ${branch}` : branch || 'All branches';
  const tz = range.tz;
  const lastDay = new Date(new Date(range.to).getTime() - 1).toISOString();
  const period = report.dated ? `${formatCell(range.from, 'datetime', { tz }).split(',')[0]} to ${formatCell(lastDay, 'datetime', { tz }).split(',')[0]}` : 'Current status';
  const generated = formatCell(new Date().toISOString(), 'datetime', { tz });
  const meta = { tz, subtitle: `${who}${department ? `, ${department.name} department` : ''}. ${period}.`, generatedLine: `Generated by ${req.user.name} on ${generated}` };

  if (format === 'json') {
    return res.json({ ...report, rows: report.rows.slice(0, PREVIEW_ROWS), totalRows: report.rows.length, subtitle: meta.subtitle, range });
  }
  const f = FORMATS[format];
  const body = await f.render(report, meta);
  const day = iso => new Date(new Date(iso).getTime() + tz * 60000).toISOString().slice(0, 10);
  const deptSlug = department ? `-${department.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` : '';
  const name = `myconnect-${req.params.key}${deptSlug}${report.dated ? `-${day(range.from)}-to-${day(lastDay)}` : `-${day(new Date().toISOString())}`}.${f.ext}`;
  (await audit(req, 'report.exported', { entity: 'report', entityId: req.params.key, detail: { title: report.title, format, rows: report.rows.length, ...(department ? { department: department.name } : {}) } }));
  res.set({ 'Content-Type': f.type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store' });
  res.send(body);
}));

export default router;
