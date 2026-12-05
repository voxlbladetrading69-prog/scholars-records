import React, { useCallback, useEffect, useState } from 'react';
import { Pill, LoadingCard } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { RECORD_STATUS_LABELS, formatDate, statusTone, recordRows, STAFF_EDIT_FIELDS } from '../../lib/format.js';
import { DocumentViewer, SuspendControl, AuditHistory } from './account-requests.jsx';

export function RecordEditForm({ userId, record, onSaved, onCancel, setMessage }) {
  const initial = Object.fromEntries(STAFF_EDIT_FIELDS.map(({ key }) => [key, record[key] ?? '']));
  const [values, setValues] = useState(initial);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => String(value) !== String(initial[key])));
  const changedCount = Object.keys(changes).length;

  async function save() {
    setBusy(true);
    try {
      const data = await api(`/staff/records/${userId}`, { method: 'PUT', body: JSON.stringify({ changes, reason }) });
      setMessage(data.message);
      onSaved();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="form inset">
      <h3>Edit staff-controlled fields</h3>
      <p className="muted small">Contact details are changed by the user. Every change is logged with your reason.</p>
      <div className="edit-grid">
        {STAFF_EDIT_FIELDS.map((field) => (
          <label key={field.key}>{field.label}
            {field.options ? (
              <select value={values[field.key]} onChange={(e) => setValues({ ...values, [field.key]: e.target.value })}>
                <option value="">—</option>
                {field.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            ) : (
              <input type={field.type || 'text'} value={values[field.key]} onChange={(e) => setValues({ ...values, [field.key]: e.target.value })} />
            )}
          </label>
        ))}
      </div>
      <label>Reason for the change (required)<textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="button-row">
        <button type="button" disabled={busy || !changedCount || !reason.trim()} onClick={save}>Save {changedCount ? `${changedCount} change${changedCount === 1 ? '' : 's'}` : 'changes'}</button>
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

export function RecordLookupDetail({ userId, currentUser, onClose, setMessage }) {
  const [detail, setDetail] = useState(null);
  const [editing, setEditing] = useState(false);
  const canEdit = currentUser.role === 'super_admin' || Boolean(currentUser.permissions?.recordEdit);
  const canViewDocuments = currentUser.role === 'super_admin' || Boolean(currentUser.permissions?.documentAccess);

  const load = useCallback(async () => {
    try { setDetail(await api(`/staff/records/${userId}`)); }
    catch (error) { setMessage(error.message); onClose(); }
  }, [userId]);
  useEffect(() => { load(); }, [load]);

  if (!detail) return <LoadingCard label="Loading record…" />;
  const { user, record, documents } = detail;
  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <p className="eyebrow">PRIVATE RECORD · READ-ONLY{canEdit ? ' UNLESS EDITED' : ''}</p>
          <h2>{[record.firstName, record.lastName].filter(Boolean).join(' ') || user.email}</h2>
          <p className="muted">{user.email} · last updated {formatDate(record.updatedAt)}</p>
        </div>
        <div className="button-row">
          {user.accountStatus === 'suspended' && <Pill tone="bad">Suspended</Pill>}
          <Pill tone={statusTone(user.recordStatus)}>{RECORD_STATUS_LABELS[user.recordStatus] || user.recordStatus}</Pill>
          <button type="button" className="secondary" onClick={onClose}>Back to results</button>
        </div>
      </div>
      <div className="detail-grid">
        <div>
          <h3>Record</h3>
          <div className="rows">{recordRows(record).map(([label, value]) => <div key={label}><span>{label}</span><strong>{value || '—'}</strong></div>)}</div>
        </div>
        <div>
          <h3>Supporting documents</h3>
          {documents.length ? <DocumentViewer documents={documents} canView={canViewDocuments} setMessage={setMessage} /> : <p className="empty">No documents on file.</p>}
        </div>
      </div>
      {canEdit && !editing && <div className="actions"><button type="button" className="secondary" onClick={() => setEditing(true)}>Edit record</button></div>}
      {canEdit && editing && <RecordEditForm userId={userId} record={record} setMessage={setMessage} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
      {(currentUser.role === 'super_admin' || (currentUser.permissions?.accountRequests && user.role === 'user')) && user.role !== 'super_admin' && (
        <div className="actions"><SuspendControl userId={user.id} accountStatus={user.accountStatus} suspensionReason={user.suspensionReason} onDone={load} setMessage={setMessage} /></div>
      )}
      <AuditHistory path={`/staff/audit/users/${userId}`} currentUser={currentUser} setMessage={setMessage} />
    </section>
  );
}

export function RecordLookupPanel({ currentUser, setMessage }) {
  const [q, setQ] = useState('');
  const [graduationYear, setGraduationYear] = useState('');
  const [results, setResults] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);

  async function search(event) {
    event?.preventDefault();
    setBusy(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (graduationYear) params.set('graduationYear', graduationYear);
      setResults(await api(`/staff/records?${params}`));
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  if (selected) return <RecordLookupDetail userId={selected} currentUser={currentUser} setMessage={setMessage} onClose={() => { setSelected(null); if (results) search(); }} />;

  return (
    <section className="card">
      <div className="card-heading">
        <div><h2>Record Lookup</h2><p className="muted">Search private records by name, student / alumni ID, program, or graduation year. Every record you open is logged.</p></div>
      </div>
      <form className="lookup-form" onSubmit={search}>
        <label>Name, ID, or program<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="At least 2 characters" /></label>
        <label>Graduation year<input type="number" value={graduationYear} onChange={(e) => setGraduationYear(e.target.value)} /></label>
        <button type="submit" disabled={busy || (q.trim().length < 2 && !graduationYear)}>Search</button>
      </form>
      {results && (results.results.length === 0 ? <p className="empty">No matching records.</p> : (
        <>
          <ul className="list">
            {results.results.map((row) => (
              <li key={row.userId}>
                <button type="button" className="list-row as-button" onClick={() => setSelected(row.userId)}>
                  <span>
                    <strong>{row.name || 'Name not entered'}</strong>
                    <small>{[row.studentAlumniId, row.collegeDepartmentProgram, row.graduationYear && `Class of ${row.graduationYear}`].filter(Boolean).join(' · ')}</small>
                  </span>
                  <Pill tone={statusTone(row.recordStatus)}>{RECORD_STATUS_LABELS[row.recordStatus] || row.recordStatus}</Pill>
                </button>
              </li>
            ))}
          </ul>
          {results.truncated && <p className="muted small">Showing the first 25 matches. Narrow the search to find a specific record.</p>}
        </>
      ))}
    </section>
  );
}
