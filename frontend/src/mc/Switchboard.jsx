// The hero: a live switchboard. Calls travel between the two central numbers and the branch
// extensions, the extension's lamp lights, and the outcome is saved to the CRM.
// One loop, three scenes. Reduced motion shows a single settled scene.
import { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

const W = 640, H = 440;
const PLATES = {
  in: { x: 16, y: 120, label: 'Central incoming', number: '+91 44 4000 1000' },
  out: { x: 16, y: 262, label: 'Central outgoing', number: '+91 44 4000 2000' },
};
const HUB = { x: 292, y: 220 };
const BRANCHES = [
  { name: 'Chennai HQ', y: 26, people: [['1009', 'Priya'], ['1012', 'Karthik']] },
  { name: 'Bengaluru', y: 164, people: [['1014', 'Rohan'], ['1015', 'Ananya']] },
  { name: 'Coimbatore', y: 302, people: [['1017', 'Deepa'], ['1018', 'Gokul']] },
];
const BX = 392, BW = 232;
const chipPos = (b, i) => ({ x: BX + 14 + i * 108, y: BRANCHES[b].y + 46 });

// [plate, branch, person, saved outcome, caption]
const SCENES = [
  { plate: 'in', b: 0, p: 0, outcome: 'Callback booked, Fri 11:00', caption: 'A customer calls the central number. MY CONNECT knows them and rings their owner, Priya.' },
  { plate: 'out', b: 1, p: 0, outcome: 'Converted, 15 users', caption: 'Rohan calls out from Bengaluru. The customer sees the same central number.' },
  { plate: 'in', b: 2, p: 1, outcome: 'Follow-up added for tomorrow', caption: 'Deepa is busy, so the next free person in Coimbatore answers. No call is lost.' },
];
const PHASES = [0, 1300, 2400, 3900]; // travel, ringing, live, saved
const SCENE_MS = 6200;

function plateAnchor(k) { const p = PLATES[k]; return { x: p.x + 196, y: p.y + 30 }; }
function curve(a, b) { const mx = (a.x + b.x) / 2; return `M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`; }
function routeFor(s) {
  const c = chipPos(s.b, s.p);
  const chip = { x: c.x, y: c.y + 15 };
  const plate = plateAnchor(s.plate);
  // Outbound runs from the extension to the plate; inbound the other way.
  return s.plate === 'in' ? `${curve(plate, HUB)} ${curve(HUB, chip).replace('M', 'L')}` : `${curve(chip, HUB)} ${curve(HUB, plate).replace('M', 'L')}`;
}

export default function Switchboard({ compact = false, numbers }) {
  const reduce = useReducedMotion();
  const [scene, setScene] = useState(0);
  const [phase, setPhase] = useState(reduce ? 3 : 0);

  useEffect(() => {
    if (reduce) { setPhase(3); return undefined; }
    const timers = PHASES.map((ms, i) => setTimeout(() => setPhase(i), ms));
    timers.push(setTimeout(() => { setPhase(0); setScene(s => (s + 1) % SCENES.length); }, SCENE_MS));
    return () => timers.forEach(clearTimeout);
  }, [scene, reduce]);

  const s = SCENES[scene];
  const plates = { in: { ...PLATES.in, number: numbers?.in || PLATES.in.number }, out: { ...PLATES.out, number: numbers?.out || PLATES.out.number } };
  const route = routeFor(s);

  return (
    <figure className={`mc-sb ${compact ? 'is-compact' : ''}`} aria-label="How MY CONNECT connects calls">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-hidden="true">
        <defs>
          <radialGradient id="mc-sb-glow"><stop offset="0" stopColor="#f0a30a" stopOpacity=".55" /><stop offset="1" stopColor="#f0a30a" stopOpacity="0" /></radialGradient>
        </defs>

        {/* Idle wiring */}
        <g className="mc-sb-wires">
          {Object.keys(plates).map(k => <path key={k} d={curve(plateAnchor(k), HUB)} />)}
          {BRANCHES.map((b, bi) => b.people.map((_, pi) => { const c = chipPos(bi, pi); return <path key={`${bi}${pi}`} d={curve(HUB, { x: c.x, y: c.y + 15 })} />; }))}
        </g>

        {/* The live route for this scene */}
        <path key={`r${scene}`} d={route} pathLength="1" className={`mc-sb-route ${phase >= 1 ? 'is-on' : ''}`} />
        {phase === 0 && !reduce && (
          <circle key={`d${scene}`} r="5" className="mc-sb-pulse">
            <animateMotion dur="1.25s" fill="freeze" path={route} keySplines=".3 0 .2 1" keyTimes="0;1" calcMode="spline" />
          </circle>
        )}

        {/* Central numbers */}
        {Object.entries(plates).map(([k, p]) => {
          const active = s.plate === k && phase >= 1;
          return (
            <g key={k} className={`mc-sb-plate ${active ? 'is-on' : ''}`} transform={`translate(${p.x},${p.y})`}>
              <rect width="196" height="60" rx="12" />
              <circle cx="20" cy="30" r="5" className="mc-sb-lamp" />
              <text x="36" y="25" className="mc-sb-small">{p.label}</text>
              <text x="36" y="44" className="mc-sb-num">{p.number}</text>
            </g>
          );
        })}

        {/* Exchange */}
        <g transform={`translate(${HUB.x},${HUB.y})`} className="mc-sb-hub">
          <circle r="30" className="mc-sb-hub-ring" />
          <circle r="21" />
          <path d="M-7,-7 L7,7 M7,-7 L-7,7" />
        </g>

        {/* Branches and extensions */}
        {BRANCHES.map((b, bi) => (
          <g key={b.name} transform={`translate(${BX},${b.y})`} className="mc-sb-branch">
            <rect width={BW} height="112" rx="14" />
            <text x="16" y="28" className="mc-sb-branch-name">{b.name}</text>
            {b.people.map(([ext, name], pi) => {
              const here = s.b === bi && s.p === pi;
              const state = !here ? '' : phase === 1 ? 'is-ringing' : phase >= 2 ? 'is-live' : '';
              const x = 14 + pi * 108;
              return (
                <g key={ext} transform={`translate(${x},46)`} className={`mc-sb-chip ${state}`}>
                  {state === 'is-ringing' && <circle cx="16" cy="25" r="22" fill="url(#mc-sb-glow)" />}
                  <rect width="98" height="50" rx="10" />
                  <circle cx="16" cy="25" r="5" className="mc-sb-lamp" />
                  <text x="30" y="21" className="mc-sb-ext">Ext {ext}</text>
                  <text x="30" y="38" className="mc-sb-name">{state === 'is-live' ? (phase >= 3 ? 'Saved' : 'On call') : state === 'is-ringing' ? 'Ringing' : name}</text>
                </g>
              );
            })}
          </g>
        ))}
      </svg>

      {/* Outcome saved to the CRM */}
      <div className={`mc-sb-saved ${phase >= 3 ? 'is-in' : ''}`} style={{ top: `${((BRANCHES[s.b].y + 104) / H) * 100}%` }} aria-hidden={phase < 3}>
        <b>Saved to CRM</b><span>{s.outcome}</span>
      </div>
      {!compact && <figcaption key={scene} className="mc-sb-caption">{s.caption}</figcaption>}
    </figure>
  );
}
