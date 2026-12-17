// Reports: pick one, choose the dates, check it on screen, then download it as CSV, Excel or PDF.
// The server scopes every report to what the viewer may see (Rule 10) and audits each download.
import { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, FileText, Sheet } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { org, reports } from '../api';
import { dateTime, duration, inr, num } from '../format';
import { Empty, ErrorNote, Loading, PageHeader, useLoad } from '../ui';

const PRESETS = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['month', 'This month'], ['custom', 'Custom']];
const NUMERIC = ['int', 'percent', 'duration', 'money'];
const DAY = 86400000;

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const midnight = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

/** Local-midnight range for a preset; "to" is exclusive (the day after the last day). */
function rangeOf(preset, custom) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const end = new Date(today.getTime() + DAY);
  if (preset === 'today') return { from: today, to: end };
  if (preset === '7d') return { from: new Date(today.getTime() - 6 * DAY), to: end };
  if (preset === '30d') return { from: new Date(today.getTime() - 29 * DAY), to: end };
  if (preset === 'month') return { from: new Date(today.getFullYear(), today.getMonth(), 1), to: end };
  const from = midnight(custom.from); const last = midnight(custom.to);
  return { from, to: new Date(last.getTime() + DAY) };
}

export function cell(value, type) {
  if (value === null || value === undefined || value === '') return '';
  switch (type) {
    case 'int': return num(value);
    case 'percent': return `${value}%`;
    case 'duration': return duration(value);
    case 'money': return inr(value);
    case 'datetime': return dateTime(value);
    default: return String(value);
  }
}

