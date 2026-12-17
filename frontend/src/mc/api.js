// MY CONNECT API client. Shares the axios instance (cookie auth, 401 handling) with the legacy app.
import api from '../services/api';

const tz = () => -new Date().getTimezoneOffset();
const data = p => p.then(r => r.data);

export const errorMessage = (e, fallback = 'Something went wrong. Please try again.') =>
  e?.response?.data?.error || (e?.code === 'ERR_NETWORK' ? 'Cannot reach the server. Check that the backend is running.' : fallback);

export const auth = {
  me: () => data(api.get('/auth/me')),
  login: (email, password) => data(api.post('/auth/login', { email, password })),
  logout: () => data(api.post('/auth/logout')),
  switchboard: () => data(api.get('/auth/switchboard')),
  setAgentStatus: status => data(api.put('/auth/me/agent-status', { status })),
  setLeave: until => data(api.put('/auth/me/leave', { until })),
  changePassword: body => data(api.post('/auth/password', body)),
};

export const dashboard = {
  get: ({ from, to, trend = 'day', trendDays = 14, coldDays = 5, branchId } = {}) => data(api.get('/dashboard', { params: { from, to, tz: tz(), trend, trendDays, coldDays, branchId } })),
  funnel: window => data(api.get('/dashboard/funnel', { params: { window, tz: tz() } })),
  setTarget: body => data(api.put('/dashboard/target', body)),
};

export const org = {
  branches: () => data(api.get('/branches')),
  createBranch: body => data(api.post('/branches', body)),
  updateBranch: (id, body) => data(api.patch(`/branches/${id}`, body)),
  teams: params => data(api.get('/teams', { params })),
  createTeam: body => data(api.post('/teams', body)),
  updateTeam: (id, body) => data(api.patch(`/teams/${id}`, body)),
  users: params => data(api.get('/users', { params })),
  directory: () => data(api.get('/users/directory')),
  createUser: body => data(api.post('/users', body)),
  updateUser: (id, body) => data(api.patch(`/users/${id}`, body)),
  resetPassword: id => data(api.post(`/users/${id}/reset-password`)),
  departments: params => data(api.get('/departments', { params })),
  createDepartment: body => data(api.post('/departments', body)),
  updateDepartment: (id, body) => data(api.patch(`/departments/${id}`, body)),
  audit: params => data(api.get('/audit', { params })),
};

export const telephony = {
  numbers: () => data(api.get('/telephony-config/numbers')),
  config: () => data(api.get('/telephony-config')),
  update: body => data(api.put('/telephony-config', body)),
  test: () => data(api.post('/telephony-config/test')),
  overflow: () => data(api.get('/telephony-config/aria-overflow')),
  saveOverflow: body => data(api.put('/telephony-config/aria-overflow', body)),
  callMenu: () => data(api.get('/telephony-config/call-menu')),
  saveCallMenu: body => data(api.put('/telephony-config/call-menu', body)),
};

export const crm = {
  leads: params => data(api.get('/leads', { params })),
  lead: id => data(api.get(`/leads/${id}`)),
  createLead: body => data(api.post('/leads', body)),
  updateLead: (id, body) => data(api.patch(`/leads/${id}`, body)),
  addNote: (id, notes) => data(api.post(`/leads/${id}/notes`, { notes })),
  brief: id => data(api.get(`/leads/${id}/brief`)),
  refreshBrief: id => data(api.post(`/leads/${id}/brief/refresh`)),
  assign: (leadIds, assigneeId) => data(api.post('/leads/assign', { leadIds, assigneeId })),
  distribute: body => data(api.post('/leads/distribute', body)),
  /** Phase 7: explainable priority suggestions. */
  recommendation: id => data(api.get(`/leads/${id}/recommendation`)),
  decidePriority: (id, body) => data(api.post(`/leads/${id}/recommendation`, body)),
  recommendations: params => data(api.get('/leads/recommendations', { params })),
  recommendationStats: () => data(api.get('/leads/recommendations/stats')),
  importLeads: (form, onUploadProgress) => data(api.post('/leads/import', form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000, onUploadProgress })),
  followUps: params => data(api.get('/follow-ups', { params })),
  createFollowUp: body => data(api.post('/follow-ups', body)),
  updateFollowUp: (id, body) => data(api.patch(`/follow-ups/${id}`, body)),
};

