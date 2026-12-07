import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, PhoneIncoming, PhoneOutgoing, Waypoints } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { auth, errorMessage } from '../api';
import { Button, ErrorNote, Field, RoleTag } from '../ui';
import { phone } from '../format';

// The roles the jury most needs to try, in the order of the demo story.
const DEMO_PICKS = ['superadmin', 'chennai.admin', 'chennai.tl', 'priya', 'arjun', 'bengaluru.admin'];

export default function SignIn() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [demo, setDemo] = useState(null);

  useEffect(() => { auth.demoAccounts().then(setDemo).catch(() => setDemo({ enabled: false })); }, []);

  if (user) return <Navigate to={location.state?.from?.startsWith('/') ? location.state.from : '/dashboard'} replace />;

  const signIn = async (email, password, key) => {
    setBusy(key); setError('');
    try {
      await login(email, password);
      navigate(location.state?.from?.startsWith('/') ? location.state.from : '/dashboard', { replace: true });
    } catch (e) {
      setError(errorMessage(e, 'Could not sign in. Please try again.'));
      setBusy('');
    }
  };

  const picks = demo?.enabled
    ? DEMO_PICKS.map(p => demo.accounts.find(a => a.email.startsWith(p + '@'))).filter(Boolean)
    : [];

  return (
    <div className="mc-root mc-auth">
      <aside className="mc-auth-side">
        <div className="mc-side-brand" style={{ padding: 0 }}><span className="mc-logo"><Waypoints size={17} /></span>MY CONNECT</div>
        <h1>One switchboard for every branch.</h1>
        <p>Calls, customers and follow-ups for the whole organisation run through two central lines. Every employee answers on their own extension.</p>
        <CentralLines />
      </aside>
      <main className="mc-auth-main">
        <div className="mc-auth-card">
          <h2>Sign in</h2>
          <p>Use the work email your administrator created for you.</p>
          <form className="mc-stack" onSubmit={e => { e.preventDefault(); signIn(form.email, form.password, 'form'); }}>
            <ErrorNote error={error} />
            <Field label="Work email">
              <input className="mc-input" type="email" autoComplete="username" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Password">
              <div className="mc-input-icon" style={{ position: 'relative' }}>
                <input className="mc-input" style={{ paddingLeft: 11, paddingRight: 40 }} type={show ? 'text' : 'password'} autoComplete="current-password" required maxLength={128} value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} />
                <button type="button" className="mc-x" style={{ position: 'absolute', right: 5, top: 5 }} aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
            </Field>
            <Button type="submit" variant="primary" block loading={busy === 'form'}>Sign in</Button>
          </form>

          {picks.length > 0 && (
            <div className="mc-demo">
              <h3>Try a demo account</h3>
              <p>Each opens the workspace for that role, with its own branch and data.</p>
              <div className="mc-demo-list">
                {picks.map(a => (
                  <button key={a.email} disabled={Boolean(busy)} onClick={() => signIn(a.email, demo.password, a.email)}>
                    <strong>{busy === a.email ? 'Signing in…' : a.name}</strong>
                    <RoleTag role={a.role} />
                    <small>{[a.branchName || 'All branches', a.teamName, `Ext ${a.extension}`].filter(Boolean).join(', ')}</small>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function CentralLines() {
  const [sb, setSb] = useState(null);
  useEffect(() => { auth.switchboard().then(setSb).catch(() => {}); }, []);
  if (!sb) return null;
  return (
    <div className="mc-auth-switchboard">
      <div><PhoneIncoming size={16} /><b>{phone(sb.incomingNumber)}</b>Central incoming line</div>
      <div><PhoneOutgoing size={16} /><b>{phone(sb.outgoingNumber)}</b>Central outgoing line</div>
      <div><Waypoints size={16} /><b>Ext {sb.extensions.from}–{sb.extensions.to}</b>{sb.extensions.count} people across {sb.branches} branches</div>
      <a className="mc-auth-phone-link" href="/phone" target="_blank" rel="noopener">Open the customer phone to call in</a>
    </div>
  );
}
