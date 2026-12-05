import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Save, ShieldPlus } from 'lucide-react';
import { LoadingCard, Pill, QueueTable } from '../components/ui.jsx';
import { api, post } from '../lib/api.js';
import { PERMISSIONS, DEFAULT_PERMISSIONS, ROLE_LABELS, WEEKDAY_NAMES, humanize, formatDate, auditSummary } from '../lib/format.js';
import { SuspendControl } from './staff/account-requests.jsx';

export function PermissionPicker({ value, onChange }) {
  function toggle(key, checked) {
    const next = { ...value, [key]: checked };
    if (!next.recordLookup) next.recordEdit = false;
    if (!next.accountRequests && !next.recordLookup) next.documentAccess = false;
    onChange(next);
  }
  const disabledFor = (key) => (key === 'recordEdit' && !value.recordLookup) || (key === 'documentAccess' && !value.accountRequests && !value.recordLookup);
  return (
    <div className="permission-grid">
      {PERMISSIONS.map((permission) => (
        <label className="check" key={permission.key} title={permission.requires ? `Requires ${permission.requires}` : ''}>
          <input type="checkbox" disabled={disabledFor(permission.key)} checked={Boolean(value[permission.key])} onChange={(e) => toggle(permission.key, e.target.checked)} />
          {permission.label}
        </label>
      ))}
    </div>
  );
}

export function StaffAccountsPanel({ currentUser, setMessage }) {
  const [accounts, setAccounts] = useState([]);
  const [selected, setSelected] = useState('');
  const [positionTitle, setPositionTitle] = useState('');
  const [permissions, setPermissions] = useState(DEFAULT_PERMISSIONS);
  const [password, setPassword] = useState('');
  const [editing, setEditing] = useState(null);
  const [editPermissions, setEditPermissions] = useState(DEFAULT_PERMISSIONS);

  const load = useCallback(async () => {
    try { setAccounts((await api('/staff/accounts')).accounts); } catch (error) { setMessage(error.message); }
  }, [setMessage]);
  useEffect(() => { load(); }, [load]);

  const candidates = accounts.filter((account) => account.role === 'user' && account.accountStatus === 'active' && account.emailVerified);
  const elevated = accounts.filter((account) => account.role !== 'user');

  async function run(path, body, after) {
    try { setMessage((await post(path, body)).message); setPassword(''); after?.(); await load(); }
    catch (error) { setMessage(error.message); }
  }

  return (
    <>
    <section className="dash-panel queue-panel" aria-labelledby="staff-list-title">
      <div className="queue-head">
        <div><h2 id="staff-list-title">Staff and Super Admins</h2><p className="queue-lead">Each Staff member sees only the tools their permissions open. The Super Admin role is permanent.</p></div>
        <button type="button" className="secondary" onClick={load}><RefreshCw aria-hidden="true" /> Refresh</button>
      </div>
      <StaffList elevated={elevated} currentUser={currentUser} editing={editing} setEditing={setEditing} editPermissions={editPermissions} setEditPermissions={setEditPermissions} password={password} setPassword={setPassword} run={run} load={load} setMessage={setMessage} />
    </section>
    <section className="dash-panel queue-panel" aria-labelledby="staff-assign-title">
      <h2 id="staff-assign-title">Give someone the Staff role</h2>
      <p className="queue-lead">Choose an existing account that is active and has a confirmed email. There are no separate Staff sign-ups.</p>
      <div className="form">
        <label>Account
          <select value={selected} onChange={(e) => setSelected(e.target.value)}>
            <option value="">Choose an active User</option>
            {candidates.map((account) => <option key={account.id} value={account.id}>{account.firstName} {account.lastName} — {account.email}</option>)}
          </select>
        </label>
        <label>Position / title (optional)<input value={positionTitle} onChange={(e) => setPositionTitle(e.target.value)} /></label>
        <fieldset className="permission-set"><legend>Permissions</legend><PermissionPicker value={permissions} onChange={setPermissions} /></fieldset>
        <label>Your password (to confirm)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        <div className="button-row">
          <button type="button" disabled={!selected || !password} onClick={() => run('/staff/assign', { userId: selected, positionTitle, permissions, currentPassword: password }, () => { setSelected(''); setPositionTitle(''); setPermissions(DEFAULT_PERMISSIONS); })}><ShieldPlus aria-hidden="true" /> Give Staff role</button>
        </div>
      </div>
    </section>
    </>
  );
}

