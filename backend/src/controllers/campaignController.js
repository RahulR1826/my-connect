import { randomUUID } from 'crypto';
import { saveCampaign, getCampaigns, getCampaign, updateCampaign } from '../config/database.js';
import { getContacts, importContacts, contactStats } from '../services/contactService.js';
import { parseContacts } from '../services/csvService.js';
import { getTwilioStatus } from '../services/twilioService.js';
import { endPhoneCall, ariaPhoneReady } from '../services/phoneCallService.js';
import { getCampaignProfile,saveCampaignProfile } from '../services/campaignProfileService.js';

const wrap = fn => async (req,res,next) => { try { await fn(req,res); } catch (err) { next(err); } };
async function requireCampaign(id) { const c = await getCampaign(id); if (!c) throw Object.assign(new Error('Campaign not found'), { status: 404 }); return c; }
function validate(data) {
  if (data.name !== undefined && !String(data.name).trim()) throw Object.assign(new Error('Campaign name is required'), { status:400 });
  if (data.dailyLimit !== undefined && (!Number.isInteger(Number(data.dailyLimit)) || Number(data.dailyLimit) < 1 || Number(data.dailyLimit) > 10000)) throw Object.assign(new Error('Daily limit must be 1–10,000'), { status:400 });
  if (data.timezone && !['IST (UTC+5:30)','EST (UTC-5)','PST (UTC-8)','GMT (UTC+0)'].includes(data.timezone)) { try { new Intl.DateTimeFormat('en',{timeZone:data.timezone}); } catch { throw Object.assign(new Error('Invalid timezone'),{status:400}); } }
  if (data.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(data.startDate)) throw Object.assign(new Error('Use YYYY-MM-DD for the start date'),{status:400});
}
async function decorate(c) { const contacts = await getContacts(c.id); return { ...c, ...await getCampaignProfile(c.id), speakingSpeed: c.speakingSpeed ?? c.speaking_speed, startDate: c.startDate ?? c.start_date, dailyLimit: c.dailyLimit ?? c.daily_limit, stats: contactStats(contacts) }; }
export const createCampaign = wrap(async (req,res) => {
  if (!req.body.name) return res.status(400).json({ error:'Campaign name is required' });
  validate(req.body);
  const parsed = req.body.csv ? parseContacts(req.body.csv) : { contacts:[], errors:[] };
  const id = await saveCampaign({ ...req.body, id:randomUUID(), name:String(req.body.name).trim(), dailyLimit: Number(req.body.dailyLimit || 500), status:'draft' });
  const imported = await importContacts(id,parsed.contacts);
  await saveCampaignProfile(id,req.body);
  res.status(201).json({ id, imported, errors:parsed.errors, message:'Campaign saved as draft' });
});
export const listCampaigns = wrap(async (req,res) => res.json(await Promise.all((await getCampaigns()).map(decorate))));
export const getCampaignById = wrap(async (req,res) => { const c = await requireCampaign(req.params.id); res.json({ ...await decorate(c), contacts:await getContacts(c.id) }); });
export const updateCampaignById = wrap(async (req,res) => {
  const c = await requireCampaign(req.params.id);
  if (c.status === 'active') return res.status(409).json({error:'Pause the campaign before editing'});
  validate(req.body);
  const { status, ...updates } = req.body;
  await updateCampaign(c.id,updates);
  await saveCampaignProfile(c.id,updates);res.json({message:'Campaign updated'});
});
export const uploadContacts = wrap(async (req,res) => {
  const c = await requireCampaign(req.params.id);
  if (c.status === 'active') return res.status(409).json({error:'Pause the campaign before importing'});
  const parsed = parseContacts(req.body.csv);
  const imported = await importContacts(c.id,parsed.contacts);
  res.json({ imported, errors:parsed.errors, stats:contactStats(await getContacts(c.id)) });
});
export const startCampaign = wrap(async (req,res) => {
  const c = await requireCampaign(req.params.id), contacts = await getContacts(c.id);
  if (!ariaPhoneReady()) return res.status(503).json({error:'ARIA phone calling is not ready: set up Exotel (or Twilio) and a public HTTPS URL before starting a campaign'});
  if (!contacts.some(c => c.status === 'pending')) return res.status(409).json({error:'No pending contacts. Import a CSV first.'});
  await updateCampaign(c.id,{status:'active'}); res.json({message:'Campaign started. Contacts will be called sequentially.'});
});
export const pauseCampaign = wrap(async (req,res) => { await requireCampaign(req.params.id); await updateCampaign(req.params.id,{status:'paused'}); res.json({message:'Paused. The current call can finish; no new calls will start.'}); });
export const stopCampaign = wrap(async (req,res) => {
  await requireCampaign(req.params.id); await updateCampaign(req.params.id,{status:'stopped'});
  const errors = [];
  for (const c of await getContacts(req.params.id)) if (['dialing','queued','ringing','in-progress'].includes(c.status) && c.sessionId) {
    try { await endPhoneCall(c.sessionId); } catch (e) { errors.push(e.message); }
  }
  res.status(errors.length ? 502 : 200).json({ message:errors.length ? 'Queue stopped, but hangup failed. End the call from Phone Calls or Twilio console.' : 'Campaign stopped', errors });
});
