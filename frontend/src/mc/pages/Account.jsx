import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { auth, errorMessage } from '../api';
import { ROLE_LABEL } from '../format';
import { Button, ErrorNote, Ext, Field, PageHeader, Panel, useToast } from '../ui';

export default function Account() {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async e => {
    e.preventDefault();
    if (f.newPassword !== f.confirm) { setError('The new passwords do not match.'); return; }
    setBusy(true); setError('');
    try { await auth.changePassword({ currentPassword: f.currentPassword, newPassword: f.newPassword }); setF({ currentPassword: '', newPassword: '', confirm: '' }); toast('Password changed. Other devices were signed out.'); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title="Your account" />
      <div className="mc-cols-even">
        <Panel title="Profile">
          <dl className="mc-dl">
            <dt>Name</dt><dd>{user.name}</dd>
            <dt>Email</dt><dd>{user.email}</dd>
            <dt>Role</dt><dd>{ROLE_LABEL[user.role]}</dd>
            <dt>Extension</dt><dd><Ext>{user.extension}</Ext></dd>
            <dt>Branch</dt><dd>{user.branch?.name || 'All branches'}</dd>
            {user.team && <><dt>Team</dt><dd>{user.team.name}</dd></>}
          </dl>
          <p className="mc-muted" style={{ marginTop: 14, fontSize: 13 }}>Your name, role and team are managed by your administrator.</p>
        </Panel>
        <Panel title="Change password">
          <form className="mc-stack" onSubmit={save}>
            <ErrorNote error={error} />
            <Field label="Current password"><input className="mc-input" type="password" autoComplete="current-password" required value={f.currentPassword} onChange={e => setF({ ...f, currentPassword: e.target.value })} /></Field>
            <Field label="New password" hint="8 to 128 characters."><input className="mc-input" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={f.newPassword} onChange={e => setF({ ...f, newPassword: e.target.value })} /></Field>
            <Field label="Repeat new password"><input className="mc-input" type="password" autoComplete="new-password" required value={f.confirm} onChange={e => setF({ ...f, confirm: e.target.value })} /></Field>
            <div><Button type="submit" variant="primary" loading={busy}>Change password</Button></div>
          </form>
        </Panel>
      </div>
    </>
  );
}
