// Demo organisation, seeded automatically on an empty database so the live
// prototype always works for the jury (free-tier hosts wipe their disks).
// Deterministic: the same data every time.
import { getDb, newId, tx } from './index.js';
import { hashPassword } from '../auth/passwords.js';
import { ensureTelephonyConfig } from '../repositories/telephonyConfigRepository.js';
import { logger } from '../utils/logger.js';
import { syncLeadDnd } from '../compliance/suppression.js';

export const DEMO_PASSWORD = 'Demo@1234';
export const DEMO_DOMAIN = 'myconnect.demo';
// Public demo mode (shared accounts, one-click sign-in, Demo@1234) is off unless DEMO_MODE=true, so a
// deployment that forgets the variable never exposes shared accounts.
export const demoModeEnabled = () => process.env.DEMO_MODE === 'true';
// The sample organisation (branches, staff, leads, calls) is created on an empty database in demo mode, or
// with SEED_SAMPLE_DATA=true when the shared demo accounts are not wanted.
export const sampleDataEnabled = () => demoModeEnabled() || process.env.SEED_SAMPLE_DATA === 'true';
export const CENTRAL_NUMBERS = { incomingNumber: '+914440001000', outgoingNumber: '+914440002000' };

const BRANCHES = [
  { key: 'CHN', name: 'Chennai HQ', code: 'CHN-01', city: 'Chennai', address: 'Anna Salai, Teynampet, Chennai 600018' },
  { key: 'BLR', name: 'Bengaluru Branch', code: 'BLR-01', city: 'Bengaluru', address: 'Outer Ring Road, Marathahalli, Bengaluru 560037' },
  { key: 'CBE', name: 'Coimbatore Branch', code: 'CBE-01', city: 'Coimbatore', address: 'Avinashi Road, Peelamedu, Coimbatore 641004' },
];

const TEAMS = [
  { key: 'CHN-SALES', branch: 'CHN', name: 'Outbound Sales' },
  { key: 'CHN-SUPPORT', branch: 'CHN', name: 'Inbound Support' },
  { key: 'BLR-SALES', branch: 'BLR', name: 'Outbound Sales' },
  { key: 'CBE-SALES', branch: 'CBE', name: 'Field Sales' },
];

// Order defines extensions: 1001, 1002, ...
const PEOPLE = [
  { email: 'superadmin', name: 'Arvind Kumar', role: 'super_admin' },
  { email: 'chennai.admin', name: 'Lakshmi Narayanan', role: 'branch_admin', branch: 'CHN' },
  { email: 'bengaluru.admin', name: 'Sanjay Rao', role: 'branch_admin', branch: 'BLR' },
  { email: 'coimbatore.admin', name: 'Revathi Shankar', role: 'branch_admin', branch: 'CBE' },
  { email: 'chennai.tl', name: 'Meena Krishnan', role: 'team_leader', branch: 'CHN', team: 'CHN-SALES' },
  { email: 'chennai.support.tl', name: 'Vignesh Prabhu', role: 'team_leader', branch: 'CHN', team: 'CHN-SUPPORT' },
  { email: 'bengaluru.tl', name: 'Kavya Hegde', role: 'team_leader', branch: 'BLR', team: 'BLR-SALES' },
  { email: 'coimbatore.tl', name: 'Senthil Kumar', role: 'team_leader', branch: 'CBE', team: 'CBE-SALES' },
  { email: 'priya', name: 'Priya Raman', role: 'employee', branch: 'CHN', team: 'CHN-SALES' },
  { email: 'arjun', name: 'Arjun Iyer', role: 'employee', branch: 'CHN', team: 'CHN-SALES' },
  { email: 'divya', name: 'Divya Menon', role: 'employee', branch: 'CHN', team: 'CHN-SALES' },
  { email: 'karthik', name: 'Karthik Subramanian', role: 'employee', branch: 'CHN', team: 'CHN-SUPPORT' },
  { email: 'nandhini', name: 'Nandhini Rajesh', role: 'employee', branch: 'CHN', team: 'CHN-SUPPORT' },
  { email: 'rohan', name: 'Rohan Shetty', role: 'employee', branch: 'BLR', team: 'BLR-SALES' },
  { email: 'ananya', name: 'Ananya Gowda', role: 'employee', branch: 'BLR', team: 'BLR-SALES' },
  { email: 'imran', name: 'Imran Khan', role: 'employee', branch: 'BLR', team: 'BLR-SALES' },
  { email: 'deepa', name: 'Deepa Sundar', role: 'employee', branch: 'CBE', team: 'CBE-SALES' },
  { email: 'gokul', name: 'Gokul Raj', role: 'employee', branch: 'CBE', team: 'CBE-SALES' },
];

