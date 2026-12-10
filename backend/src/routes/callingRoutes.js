// Calling API: click-to-call, transfer, call log, mandatory disposition, recordings.
import { Router } from 'express';
import multer from 'multer';
import { requireRole } from '../auth/index.js';
import { isAdmin, isManager } from '../auth/scope.js';
import * as callsRepo from '../repositories/callRepository.js';
import * as live from '../telephony/callService.js';
import { DISPOSITIONS } from '../domain/dispositions.js';
import { aiAvailable, copilotFor, insightsRow, queueAnalysis, resetAnalysis } from '../ai/callIntelligence.js';
import { qaHistory, qaReport, reviewQa } from '../repositories/qaRepository.js';
import { audit } from '../services/auditService.js';
import { getDb } from '../db/index.js';
import { getTelephonyConfig } from '../repositories/telephonyConfigRepository.js';
import * as exotel from '../telephony/exotel/service.js';
import { handle, httpError } from '../utils/httpError.js';
import { isoDate, onlyKeys, oneOf, pagination, text } from '../utils/validate.js';
import { sendRecording } from '../storage/recordings.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: callsRepo.MAX_RECORDING_BYTES, files: 1 } });
const STATUSES = ['ringing', 'answered', 'completed', 'missed', 'failed', 'busy', 'transferred', 'canceled'];

router.get('/calls/dispositions', (req, res) => res.json({ dispositions: DISPOSITIONS }));

/** Everything the softphone needs after a page load: a live call, and dispositions it still owes (Rule 8). */
router.get('/calls/softphone', handle(async (req, res) => {
  const cfg = (await getTelephonyConfig());
  res.json({
    live: (await live.softphoneState(req.user.id)), pending: (await callsRepo.pendingDispositions(req.user.id)),
    provider: { name: cfg.provider, label: cfg.providerLabel, live: cfg.live, capabilities: cfg.capabilities },
    agentPhoneSet: /^\+\d{8,15}$/.test(String((await getDb().prepare('SELECT phone FROM users WHERE id = ?').get(req.user.id))?.phone || '')),
  });
}));

router.post('/calls/dial', handle(async (req, res) => {
  onlyKeys(req.body || {}, ['leadId', 'phone', 'socketId'], 'Call');
  const leadId = text(req.body.leadId, 'leadId', { max: 64 });
  const phone = text(req.body.phone, 'Phone', { max: 20 });
  if (!leadId && !phone) throw httpError(400, 'Choose a lead or enter a number to call');
  const call = await live.dial(req.user, req.scope, { leadId, phone, socketId: text(req.body.socketId, 'socketId', { max: 64 }) });
  res.status(201).json({ call });
}));

router.post('/calls/:id/hangup', handle(async (req, res) => {
  const row = (await getDb().prepare('SELECT provider FROM calls WHERE id = ?').get(req.params.id));
  if (row && row.provider === 'exotel') return res.json(await exotel.hangup(req.user, req.params.id));
  const r = (await live.agentHangup(req.user, req.params.id));
  if (!r.ok) throw httpError(409, 'This call is not live', 'NOT_LIVE');
  res.json({ ok: true });
}));

router.post('/calls/:id/transfer', handle(async (req, res) => {
  const extension = text(req.body?.extension, 'Extension', { required: true, max: 6 });
  const row = (await getDb().prepare('SELECT provider FROM calls WHERE id = ?').get(req.params.id));
  if (row && row.provider !== 'simulator') throw httpError(409, 'Transfer is not available for Exotel calls in this build. Ask the customer to call the central number and dial the extension, or book a follow-up.', 'PROVIDER_CAPABILITY');
  res.json((await live.transfer(req.user, req.params.id, extension)));
}));

router.get('/calls/live', handle(async (req, res) => {
  if (!isManager(req.scope)) throw httpError(403, 'Only supervisors can see the live call board', 'FORBIDDEN');
  res.json({ calls: (await live.liveCalls(req.scope)) });
}));

