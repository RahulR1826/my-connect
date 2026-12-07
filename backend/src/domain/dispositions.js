// Call dispositions and how each one moves the lead through the CRM pipeline.
export const DISPOSITIONS = [
  { value: 'interested', label: 'Interested', connected: true, leadStatus: 'interested', suggestFollowUp: true },
  { value: 'callback_requested', label: 'Callback requested', connected: true, leadStatus: 'follow_up', requiresFollowUp: true },
  { value: 'information_shared', label: 'Information shared', connected: true, leadStatus: 'contacted', suggestFollowUp: true },
  { value: 'converted', label: 'Converted / Sale closed', connected: true, leadStatus: 'converted' },
  { value: 'not_interested', label: 'Not interested', connected: true, leadStatus: 'lost' },
  { value: 'wrong_number', label: 'Wrong number', connected: true, leadStatus: 'lost' },
  { value: 'dnd_requested', label: 'Do not call again', connected: true, leadStatus: 'dnd' },
  { value: 'no_answer', label: 'No answer', connected: false, leadStatus: 'contacted', suggestFollowUp: true },
  { value: 'busy', label: 'Busy', connected: false, leadStatus: 'contacted', suggestFollowUp: true },
  { value: 'switched_off', label: 'Switched off / unreachable', connected: false, leadStatus: 'contacted', suggestFollowUp: true },
];

export const DISPOSITION_VALUES = DISPOSITIONS.map(d => d.value);
export const dispositionByValue = Object.fromEntries(DISPOSITIONS.map(d => [d.value, d]));

/** Pipeline order; a disposition never moves a lead backwards except into a closed state. */
const PIPELINE_RANK = { new: 0, contacted: 1, interested: 2, follow_up: 3, converted: 9, lost: 9, dnd: 9 };

export function nextLeadStatus(current, disposition) {
  const target = dispositionByValue[disposition]?.leadStatus;
  if (!target) return current;
  if (['converted', 'lost', 'dnd'].includes(target)) return target;
  if (['converted', 'dnd'].includes(current)) return current;
  if (current === 'lost') return target; // a lost lead that re-engages comes back into the pipeline
  return PIPELINE_RANK[target] >= PIPELINE_RANK[current] ? target : current;
}
