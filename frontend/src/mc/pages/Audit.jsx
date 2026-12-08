import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { org } from '../api';
import { ROLE_LABEL, dateTime } from '../format';
import { Button, Empty, ErrorNote, Loading, PageHeader, Panel, useLoad } from '../ui';

export const ACTION_LABEL = {
  'auth.login': 'Signed in', 'auth.login_failed': 'Failed sign-in attempt', 'auth.password_changed': 'Changed their password',
  'branch.created': 'Created a branch', 'branch.updated': 'Updated a branch', 'team.created': 'Created a team', 'team.updated': 'Updated a team',
  'user.created': 'Created an account', 'user.updated': 'Updated an account', 'user.password_reset': 'Reset a password',
  'telephony.config_updated': 'Changed central telephony', 'lead.created': 'Added a lead', 'lead.imported': 'Imported leads',
  'lead.assigned': 'Assigned leads', 'lead.distributed': 'Distributed leads', 'recording.played': 'Played a call recording',
  'recording.denied': 'Was refused a call recording', 'system.demo_seeded': 'Demo organisation created',
  'qa.score_overridden': 'Changed a call quality score', 'qa.score_confirmed': 'Confirmed a call quality score',
  'lead.priority_suggestion_accepted': 'Accepted a priority suggestion', 'lead.priority_suggestion_overridden': 'Kept a priority against the suggestion',
  'transcript.viewed': 'Read a call transcript', 'call.reanalysed': 'Ran the AI review again',
  'compliance.dnd_blocked': 'Was stopped from calling a Do Not Call number', 'compliance.dnd_added': 'Added a number to Do Not Call',
  'compliance.dnd_removed': 'Took a number off Do Not Call', 'compliance.consent_recorded': 'Recorded customer consent',
  'compliance.policy_updated': 'Changed the compliance policy', 'compliance.retention_run': 'Removed old recordings',
  'compliance.alert_acknowledged': 'Acknowledged a compliance alert', 'compliance.call_reviewed': 'Reviewed an ARIA call',
  'audit.exported': 'Exported the audit log', 'report.exported': 'Exported a report',
};

function describe(e) {
  const d = e.detail && typeof e.detail === 'object' ? e.detail : {};
  if (e.action === 'lead.imported') return `${d.imported} imported from ${d.file}${d.errors || d.duplicates ? `, ${(d.errors || 0) + (d.duplicates || 0)} skipped` : ''}`;
  if (e.action === 'lead.assigned') return `${d.count} lead${d.count === 1 ? '' : 's'}`;
  if (e.action === 'lead.distributed') return `${d.count} leads, ${String(d.strategy || '').replace('_', '-')}${d.balance ? `, open leads per person ${d.balance.before.min}-${d.balance.before.max} to ${d.balance.after.min}-${d.balance.after.max}` : ''}`;
  if (e.action === 'qa.score_overridden') return `${d.oldScore} to ${d.newScore}`;
  if (e.action.startsWith('lead.priority_suggestion')) return `suggested ${d.recommended}, set ${d.chosen}`;
  if (e.action === 'user.created') return `${ROLE_LABEL[d.role] || ''}, ext ${d.extension}`;
  if (e.action === 'telephony.config_updated') return `${d.provider}: ${d.incomingNumber} in, ${d.outgoingNumber} out`;
  if (e.action === 'auth.login_failed') return d.email;
  if (e.action === 'branch.created') return `${d.name} (${d.code})`;
  return '';
}

export default function Audit() {
  const { user } = useAuth();
  const [limit, setLimit] = useState(50);
  const { data, error, loading, reload } = useLoad(() => org.audit({ pageSize: limit }), [limit]);
  return (
    <>
      <PageHeader title="Audit log" description={user.role === 'super_admin' ? 'Security-relevant actions across the organisation.' : `Security-relevant actions in ${user.branch?.name}.`} />
      <Panel flush>
        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && data.events.length === 0 ? <Empty title="Nothing recorded yet" /> : data && (
          <div className="mc-table-wrap">
            <table className="mc-table">
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
              <tbody>
                {data.events.map(e => (
                  <tr key={e.id}>
                    <td className="mc-nowrap mc-muted">{dateTime(e.createdAt)}</td>
                    <td>{e.actorName || <span className="mc-muted">System</span>}{e.actorRole && <div className="mc-cell-sub">{ROLE_LABEL[e.actorRole]}</div>}</td>
                    <td style={{ color: e.action.endsWith('failed') || e.action.endsWith('denied') ? 'var(--danger)' : undefined }}>{ACTION_LABEL[e.action] || e.action}</td>
                    <td className="mc-muted">{describe(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.events.length >= limit && <div className="mc-pager"><span /> <Button size="sm" onClick={() => setLimit(l => l + 50)}>Show older events</Button></div>}
      </Panel>
    </>
  );
}