function StaffList({ elevated, currentUser, editing, setEditing, editPermissions, setEditPermissions, password, setPassword, run, load, setMessage }) {
  const [removing, setRemoving] = useState(null);
  return (
      <ul className="list staff-list">
        {elevated.map((account) => (
          <li key={account.id}>
            <div className="list-row">
              <span>
                <strong className="staff-name">{account.firstName} {account.lastName}<Pill tone={account.role === 'super_admin' ? 'ok' : 'neutral'}>{ROLE_LABELS[account.role]}</Pill>{account.accountStatus === 'suspended' && <Pill tone="bad">Suspended</Pill>}{account.role === 'staff' && !account.confidentialityAcknowledged && <Pill tone="warn">Notice not acknowledged</Pill>}</strong>
                <small>{account.email}{account.positionTitle ? `, ${account.positionTitle}` : ''}</small>
                {account.role === 'staff' && (
                  <span className="perm-chips" aria-label="Permissions">{PERMISSIONS.filter((p) => account.permissions[p.key]).map((p) => <span key={p.key} className="perm-chip">{p.label}</span>)}{!PERMISSIONS.some((p) => account.permissions[p.key]) && <span className="muted small">No permissions</span>}</span>
                )}
                {account.role === 'super_admin' && <small className="muted">Permanent: cannot be removed or suspended.</small>}
              </span>
              {account.role === 'staff' && account.id !== currentUser.id && (
                <span className="button-row">
                  <button type="button" className="secondary" onClick={() => { setEditing(account.id); setEditPermissions(account.permissions); }}>Edit permissions</button>
                  <button type="button" className="danger" onClick={() => setRemoving(removing === account.id ? null : account.id)} aria-expanded={removing === account.id}>Remove Staff…</button>
                </span>
              )}
            </div>
            {removing === account.id && (
              <div className="req-confirm staff-remove" role="group" aria-label={`Remove ${account.firstName} ${account.lastName} from Staff`}>
                <p><strong>Remove {account.firstName} {account.lastName} from Staff?</strong> They are signed out, their staff tools close, and any file requests they claimed go back to Pending. Their User account stays, and you can give the role again later.</p>
                <div className="button-row">
                  <button type="button" className="danger" onClick={() => run('/staff/remove', { userId: account.id }, () => setRemoving(null))}>Remove from Staff</button>
                  <button type="button" className="secondary" onClick={() => setRemoving(null)}>Keep as Staff</button>
                </div>
              </div>
            )}
            {account.role === 'staff' && account.id !== currentUser.id && <div className="staff-suspend"><SuspendControl userId={account.id} accountStatus={account.accountStatus} onDone={load} setMessage={setMessage} /></div>}
            {editing === account.id && (
              <div className="form inset">
                <fieldset className="permission-set"><legend>Permissions</legend><PermissionPicker value={editPermissions} onChange={setEditPermissions} /></fieldset>
                <label>Your password (to confirm)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
                <div className="button-row">
                  <button type="button" disabled={!password} onClick={() => run('/staff/permissions', { userId: account.id, permissions: editPermissions, currentPassword: password }, () => setEditing(null))}>Save permissions</button>
                  <button type="button" className="secondary" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
  );
}

export function AuditLogPanel({ setMessage }) {
  const [filters, setFilters] = useState({ action: '', targetType: '', from: '', to: '' });
  const [data, setData] = useState({ entries: [], actions: [], nextBefore: null });
  const query = (extra = {}) => new URLSearchParams(Object.entries({ ...filters, ...extra }).filter(([, value]) => value)).toString();
  const load = useCallback(async () => {
    try { setData(await api(`/admin/audit?${query()}`)); } catch (error) { setMessage(error.message); }
  }, [filters]);
  useEffect(() => { load(); }, [load]);
  async function more() {
    try { const next = await api(`/admin/audit?${query({ before: data.nextBefore })}`); setData({ ...next, entries: [...data.entries, ...next.entries] }); }
    catch (error) { setMessage(error.message); }
  }
  return (
    <section className="dash-panel queue-panel" aria-labelledby="audit-title">
      <div className="queue-head">
        <div><h2 id="audit-title">Every action, newest first</h2><p className="queue-lead">Entries can’t be edited or deleted, and there is no export.</p></div>
        <button type="button" className="secondary" onClick={load}><RefreshCw aria-hidden="true" /> Refresh</button>
      </div>
      <div className="form-row filters">
        <label>Action
          <select value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value })}>
            <option value="">All actions</option>
            {data.actions.map((action) => <option key={action} value={action}>{humanize(action)}</option>)}
          </select>
        </label>
        <label>Target
          <select value={filters.targetType} onChange={(e) => setFilters({ ...filters, targetType: e.target.value })}>
            <option value="">Any</option>
            {['user', 'account_request', 'file_request', 'supporting_document', 'announcement', 'closure_day', 'settings'].map((type) => <option key={type} value={type}>{type.replace(/_/g, ' ')}</option>)}
          </select>
        </label>
        <label>From<input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
        <label>To<input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
      </div>
      <QueueTable caption="Audit log" rows={data.entries} rowKey={(entry) => entry.id} empty="No entries match these filters."
        onOpen={() => {}} columns={[
          { key: 'when', label: 'When', render: (e) => <time dateTime={e.createdAt}>{formatDate(e.createdAt)}</time> },
          { key: 'action', label: 'Action', render: (e) => <strong>{humanize(e.action)}</strong> },
          { key: 'actor', label: 'By', render: (e) => e.actor },
          { key: 'target', label: 'Target', optional: true, render: (e) => e.targetType ? e.targetType.replace(/_/g, ' ') : <span className="muted">—</span> },
          { key: 'detail', label: 'Details', optional: true, wrap: true, render: (e) => auditSummary(e) || <span className="muted">—</span> }
        ]} plain />
      {data.nextBefore && <div className="button-row queue-more"><button type="button" className="secondary" onClick={more}>Load older entries</button></div>}
    </section>
  );
}

export function RetentionTool({ setMessage }) {
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try { setMessage((await post('/admin/jobs/retention', days === '' ? {} : { retentionDays: Number(days) })).message); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="inset">
      <h3>Retention job</h3>
      <p className="muted small">Runs with the daily job: deletes supporting documents once the retention period after a final decision has passed, unsent correction uploads after a day, and expired data copies. For testing only, a shorter retention can be given (refused in production).</p>
      <div className="form-row">
        <label>Test retention in days (optional)<input type="number" min="0" value={days} onChange={(e) => setDays(e.target.value)} /></label>
      </div>
      <div className="button-row"><button type="button" className="secondary" disabled={busy} onClick={run}>Run retention job now</button></div>
    </div>
  );
}

export function SystemSettingsPanel({ setMessage }) {
  const [form, setForm] = useState(null);
  const [rules, setRules] = useState({});
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api('/admin/settings').then((data) => { setForm(data.settings); setRules(data.rules); }).catch((error) => setMessage(error.message)), [setMessage]);
  useEffect(() => { load(); }, [load]);
  if (!form) return <LoadingCard label="Loading settings…" />;

  const schedule = form.officeHours.schedule || {};
  const setDay = (day, sessions) => {
    const next = { ...schedule };
    if (sessions && sessions.length) next[day] = sessions; else delete next[day];
    setForm({ ...form, officeHours: { ...form.officeHours, schedule: next } });
  };
  const setTime = (day, index, part, value) => setDay(day, schedule[day].map((session, i) => (i === index ? (part === 0 ? [value, session[1]] : [session[0], value]) : session)));
  const fees = form.fileRequestFees || {};
  const setFee = (type, value) => setForm({ ...form, fileRequestFees: { ...fees, [type]: value === '' ? null : value } });
  const numberField = (key, rule, label, hint) => (
    <label>{label}<input type="number" min={rule?.min} max={rule?.max} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value === '' ? '' : Number(e.target.value) })} /><small className="muted">{hint}</small></label>
  );
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api('/admin/settings', { method: 'PUT', body: JSON.stringify({ ...form, currentPassword: password }) });
      setMessage(result.message);
      setForm(result.settings);
      setPassword('');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return (
    <section className="dash-panel queue-panel settings-panel" aria-labelledby="settings-title">
      <h2 id="settings-title">Office and request settings</h2>
      <p className="queue-lead">Changes apply as soon as you save, and each one is written to the audit log. Times are in {form.timeZone}.</p>
      <form className="form" onSubmit={save}>
        <fieldset className="form-section settings-section">
          <legend>Office hours</legend>
          <p className="muted small">Users see these on the landing page, their dashboard and the document request form. Pickup Dates can fall only on open days. Add a break to split a day into two sessions.</p>
          <div className="hours-table">
            {[1, 2, 3, 4, 5, 6, 0].map((day) => {
              const sessions = schedule[day] || [];
              return (
                <div key={day} className="hours-row">
                  <label className="check"><input type="checkbox" checked={sessions.length > 0} onChange={(e) => setDay(day, e.target.checked ? [['08:00', '12:00']] : null)} /> {WEEKDAY_NAMES[day]}</label>
                  {sessions.length === 0 ? <span className="muted small">Closed</span> : (
                    <div className="hours-sessions">
                      {sessions.map((session, index) => (
                        <span key={index} className="hours-session">
                          <input type="time" aria-label={`${WEEKDAY_NAMES[day]} session ${index + 1} opens`} value={session[0]} onChange={(e) => setTime(day, index, 0, e.target.value)} />
                          <span aria-hidden="true">to</span>
                          <input type="time" aria-label={`${WEEKDAY_NAMES[day]} session ${index + 1} closes`} value={session[1]} onChange={(e) => setTime(day, index, 1, e.target.value)} />
                        </span>
                      ))}
                      {sessions.length === 1
                        ? <button type="button" className="link-button" onClick={() => setDay(day, [[sessions[0][0], '12:00'], ['13:30', sessions[0][1] > '13:30' ? sessions[0][1] : '17:00']])}>Add a break</button>
                        : <button type="button" className="link-button" onClick={() => setDay(day, [[sessions[0][0], sessions[1][1]]])}>Remove the break</button>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>
        <fieldset className="form-section settings-section">
          <legend>Document fees and payment</legend>
          <p className="muted small">The site never takes payments. Requesters pay the University (cashier or its own payment portal), then enter their official receipt number, and Staff confirm it. Leave a fee empty to have Staff set the amount for each request. "Other" documents are always set by Staff.</p>
          <div className="form-row">
            <label>Transcript of Records, per copy (PHP)<input type="number" min={0} step="0.01" value={fees.transcript ?? ''} onChange={(e) => setFee('transcript', e.target.value)} placeholder="Staff set it" /></label>
            <label>Certificate of Graduation, per copy (PHP)<input type="number" min={0} step="0.01" value={fees.certificate_of_graduation ?? ''} onChange={(e) => setFee('certificate_of_graduation', e.target.value)} placeholder="Staff set it" /></label>
          </div>
          <label>Payment instructions shown to requesters<textarea maxLength={1000} value={form.paymentInstructions} onChange={(e) => setForm({ ...form, paymentInstructions: e.target.value })} /></label>
          <label>Payment page link (optional)<input type="url" value={form.paymentUrl} onChange={(e) => setForm({ ...form, paymentUrl: e.target.value })} placeholder="https://" /><small>For example, the University's online payment portal. Must start with https://.</small></label>
          {numberField('processingDays', rules.processing_days, 'Regular processing time (working days)', 'Counted from payment confirmation, skipping closed days. Used for the estimated ready date.')}
        </fieldset>
        <fieldset className="form-section settings-section">
          <legend>Pickup, archive and retention</legend>
        <div className="form-row">
          {numberField('pickupWindowDays', rules.pickup_window_days, 'Pickup window (days)', 'After the Pickup Date, then Not Collected.')}
          {numberField('archiveAfterDays', rules.archive_after_days, 'Archive after (days)', 'In a final status.')}
        </div>
        <div className="form-row">
          {numberField('documentRetentionDays', rules.document_retention_days, 'Document retention (days)', 'After a final decision. Confirmed default: 90.')}
          {numberField('dataCopyDays', rules.data_copy_days, 'Data copy available (days)', 'How long a user can download their copy.')}
        </div>
        </fieldset>
        <div className="settings-save">
        <label>Your password (to confirm)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        <div className="button-row"><button type="submit" disabled={busy || !password}><Save aria-hidden="true" /> {busy ? 'Saving…' : 'Save settings'}</button><button type="button" className="secondary" onClick={load}>Discard changes</button></div>
        </div>
      </form>
      <RetentionTool setMessage={setMessage} />
    </section>
  );
}
