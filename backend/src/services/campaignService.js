import { getCampaigns, getCampaign, updateCampaign, getCallLogs, updateCallLog } from '../config/database.js';
import { getContacts, updateContact, isDoNotCall } from './contactService.js';
import { placePhoneCall, endPhoneCall, ariaPhoneReady } from './phoneCallService.js';
import { getTwilioStatus } from './twilioService.js';
import { getSessionMetadata, getSession, updateSessionMetadata } from './memoryService.js';
import { logger } from '../utils/logger.js';
import {getCampaignProfile,productContext} from './campaignProfileService.js';
import { getKillSwitch, getPolicy, withinCallingHours, leadBlock, due } from '../aria/campaignCrm.js';

let processing = false, timer;
const timezoneMap = { 'IST (UTC+5:30)': 'Asia/Kolkata', 'EST (UTC-5)': 'America/New_York', 'PST (UTC-8)': 'America/Los_Angeles', 'GMT (UTC+0)': 'Europe/London' };
function localDate(iso, timezone) { return new Intl.DateTimeFormat('en-CA', { timeZone: timezoneMap[timezone] || timezone || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)); }
export async function processCampaigns() {
  if (processing) return;
  processing = true;
  try {
    if ((await getKillSwitch()).on) return; // global stop for all ARIA campaign dialing
    for (const campaign of await getCampaigns()) {
      if (campaign.status !== 'active') continue;
      const contacts = await getContacts(campaign.id);
      if (contacts.some(c => ['dialing','queued','ringing','in-progress'].includes(c.status))) continue;
      const pending = contacts.filter(c => c.status === 'pending');
      if (!pending.length) { await updateCampaign(campaign.id, { status: 'completed' }); continue; }
      const next = pending.find(c => due(c));
      if (!next) continue; // only retries waiting for their gap
      if (!(await ariaPhoneReady())) { await updateCampaign(campaign.id, { status: 'paused' }); continue; }
      if (!withinCallingHours(await getPolicy(campaign.id), campaign.timezone)) continue;
      const today = localDate(Date.now(), campaign.timezone);
      if ((campaign.startDate || campaign.start_date || '').slice(0,10) > today) continue;
      const dailyLimit = campaign.dailyLimit ?? campaign.daily_limit ?? 500;
      if (contacts.filter(c => c.lastAttemptAt && localDate(c.lastAttemptAt, campaign.timezone) === today).length >= dailyLimit) continue;
      if (await isDoNotCall(next.phone)) { await updateContact(next.id, { status: 'skipped', error: 'Do Not Call' }); continue; }
      const blocked = (await leadBlock(next));
      if (blocked) { await updateContact(next.id, { status: 'skipped', error: blocked }); continue; }
      // Recheck after awaits: a pause/stop must not launch another call.
      if ((await getCampaign(campaign.id))?.status !== 'active' || (await getKillSwitch()).on) continue;
      await updateContact(next.id, { status: 'dialing', attempts: (next.attempts || 0) + 1, nextAttemptAt: null, lastAttemptAt: new Date().toISOString(), error: null });
      try {
        await placePhoneCall({ phone: next.phone, customerInfo: { ...next, ...productContext(await getCampaignProfile(campaign.id)), campaignName: campaign.name, campaignObjective: campaign.objective }, campaignId: campaign.id, contactId: next.id });
        if ((await getCampaign(campaign.id))?.status === 'stopped') {
          const linked = (await getContacts(campaign.id)).find(c => c.id === next.id);
          if (linked?.sessionId) await endPhoneCall(linked.sessionId);
        }
      } catch (err) {
        await updateContact(next.id, { status: 'failed', error: err.message });
        // Account/trial/number errors require review; don't burn through the list.
        await updateCampaign(campaign.id, { status: 'paused' });
      }
    }
  } catch (err) { logger.error(`Campaign worker: ${err.message}`); }
  finally { processing = false; }
}
export function startCampaignWorker() { timer = setInterval(processCampaigns, 1500); timer.unref(); }
export function stopCampaignWorker() { clearInterval(timer); }
export async function recoverCampaigns() {
  for (const log of await getCallLogs({status:'active',limit:10000})) {
    const session=getSession(log.sessionId);
    if (!session || !session.metadata.callSid) {
      await updateCallLog(log.id,{status:'interrupted',endTime:new Date().toISOString()});
      if(session)updateSessionMetadata(log.sessionId,{finalized:true,summary:{outcome:'Interrupted',summary:'Browser session interrupted by a backend restart.',nextAction:'Start a new browser call.'}});
    }
  }
  // Campaign queues pause on restart. Confirmed callback schedules resume separately. Existing Twilio sessions
  // remain available to signed callbacks and the phone page after hydration.
  for (const c of await getCampaigns()) if (c.status === 'active') await updateCampaign(c.id, { status: 'paused' });
  for (const c of await getCampaigns()) for (const contact of await getContacts(c.id)) {
    if (['dialing','queued','ringing','in-progress'].includes(contact.status)) {
      const meta = getSessionMetadata(contact.sessionId);
      if (!meta.callSid) await updateContact(contact.id, { status: 'interrupted', error: 'Restart during dialing. Verify the Twilio console before retrying.' });
    }
  }
}