router.get('/calls', handle(async (req, res) => {
  const q = req.query;
  const { page, pageSize, offset } = pagination(q);
  const result = (await callsRepo.listCalls(req.scope, {
    direction: oneOf(q.direction, 'direction', ['inbound', 'outbound']),
    status: oneOf(q.status, 'status', STATUSES),
    employeeId: text(q.employeeId, 'employeeId', { max: 64 }),
    leadId: text(q.leadId, 'leadId', { max: 64 }),
    disposition: text(q.disposition, 'disposition', { max: 40 }),
    from: isoDate(q.from, 'from'), to: isoDate(q.to, 'to'),
    q: text(q.q, 'Search', { max: 80 }),
    recorded: q.recorded === 'true' && isAdmin(req.scope),
  }, { pageSize, offset }));
  res.json({ ...result, page, pageSize });
}));

router.get('/calls/:id', handle(async (req, res) => res.json({ call: (await callsRepo.getCall(req.scope, req.params.id)) })));

/** Rule 8 + 9. */
router.post('/calls/:id/disposition', handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['disposition', 'notes', 'followUpAt', 'followUpPurpose', 'leadName', 'copilotAction'], 'Disposition');
  const result = (await callsRepo.submitDisposition(req.user, req.params.id, {
    disposition: text(b.disposition, 'Disposition', { required: true, max: 40 }),
    notes: text(b.notes, 'Notes', { max: 2000 }),
    followUpAt: isoDate(b.followUpAt, 'Follow-up time'),
    followUpPurpose: text(b.followUpPurpose, 'Follow-up purpose', { max: 200 }),
    leadName: text(b.leadName, 'Customer name', { max: 80 }),
    copilotAction: b.copilotAction === undefined ? undefined : oneOf(b.copilotAction, 'Suggestion action', ['applied', 'dismissed', 'ignored']),
  }));
  (await live.afterDisposition(req.user.id, result.remaining));
  res.json(result);
}));

/** Rule 5: the softphone uploads every answered call's recording on its own; there is no off switch. */
router.post('/calls/:id/recording', upload.single('audio'), handle(async (req, res) => {
  const recording = (await callsRepo.saveRecording(req.user, req.params.id, req.file));
  queueAnalysis(req.params.id); // transcribe, summarise and QA-score in the background
  res.status(201).json({ recording });
}));

/**
 * AI summary and QA feedback for a call, for anyone who can see the call (the employee sees their own).
 * The transcript is recording content: administrators only, and each view is audited (Rules 6–7).
 */
router.get('/calls/:id/insights', handle(async (req, res) => {
  const call = (await callsRepo.getCall(req.scope, req.params.id)); // 404 outside the viewer's scope
  const withTranscript = isAdmin(req.scope);
  const insights = (await insightsRow(call.id, { withTranscript }));
  if (withTranscript && insights.transcript) (await audit(req, 'transcript.viewed', { entity: 'call', entityId: call.id, branchId: call.branchId }));
  res.json({ ...insights, aiEnabled: aiAvailable() });
}));

/** Administrators: run the analysis again (for example after switching AI on). */
router.post('/calls/:id/insights', requireRole('super_admin', 'branch_admin'), handle(async (req, res) => {
  const call = (await callsRepo.getCall(req.scope, req.params.id));
  if (!call.recording) throw httpError(409, 'This call has no recording to analyse');
  const retranscribe = req.body?.retranscribe === true;
  (await resetAnalysis(call.id, { retranscribe }));
  (await audit(req, 'call.reanalysed', { entity: 'call', entityId: call.id, branchId: call.branchId, detail: { retranscribe } }));
  res.status(202).json((await insightsRow(call.id)));
}));

/**
 * Phase 6 wrap-up copilot: the AI's suggestion for the disposition form. Only the employee who took the call
 * (and administrators) see it, because it quotes the call. It is advice only: nothing here changes the CRM.
 */
