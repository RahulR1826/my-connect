// Report catalogue. Each report returns one table definition that the screen and every
// export format (CSV, Excel, PDF) render the same way:
//   { title, columns: [{ key, label, type }], rows, summary: [{ label, value }] }
// Column types: text, int, percent, duration (seconds), datetime (ISO), money (INR).
// Every query goes through scopeWhere, so a report never crosses the viewer's branch (Rule 10).
import { getDb } from '../db/index.js';
import { scopeWhere } from '../auth/scope.js';
import { httpError } from '../utils/httpError.js';
import { DISPOSITIONS } from '../domain/dispositions.js';
import * as agg from '../repositories/reportRepository.js';
import { CALL_COLS } from '../repositories/callRepository.js';

export const MAX_ROWS = 10000;
const ANSWERED = "c.status IN ('answered','completed','transferred')";
const DISPOSITION_LABEL = Object.fromEntries(DISPOSITIONS.map(d => [d.value, d.label]));
const STATUS_LABEL = { new: 'New', contacted: 'Contacted', interested: 'Interested', follow_up: 'Follow-up', converted: 'Converted', lost: 'Lost', dnd: 'Do not call' };
const CALL_STATUS = { initiated: 'Dialling', ringing: 'Ringing', answered: 'Answered', completed: 'Answered', missed: 'Missed', failed: 'Failed', busy: 'Busy', transferred: 'Transferred', canceled: 'Cancelled' };
const SOURCE = { excel_import: 'Excel import', csv_import: 'CSV import', inbound_call: 'Incoming call', manual: 'Added by hand', ai_campaign: 'AI campaign' };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

/** Narrows a scoped WHERE to people in one department (on top of branch isolation, never instead of it). */
function inDepartment(w, personCol, departmentId) {
  if (!departmentId) return w;
  return { sql: `(${w.sql}) AND ${personCol} IN (SELECT id FROM users WHERE department_id = ?)`, params: [...w.params, departmentId] };
}

const MANAGERS = ['super_admin', 'branch_admin', 'team_leader'];
const ALL = [...MANAGERS, 'employee'];