const FIRST = ['Aarav', 'Vivek', 'Sneha', 'Harini', 'Rajesh', 'Pooja', 'Manoj', 'Keerthana', 'Suresh', 'Anitha', 'Ganesh', 'Swathi', 'Ramesh', 'Bhavya', 'Naveen', 'Shalini', 'Prakash', 'Janani', 'Ashwin', 'Ishita', 'Siddharth', 'Lavanya', 'Kiran', 'Nisha', 'Rahul', 'Farhan', 'Tanvi', 'Venkat', 'Gayathri', 'Mohan', 'Sowmya', 'Abdul', 'Ritu', 'Hari', 'Madhu', 'Yash'];
const LAST = ['Sharma', 'Reddy', 'Nair', 'Pillai', 'Iyengar', 'Patel', 'Gupta', 'Shetty', 'Murthy', 'Chandran', 'Das', 'Joshi', 'Bhat', 'Varma', 'Kulkarni', 'Mehta', 'Rao', 'Naidu', 'Krishnan', 'Ali'];
const COMPANIES = ['Sri Balaji Textiles', 'Greenleaf Organics', 'Apex Auto Components', 'Bluewave Logistics', 'Lotus Dental Care', 'Nova Interiors', 'Silverline Pharma', 'Trident Engineering', 'Sunrise Realty', 'Kaveri Agro Foods', 'Zenith Tutorials', 'Metro Steel Traders', 'Orchid Hospitals', 'Pinnacle Infra', 'Vega Electronics', 'Hilltop Resorts', 'Saraswathi Jewellers', 'Coastal Seafoods', 'Prime Fitness Studio', 'Annapoorna Caterers', 'Matrix IT Solutions', 'Royal Furnishings', 'Harvest Fresh Mart', 'Skyline Builders'];
const CITY_AREAS = {
  CHN: ['Chennai', 'Tambaram', 'Velachery', 'Anna Nagar', 'Porur', 'Chengalpattu'],
  BLR: ['Bengaluru', 'Whitefield', 'Electronic City', 'Hebbal', 'Mysuru', 'Jayanagar'],
  CBE: ['Coimbatore', 'Tiruppur', 'Pollachi', 'Erode', 'Gandhipuram'],
};
const LEAD_COUNTS = { CHN: 40, BLR: 30, CBE: 20 };
const NOTES = [
  'Asked for pricing for 20 seats', 'Wants a demo next week', 'Comparing with current vendor', 'Budget approval pending from MD',
  'Interested in the annual plan', 'Requested brochure on WhatsApp', 'Decision maker is the operations head', 'Renewal due next month',
];
const SUMMARIES = {
  interested: 'Customer is keen on the annual plan and asked for a formal quotation. Agreed to a product demo.',
  callback_requested: 'Customer was busy and asked us to call back later this week to discuss pricing.',
  information_shared: 'Shared plan details and pricing slabs; customer will review internally.',
  converted: 'Customer confirmed the order for the business plan. Payment link to be shared.',
  not_interested: 'Customer is satisfied with the current vendor and does not want to switch now.',
  wrong_number: 'The number does not belong to the listed contact.',
  dnd_requested: 'Customer asked not to be contacted again. Marked as Do Not Call.',
};

