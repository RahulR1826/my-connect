import { Phone } from 'lucide-react';
import { Button } from '../ui';
import { useSoftphone } from './SoftphoneContext';

/** Click-to-call for a lead. Disabled while a call or a disposition is in progress. */
export default function CallButton({ lead, size, variant = 'primary', label = 'Call', iconOnly }) {
  const sp = useSoftphone();
  if (!sp || !lead) return null;
  const dnd = lead.status === 'dnd';
  const reason = dnd ? 'This customer asked not to be called' : sp.pending.length ? 'File your last call\'s disposition first' : sp.phase !== 'idle' ? 'You are on a call' : !sp.connected ? 'Softphone connecting…' : `Call ${lead.name}`;
  const disabled = dnd || sp.busy || !sp.connected;
  return (
    <Button size={size} variant={variant} disabled={disabled} title={reason} aria-label={iconOnly ? reason : undefined}
      onClick={e => { e.preventDefault(); e.stopPropagation(); sp.dial({ leadId: lead.id }); }}>
      <Phone size={size === 'sm' ? 14 : 15} />{!iconOnly && label}
    </Button>
  );
}
