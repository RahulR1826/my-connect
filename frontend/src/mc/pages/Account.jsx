import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { auth, errorMessage, org } from '../api';
import { ROLE_LABEL, phone as fmtPhone } from '../format';
import { Button, ErrorNote, Ext, Field, PageHeader, Panel, useToast } from '../ui';

export default function Account() {
  const { user, refresh } = useAuth();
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
        <MobilePanel user={user} refresh={refresh} />
        <Panel title="Change password">
          <form className="mc-stack" onSubmit={save}>
            <ErrorNote error={error} />
            <Field label="Current password"><input className="mc-input" type="password" autoComplete="current-password" required value={f.currentPassword} onChange={e => setF({ ...f, currentPassword: e.target.value })} /></Field>
            <Field label="New password" hint="8 to 128 characters, with at least one letter and one number."><input className="mc-input" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={f.newPassword} onChange={e => setF({ ...f, newPassword: e.target.value })} /></Field>
            <Field label="Repeat new password"><input className="mc-input" type="password" autoComplete="new-password" required value={f.confirm} onChange={e => setF({ ...f, confirm: e.target.value })} /></Field>
            <div><Button type="submit" variant="primary" loading={busy}>Change password</Button></div>
          </form>
        </Panel>
      </div>
    </>
  );
}

/** The employee's own mobile. With a live carrier (Exotel) this is the phone that rings for every call. */
function MobilePanel({ user, refresh }) {
  const toast = useToast();
  const [value, setValue] = useState(user.phone || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async e => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await org.updateUser(user.id, { phone: value.trim() || null }); await refresh(); toast('Mobile number saved'); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Panel title="Your mobile number">
      <form className="mc-stack" onSubmit={save}>
        <ErrorNote error={error} />
        <p className="mc-muted" style={{ margin: 0, fontSize: 13.5 }}>When the company uses live calling, the call rings this phone first and then the customer. In simulator mode it is not used.</p>
        <Field label="Mobile" hint={user.phone ? `Saved: ${fmtPhone(user.phone)}` : 'Not set. You cannot place live calls until it is set.'}>
          <input className="mc-input" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" value={value} onChange={e => setValue(e.target.value)} />
        </Field>
        <div><Button type="submit" variant="primary" loading={busy}>Save mobile number</Button></div>
      </form>
    </Panel>
  );
}
