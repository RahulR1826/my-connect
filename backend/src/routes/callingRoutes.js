// Calling API: click-to-call, transfer, call log, mandatory disposition, recordings.
import { Router } from 'express';
import multer from 'multer';
import { requireRole } from '../auth/index.js';
import { isAdmin, isManager } from '../auth/scope.js';
import * as callsRepo from '../repositories/callRepository.js';
import * as live from '../telephony/callService.js';
import { DISPOSITIONS } from '../domain/dispositions.js';
import { aiAvailable, insightsRow, queueAnalysis, resetAnalysis } from '../ai/callIntelligence.js';
import { audit } from '../services/auditService.js';
import { getDb } from '../db/index.js';
import { getTelephonyConfig } from '../repositories/telephonyConfigRepository.js';
import * as exotel from '../telephony/exotel/service.js';
import { handle, httpError } from '../utils/httpError.js';
import { isoDate, onlyKeys, oneOf, pagination, text } from '../utils/validate.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: callsRepo.MAX_RECORDING_BYTES, files: 1 } });
const STATUSES = ['ringing', 'answered', 'completed', 'missed', 'failed', 'busy', 'transferred', 'canceled'];

router.get('/calls/dispositions', (req, res) => res.json({ dispositions: DISPOSITIONS }));

/** Everything the softphone needs after a page load: a live call, and dispositions it still owes (Rule 8). */
router.get('/calls/softphone', handle((req, res) => {
  const cfg = getTelephonyConfig();
  res.json({
    live: live.softphoneState(req.user.id), pending: callsRepo.pendingDispositions(req.user.id),
    provider: { name: cfg.provider, label: cfg.providerLabel, live: cfg.live, capabilities: cfg.capabilities },
    agentPhoneSet: /^\+\d{8,15}$/.test(String(getDb().prepare('SELECT phone FROM users WHERE id = ?').get(req.user.id)?.phone || '')),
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
  const row = getDb().prepare('SELECT provider FROM calls WHERE id = ?').get(req.params.id);
  if (row && row.provider === 'exotel') return res.json(await exotel.hangup(req.user, req.params.id));
  const r = live.agentHangup(req.user, req.params.id);
  if (!r.ok) throw httpError(409, 'This call is not live', 'NOT_LIVE');
  res.json({ ok: true });
}));

router.post('/calls/:id/transfer', handle((req, res) => {
  const extension = text(req.body?.extension, 'Extension', { required: true, max: 6 });
  const row = getDb().prepare('SELECT provider FROM calls WHERE id = ?').get(req.params.id);
  if (row && row.provider !== 'simulator') throw httpError(409, 'Transfer is not available for Exotel calls in this build. Ask the customer to call the central number and dial the extension, or book a follow-up.', 'PROVIDER_CAPABILITY');
  res.json(live.transfer(req.user, req.params.id, extension));
}));

router.get('/calls/live', handle((req, res) => {
  if (!isManager(req.scope)) throw httpError(403, 'Only supervisors can see the live call board', 'FORBIDDEN');
  res.json({ calls: live.liveCalls(req.scope) });
}));

router.get('/calls', handle((req, res) => {
  const q = req.query;
  const { page, pageSize, offset } = pagination(q);
  const result = callsRepo.listCalls(req.scope, {
    direction: oneOf(q.direction, 'direction', ['inbound', 'outbound']),
    status: oneOf(q.status, 'status', STATUSES),
    employeeId: text(q.employeeId, 'employeeId', { max: 64 }),
    leadId: text(q.leadId, 'leadId', { max: 64 }),
    disposition: text(q.disposition, 'disposition', { max: 40 }),
    from: isoDate(q.from, 'from'), to: isoDate(q.to, 'to'),
    q: text(q.q, 'Search', { max: 80 }),
    recorded: q.recorded === 'true' && isAdmin(req.scope),
  }, { pageSize, offset });
  res.json({ ...result, page, pageSize });
}));

router.get('/calls/:id', handle((req, res) => res.json({ call: callsRepo.getCall(req.scope, req.params.id) })));

/** Rule 8 + 9. */
router.post('/calls/:id/disposition', handle((req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['disposition', 'notes', 'followUpAt', 'followUpPurpose', 'leadName'], 'Disposition');
  const result = callsRepo.submitDisposition(req.user, req.params.id, {
    disposition: text(b.disposition, 'Disposition', { required: true, max: 40 }),
    notes: text(b.notes, 'Notes', { max: 2000 }),
    followUpAt: isoDate(b.followUpAt, 'Follow-up time'),
    followUpPurpose: text(b.followUpPurpose, 'Follow-up purpose', { max: 200 }),
    leadName: text(b.leadName, 'Customer name', { max: 80 }),
  });
  live.afterDisposition(req.user.id, result.remaining);
  res.json(result);
}));

/** Rule 5: the softphone uploads every answered call's recording on its own; there is no off switch. */
router.post('/calls/:id/recording', upload.single('audio'), handle((req, res) => {
  const recording = callsRepo.saveRecording(req.user, req.params.id, req.file);
  queueAnalysis(req.params.id); // transcribe, summarise and QA-score in the background
  res.status(201).json({ recording });
}));

/**
 * AI summary and QA feedback for a call, for anyone who can see the call (the employee sees their own).
 * The transcript is recording content: administrators only, and each view is audited (Rules 6–7).
 */
router.get('/calls/:id/insights', handle((req, res) => {
  const call = callsRepo.getCall(req.scope, req.params.id); // 404 outside the viewer's scope
  const withTranscript = isAdmin(req.scope);
  const insights = insightsRow(call.id, { withTranscript });
  if (withTranscript && insights.transcript) audit(req, 'transcript.viewed', { entity: 'call', entityId: call.id, branchId: call.branchId });
  res.json({ ...insights, aiEnabled: aiAvailable() });
}));

/** Administrators: run the analysis again (for example after switching AI on). */
router.post('/calls/:id/insights', requireRole('super_admin', 'branch_admin'), handle(async (req, res) => {
  const call = callsRepo.getCall(req.scope, req.params.id);
  if (!call.recording) throw httpError(409, 'This call has no recording to analyse');
  const retranscribe = req.body?.retranscribe === true;
  resetAnalysis(call.id, { retranscribe });
  audit(req, 'call.reanalysed', { entity: 'call', entityId: call.id, branchId: call.branchId, detail: { retranscribe } });
  res.status(202).json(insightsRow(call.id));
}));

/** Rules 6–7: only Super Admin and Branch Admin (own branch) can play recordings. Every attempt is audited. */
router.get('/calls/:id/recording', handle((req, res) => {
  if (!isAdmin(req.scope)) {
    audit(req, 'recording.denied', { entity: 'call', entityId: req.params.id });
    throw httpError(403, 'Call recordings are available to administrators only', 'RECORDING_FORBIDDEN');
  }
  const rec = callsRepo.recordingForPlayback(req.scope, req.params.id);
  const range = req.headers.range;
  if (!range || /^bytes=0-/.test(range)) {
    audit(req, 'recording.played', { entity: 'call', entityId: req.params.id, branchId: rec.call_branch, detail: { lead: rec.lead_name, employee: rec.employee_name } });
  }
  res.set('Cache-Control', 'private, no-store');
  res.type(rec.mime_type);
  res.sendFile(rec.file);
}));

router.get('/recordings', requireRole('super_admin', 'branch_admin'), handle((req, res) => {
  const q = req.query;
  const { page, pageSize, offset } = pagination(q);
  const result = callsRepo.listCalls(req.scope, {
    recorded: true,
    employeeId: text(q.employeeId, 'employeeId', { max: 64 }),
    from: isoDate(q.from, 'from'), to: isoDate(q.to, 'to'),
    q: text(q.q, 'Search', { max: 80 }),
  }, { pageSize, offset });
  res.json({ ...result, page, pageSize });
}));

export default router;
