import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, X } from 'lucide-react';
import { AGENT_LABEL, PRIORITY_LABEL, ROLE_LABEL, STATUS_LABEL } from './format';
import { errorMessage } from './api';

// ── Data loading ─────────────────────────────────────────────────────────────
/** Load data with `fn` whenever `deps` change. Ignores stale responses. */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const seq = useRef(0);
  const run = useCallback(() => {
    const id = ++seq.current;
    setState(s => ({ ...s, loading: true, error: '' }));
    return Promise.resolve()
      .then(fn)
      .then(data => { if (id === seq.current) setState({ data, error: '', loading: false }); return data; })
      .catch(e => { if (id === seq.current) setState(s => ({ ...s, error: errorMessage(e), loading: false })); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run, setData: d => setState(s => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

// ── Toasts ───────────────────────────────────────────────────────────────────
const ToastContext = createContext(() => {});
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts(t => [...t, { id, message, kind }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), kind === 'error' ? 6000 : 3500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="mc-root mc-toasts" role="status" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={`mc-toast ${t.kind === 'error' ? 'mc-toast-error' : ''} ${t.kind === 'success' ? 'mc-toast-success' : ''}`}>
            {t.kind === 'success' && <SuccessMark />}{t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext);

/** The end of a flow gets a real moment: a circle that pops in and a check that draws itself. */
function SuccessMark() {
  return (
    <svg className="mc-success-mark" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <circle cx="12" cy="12" r="11" />
      <path d="M7 12.5l3.2 3.2L17 9" pathLength="1" />
    </svg>
  );
}

// ── Odometer: digits roll to their value ─────────────────────────────────────
/** Each digit is a column holding 0-9 four times. On first show every column rolls up from 0, the right
 *  columns spinning more turns and landing 70ms after their left neighbour; later changes roll straight
 *  to the new digit (a CSS transition, so a change mid-roll retargets smoothly). Non-digits stay still.
 *  Screen readers get the plain value. Reduced motion: the global rule removes the transition. */
export function Odometer({ value }) {
  const text = String(value ?? '');
  const [ready, setReady] = useState(false);
  useEffect(() => { const r = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(r); }, []);
  let col = 0;
  return (
    <span className="mc-odo">
      <span className="mc-sr">{text}</span>
      <span className="mc-odo-row" aria-hidden="true">
        {[...text].map((ch, i) => {
          if (!/\d/.test(ch)) return <span key={i} className="mc-odo-ch">{ch === ' ' ? '\u00a0' : ch}</span>;
          const idx = col++;
          const pos = ready ? Number(ch) + 10 * Math.min(idx, 3) : 0;
          return (
            <span key={i} className="mc-odo-col">
              <span className="mc-odo-strip" style={{ transform: `translateY(${-pos}em)`, transitionDelay: `${idx * 70}ms` }}>
                {DIGIT_STRIP.map((d, k) => <span key={k}>{d}</span>)}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
const DIGIT_STRIP = Array.from({ length: 40 }, (_, k) => k % 10);

// ── Basic pieces ─────────────────────────────────────────────────────────────
export function Button({ variant, size, block, loading, children, className = '', ...rest }) {
  const cls = ['mc-btn', variant && `mc-btn-${variant}`, size && `mc-btn-${size}`, block && 'mc-btn-block', className].filter(Boolean).join(' ');
  return <button type="button" className={cls} disabled={loading || rest.disabled} {...rest}>{loading && <Loader2 size={15} className="mc-spin" />}{children}</button>;
}

export const StatusBadge = ({ status }) => <span className={`mc-badge mc-badge-${status}`}>{STATUS_LABEL[status] || status}</span>;
export const PriorityBadge = ({ priority }) => <span className={`mc-badge mc-badge-${priority}`}>{PRIORITY_LABEL[priority] || priority}</span>;
export const Badge = ({ kind, children }) => <span className={`mc-badge ${kind ? `mc-badge-${kind}` : ''}`}>{children}</span>;
export const RoleTag = ({ role }) => <span className="mc-role">{ROLE_LABEL[role] || role}</span>;
export const Ext = ({ children }) => <span className="mc-ext-chip" title="Extension">Ext {children}</span>;
export const Signal = ({ status }) => <span className={`mc-signal mc-signal-${status}`}><i />{AGENT_LABEL[status] || status}</span>;

export function PageHeader({ title, description, actions, back }) {
  return (
    <div>
      {back}
      <header className="mc-head">
        <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
        {actions && <div className="mc-head-actions">{actions}</div>}
      </header>
    </div>
  );
}

export function Panel({ title, description, actions, children, bodyClass = '', flush }) {
  return (
    <section className="mc-panel">
      {(title || actions) && (
        <div className="mc-panel-head">
          <div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>
          {actions}
        </div>
      )}
      {flush ? children : <div className={`mc-panel-body ${bodyClass}`}>{children}</div>}
    </section>
  );
}

export const Loading = ({ label = 'Loading…' }) => <div className="mc-loading"><Loader2 size={18} className="mc-spin" /> {label}</div>;

export function ErrorNote({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="mc-alert mc-alert-error" role="alert">
      <AlertCircle size={17} style={{ flex: 'none', marginTop: 1 }} />
      <div style={{ flex: 1 }}>{error}</div>
      {onRetry && <button className="mc-btn mc-btn-sm" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ title, children, action }) {
  return <div className="mc-empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}

export function Field({ label, hint, children }) {
  return <label className="mc-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

// ── Modal ────────────────────────────────────────────────────────────────────
export function Modal({ title, description, onClose, children, footer, wide, dismissible = true }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dismissRef = useRef(dismissible);
  dismissRef.current = dismissible;
  // Runs once per opening: focus the first field, close on Escape, restore focus afterwards.
  useEffect(() => {
    const prev = document.activeElement;
    const first = ref.current?.querySelector('input:not([type=hidden]), select, textarea, button:not(.mc-x)');
    first?.focus();
    const onKey = e => { if (e.key === 'Escape' && dismissRef.current) closeRef.current?.(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, []);
  return (
    <div className="mc-overlay" onMouseDown={e => { if (e.target === e.currentTarget && dismissible) onClose?.(); }}>
      <div className={`mc-modal ${wide ? 'mc-modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="mc-modal-head">
          <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
          {dismissible && <button className="mc-x" onClick={onClose} aria-label="Close"><X size={18} /></button>}
        </div>
        <div className="mc-modal-body">{children}</div>
        {footer && <div className="mc-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Form modal: handles submit, busy state and error display. `onSubmit` may throw. */
export function FormModal({ title, description, submitLabel, onClose, onSubmit, children, wide, danger }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async e => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await onSubmit(); } catch (err) { setError(errorMessage(err)); setBusy(false); }
  };
  return (
    <Modal title={title} description={description} onClose={onClose} wide={wide}>
      <form onSubmit={submit} className="mc-stack">
        <ErrorNote error={error} />
        {children}
        <div className="mc-row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function Pager({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const start = (page - 1) * pageSize + 1, end = Math.min(total, page * pageSize);
  return (
    <div className="mc-pager">
      <span>{start}–{end} of {total}</span>
      <div className="mc-row">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

/** Debounce a fast-changing value (search boxes). */
export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