// Deterministic PRNG (mulberry32).
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function demoAccounts() {
  const rows = (await getDb().prepare(`SELECT u.name, u.email, u.role, u.extension, b.name AS branch_name, t.name AS team_name
    FROM users u LEFT JOIN branches b ON b.id = u.branch_id LEFT JOIN teams t ON t.id = u.team_id
    WHERE u.email LIKE ? AND u.is_active = 1 ORDER BY CAST(u.extension AS SIGNED)`).all(`%@${DEMO_DOMAIN}`));
  return rows.map(r => ({ name: r.name, email: r.email, role: r.role, extension: r.extension, branchName: r.branch_name, teamName: r.team_name }));
}

export async function seedDemoData({ now = new Date() } = {}) {
  const db = getDb();
  (await ensureTelephonyConfig(CENTRAL_NUMBERS));
  if (!sampleDataEnabled() || (await db.prepare('SELECT COUNT(*) AS n FROM users').get()).n > 0) return false;

  const hashed = [];
  for (const p of PEOPLE) hashed.push(await hashPassword(DEMO_PASSWORD));
  const rand = rng(20261211);
  const pick = arr => arr[Math.floor(rand() * arr.length)];
  const between = (a, b) => a + Math.floor(rand() * (b - a + 1));
  const iso = ms => new Date(ms).toISOString();
  const nowMs = now.getTime();
  const DAY = 86400000;

  (await tx(async () => {
    const branchIds = {}, teamIds = {}, userIds = {}, users = [];
    for (const b of BRANCHES) {
      branchIds[b.key] = newId();
      (await db.prepare('INSERT INTO branches (id, name, code, city, address, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(branchIds[b.key], b.name, b.code, b.city, b.address, iso(nowMs - 120 * DAY)));
    }
    for (const t of TEAMS) {
      teamIds[t.key] = newId();
      (await db.prepare('INSERT INTO teams (id, branch_id, name, created_at) VALUES (?, ?, ?, ?)').run(teamIds[t.key], branchIds[t.branch], t.name, iso(nowMs - 100 * DAY)));
    }
    for (const [i, p] of PEOPLE.entries()) {
      const id = newId();
      userIds[p.email] = id;
      (await db.prepare(`INSERT INTO users (id, name, email, password_hash, salt, role, branch_id, team_id, extension, phone, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, p.name, `${p.email}@${DEMO_DOMAIN}`, hashed[i].hash, hashed[i].salt, p.role,
        p.branch ? branchIds[p.branch] : null, p.team ? teamIds[p.team] : null, String(1001 + i),
        `+9194440${String(10000 + i * 37).slice(-5)}`, iso(nowMs - 90 * DAY)));
      users.push({ ...p, id, extension: String(1001 + i), branchId: p.branch ? branchIds[p.branch] : null, teamId: p.team ? teamIds[p.team] : null });
      if (p.role === 'team_leader') (await db.prepare('UPDATE teams SET leader_id = ? WHERE id = ?').run(id, teamIds[p.team]));
    }

    const insLead = db.prepare(`INSERT INTO leads (id, branch_id, team_id, assigned_to, name, phone, email, company, city, source, status, priority, notes, deal_value, last_call_at, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insCall = db.prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, team_id, employee_id, extension, status, disposition_status, disposition, disposition_notes, duration_sec, ring_sec, ai_summary, ai_sentiment, started_at, answered_at, ended_at)
      VALUES (?, ?, 'human', 'simulator', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insInteraction = db.prepare(`INSERT INTO lead_interactions (id, lead_id, branch_id, employee_id, call_id, type, disposition, notes, sentiment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insFollowUp = db.prepare(`INSERT INTO follow_ups (id, lead_id, branch_id, team_id, employee_id, call_id, scheduled_at, purpose, status, outcome, completed_at, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

    const phones = new Set();
    const newPhone = () => { let p; do { p = `+9198${String(between(10000000, 99999999))}`; } while (phones.has(p)); phones.add(p); return p; };
    const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
    // Calls happen in office hours (9:30–19:00 local) over the last 14 days, never in the future.
    const callTime = daysAgo => {
      const d = new Date(startOfToday.getTime() - daysAgo * DAY);
      d.setHours(9, 30, 0, 0);
      const t = d.getTime() + between(0, 9.5 * 3600) * 1000;
      return Math.min(t, nowMs - between(5, 90) * 60000);
    };

    for (const b of BRANCHES) {
      const branchId = branchIds[b.key];
      const admin = users.find(u => u.role === 'branch_admin' && u.branch === b.key);
      const agents = users.filter(u => u.branch === b.key && (u.role === 'employee' || u.role === 'team_leader'));
      const employees = agents.filter(u => u.role === 'employee');
      for (let i = 0; i < LEAD_COUNTS[b.key]; i++) {
        const leadId = newId();
        const roll = rand();
        const status = roll < 0.22 ? 'new' : roll < 0.45 ? 'contacted' : roll < 0.62 ? 'interested' : roll < 0.76 ? 'follow_up' : roll < 0.89 ? 'converted' : roll < 0.97 ? 'lost' : 'dnd';
        // ~8 unassigned new leads per branch for the distribution demo.
        const unassigned = status === 'new' && i % 2 === 0;
        const owner = unassigned ? null : (rand() < 0.85 ? pick(employees) : pick(agents));
        const name = `${pick(FIRST)} ${pick(LAST)}`;
        const company = rand() < 0.85 ? pick(COMPANIES) : null;
        const priority = status === 'interested' || status === 'follow_up' ? (rand() < 0.6 ? 'hot' : 'warm') : pick(['hot', 'warm', 'warm', 'cold', 'cold']);
        const dealValue = ['interested', 'follow_up', 'converted'].includes(status) ? between(25, 500) * 1000 : null;
        const createdAt = nowMs - between(15, 40) * DAY;
        const source = i % 7 === 3 ? 'inbound_call' : i % 3 === 0 ? 'csv_import' : 'excel_import';
        (await insLead.run(leadId, branchId, owner?.teamId || null, owner?.id || null, name, newPhone(),
          `${name.split(' ')[0].toLowerCase()}.${i}@example.com`, company, pick(CITY_AREAS[b.key]), source, 'new', priority,
          rand() < 0.5 ? pick(NOTES) : null, dealValue, null, admin.id, iso(createdAt), iso(createdAt)));
        (await insInteraction.run(newId(), leadId, branchId, admin.id, null, 'import', null, `Imported by ${admin.name}`, null, iso(createdAt)));
        if (owner) (await insInteraction.run(newId(), leadId, branchId, admin.id, null, 'assignment', null, `Assigned to ${owner.name} (ext ${owner.extension})`, null, iso(createdAt + 3600000)));
        if (status === 'new' || !owner) continue;

        // Call history that leads to the target status.
        const callCount = between(1, 4);
        let lastCall = null;
        const dayOffsets = Array.from({ length: callCount }, () => between(0, 13)).sort((a, b) => b - a);
        for (const [ci, daysAgo] of dayOffsets.entries()) {
          const last = ci === callCount - 1;
          const inbound = rand() < 0.2;
          const outcomeRoll = rand();
          const notConnected = !last && outcomeRoll < 0.35;
          let callStatus, disposition, duration = 0;
          if (notConnected) {
            callStatus = inbound ? 'missed' : (outcomeRoll < 0.05 ? 'failed' : 'missed');
            disposition = callStatus === 'failed' ? 'switched_off' : pick(['no_answer', 'busy']);
          } else {
            callStatus = 'completed';
            disposition = last ? ({ contacted: 'information_shared', interested: 'interested', follow_up: 'callback_requested', converted: 'converted', lost: pick(['not_interested', 'wrong_number']), dnd: 'dnd_requested' }[status]) : pick(['information_shared', 'interested', 'callback_requested']);
            duration = between(45, 540);
          }
          const startedAt = callTime(daysAgo);
          const ring = between(3, 22);
          const callId = newId();
          const answered = callStatus === 'completed';
          // Inbound misses never reached an employee's disposition screen.
          const missedInbound = inbound && !answered;
          (await insCall.run(callId, inbound ? 'inbound' : 'outbound', inbound ? CENTRAL_NUMBERS.incomingNumber : CENTRAL_NUMBERS.outgoingNumber,
            (await db.prepare('SELECT phone FROM leads WHERE id = ?').get(leadId)).phone, leadId, branchId, owner.teamId, owner.id, owner.extension,
            callStatus, missedInbound ? 'not_required' : 'done', missedInbound ? null : disposition,
            answered && rand() < 0.5 ? pick(NOTES) : null, duration, ring,
            answered ? SUMMARIES[disposition] || null : null,
            answered ? (['converted', 'interested'].includes(disposition) ? 'Positive' : ['not_interested', 'dnd_requested'].includes(disposition) ? 'Negative' : 'Neutral') : null,
            iso(startedAt), answered ? iso(startedAt + ring * 1000) : null, iso(startedAt + ring * 1000 + duration * 1000)));
          (await insInteraction.run(newId(), leadId, branchId, owner.id, callId, inbound ? 'inbound_call' : 'outbound_call', missedInbound ? null : disposition,
            answered ? (SUMMARIES[disposition] || null) : (inbound ? 'Missed inbound call' : 'Call not connected'), null, iso(startedAt + (ring + duration) * 1000)));
          lastCall = startedAt;
        }
        (await db.prepare('UPDATE leads SET status = ?, last_call_at = ?, updated_at = ? WHERE id = ?').run(status, iso(lastCall), iso(lastCall), leadId));
        if (status === 'dnd') (await syncLeadDnd(leadId, db));

        // Follow-ups: pending (overdue / today / upcoming), plus completed and missed history.
        if (['interested', 'follow_up', 'contacted'].includes(status)) {
          const r = rand();
          let when;
          if (r < 0.25) when = nowMs - between(1, 20) * 3600000;                        // overdue (< 24h, still pending)
          else if (r < 0.55) when = Math.max(nowMs + 15 * 60000, startOfToday.getTime() + between(10, 18) * 3600000); // later today
          else when = startOfToday.getTime() + between(1, 6) * DAY + between(10, 17) * 3600000;  // upcoming
          (await insFollowUp.run(newId(), leadId, branchId, owner.teamId, owner.id, null, iso(when),
            pick(['Share quotation', 'Product demo', 'Pricing discussion', 'Collect documents', 'Confirm decision']), 'pending', null, null, owner.id, iso(lastCall)));
          (await db.prepare('UPDATE leads SET next_follow_up_at = ? WHERE id = ?').run(iso(when), leadId));
        }
        if (rand() < 0.45) {
          const done = rand() < 0.75;
          const when = nowMs - between(2, 12) * DAY;
          (await insFollowUp.run(newId(), leadId, branchId, owner.teamId, owner.id, null, iso(when), 'Follow-up call',
            done ? 'completed' : 'missed', done ? 'Spoke to customer' : null, done ? iso(when + 1800000) : null, owner.id, iso(when - 2 * DAY)));
        }
      }
    }
    (await db.prepare(`INSERT INTO audit_events (id, action, detail) VALUES (?, 'system.demo_seeded', ?)`).run(newId(), JSON.stringify({ branches: BRANCHES.length, users: PEOPLE.length })));
  }));
  logger.info(`Demo organisation seeded: ${BRANCHES.length} branches, ${PEOPLE.length} users (password: ${DEMO_PASSWORD})`);
  return true;
}
