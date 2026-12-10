// Public home page: what MY CONNECT is, how a call flows, the ten rules, and who sees what.
import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Minus, PhoneIncoming, PhoneOutgoing, Waypoints } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { auth } from '../api';
import { phone } from '../format';
import Switchboard from '../Switchboard';
import { useTilt } from '../useTilt';

/** The switchboard as a physical panel: it rests tilted, leans toward the pointer, and turns to face
 *  the reader as they scroll into "What happens on every call". The saved-to-CRM card floats above it. */
function Switchboard3D({ numbers }) {
  const stage = useRef(null);
  useTilt(stage, { restX: 12, restY: -14, range: 6, flattenOnScroll: true });
  return (
    <div className="mc-sb3d" ref={stage}>
      <div className="mc-sb3d-body">
        <i className="mc-sb3d-slab" style={{ '--i': 3 }} aria-hidden="true" />
        <i className="mc-sb3d-slab" style={{ '--i': 2 }} aria-hidden="true" />
        <i className="mc-sb3d-slab" style={{ '--i': 1 }} aria-hidden="true" />
        <Switchboard numbers={numbers} />
        <i className="mc-sb3d-glare" aria-hidden="true" />
      </div>
      <i className="mc-sb3d-floor" aria-hidden="true" />
    </div>
  );
}

const HEADLINE = ['Two numbers', 'Every branch', 'Every call accounted for'];

/** Mask rise: each letter rises out of its word's mask with a small tilt that straightens out.
 *  Letters 26ms apart, each line 140ms behind the one before. Screen readers get the sentence once
 *  from aria-label; reduced motion shows it still (the global rule in styles.css removes animations). */
function RiseHeadline({ lines }) {
  return (
    <h1 className="mc-rise" aria-label={lines.map(l => `${l}.`).join(' ')}>
      {lines.map((line, li) => {
        let n = 0;
        const delay = () => ({ '--d': `${li * 140 + (n++) * 26}ms` });
        const words = line.split(' ');
        return (
          <span key={line} className="mc-land-h1-line" aria-hidden="true">
            {words.map((w, wi) => (
              <Fragment key={wi}>
                <span className="mc-rise-word">
                  {[...w].map((ch, ci) => <span key={ci} className="mc-rise-ch" style={delay()}>{ch}</span>)}
                  {wi === words.length - 1 && <span className="mc-stop mc-rise-ch" style={delay()} />}
                </span>{' '}
              </Fragment>
            ))}
          </span>
        );
      })}
    </h1>
  );
}

const FLOW = [
  ['It rings the right person', 'The dialled extension first, then the customer’s owner, then whoever in that branch has been free the longest.'],
  ['The call is recorded', 'Every answered call, automatically. Employees cannot play recordings; administrators can, and each play is logged.'],
  ['The outcome is required', 'When the call ends, a form opens that cannot be skipped. The next call waits until it is saved.'],
  ['The CRM updates itself', 'Lead status, notes, the timeline and the next follow-up are written in one step.'],
  ['AI reviews the call', 'A summary for the CRM, the customer’s mood, and a score on seven quality checks with coaching.'],
];

const RULES = [
  ['Only the Super Admin sets up telephony', 'Every telephony setting is locked to one role.'],
  ['Exactly two central numbers', 'One for incoming calls, one shown on every outgoing call.'],
  ['No branch telephony', 'Branches have people and extensions, never their own numbers.'],
  ['A unique login and extension for everyone', 'Checked by the database, not by convention.'],
  ['Every call is recorded automatically', 'There is no switch to turn it off.'],
  ['Employees cannot hear recordings', 'Not their own, not anyone’s. Attempts are logged.'],
  ['Recordings are for administrators', 'Super Admin for all branches, Branch Admin for their own.'],
  ['The outcome form opens after hang-up', 'It cannot be closed until the call is accounted for.'],
  ['Every call lands in the CRM', 'With its outcome, notes and follow-up.'],
  ['Branches never see each other', 'Every list, report and live update is filtered by branch.'],
];

const ROLES = ['Super Admin', 'Branch Admin', 'Team Leader', 'Employee'];
const MATRIX = [
  ['Set the two central numbers', [true, false, false, false]],
  ['Add branches', [true, false, false, false]],
  ['Manage people and extensions', ['All', 'Own branch', false, false]],
  ['Assign and import leads', ['All', 'Own branch', 'Own team', false]],
  ['Make and take calls', [true, true, true, true]],
  ['Play call recordings', ['All', 'Own branch', false, false]],
  ['Read AI call reviews', ['All', 'Own branch', 'Own team', 'Own calls']],
  ['Download reports', ['All', 'Own branch', 'Own team', 'Own work']],
];

