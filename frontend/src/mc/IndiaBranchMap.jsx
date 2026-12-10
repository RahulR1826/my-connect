// Super Admin: every branch on a map of India, sized by the chosen measure, with call flows from HQ.
// The outline is a simplified hand-plotted boundary (official Indian boundary, including all of Jammu & Kashmir
// and Ladakh) in an equirectangular projection. It is for orientation, not survey accuracy.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Box, Minus, Plus, RotateCcw } from 'lucide-react';
import { duration, inr } from './format';
import { useSoftphone } from './softphone/SoftphoneContext';
import { useTilt } from './useTilt';
import { Odometer } from './ui';

// [lon, lat], clockwise from the Gujarat coast.
const INDIA = [
  [68.2, 23.6], [68.9, 22.4], [69.1, 22.2], [70.0, 21.1], [70.9, 20.7], [71.5, 21.0], [72.2, 21.5], [72.6, 22.2], [72.9, 21.6], [72.8, 21.0],
  [72.8, 20.3], [72.8, 19.0], [73.0, 17.9], [73.3, 17.0], [73.8, 15.6], [74.1, 14.8], [74.6, 13.6], [74.8, 12.9], [75.3, 11.9], [75.7, 11.3],
  [76.2, 9.9], [76.6, 8.9], [77.5, 8.1], [78.1, 8.8], [78.9, 9.3], [79.3, 9.4], [79.8, 10.3], [79.8, 10.8], [79.8, 11.9], [80.3, 13.1],
  [80.2, 14.0], [80.1, 14.6], [80.3, 15.8], [81.2, 16.2], [82.3, 16.6], [83.3, 17.7], [84.3, 18.4], [84.9, 19.3], [85.8, 19.8], [86.7, 20.3],
  [86.9, 21.0], [87.5, 21.6], [88.1, 21.6], [88.9, 21.6], [88.9, 22.9], [88.6, 23.6], [88.7, 24.3], [88.1, 24.5], [88.4, 25.2], [88.9, 25.4],
  [89.1, 25.2], [89.8, 25.3], [91.0, 25.2], [92.0, 25.1], [92.4, 24.9], [92.2, 24.3], [91.6, 24.1], [91.2, 23.5], [91.6, 22.9], [92.3, 22.1],
  [92.6, 21.98], [93.2, 22.4], [93.4, 23.9], [94.1, 23.9], [94.6, 25.0], [95.2, 26.0], [95.8, 27.0], [97.1, 27.8], [97.3, 28.2], [96.6, 28.8],
  [96.1, 29.4], [94.8, 29.3], [93.9, 28.7], [92.5, 27.9], [91.7, 27.8], [91.6, 26.9], [90.4, 26.8], [89.8, 26.7], [89.1, 26.9], [88.9, 27.3],
  [88.8, 28.1], [88.1, 27.9], [88.1, 27.2], [88.0, 26.5], [87.0, 26.4], [85.9, 26.6], [84.6, 27.3], [83.3, 27.4], [82.0, 27.9], [80.9, 28.6],
  [80.1, 28.8], [80.6, 29.8], [81.0, 30.2], [79.5, 31.0], [78.8, 31.7], [78.7, 32.6], [79.5, 32.6], [79.3, 33.3], [78.9, 34.3], [80.3, 35.3],
  [79.5, 35.6], [78.0, 35.5], [77.8, 35.6], [76.8, 35.7], [75.8, 36.5], [75.0, 37.1], [74.6, 37.0], [73.7, 36.9], [72.6, 36.8], [72.5, 35.9],
  [73.0, 35.0], [73.4, 34.4], [73.9, 33.5], [73.6, 33.0], [74.0, 32.9], [74.6, 32.5], [74.6, 31.1], [74.5, 30.9], [73.9, 30.4], [73.3, 29.9],
  [72.9, 29.0], [71.9, 27.9], [70.6, 28.0], [70.0, 27.3], [69.5, 26.6], [70.1, 25.7], [70.6, 25.4], [71.1, 24.5], [69.6, 24.3], [68.7, 23.9],
];
const ISLANDS = [[92.7, 11.7], [92.8, 12.5], [93.0, 13.4], [92.5, 10.6], [93.8, 7.0], [93.5, 8.2], [72.6, 10.5], [73.0, 11.2]];