const extFor = type => (type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'm4a' : 'webm');

export const calls = {
  softphone: () => data(api.get('/calls/softphone')),
  dispositions: () => data(api.get('/calls/dispositions')),
  dial: body => data(api.post('/calls/dial', body)),
  hangup: id => data(api.post(`/calls/${id}/hangup`)),
  transfer: (id, extension) => data(api.post(`/calls/${id}/transfer`, { extension })),
  dispose: (id, body) => data(api.post(`/calls/${id}/disposition`, body)),
  uploadRecording: (id, blob) => {
    const form = new FormData();
    form.append('audio', blob, `call.${extFor(blob.type)}`);
    return data(api.post(`/calls/${id}/recording`, form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000 }));
  },
  list: params => data(api.get('/calls', { params })),
  get: id => data(api.get(`/calls/${id}`)),
  live: () => data(api.get('/calls/live')),
  recordings: params => data(api.get('/recordings', { params })),
  recordingUrl: id => `/api/calls/${id}/recording`,
  insights: id => data(api.get(`/calls/${id}/insights`)),
  reanalyse: (id, body = {}) => data(api.post(`/calls/${id}/insights`, body)),
  /** Phase 6: the AI's wrap-up suggestion (advice only) and supervisor QA review. */
  copilot: id => data(api.get(`/calls/${id}/copilot`)),
  reviewQa: (id, body) => data(api.put(`/calls/${id}/qa`, body)),
  qaHistory: id => data(api.get(`/calls/${id}/qa/history`)),
};

export const quality = {
  report: params => data(api.get('/qa/report', { params })),
};

/** Phase 8: Compliance Centre. */
export const compliance = {
  overview: () => data(api.get('/compliance/overview')),
  alerts: () => data(api.get('/compliance/alerts')),
  ackAlert: (key, note) => data(api.post('/compliance/alerts/ack', { key, note })),
  suppression: params => data(api.get('/compliance/suppression', { params })),
  check: phone => data(api.get('/compliance/suppression/check', { params: { phone } })),
  suppress: body => data(api.post('/compliance/suppression', body)),
  unsuppress: (phone, reason) => data(api.post('/compliance/suppression/remove', { phone, reason })),
  consents: params => data(api.get('/compliance/consents', { params })),
  recordConsent: body => data(api.post('/compliance/consents', body)),
  reviews: status => data(api.get('/compliance/reviews', { params: { status } })),
  review: (callId, body) => data(api.post(`/compliance/reviews/${callId}`, body)),
  accessLog: params => data(api.get('/compliance/access-log', { params })),
  /** Same-origin link; the session cookie authorises it and the server audits the export. */
  auditCsvUrl: ({ from, to }) => `/api/compliance/audit.csv?${new URLSearchParams({ from, to })}`,
  policy: () => data(api.get('/compliance/policy')),
  savePolicy: body => data(api.put('/compliance/policy', body)),
  retentionPreview: () => data(api.get('/compliance/retention/preview')),
  runRetention: () => data(api.post('/compliance/retention/run', { confirm: true })),
};


export const reports = {
  list: () => data(api.get('/reports')),
  get: (key, { from, to, departmentId }) => data(api.get(`/reports/${key}`, { params: { from, to, tz: tz(), departmentId: departmentId || undefined } })),
  /** Same-origin link; the session cookie authorises it and the server audits the export. */
  downloadUrl: (key, format, { from, to, departmentId }) => `/api/reports/${encodeURIComponent(key)}?${new URLSearchParams({ format, from, to, tz: String(tz()), ...(departmentId ? { departmentId } : {}) })}`,
};

export const notifications = {
  list: () => data(api.get('/notifications')),
  read: id => data(api.post(`/notifications/${id}/read`)),
  readAll: () => data(api.post('/notifications/read-all')),
};
