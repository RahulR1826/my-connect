import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, PhoneCall, Waypoints } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { auth, errorMessage } from '../api';
import { Button, ErrorNote, Field } from '../ui';
import { ROLE_LABEL, phone } from '../format';
import Switchboard from '../Switchboard';

// The roles the jury most needs to try, in the order of the demo story.
const DEMO_PICKS = ['superadmin', 'chennai.admin', 'chennai.tl', 'priya', 'arjun', 'bengaluru.admin'];

const initials = name => name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

export default function SignIn() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [demo, setDemo] = useState(null);
  const [sb, setSb] = useState(null);
  const card = useRef(null);

  useEffect(() => { auth.demoAccounts().then(setDemo).catch(() => setDemo({ enabled: false })); }, []);
  useEffect(() => { auth.switchboard().then(setSb).catch(() => {}); }, []);

  if (user) return <Navigate to={location.state?.from?.startsWith('/') ? location.state.from : '/dashboard'} replace />;

  const signIn = async (email, password, key) => {
    setBusy(key); setError('');
    try {
      await login(email, password);
      navigate(location.state?.from?.startsWith('/') ? location.state.from : '/dashboard', { replace: true });
    } catch (e) {
      setError(errorMessage(e, 'Could not sign in. Check the email and password and try again.'));
      setBusy('');
      // A wrong password shakes the card: three shrinking shakes over 300ms. Web Animations, so it layers on
      // top of the card's entrance animation instead of restarting it. Skipped under reduced motion.
      if (card.current?.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        card.current.animate([0, -10, 9, -7, 5, -2, 0].map(x => ({ transform: `translateX(${x}px)` })),
          { duration: 300, easing: 'cubic-bezier(.36, .07, .19, .97)', composite: 'add' });
      }
    }
  };

  const picks = demo?.enabled
    ? DEMO_PICKS.map(p => demo.accounts.find(a => a.email.startsWith(p + '@'))).filter(Boolean)
    : [];
  const numbers = sb ? { in: phone(sb.incomingNumber), out: phone(sb.outgoingNumber) } : null;

  return (
    <div className="mc-root mc-auth">
      <aside className="mc-auth-side">
        <Link to="/" className="mc-side-brand mc-auth-brand"><span className="mc-logo"><Waypoints size={17} /></span>MY CONNECT</Link>
        <div className="mc-auth-pitch">
          <h1>One switchboard for every branch<span className="mc-stop" aria-hidden="true" /><span className="mc-sr">.</span></h1>
          <p>Customers call one number. Your people answer on their own extensions, and every outcome lands in the CRM.</p>
        </div>
        <Switchboard compact numbers={numbers} />
        {sb && (
          <p className="mc-auth-lines">
            {sb.extensions.count} people on extensions {sb.extensions.from}–{sb.extensions.to} across {sb.branches} branches.{' '}
            <a className="mc-auth-phone-link" href="/phone" target="_blank" rel="noopener"><PhoneCall size={14} />Call in from the customer phone</a>
          </p>
        )}
      </aside>

      <main className="mc-auth-main">
        <Link to="/" className="mc-auth-back"><ArrowLeft size={15} />Back to home</Link>
        <div className="mc-auth-card" ref={card}>
          <h2 className="mc-display">Sign in to your workspace</h2>
          <p>Use the work email your administrator created for you.</p>
          <form className="mc-stack" onSubmit={e => { e.preventDefault(); signIn(form.email, form.password, 'form'); }}>
            <ErrorNote error={error} />
            <Field label="Work email">
              <input className="mc-input" type="email" name="email" autoComplete="username" spellCheck={false} required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} placeholder="you@company.in" />
            </Field>
            <Field label="Password">
              <div style={{ position: 'relative' }}>
                <input className="mc-input" style={{ paddingRight: 44 }} type={show ? 'text' : 'password'} name="password" autoComplete="current-password" required maxLength={128} value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} />
                <button type="button" className="mc-x mc-auth-eye" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
            </Field>
            <Button type="submit" variant="primary" block loading={busy === 'form'} className="mc-btn-lg">Sign in</Button>
          </form>

          {picks.length > 0 && (
            <section className="mc-demo" aria-labelledby="mc-demo-title">
              <div className="mc-demo-rule"><span id="mc-demo-title">Or try a demo account</span></div>
              <p>Each opens the workspace for that role, with its own branch and data.</p>
              <div className="mc-demo-list">
                {picks.map((a, i) => (
                  <button key={a.email} disabled={Boolean(busy)} onClick={() => signIn(a.email, demo.password, a.email)} style={{ animationDelay: `${i * 40}ms` }}>
                    <span className={`mc-demo-av is-${a.role}`} aria-hidden="true">{initials(a.name)}</span>
                    <span className="mc-demo-who">
                      <strong>{busy === a.email ? 'Signing in…' : a.name}</strong>
                      <small>{ROLE_LABEL[a.role]}, {a.branchName || 'all branches'}</small>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