// Where a branch city sits. A branch in a city not listed here is still in the list, just not pinned.
const CITY = {
  chennai: [80.27, 13.08], bengaluru: [77.59, 12.97], bangalore: [77.59, 12.97], coimbatore: [76.96, 11.02], madurai: [78.12, 9.93],
  tiruchirappalli: [78.69, 10.79], trichy: [78.69, 10.79], salem: [78.15, 11.66], mysuru: [76.64, 12.3], mysore: [76.64, 12.3],
  kochi: [76.27, 9.93], thiruvananthapuram: [76.94, 8.52], hyderabad: [78.49, 17.39], visakhapatnam: [83.22, 17.69], vijayawada: [80.65, 16.51],
  mumbai: [72.88, 19.08], pune: [73.86, 18.52], nagpur: [79.09, 21.15], ahmedabad: [72.57, 23.02], surat: [72.83, 21.17], goa: [73.83, 15.49],
  delhi: [77.21, 28.61], 'new delhi': [77.21, 28.61], gurugram: [77.03, 28.46], noida: [77.39, 28.54], jaipur: [75.79, 26.91], lucknow: [80.95, 26.85],
  chandigarh: [76.78, 30.73], kolkata: [88.36, 22.57], bhubaneswar: [85.82, 20.3], patna: [85.14, 25.59], guwahati: [91.74, 26.14],
  indore: [75.86, 22.72], bhopal: [77.41, 23.26], srinagar: [74.8, 34.08], dehradun: [78.03, 30.32],
};

const K = 20; const KY = 20.6; const LON0 = 67.4; const LAT0 = 37.8;
const W = Math.round((97.8 - LON0) * K); const H = Math.round((LAT0 - 6.4) * KY);
const xy = ([lon, lat]) => [(lon - LON0) * K, (LAT0 - lat) * KY];
const OUTLINE = `M${INDIA.map(p => xy(p).map(v => v.toFixed(1)).join(',')).join('L')}Z`;

