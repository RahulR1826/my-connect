// Tilts an element in 3D toward the pointer, and optionally eases a resting pose flat as the page scrolls.
// Writes CSS variables on the element (--rx, --ry in deg; --gx, --gy in % for a light highlight; --sx for
// a floor shadow) from one eased requestAnimationFrame loop that stops once it settles. Under reduced motion
// it does nothing, so the element stays flat. Pointer tilt is for fine pointers only (no tilt on touch).
import { useEffect } from 'react';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// `within`: follow the pointer only while it is over the element (for screens people work on all day).
export function useTilt(ref, { restX = 0, restY = 0, range = 6, flattenOnScroll = false, within = false } = {}) {
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const fine = window.matchMedia('(pointer: fine)').matches;
    let px = 0, py = 0;            // pointer, -1..1 from the element's centre
    let rx = restX, ry = restY;    // current angles
    let gx = 50, gy = 25;          // current highlight position
    let raf = 0;

    const goal = () => {
      // Scrolling half a screen turns the panel to face the reader.
      const flat = flattenOnScroll ? clamp(window.scrollY / (window.innerHeight * 0.5), 0, 1) : 0;
      return [restX * (1 - flat) - py * range, restY * (1 - flat) + px * range, 50 + px * 35, 25 + py * 30];
    };
    const write = () => {
      el.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
      el.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
      el.style.setProperty('--gx', `${gx.toFixed(1)}%`);
      el.style.setProperty('--gy', `${gy.toFixed(1)}%`);
      el.style.setProperty('--sx', `${(-ry * 1.6).toFixed(1)}px`);
    };
    const step = () => {
      const [trx, try_, tgx, tgy] = goal();
      // Ease 12% of the way each frame: quick to start, slow to settle, and it retargets mid-move.
      rx += (trx - rx) * 0.12; ry += (try_ - ry) * 0.12; gx += (tgx - gx) * 0.12; gy += (tgy - gy) * 0.12;
      write();
      raf = Math.abs(trx - rx) + Math.abs(try_ - ry) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(step); };

    const onMove = e => {
      const r = el.getBoundingClientRect();
      px = clamp((e.clientX - (r.left + r.width / 2)) / (r.width / 2), -1, 1);
      py = clamp((e.clientY - (r.top + r.height / 2)) / (r.height / 2), -1, 1);
      kick();
    };
    const onLeave = () => { px = 0; py = 0; kick(); };

    write();
    const moveTarget = within ? el : window;
    const leaveTarget = within ? el : document;
    if (fine) { moveTarget.addEventListener('pointermove', onMove, { passive: true }); leaveTarget.addEventListener('pointerleave', onLeave); }
    if (flattenOnScroll) window.addEventListener('scroll', kick, { passive: true });
    kick();
    return () => {
      cancelAnimationFrame(raf);
      moveTarget.removeEventListener('pointermove', onMove);
      leaveTarget.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('scroll', kick);
    };
  }, [ref, restX, restY, range, flattenOnScroll, within]);
}
