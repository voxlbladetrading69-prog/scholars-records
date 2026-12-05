import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Pill, ViewSwitcher } from '../../components/ui.jsx';
import { api, post } from '../../lib/api.js';
import { closureTimeText, closureDates, CLOSURE_VIEWS, EMPTY_CLOSURE } from '../../lib/format.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function ClosureEditor({ initial, today, onSaved, onCancel, setMessage }) {
  const [form, setForm] = useState({ ...EMPTY_CLOSURE, ...(initial || {}), kind: initial?.kind || (initial && !initial.fullDay ? 'open_only' : 'full_day'), details: initial?.details || '', openTime: initial?.openTime || (initial?.kind === 'closed_between' ? '14:00' : '08:00'), closeTime: initial?.closeTime || (initial?.kind === 'closed_between' ? '16:00' : '12:00') });
  const [busy, setBusy] = useState(false);
  const editing = Boolean(initial?.id);
  const update = (key) => (event) => setForm({ ...form, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value });
  const problem = !form.title.trim() ? 'Enter a title or reason.' : !form.startDate ? 'Choose a start date.' : form.endDate && form.endDate < form.startDate ? 'The end date is before the start date.' : form.kind !== 'full_day' && form.closeTime <= form.openTime ? (form.kind === 'closed_between' ? 'The "until" time must be after the "from" time.' : 'The closing time must be after the opening time.') : '';
  async function save(publish) {
    setBusy(true);
    try {
      const body = { ...form, endDate: form.endDate || form.startDate, publish };
      const data = editing ? await api(`/staff/closure-days/${initial.id}`, { method: 'PUT', body: JSON.stringify(body) }) : await post('/staff/closure-days', body);
      setMessage(data.message);
      onSaved();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="form inset">
      <h3>{editing ? 'Edit closure' : 'New closure'}</h3>
      <label>Title or reason<input value={form.title} maxLength={150} onChange={update('title')} placeholder="For example, Rizal Day (holiday) or office maintenance" /></label>
      <div className="form-row">
        <label>From<input type="date" min={editing ? undefined : today} value={form.startDate} onChange={update('startDate')} /></label>
        <label>To (leave empty for one day)<input type="date" min={form.startDate || today} value={form.endDate} onChange={update('endDate')} /></label>
      </div>
      <fieldset className="day-picker">
        <legend>What happens on these days?</legend>
        <label className="check"><input type="radio" name="closure-kind" checked={form.kind === 'full_day'} onChange={() => setForm({ ...form, kind: 'full_day' })} /> Closed all day</label>
        <label className="check"><input type="radio" name="closure-kind" checked={form.kind === 'closed_between'} onChange={() => setForm({ ...form, kind: 'closed_between', openTime: form.kind === 'closed_between' ? form.openTime : '14:00', closeTime: form.kind === 'closed_between' ? form.closeTime : '16:00' })} /> Unavailable for part of the day</label>
        <label className="check"><input type="radio" name="closure-kind" checked={form.kind === 'open_only'} onChange={() => setForm({ ...form, kind: 'open_only', openTime: form.kind === 'open_only' ? form.openTime : '08:00', closeTime: form.kind === 'open_only' ? form.closeTime : '12:00' })} /> Open only part of the day</label>
      </fieldset>
      {form.kind !== 'full_day' && (
        <div className="form-row">
          <label>{form.kind === 'closed_between' ? 'Unavailable from' : 'Opens at'}<input type="time" value={form.openTime} onChange={update('openTime')} /></label>
          <label>{form.kind === 'closed_between' ? 'Until' : 'Closes at'}<input type="time" value={form.closeTime} onChange={update('closeTime')} /></label>
        </div>
      )}
      <p className="muted small">{form.kind === 'full_day' ? 'Full-day closures block Pickup Dates. Existing Pickup Dates are not moved; those requests are flagged in File Requests and the user is told to come on the next office day.' : 'Users see these hours on their calendar and pickup reminders. Pickup Dates on these days stay allowed, because the office is open for part of the day.'}</p>
      <label>Details (optional)<textarea value={form.details} maxLength={1000} onChange={update('details')} /></label>
      {problem && <p className="field-error small">{problem}</p>}
      <div className="button-row">
        {editing ? (
          <button type="button" disabled={busy || Boolean(problem)} onClick={() => save(false)}>Save changes</button>
        ) : (
          <>
            <button type="button" disabled={busy || Boolean(problem)} onClick={() => save(true)}>Publish</button>
            <button type="button" className="secondary" disabled={busy || Boolean(problem)} onClick={() => save(false)}>Save as draft</button>
          </>
        )}
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

export function ClosureDaysPanel({ currentUser, setMessage }) {
  const [view, setView] = useState('upcoming');
  const [data, setData] = useState({ closures: [], today: '' });
  const [editing, setEditing] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [reason, setReason] = useState('');
  const load = useCallback(async () => {
    try { setData(await api(`/staff/closure-days?view=${view}`)); }
    catch (error) { setMessage(error.message); }
  }, [view, setMessage]);
  useEffect(() => { load(); }, [load]);
  const canChange = (closure) => closure.status !== 'cancelled' && (closure.endDate >= data.today || currentUser.role === 'super_admin');

  async function run(path, body) {
    try { setMessage((await post(path, body)).message); setCancelling(null); setReason(''); await load(); }
    catch (error) { setMessage(error.message); }
  }

  return (
    <section className="dash-panel queue-panel" aria-labelledby="closures-title">
      <div className="queue-head">
        <div><h2 id="closures-title">Office closure days</h2><p className="queue-lead">Published closures appear on every user’s dashboard, and full-day closures block Pickup Dates.{currentUser.role === 'super_admin' ? ' As Super Admin you can also correct past closures.' : ''}</p></div>
        {editing === null && <button type="button" onClick={() => setEditing({})}><Plus aria-hidden="true" /> Add closure</button>}
      </div>
      {editing !== null && <ClosureEditor key={editing.id || 'new'} initial={editing} today={data.today} setMessage={setMessage} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      <ViewSwitcher label="Show" groups={[{ options: CLOSURE_VIEWS }]} value={view} onChange={setView} />
      {data.closures.length === 0 ? <p className="empty">{view === 'upcoming' ? 'No closures coming up. The office follows its regular hours.' : 'Nothing here.'}</p> : (
        <ul className="list closure-list">
          {data.closures.map((closure) => (
            <li key={closure.id}>
              <div className="list-row">
                <span className="date-tile" aria-hidden="true"><span>{MONTHS[Number(closure.startDate.slice(5, 7)) - 1]}</span><strong>{Number(closure.startDate.slice(8, 10))}</strong></span>
                <span className="closure-text">
                  <strong>{closure.title}</strong>
                  <small>{closureDates(closure)}. {closureTimeText(closure)}.</small>
                  {closure.details && <small>{closure.details}</small>}
                  <small className="muted">Added by {closure.author}{closure.editor && closure.editor !== closure.author ? `, edited by ${closure.editor}` : ''}.</small>
                  {closure.cancelReason && <small className="closure-cancel">Cancelled: {closure.cancelReason}</small>}
                </span>
                <span className="button-row">
                  {closure.affectedPickups > 0 && <Pill tone="bad">{closure.affectedPickups} pickup{closure.affectedPickups === 1 ? '' : 's'} affected</Pill>}
                  {canChange(closure) && <button type="button" className="secondary" onClick={() => setEditing(closure)}>Edit</button>}
                  {closure.status === 'draft' && <button type="button" onClick={() => run(`/staff/closure-days/${closure.id}/publish`)}>Publish</button>}
                  {closure.status === 'draft' && canChange(closure) && <button type="button" className="danger" onClick={() => window.confirm('Delete this draft?') && run(`/staff/closure-days/${closure.id}/cancel`)}>Delete draft</button>}
                  {closure.status === 'published' && canChange(closure) && <button type="button" className="danger" onClick={() => setCancelling(cancelling === closure.id ? null : closure.id)}>Cancel closure</button>}
                </span>
              </div>
              {cancelling === closure.id && (
                <div className="form inset">
                  <label>Reason for cancelling (kept in the history)<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                  <div className="button-row">
                    <button type="button" className="danger" disabled={!reason.trim()} onClick={() => run(`/staff/closure-days/${closure.id}/cancel`, { reason })}>Cancel this closure</button>
                    <button type="button" className="secondary" onClick={() => setCancelling(null)}>Keep it</button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