router.get('/calls/:id/copilot', handle(async (req, res) => {
  const call = (await callsRepo.getCall(req.scope, req.params.id));
  if (call.employeeId !== req.user.id && !isAdmin(req.scope)) throw httpError(403, 'Only the person who took this call can see its suggestions');
  res.json((await copilotFor(call.id)));
}));

/** Phase 6: a supervisor confirms or changes the AI's QA checks. The score is recomputed by the rubric, never typed in. */
router.put('/calls/:id/qa', requireRole('super_admin', 'branch_admin'), handle(async (req, res) => {
  const call = (await callsRepo.getCall(req.scope, req.params.id)); // 404 outside the admin's branch
  const b = req.body || {};
  onlyKeys(b, ['checks', 'reason'], 'QA review');
  if (b.checks !== undefined && (typeof b.checks !== 'object' || b.checks === null || Array.isArray(b.checks))) throw httpError(400, 'checks must be an object');
  const result = (await reviewQa(req.user, call.id, { checks: b.checks || {}, reason: text(b.reason, 'Reason', { max: 500 }) || '' }));
  (await audit(req, result.kind === 'overridden' ? 'qa.score_overridden' : 'qa.score_confirmed', {
    entity: 'call', entityId: call.id, branchId: call.branchId, detail: { oldScore: result.oldScore, newScore: result.score, changed: result.changedChecks },
  }));
  res.json({ ...result, insights: (await insightsRow(call.id, { withTranscript: true })) });
}));

router.get('/calls/:id/qa/history', requireRole('super_admin', 'branch_admin'), handle(async (req, res) => {
  const call = (await callsRepo.getCall(req.scope, req.params.id));
  res.json({ history: (await qaHistory(call.id)) });
}));

/** Quality report for people or ARIA, in the viewer's own scope. Scores only: no transcripts or evidence quotes. */
router.get('/qa/report', handle(async (req, res) => {
  const q = req.query;
  const to = isoDate(q.to, 'to') || new Date().toISOString();
  const from = isoDate(q.from, 'from') || new Date(Date.parse(to) - 30 * 86400000).toISOString();
  const agent = oneOf(q.agent, 'agent', ['human', 'aria'], { fallback: 'human' });
  res.json((await qaReport(req.scope, { from, to, agent })));
}));

/** Rules 6–7: only Super Admin and Branch Admin (own branch) can play recordings. Every attempt is audited. */
router.get('/calls/:id/recording', handle(async (req, res) => {
  if (!isAdmin(req.scope)) {
    (await audit(req, 'recording.denied', { entity: 'call', entityId: req.params.id }));
    throw httpError(403, 'Call recordings are available to administrators only', 'RECORDING_FORBIDDEN');
  }
  const rec = (await callsRepo.recordingForPlayback(req.scope, req.params.id));
  const range = req.headers.range;
  if (!range || /^bytes=0-/.test(range)) {
    (await audit(req, 'recording.played', { entity: 'call', entityId: req.params.id, branchId: rec.call_branch, detail: { lead: rec.lead_name, employee: rec.employee_name } }));
  }
  res.set('Cache-Control', 'private, no-store');
  (await sendRecording(req, res, rec.storage_key, rec.mime_type));
}));

router.get('/recordings', requireRole('super_admin', 'branch_admin'), handle(async (req, res) => {
  const q = req.query;
  const { page, pageSize, offset } = pagination(q);
  const result = (await callsRepo.listCalls(req.scope, {
    recorded: true,
    employeeId: text(q.employeeId, 'employeeId', { max: 64 }),
    from: isoDate(q.from, 'from'), to: isoDate(q.to, 'to'),
    q: text(q.q, 'Search', { max: 80 }),
  }, { pageSize, offset }));
  res.json({ ...result, page, pageSize });
}));

export default router;