export default function Landing() {
  const { user } = useAuth();
  const [sb, setSb] = useState(null);
  useEffect(() => { auth.switchboard().then(setSb).catch(() => {}); }, []);
  const numbers = sb ? { in: phone(sb.incomingNumber), out: phone(sb.outgoingNumber) } : null;
  const primary = user ? { to: '/dashboard', label: 'Open your workspace' } : { to: '/login', label: 'Try the live demo' };

  return (
    <div className="mc-root mc-land">
      <a href="#mc-main" className="mc-skip">Skip to content</a>
      <header className="mc-land-nav">
        <Link to="/" className="mc-land-brand"><span className="mc-logo"><Waypoints size={17} /></span>MY CONNECT</Link>
        <nav aria-label="Sections">
          <a href="#flow">How a call works</a>
          <a href="#rules">The ten rules</a>
          <a href="#roles">Who sees what</a>
        </nav>
        <div className="mc-land-nav-actions">
          <a href="/phone" target="_blank" rel="noopener" className="mc-land-link">Customer phone</a>
          <Link to={primary.to} className="mc-btn mc-btn-primary">{user ? 'Open workspace' : 'Sign in'}</Link>
        </div>
      </header>

      <main id="mc-main" tabIndex={-1}>
      <section className="mc-land-hero">
        <div className="mc-land-hero-copy">
          <RiseHeadline lines={HEADLINE} />
          <p>MY CONNECT runs a company’s telecalling from one switchboard. Customers call one number, employees answer on their own extensions, and nothing said on a call is lost, because its outcome reaches the CRM before the next call starts.</p>
          <div className="mc-land-ctas">
            <Link to={primary.to} className="mc-btn mc-btn-primary mc-btn-lg">{primary.label}</Link>
            <a href="/phone" target="_blank" rel="noopener" className="mc-btn mc-btn-lg">Call in from the customer phone</a>
          </div>
          <dl className="mc-land-lines">
            <div><dt><PhoneIncoming size={15} />Customers call</dt><dd>{numbers?.in || '+91 44 4000 1000'}</dd></div>
            <div><dt><PhoneOutgoing size={15} />Employees call from</dt><dd>{numbers?.out || '+91 44 4000 2000'}</dd></div>
            {sb && <div><dt><Waypoints size={15} />Answered on</dt><dd>{sb.extensions.count} extensions in {sb.branches} branches</dd></div>}
          </dl>
        </div>
        <div className="mc-land-hero-art">
          <Switchboard3D numbers={numbers} />
        </div>
      </section>

      <section id="flow" className="mc-land-section">
        <div className="mc-land-head">
          <h2>What happens on every call</h2>
          <p>Five steps, the same for every branch and every person. Nothing depends on someone remembering to do it.</p>
        </div>
        <ol className="mc-land-flow">
          {FLOW.map(([title, text], i) => (
            <li key={title}><span className="mc-land-step">{i + 1}</span><h3>{title}</h3><p>{text}</p></li>
          ))}
        </ol>
      </section>

      <section id="rules" className="mc-land-section mc-land-rules-wrap">
        <div className="mc-land-head">
          <h2>Built on the ten CS-03 rules</h2>
          <p>Each rule is enforced by the server and covered by automated tests, so no screen and no request can get around it.</p>
        </div>
        <ol className="mc-land-rules">
          {RULES.map(([rule, how], i) => (
            <li key={rule}><span>{i + 1}</span><div><b>{rule}</b><p>{how}</p></div></li>
          ))}
        </ol>
      </section>

      <section id="roles" className="mc-land-section">
        <div className="mc-land-head">
          <h2>Each role sees exactly its share</h2>
          <p>Four roles, one organisation. A Bengaluru team never sees a Chennai lead, call or report.</p>
        </div>
        <div className="mc-land-matrix" role="region" aria-label="Permissions by role" tabIndex={0}>
          <table>
            <thead><tr><th scope="col"><span className="mc-sr">Capability</span></th>{ROLES.map(r => <th key={r} scope="col">{r}</th>)}</tr></thead>
            <tbody>
              {MATRIX.map(([cap, cells]) => (
                <tr key={cap}>
                  <th scope="row">{cap}</th>
                  {cells.map((c, i) => (
                    <td key={i}>
                      {c === true ? <Check size={17} className="is-yes" role="img" aria-label="Yes" /> : c === false ? <Minus size={17} className="is-no" role="img" aria-label="No" /> : <span>{c}</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mc-land-cta">
        <div>
          <h2>Try it as each role</h2>
          <p>Demo accounts for every role, with three branches of real-looking data. Open the customer phone in a second window to call in.</p>
        </div>
        <div className="mc-land-ctas">
          <Link to={primary.to} className="mc-btn mc-btn-lg mc-btn-on-dark">{user ? 'Open your workspace' : 'Sign in with a demo account'}</Link>
          <a href="/phone" target="_blank" rel="noopener" className="mc-btn mc-btn-lg mc-btn-ghost-dark">Open the customer phone</a>
        </div>
      </section>
      </main>

      <footer className="mc-land-foot">
        <span className="mc-land-brand is-small"><span className="mc-logo"><Waypoints size={14} /></span>MY CONNECT</span>
        <p>Built by Team ATMEN for Innovex CS-03, sponsored by OK BOZ.</p>
      </footer>
    </div>
  );
}