export default function Reports() {
  const { user } = useAuth();
  const list = useLoad(() => reports.list(), []);
  const [key, setKey] = useState(null);
  const [preset, setPreset] = useState('30d');
  const today = ymd(new Date());
  const [custom, setCustom] = useState({ from: ymd(new Date(Date.now() - 6 * DAY)), to: today });
  const customBad = preset === 'custom' && (!custom.from || !custom.to || custom.from > custom.to);

  const available = list.data?.reports || [];
  useEffect(() => { if (!key && available.length) setKey(available[0].key); }, [available, key]);
  const def = available.find(r => r.key === key);

  const range = useMemo(() => {
    if (customBad) return null;
    const r = rangeOf(preset, custom);
    return { from: r.from.toISOString(), to: r.to.toISOString() };
  }, [preset, custom, customBad]);

  // Department filter (managers only; the server checks the department is one the viewer can see).
  const depts = useLoad(() => (user.role === 'employee' ? Promise.resolve({ departments: [] }) : org.departments()), []);
  const [departmentId, setDepartmentId] = useState('');
  const deptFor = def?.byDepartment ? departmentId : '';
  const query = range ? { ...range, departmentId: deptFor } : null;

  const report = useLoad(() => (key && query ? reports.get(key, query) : Promise.resolve(null)), [key, range?.from, range?.to, deptFor]);
  const data = report.data;

  return (
    <>
      <PageHeader title={user.role === 'employee' ? 'My reports' : 'Reports'}
        description={user.role === 'employee' ? 'Your own calls, leads and follow-ups. Download any report to keep or share.'
          : 'Check a report on screen, then download it as CSV, Excel or PDF. Every download is written to the audit log.'} />
      <ErrorNote error={list.error} onRetry={list.reload} />
      {!list.data && list.loading ? <Loading /> : (
        <div className="mc-reports">
          <nav className="mc-report-list" aria-label="Reports">
            {available.map(r => (
              <button key={r.key} type="button" className={r.key === key ? 'is-active' : ''} aria-current={r.key === key ? 'true' : undefined} onClick={() => setKey(r.key)}>
                <b>{r.title}</b><span>{r.description}</span>
              </button>
            ))}
          </nav>

          <section className="mc-panel mc-report-main" aria-live="polite">
            <div className="mc-toolbar mc-report-toolbar">
              {def?.dated !== false ? (
                <>
                  <div className="mc-seg" role="group" aria-label="Period">
                    {PRESETS.map(([k, l]) => <button key={k} type="button" className={preset === k ? 'is-active' : ''} aria-pressed={preset === k} onClick={() => setPreset(k)}>{l}</button>)}
                  </div>
                  {preset === 'custom' && (
                    <span className="mc-row mc-report-dates">
                      <input type="date" className="mc-input" value={custom.from} max={today} aria-label="First day" onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} />
                      <span className="mc-muted">to</span>
                      <input type="date" className="mc-input" value={custom.to} max={today} aria-label="Last day" onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} />
                    </span>
                  )}
                </>
              ) : <span className="mc-muted">Shows things as they stand right now.</span>}
              {def?.byDepartment && (depts.data?.departments?.length > 0) && (
                <select className="mc-select mc-report-dept" aria-label="Department" value={departmentId} onChange={e => setDepartmentId(e.target.value)}>
                  <option value="">All departments</option>
                  {depts.data.departments.map(d => <option key={d.id} value={d.id}>{d.name}{d.branchName && user.role === 'super_admin' ? ` (${d.branchName})` : ''}</option>)}
                </select>
              )}
              <div className="mc-report-downloads" role="group" aria-label="Download">
                <DownloadLink disabled={!query || !key} href={key && query && reports.downloadUrl(key, 'csv', query)} icon={FileText} label="CSV" />
                <DownloadLink disabled={!query || !key} href={key && query && reports.downloadUrl(key, 'xlsx', query)} icon={FileSpreadsheet} label="Excel" />
                <DownloadLink disabled={!query || !key} href={key && query && reports.downloadUrl(key, 'pdf', query)} icon={Sheet} label="PDF" />
              </div>
            </div>
            {customBad && <p className="mc-report-warn" role="alert">Choose a first day that comes before the last day.</p>}
            <ErrorNote error={report.error} onRetry={report.reload} />

            {!data && report.loading ? <Loading /> : data && (
              <div style={{ opacity: report.loading ? 0.6 : 1 }}>
                <div className="mc-report-head">
                  <h2>{data.title}</h2>
                  <p className="mc-muted">{data.subtitle}</p>
                </div>
                {data.summary?.length > 0 && (
                  <div className="mc-band mc-report-band" aria-label="Summary">
                    {data.summary.map(s => <div key={s.label}><small>{s.label}</small><b>{s.type ? cell(s.value, s.type) : s.value}</b></div>)}
                  </div>
                )}
                {data.rows.length === 0 ? (
                  <Empty title="Nothing in this period">Try a longer period, or come back after a few calls.</Empty>
                ) : (
                  <>
                    <div className="mc-table-wrap">
                      <table className="mc-table">
                        <thead><tr>{data.columns.map(c => <th key={c.key} className={NUMERIC.includes(c.type) ? 'num' : ''}>{c.label}</th>)}</tr></thead>
                        <tbody>
                          {data.rows.map((row, i) => (
                            <tr key={row.id || i}>
                              {data.columns.map(c => (
                                <td key={c.key} className={NUMERIC.includes(c.type) ? 'num' : c.type === 'datetime' ? 'mc-nowrap mc-muted' : c.wide ? 'mc-report-wide' : ''}>
                                  {cell(row[c.key], c.type)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {data.totalRows > data.rows.length && (
                      <p className="mc-report-more mc-muted">Showing the first {num(data.rows.length)} of {num(data.totalRows)} rows. Downloads include all of them{data.truncated ? ', up to 10,000' : ''}.</p>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function DownloadLink({ href, icon: Icon, label, disabled }) {
  if (disabled) return <button type="button" className="mc-btn mc-btn-sm" disabled><Icon size={14} />{label}</button>;
  return <a className="mc-btn mc-btn-sm" href={href} download><Icon size={14} />{label}</a>;
}