export const REPORTS = {
  agents: {
    title: 'Agent performance', roles: ALL, dated: true,
    description: 'Calls, talk time, conversions and follow-up discipline for each person.',
    async build(scope, range, opts = {}) {
      const rows = (await agg.employeePerformance(scope, range, { departmentId: opts.departmentId })).map(r => ({
        name: r.name, extension: r.extension, team: r.teamName || '', department: r.departmentName || '', branch: r.branchName || '',
        calls: r.calls, answered: r.answered, missed: r.missed, answerRate: pct(r.answered, r.calls),
        talkSec: r.talkSec, avgSec: r.answered ? Math.round(r.talkSec / r.answered) : 0,
        conversions: r.conversions, openLeads: r.openLeads, followUpsDone: r.followUpsDone, overdue: r.overdueFollowUps,
      }));
      const t = rows.reduce((s, r) => ({ calls: s.calls + r.calls, answered: s.answered + r.answered, talk: s.talk + r.talkSec, conv: s.conv + r.conversions }), { calls: 0, answered: 0, talk: 0, conv: 0 });
      return {
        columns: [
          { key: 'name', label: 'Name' }, { key: 'extension', label: 'Ext' }, { key: 'team', label: 'Team' }, { key: 'department', label: 'Department' },
          ...(scope.role === 'super_admin' && !scope.branchId ? [{ key: 'branch', label: 'Branch' }] : []),
          { key: 'calls', label: 'Calls', type: 'int' }, { key: 'answered', label: 'Answered', type: 'int' }, { key: 'missed', label: 'Missed', type: 'int' },
          { key: 'answerRate', label: 'Answer rate', type: 'percent' }, { key: 'talkSec', label: 'Talk time', type: 'duration' },
          { key: 'avgSec', label: 'Avg call', type: 'duration' }, { key: 'conversions', label: 'Conversions', type: 'int' },
          { key: 'openLeads', label: 'Open leads', type: 'int' }, { key: 'followUpsDone', label: 'Follow-ups done', type: 'int' },
          { key: 'overdue', label: 'Overdue follow-ups', type: 'int' },
        ],
        rows,
        summary: [
          { label: 'People', value: rows.length }, { label: 'Calls', value: t.calls },
          { label: 'Answer rate', value: `${pct(t.answered, t.calls)}%` }, { label: 'Conversions', value: t.conv },
        ],
      };
    },
  },

  calls: {
    title: 'Call log', roles: ALL, dated: true,
    description: 'Every call in the period with its outcome, one row per call.',
    async build(scope, { from, to }, opts = {}) {
      const w = inDepartment(scopeWhere(scope, CALL_COLS), 'c.employee_id', opts.departmentId);
      const rows = (await getDb().prepare(`SELECT c.started_at, c.direction, c.status, c.customer_phone, c.duration_sec, c.ring_sec, c.disposition, c.disposition_notes,
          c.dialed_extension, c.transferred_from_call_id, c.disposition_status,
          l.name AS lead_name, u.name AS employee_name, c.extension, b.code AS branch_code
        FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = c.employee_id LEFT JOIN branches b ON b.id = c.branch_id
        WHERE ${w.sql} AND c.started_at >= ? AND c.started_at < ? ORDER BY c.started_at DESC LIMIT ?`).all(...w.params, from, to, MAX_ROWS))
        .map(r => ({
          when: r.started_at, direction: r.direction === 'inbound' ? 'Incoming' : 'Outgoing', result: CALL_STATUS[r.status] || r.status,
          customer: r.lead_name || 'Unknown caller', phone: r.customer_phone, employee: r.employee_name || '', extension: r.extension || '',
          branch: r.branch_code || '', talkSec: r.duration_sec, ringSec: r.ring_sec,
          outcome: r.disposition_status === 'awaiting_disposition' ? 'Awaiting disposition' : DISPOSITION_LABEL[r.disposition] || '',
          notes: r.disposition_notes || '',
        }));
      const answered = rows.filter(r => ['Answered', 'Transferred'].includes(r.result)).length;
      return {
        columns: [
          { key: 'when', label: 'When', type: 'datetime' }, { key: 'direction', label: 'Direction' }, { key: 'result', label: 'Result' },
          { key: 'customer', label: 'Customer' }, { key: 'phone', label: 'Phone' },
          ...(scope.role !== 'employee' ? [{ key: 'employee', label: 'Employee' }, { key: 'extension', label: 'Ext' }] : []),
          ...(scope.role === 'super_admin' && !scope.branchId ? [{ key: 'branch', label: 'Branch' }] : []),
          { key: 'talkSec', label: 'Talk time', type: 'duration' }, { key: 'ringSec', label: 'Ring time', type: 'duration' },
          { key: 'outcome', label: 'Outcome' }, { key: 'notes', label: 'Notes', wide: true },
        ],
        rows,
        summary: [
          { label: 'Calls', value: rows.length }, { label: 'Answered', value: answered },
          { label: 'Missed', value: rows.filter(r => r.result === 'Missed').length },
          { label: 'Talk time', value: rows.reduce((s, r) => s + r.talkSec, 0), type: 'duration' },
        ],
        truncated: rows.length >= MAX_ROWS,
      };
    },
  },

  outcomes: {
    title: 'Call outcomes', roles: ALL, dated: true,
    description: 'How calls ended, by disposition, and what share of connected calls each makes up.',
    async build(scope, { from, to }, opts = {}) {
      const w = inDepartment(scopeWhere(scope, CALL_COLS), 'c.employee_id', opts.departmentId);
      const counts = (await getDb().prepare(`SELECT c.disposition, COUNT(*) AS n, SUM(c.duration_sec) AS talk FROM calls c
        WHERE ${w.sql} AND c.started_at >= ? AND c.started_at < ? AND c.disposition IS NOT NULL GROUP BY c.disposition`).all(...w.params, from, to));
      const by = Object.fromEntries(counts.map(r => [r.disposition, r]));
      const total = counts.reduce((s, r) => s + r.n, 0);
      const rows = DISPOSITIONS.map(d => ({
        outcome: d.label, connected: d.connected ? 'Yes' : 'No', calls: by[d.value]?.n || 0,
        share: pct(by[d.value]?.n || 0, total), talkSec: by[d.value]?.talk || 0,
      }));
      return {
        columns: [
          { key: 'outcome', label: 'Outcome' }, { key: 'connected', label: 'Customer reached' },
          { key: 'calls', label: 'Calls', type: 'int' }, { key: 'share', label: 'Share', type: 'percent' },
          { key: 'talkSec', label: 'Talk time', type: 'duration' },
        ],
        rows,
        summary: [
          { label: 'Calls with an outcome', value: total },
          { label: 'Converted', value: by.converted?.n || 0 },
          { label: 'Conversion rate', value: `${pct(by.converted?.n || 0, total)}%` },
        ],
      };
    },
  },

  leads: {
    title: 'Lead pipeline', roles: ALL, dated: false,
    description: 'Every lead you can see, with stage, owner, last call and next follow-up.',
    async build(scope, range, opts = {}) {
      const w = inDepartment(scopeWhere(scope, { branch: 'l.branch_id', team: 'l.team_id', owner: 'l.assigned_to' }), 'l.assigned_to', opts.departmentId);
      const rows = (await getDb().prepare(`SELECT l.*, u.name AS owner, u.extension, b.code AS branch_code, t.name AS team_name,
          (SELECT COUNT(*) FROM calls c WHERE c.lead_id = l.id) AS calls
        FROM leads l JOIN branches b ON b.id = l.branch_id LEFT JOIN users u ON u.id = l.assigned_to LEFT JOIN teams t ON t.id = l.team_id
        WHERE ${w.sql} ORDER BY l.updated_at DESC LIMIT ?`).all(...w.params, MAX_ROWS))
        .map(r => ({
          name: r.name, company: r.company || '', phone: r.phone, city: r.city || '', status: STATUS_LABEL[r.status] || r.status,
          priority: { hot: 'Hot', warm: 'Warm', cold: 'Cold' }[r.priority], owner: r.owner || 'Unassigned', team: r.team_name || '',
          branch: r.branch_code, source: SOURCE[r.source] || r.source, value: r.deal_value, calls: r.calls,
          lastCall: r.last_call_at, nextFollowUp: r.next_follow_up_at,
        }));
      const p = (await agg.pipeline(scope));
      return {
        columns: [
          { key: 'name', label: 'Lead' }, { key: 'company', label: 'Company' }, { key: 'phone', label: 'Phone' }, { key: 'city', label: 'City' },
          { key: 'status', label: 'Stage' }, { key: 'priority', label: 'Priority' },
          ...(scope.role !== 'employee' ? [{ key: 'owner', label: 'Owner' }, { key: 'team', label: 'Team' }] : []),
          ...(scope.role === 'super_admin' && !scope.branchId ? [{ key: 'branch', label: 'Branch' }] : []),
          { key: 'source', label: 'Source' }, { key: 'value', label: 'Deal value', type: 'money' }, { key: 'calls', label: 'Calls', type: 'int' },
          { key: 'lastCall', label: 'Last call', type: 'datetime' }, { key: 'nextFollowUp', label: 'Next follow-up', type: 'datetime' },
        ],
        rows,
        summary: [
          { label: 'Leads', value: p.total }, { label: 'Converted', value: p.byStatus.converted.count },
          { label: 'Conversion rate', value: `${p.conversionRate}%` }, { label: 'Converted value', value: p.convertedValue, type: 'money' },
        ],
        truncated: rows.length >= MAX_ROWS,
      };
    },
  },

  followups: {
    title: 'Follow-ups', roles: ALL, dated: true,
    description: 'Call-backs scheduled in the period and whether they happened.',
    async build(scope, { from, to }, opts = {}) {
      const w = inDepartment(scopeWhere(scope, { branch: 'f.branch_id', team: 'f.team_id', owner: 'f.employee_id' }), 'f.employee_id', opts.departmentId);
      const now = new Date().toISOString();
      const rows = (await getDb().prepare(`SELECT f.*, l.name AS lead_name, l.phone, u.name AS employee_name, u.extension, b.code AS branch_code
        FROM follow_ups f JOIN leads l ON l.id = f.lead_id LEFT JOIN users u ON u.id = f.employee_id JOIN branches b ON b.id = f.branch_id
        WHERE ${w.sql} AND f.scheduled_at >= ? AND f.scheduled_at < ? ORDER BY f.scheduled_at LIMIT ?`).all(...w.params, from, to, MAX_ROWS))
        .map(r => ({
          when: r.scheduled_at, lead: r.lead_name, phone: r.phone, purpose: r.purpose || '',
          employee: r.employee_name || '', extension: r.extension || '', branch: r.branch_code,
          status: r.status === 'pending' ? (r.scheduled_at < now ? 'Overdue' : 'Pending') : { completed: 'Done', missed: 'Missed', canceled: 'Cancelled' }[r.status],
          completed: r.completed_at, outcome: r.outcome || '',
        }));
      const done = rows.filter(r => r.status === 'Done').length;
      const missed = rows.filter(r => r.status === 'Missed').length;
      return {
        columns: [
          { key: 'when', label: 'Scheduled for', type: 'datetime' }, { key: 'lead', label: 'Lead' }, { key: 'phone', label: 'Phone' },
          { key: 'purpose', label: 'Purpose' },
          ...(scope.role !== 'employee' ? [{ key: 'employee', label: 'Who calls' }, { key: 'extension', label: 'Ext' }] : []),
          ...(scope.role === 'super_admin' && !scope.branchId ? [{ key: 'branch', label: 'Branch' }] : []),
          { key: 'status', label: 'Status' }, { key: 'completed', label: 'Done at', type: 'datetime' }, { key: 'outcome', label: 'Outcome', wide: true },
        ],
        rows,
        summary: [
          { label: 'Scheduled', value: rows.length }, { label: 'Done', value: done }, { label: 'Missed', value: missed },
          { label: 'Kept', value: `${pct(done, done + missed)}%` },
        ],
        truncated: rows.length >= MAX_ROWS,
      };
    },
  },

  quality: {
    title: 'Call quality', roles: ALL, dated: true,
    description: 'AI quality score, customer mood, summary and coaching for each recorded call.',
    async build(scope, { from, to }, opts = {}) {
      const w = inDepartment(scopeWhere(scope, CALL_COLS), 'c.employee_id', opts.departmentId);
      const rows = (await getDb().prepare(`SELECT c.started_at, c.mode, c.ai_summary, c.ai_sentiment, r.qa_score, r.qa_summary, l.name AS lead_name, u.name AS employee_name, c.extension
        FROM call_recordings r JOIN calls c ON c.id = r.call_id LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = c.employee_id
        WHERE ${w.sql} AND r.qa_status = 'done' AND c.started_at >= ? AND c.started_at < ? ORDER BY c.started_at DESC LIMIT ?`).all(...w.params, from, to, MAX_ROWS))
        .map(r => ({
          when: r.started_at, employee: r.employee_name || (String(r.mode).startsWith('ai_') ? 'ARIA (AI)' : ''), extension: r.extension || '', customer: r.lead_name || 'Unknown caller',
          score: r.qa_score, mood: { positive: 'Positive', neutral: 'Neutral', negative: 'Negative' }[r.ai_sentiment] || '',
          summary: r.ai_summary || '', coaching: r.qa_summary || '',
        }));
      const avg = rows.length ? Math.round(rows.reduce((s, r) => s + (r.score || 0), 0) / rows.length) : 0;
      return {
        columns: [
          { key: 'when', label: 'When', type: 'datetime' },
          ...(scope.role !== 'employee' ? [{ key: 'employee', label: 'Employee' }, { key: 'extension', label: 'Ext' }] : []),
          { key: 'customer', label: 'Customer' }, { key: 'score', label: 'QA score', type: 'int' }, { key: 'mood', label: 'Customer mood' },
          { key: 'summary', label: 'AI summary', wide: true }, { key: 'coaching', label: 'Coaching', wide: true },
        ],
        rows,
        summary: [
          { label: 'Scored calls', value: rows.length }, { label: 'Average score', value: rows.length ? avg : '–' },
          { label: 'Below 60', value: rows.filter(r => r.score < 60).length },
          { label: 'Unhappy customers', value: rows.filter(r => r.mood === 'Negative').length },
        ],
      };
    },
  },

  branches: {
    title: 'Branch comparison', roles: ['super_admin'], dated: true,
    description: 'Every branch side by side on calls, talk time and conversions.',
    async build(scope, range) {
      const rows = (await agg.branchComparison(range)).map(r => ({
        name: r.name, code: r.code, city: r.city || '', agents: r.agents, calls: r.calls, answered: r.answered, missed: r.missed,
        answerRate: pct(r.answered, r.calls), talkSec: r.talkSec, leads: r.leads, converted: r.converted, conversionRate: r.conversionRate, overdue: r.overdue,
      }));
      return {
        columns: [
          { key: 'name', label: 'Branch' }, { key: 'code', label: 'Code' }, { key: 'city', label: 'City' }, { key: 'agents', label: 'Agents', type: 'int' },
          { key: 'calls', label: 'Calls', type: 'int' }, { key: 'answered', label: 'Answered', type: 'int' }, { key: 'missed', label: 'Missed', type: 'int' },
          { key: 'answerRate', label: 'Answer rate', type: 'percent' }, { key: 'talkSec', label: 'Talk time', type: 'duration' },
          { key: 'leads', label: 'Leads', type: 'int' }, { key: 'converted', label: 'Converted', type: 'int' },
          { key: 'conversionRate', label: 'Conversion', type: 'percent' }, { key: 'overdue', label: 'Overdue follow-ups', type: 'int' },
        ],
        rows,
        summary: [{ label: 'Branches', value: rows.length }, { label: 'Calls', value: rows.reduce((s, r) => s + r.calls, 0) }],
      };
    },
  },
};

export function reportsFor(role) {
  return Object.entries(REPORTS).filter(([, r]) => r.roles.includes(role))
    .map(([key, r]) => ({ key, title: r.title, description: r.description, dated: r.dated, byDepartment: key !== 'branches' && role !== 'employee' }));
}

export async function runReport(key, scope, range, opts = {}) {
  const def = REPORTS[key];
  if (!def) throw httpError(404, 'No such report');
  if (!def.roles.includes(scope.role)) throw httpError(403, 'This report is not available to your role', 'FORBIDDEN');
  if (opts.departmentId && key === 'branches') throw httpError(400, 'The branch comparison cannot be filtered by department');
  const out = await def.build(scope, range, opts);
  return { key, title: def.title, description: def.description, dated: def.dated, truncated: false, ...out };
}