/** ₹ in lakh / crore, the way Indian sales teams read it. */
function rupees(n) {
  if (!n) return '₹0';
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(n >= 1e8 ? 0 : 1)} Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(n >= 1e6 ? 0 : 1)} L`;
  return inr(n);
}

const MEASURES = {
  calls: { label: 'Calls', value: b => b.calls, show: b => String(b.calls), total: 'calls' },
  leads: { label: 'Leads', value: b => b.leads, show: b => String(b.leads), total: 'leads in the CRM' },
  revenue: { label: 'Revenue', value: b => b.revenue || 0, show: b => rupees(b.revenue || 0), total: 'from converted leads' },
  conversion: { label: 'Conversion', value: b => b.conversionRate, show: b => `${b.conversionRate}%`, total: 'of leads converted' },
};

/** A curved path from HQ to a branch, bowed to the right of travel. */
function arc(a, b) {
  const [x1, y1] = a; const [x2, y2] = b;
  const mx = (x1 + x2) / 2; const my = (y1 + y2) / 2; const dx = x2 - x1; const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1; const bow = Math.min(90, len * 0.35);
  return `M${x1},${y1} Q${mx - (dy / len) * bow},${my + (dx / len) * bow} ${x2},${y2}`;
}

/** A flight path for a live call: it rises off the map (bows upward) between HQ and the branch. */
function flightArc(a, b) {
  const [x1, y1] = a; const [x2, y2] = b;
  const lift = Math.max(40, Math.hypot(x2 - x1, y2 - y1) * 0.45);
  return `M${x1},${y1} Q${(x1 + x2) / 2},${Math.min(y1, y2) - lift} ${x2},${y2}`;
}
const FLIGHT_MS = 2600;

/** Live calls as they happen: each new call flies between HQ (the central numbers) and its branch,
 *  and the branch pin ripples when it lands. Only real call events, so an idle organisation stays quiet. */
function useLiveFlights(placed, hq, exchange) {
  const sp = useSoftphone();
  const [flights, setFlights] = useState([]);
  const [recent, setRecent] = useState([]); // timestamps in the last minute
  const seen = useRef(new Set());
  const where = useRef({ placed, hq, exchange });
  where.current = { placed, hq, exchange };

  useEffect(() => sp?.subscribe('call:activity', c => {
    if (!c?.id || seen.current.has(c.id)) return;
    seen.current.add(c.id);
    const { placed: list, hq: home, exchange: hub } = where.current; // unknown branch: land at HQ
    const branch = list.find(b => b.id === c.branchId && b.point) || home;
    if (!branch || !hub) return;
    const now = Date.now();
    const f = { key: `${c.id}-${now}`, to: branch.point, from: hub, outbound: c.direction === 'outbound', branchId: branch.id };
    setFlights(fs => [...fs, f]);
    setRecent(r => [...r.filter(t => now - t < 60000), now]);
    setTimeout(() => setFlights(fs => fs.filter(x => x.key !== f.key)), FLIGHT_MS);
  }), [sp]);

  // Let the "in the last minute" count fall back to zero on its own.
  useEffect(() => {
    if (!recent.length) return undefined;
    const t = setInterval(() => setRecent(r => r.filter(x => Date.now() - x < 60000)), 5000);
    return () => clearInterval(t);
  }, [recent.length]);

  return { flights, lastMinute: recent.length };
}

export default function IndiaBranchMap({ branches, rangeLabel }) {
  const [measure, setMeasure] = useState('calls');
  const [selected, setSelected] = useState(null);
  const [zoom, setZoom] = useState(1);
  const m = MEASURES[measure];

  const placed = useMemo(() => branches.map(b => {
    const key = String(b.city || '').trim().toLowerCase();
    return { ...b, point: CITY[key] ? xy(CITY[key]) : null };
  }), [branches]);
  const hq = placed.find(b => /\bHQ\b/i.test(b.name) && b.point) || placed.find(b => b.point);
  const ranked = [...placed].sort((a, b) => m.value(b) - m.value(a));
  const max = Math.max(1, ...placed.map(m.value));
  const total = measure === 'conversion'
    ? `${placed.reduce((s, b) => s + b.leads, 0) ? Math.round((placed.reduce((s, b) => s + b.converted, 0) / placed.reduce((s, b) => s + b.leads, 0)) * 1000) / 10 : 0}%`
    : measure === 'revenue' ? rupees(placed.reduce((s, b) => s + (b.revenue || 0), 0)) : String(placed.reduce((s, b) => s + m.value(b), 0));
  const sel = placed.find(b => b.id === selected) || null;
  // The central numbers drawn as an exchange just off the HQ coast, so every live call has a path to fly.
  const exchange = hq ? [hq.point[0] + 160, hq.point[1] - 90] : null;
  const { flights, lastMinute } = useLiveFlights(placed, hq, exchange);
  const [depth, setDepth] = useState(() => localStorage.getItem('mc-map-flat') !== '1');
  const plane = useRef(null);
  useTilt(plane, { range: 3, within: true });
  const toggleDepth = () => setDepth(d => { localStorage.setItem('mc-map-flat', d ? '1' : '0'); return !d; });

  // Zoom around the pinned branches (south India for the demo organisation).
  const pins = placed.filter(b => b.point);
  const cx = pins.length ? pins.reduce((s, b) => s + b.point[0], 0) / pins.length : W / 2;
  const cy = pins.length ? pins.reduce((s, b) => s + b.point[1], 0) / pins.length : H / 2;
  const vw = W / zoom; const vh = H / zoom;
  const vx = zoom === 1 ? 0 : Math.min(W - vw, Math.max(0, cx - vw / 2));
  const vy = zoom === 1 ? 0 : Math.min(H - vh, Math.max(0, cy - vh / 2));
  const s = 1 / zoom; // keep pins and labels the same size on screen

  return (
    <section className="mc-geo" aria-label="Branches across India">
      <header className="mc-geo-head">
        <div>
          <h2>Branches across India</h2>
          <p>Select a branch to see its numbers. Lines show calls routed from the central numbers at HQ.</p>
        </div>
        <div className="mc-geo-seg" role="tablist" aria-label="Measure">
          {Object.entries(MEASURES).map(([k, v]) => (
            <button key={k} role="tab" aria-selected={measure === k} className={measure === k ? 'is-on' : ''} onClick={() => setMeasure(k)}>{v.label}</button>
          ))}
        </div>
      </header>

      <div className={`mc-geo-stage ${depth ? 'is-3d' : ''}`}>
        <aside className="mc-geo-card">
          <div className="mc-geo-kicker">All branches, {m.label.toLowerCase()}</div>
          <div className="mc-geo-total"><Odometer value={total} /><small>{measure === 'calls' ? `${m.total} ${rangeLabel}` : m.total}</small></div>
          <ol className="mc-geo-rank">
            {ranked.map(b => (
              <li key={b.id}>
                <button className={selected === b.id ? 'is-on' : ''} onClick={() => setSelected(selected === b.id ? null : b.id)}>
                  <span>{b.name}{!b.point && <small> (not on map)</small>}</span><b>{m.show(b)}</b>
                  <i style={{ width: `${(m.value(b) / max) * 100}%` }} />
                </button>
              </li>
            ))}
          </ol>
          {sel && (
            <dl className="mc-geo-detail">
              <dt>Calls</dt><dd>{sel.calls} ({sel.calls ? Math.round((sel.answered / sel.calls) * 100) : 0}% answered)</dd>
              <dt>Missed</dt><dd>{sel.missed}</dd>
              <dt>ARIA calls</dt><dd>{sel.aiCalls || 0}</dd>
              <dt>Talk time</dt><dd>{duration(sel.talkSec)}</dd>
              <dt>Agents online</dt><dd>{sel.online || 0} of {sel.agents}</dd>
              <dt>Pipeline</dt><dd>{rupees(sel.pipeline || 0)}</dd>
              <dt>Revenue</dt><dd>{rupees(sel.revenue || 0)}</dd>
              <dt>Overdue follow-ups</dt><dd className={sel.overdue ? 'is-bad' : ''}>{sel.overdue}</dd>
            </dl>
          )}
        </aside>

        <div className="mc-geo-plane" ref={plane}>
        <svg className="mc-geo-map" viewBox={`${vx} ${vy} ${vw} ${vh}`} role="img" aria-label={`Map of India with ${pins.length} branches`}>
          <defs>
            <pattern id="mc-geo-grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" className="mc-geo-gridline" /></pattern>
            <radialGradient id="mc-geo-glow"><stop offset="0" stopColor="#7c8cff" stopOpacity=".55" /><stop offset="1" stopColor="#7c8cff" stopOpacity="0" /></radialGradient>
          </defs>
          <rect x="-200" y="-200" width={W + 400} height={H + 400} fill="url(#mc-geo-grid)" />
          {depth && [10, 8, 6, 4, 2].map(d => <path key={d} d={OUTLINE} transform={`translate(0 ${d * s})`} className="mc-geo-extrude" />)}
          <path d={OUTLINE} className="mc-geo-land" />
          {ISLANDS.map((p, i) => { const [x, y] = xy(p); return <circle key={i} cx={x} cy={y} r={2.2} className="mc-geo-island" />; })}
          {hq && pins.filter(b => b.id !== hq.id).map(b => (
            <path key={`f-${b.id}`} d={arc(hq.point, b.point)} className={`mc-geo-flow ${selected && selected !== b.id ? 'is-dim' : ''}`} style={{ strokeWidth: 1.6 * s }} />
          ))}
          {pins.map(b => {
            const [x, y] = b.point; const r = (7 + 13 * Math.sqrt(m.value(b) / max)) * s; const on = selected === b.id;
            // Put the label on the left when another branch sits close on the right, so labels never overlap pins.
            const crowded = pins.some(o => o.id !== b.id && o.point[0] > x && o.point[0] - x < 90 * s && Math.abs(o.point[1] - y) < 40 * s);
            const lx = crowded ? x - r - 6 * s : x + r + 6 * s; const anchor = crowded ? 'end' : 'start';
            return (
              <g key={b.id} className={`mc-geo-pin ${on ? 'is-on' : ''} ${selected && !on ? 'is-dim' : ''}`} onClick={() => setSelected(on ? null : b.id)}
                role="button" tabIndex={0} aria-label={`${b.name}: ${m.show(b)}`} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(on ? null : b.id); } }}>
                <circle cx={x} cy={y} r={r * 2.2} fill="url(#mc-geo-glow)" />
                <circle cx={x} cy={y} r={r} className="mc-geo-dot" style={{ strokeWidth: 2 * s }} />
                {b.id === hq?.id && <rect x={x - 3.5 * s} y={y - 3.5 * s} width={7 * s} height={7 * s} transform={`rotate(45 ${x} ${y})`} className="mc-geo-hq" />}
                <text x={lx} y={y - 2 * s} textAnchor={anchor} style={{ fontSize: 13 * s }} className="mc-geo-label">{b.city}</text>
                <text x={lx} y={y + 13 * s} textAnchor={anchor} style={{ fontSize: 12 * s }} className="mc-geo-value">{m.show(b)}</text>
              </g>
            );
          })}
          {exchange && (
            <g className="mc-geo-exchange" transform={`translate(${exchange[0]} ${exchange[1]})`}>
              {hq && <path d={`M0,0 L${hq.point[0] - exchange[0]},${hq.point[1] - exchange[1]}`} className="mc-geo-tether" style={{ strokeWidth: 1.2 * s }} />}
              <circle r={14 * s} className="mc-geo-exchange-ring" style={{ strokeWidth: 1.5 * s }} />
              <circle r={7 * s} className="mc-geo-exchange-core" />
              <text x={20 * s} y={4 * s} style={{ fontSize: 12 * s }} className="mc-geo-value">Central lines</text>
            </g>
          )}
          {flights.map(f => {
            const [x, y] = f.to;
            return (
              <g key={f.key} className={`mc-geo-flight ${f.outbound ? 'is-out' : ''}`}>
                <path d={f.outbound ? flightArc(f.to, f.from) : flightArc(f.from, f.to)} pathLength="1" style={{ strokeWidth: 3.2 * s }} />
                <circle cx={f.outbound ? f.from[0] : x} cy={f.outbound ? f.from[1] : y} r={12 * s} className="mc-geo-ripple" style={{ strokeWidth: 2 * s, animationDelay: '1100ms' }} />
              </g>
            );
          })}
        </svg>
        </div>

        <div className="mc-geo-zoom">
          <button aria-label={depth ? 'Show the map flat' : 'Show the map in 3D'} aria-pressed={depth} title={depth ? 'Show the map flat' : 'Tilt the map in 3D'} className={depth ? 'is-on' : ''} onClick={toggleDepth}><Box size={16} /></button>
          <button aria-label="Zoom in" onClick={() => setZoom(z => Math.min(4, z * 1.5))} disabled={zoom >= 4}><Plus size={16} /></button>
          <span>{Math.round(zoom * 100)}%</span>
          <button aria-label="Zoom out" onClick={() => setZoom(z => Math.max(1, z / 1.5))} disabled={zoom <= 1}><Minus size={16} /></button>
          <button aria-label="Reset the map" onClick={() => { setZoom(1); setSelected(null); }}><RotateCcw size={15} /></button>
        </div>
      </div>

      <footer className="mc-geo-foot">
        <span className="mc-geo-scale"><small>{measure === 'revenue' ? '₹0' : '0'}</small><i /><small>{m.show(ranked[0] || { calls: 0, leads: 0, revenue: 0, conversionRate: 0 })}</small></span>
        {hq && <span className="mc-geo-hqkey"><i />HQ: {hq.name}, central numbers</span>}
        <span className={`mc-geo-live ${lastMinute ? 'is-on' : ''}`} role="status"><i />{lastMinute ? `${lastMinute} ${lastMinute === 1 ? 'call' : 'calls'} in the last minute` : 'Live: waiting for the next call'}</span>
        <Link to="/reports">Open branch reports</Link>
      </footer>
    </section>
  );
}
