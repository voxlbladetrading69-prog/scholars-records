import React, { useCallback, useEffect, useState } from 'react';
import { Pill, LoadingCard, ViewSwitcher } from '../../components/ui.jsx';
import { api, post } from '../../lib/api.js';
import { REQUEST_STATUS_LABELS, REQUEST_TYPE_LABELS, METHOD_LABELS, formatDate, statusTone, formatBytes, displayValue, humanize, auditSummary, recordRows, ACCOUNT_TYPE_FILTERS, STAFF_VIEWS } from '../../lib/format.js';

export function RequestDetail({ requestId, currentUser, onClose, onChanged, setMessage }) {
  const [detail, setDetail] = useState(null);
  const [reason, setReason] = useState('');
  const [suspendToo, setSuspendToo] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setDetail(await api(`/staff/account-requests/${requestId}`)); }
    catch (error) { setMessage(error.message); onClose(); }
  }, [requestId]);

  useEffect(() => {
    // Opening a pending request moves it to "Under review" so the user sees progress.
    post(`/staff/account-requests/${requestId}/start-review`).catch(() => {}).finally(load);
  }, [requestId, load]);

  async function act(path, body, successRefresh = true) {
    setBusy(true);
    try {
      setMessage((await post(path, body)).message);
      setReason('');
      if (successRefresh) await load();
      onChanged();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  if (!detail) return <LoadingCard label="Loading request…" />;
  const { request, user, record, events, documents } = detail;
  const reviewable = ['pending', 'under_review'].includes(request.status);
  const revocable = request.status === 'approved' && user.record_status === 'approved';
  const rows = recordRows(record);

  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <p className="eyebrow">VERIFICATION REQUEST</p>
          <h2>{request.reference_number}</h2>
          <p className="muted">{user.first_name} {user.last_name} · {user.email}</p>
        </div>
        <div className="button-row">
          <Pill tone={statusTone(request.status)}>{REQUEST_STATUS_LABELS[request.status]}</Pill>
          <button type="button" className="secondary" onClick={onClose}>Close</button>
        </div>
      </div>

      <div className="detail-grid">
        <div>
          <h3>Submitted record</h3>
          <div className="rows">{rows.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value || '—'}</strong></div>)}</div>
        </div>
        <div>
          <h3>Verification</h3>
          <div className="rows">
            <div><span>Method</span><strong>{METHOD_LABELS[request.verification_method]}</strong></div>
            <div><span>Message from user</span><strong>{request.user_message || '—'}</strong></div>
          </div>
          <p className="muted small">
            {request.verification_method === 'supporting_document' && (documents.length
              ? 'Compare the document with the submitted details and with registrar records. A government ID alone proves identity, not alumni status.'
              : 'No document is on file. Return the request for correction and ask for one.')}
            {request.verification_method === 'registrar_record_match' && 'Check every field against registrar records. Approve only if all of them match. Escalate doubtful cases by asking for in-person verification.'}
            {request.verification_method === 'in_person' && 'Approve only after the person visits the office with a valid ID and matches the institutional records.'}
          </p>
          {documents.length > 0 && <DocumentViewer documents={documents} canView={currentUser.role === 'super_admin' || Boolean(currentUser.permissions?.documentAccess)} setMessage={setMessage} />}

          <h3>Timeline</h3>
          <ol className="timeline-list">
            {events.map((event, index) => <li key={index}><strong>{REQUEST_STATUS_LABELS[event.to_status]}</strong><small>{formatDate(event.created_at)} · {event.actor}{event.reason ? ` · ${event.reason}` : ''}</small></li>)}
          </ol>
        </div>
      </div>

      <div className="actions">
        {(reviewable || revocable) && (
          <label>Reason {reviewable ? '(required to return or reject; shown to the user)' : '(required to revoke; shown to the user)'}
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        {reviewable && (
          <div className="button-row">
            <button type="button" disabled={busy} onClick={() => act(`/staff/account-requests/${request.id}/decision`, { decision: 'approved', reason })}>Approve</button>
            <button type="button" className="secondary" disabled={busy || !reason.trim()} onClick={() => act(`/staff/account-requests/${request.id}/decision`, { decision: 'needs_correction', reason })}>Return for correction</button>
            <button type="button" className="danger" disabled={busy || !reason.trim()} onClick={() => act(`/staff/account-requests/${request.id}/decision`, { decision: 'rejected', reason })}>Reject</button>
          </div>
        )}
        {revocable && (
          <>
            <label className="check small"><input type="checkbox" checked={suspendToo} onChange={(e) => setSuspendToo(e.target.checked)} /> Also suspend the account (serious cases, for example a fraudulent document)</label>
            <div className="button-row">
              <button type="button" className="danger" disabled={busy || !reason.trim()} onClick={() => act(`/staff/account-requests/${request.id}/revoke`, { reason, suspend: suspendToo })}>Revoke approval</button>
            </div>
          </>
        )}
        <div className="block-box">
          {user.resubmission_blocked ? (
            <>
              <p className="muted">Resubmission is blocked: {user.resubmission_block_reason}</p>
              <button type="button" className="secondary" disabled={busy} onClick={() => act(`/staff/users/${user.id}/resubmission-block`, { blocked: false })}>Lift resubmission block</button>
            </>
          ) : (
            <BlockForm disabled={busy} onBlock={(blockReason) => act(`/staff/users/${user.id}/resubmission-block`, { blocked: true, reason: blockReason })} />
          )}
        </div>
        {(user.role === 'user' || currentUser.role === 'super_admin') && user.role !== 'super_admin' && (
          <div className="block-box"><SuspendControl userId={user.id} accountStatus={user.account_status} suspensionReason={user.suspension_reason} onDone={() => { load(); onChanged(); }} setMessage={setMessage} /></div>
        )}
      </div>
      <InternalNotes requestId={request.id} notes={detail.notes} onAdded={load} setMessage={setMessage} />
      <AuditHistory path={`/staff/audit/requests/account_request/${request.id}`} currentUser={currentUser} setMessage={setMessage} />
    </section>
  );
}

export function DocumentViewer({ documents, canView, setMessage }) {
  const [viewing, setViewing] = useState(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  async function open(id) {
    // Open the tab first (browsers block pop-ups opened after an await), then point it at the signed link.
    const tab = window.open('', '_blank');
    setBusy(true);
    try {
      const data = await post(`/staff/documents/${id}/view`, { currentPassword: password });
      if (tab) { tab.opener = null; tab.location.href = data.url; } else { window.location.href = data.url; }
      setMessage(`Document opened. The link expires in ${data.expiresInSeconds} seconds. This view was logged.`);
      setViewing(null);
      setPassword('');
    } catch (error) {
      tab?.close();
      setMessage(error.message);
    } finally { setBusy(false); }
  }

  return (
    <ul className="list">
      {documents.map((doc) => (
        <li key={doc.id}>
          <div className="list-row">
            <span><strong>{doc.documentTypeLabel}</strong><small>{doc.originalFilename} · {formatBytes(doc.byteSize)} · {formatDate(doc.uploadedAt)}</small></span>
            {canView ? <button type="button" className="secondary" onClick={() => setViewing(viewing === doc.id ? null : doc.id)}>View</button> : <small>Needs Supporting documents permission</small>}
          </div>
          {viewing === doc.id && (
            <div className="form inset">
              <label>Re-enter your password to open this document<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
              <div className="button-row"><button type="button" disabled={busy || !password} onClick={() => open(doc.id)}>Open document</button></div>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Suspend or reactivate an account (Final Draft, Sections 4.1 and 5.7). The server decides who may do it. */
export function SuspendControl({ userId, accountStatus, suspensionReason, onDone, setMessage }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(path, body, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    try { setMessage((await post(path, body)).message); setOpen(false); setReason(''); onDone?.(); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  if (accountStatus === 'deactivated') return null;
  if (accountStatus === 'suspended') {
    return (
      <div className="suspend-box">
        <p className="muted"><Pill tone="bad">Suspended</Pill> {suspensionReason}</p>
        <button type="button" className="secondary" disabled={busy} onClick={() => run(`/staff/users/${userId}/reactivate`, {}, 'Reactivate this account? The person can log in again.')}>Reactivate account</button>
      </div>
    );
  }
  if (!open) return <button type="button" className="link-button" onClick={() => setOpen(true)}>Suspend this account…</button>;
  return (
    <div className="form inset">
      <label>Reason for suspending (shown to the person when they try to log in)<textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></label>
      <div className="button-row">
        <button type="button" className="danger" disabled={busy || !reason.trim()} onClick={() => run(`/staff/users/${userId}/suspend`, { reason }, 'Suspend this account? The person is logged out everywhere at once.')}>Suspend account</button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

/** Staff-only notes on an account request. Users never see them. */
export function InternalNotes({ requestId, notes = [], onAdded, setMessage }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  async function add() {
    setBusy(true);
    try { setMessage((await post(`/staff/account-requests/${requestId}/notes`, { body })).message); setBody(''); onAdded?.(); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="notes-box">
      <h3>Internal notes <small className="muted">Staff only, never shown to the user</small></h3>
      {notes.length > 0 && (
        <ol className="timeline-list">
          {notes.map((note) => <li key={note.id}><strong className="note-body">{note.body}</strong><small>{formatDate(note.created_at)} · {note.author || 'Former staff'}</small></li>)}
        </ol>
      )}
      <label className="sr-only" htmlFor={`note-${requestId}`}>New internal note</label>
      <textarea id={`note-${requestId}`} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} placeholder="Add a note for other Staff…" />
      <div className="button-row"><button type="button" className="secondary" disabled={busy || !body.trim()} onClick={add}>Add note</button></div>
    </div>
  );
}

export function BlockForm({ onBlock, disabled }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) return <button type="button" className="link-button" onClick={() => setOpen(true)}>Block this account from resubmitting…</button>;
  return (
    <div className="form">
      <label>Reason for blocking resubmission<textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="button-row">
        <button type="button" className="danger" disabled={disabled || !reason.trim()} onClick={() => onBlock(reason)}>Block resubmission</button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

export function AccountRequestsPanel({ currentUser, setMessage }) {
  const [view, setView] = useState('open');
  const [type, setType] = useState('');
  const [requests, setRequests] = useState([]);
  const [openCounts, setOpenCounts] = useState({});
  const [selected, setSelected] = useState(null);
  const load = useCallback(async () => {
    try {
      const data = await api(`/staff/account-requests?view=${view}${type ? `&type=${type}` : ''}`);
      setRequests(data.requests);
      setOpenCounts(data.openCounts || {});
    } catch (error) { setMessage(error.message); }
  }, [view, type, setMessage]);
  useEffect(() => { load(); }, [load]);

  const close = () => { setSelected(null); load(); };
  if (selected?.type === 'verification') return <RequestDetail requestId={selected.id} currentUser={currentUser} onClose={close} onChanged={load} setMessage={setMessage} />;
  if (selected) return <AccountRequestDetail requestId={selected.id} currentUser={currentUser} onClose={close} onChanged={load} setMessage={setMessage} />;

  return (
    <section className="card">
      <div className="card-heading">
        <div><h2>Account Requests</h2><p className="muted">Verification, correction, deletion, and copy-of-data requests, oldest first. Not claimed: the first decision saved wins. Your own requests never appear here.</p></div>
        <button type="button" className="secondary" onClick={load}>Refresh</button>
      </div>
      <div className="filter-bar">
        <ViewSwitcher label="Show" groups={[{ options: STAFF_VIEWS }]} value={view} onChange={setView} />
        <ViewSwitcher label="Request type" compact groups={[{ options: ACCOUNT_TYPE_FILTERS.map((item) => ({ ...item, count: item.key ? openCounts[item.key] : 0 })) }]} value={type} onChange={setType} />
      </div>
      {requests.length === 0 ? <p className="empty">No requests here.</p> : (
        <ul className="list">
          {requests.map((request) => (
            <li key={request.id}>
              <button type="button" className="list-row as-button" onClick={() => setSelected({ id: request.id, type: request.request_type })}>
                <span>
                  <strong>{request.reference_number} · {REQUEST_TYPE_LABELS[request.request_type]} · {request.account_status === 'deactivated' ? 'Deleted user' : `${request.first_name} ${request.last_name}`}</strong>
                  <small>{request.request_type === 'verification' ? METHOD_LABELS[request.verification_method] : request.correction_field_label || REQUEST_TYPE_LABELS[request.request_type]} · {formatDate(request.created_at)}{request.resubmission_blocked ? ' · resubmission blocked' : ''}</small>
                </span>
                <Pill tone={statusTone(request.status)}>{REQUEST_STATUS_LABELS[request.status]}</Pill>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function AuditEntries({ entries }) {
  if (!entries.length) return <p className="empty">No audit entries.</p>;
  return (
    <ol className="audit-list">
      {entries.map((entry) => (
        <li key={entry.id}>
          <div><strong>{humanize(entry.action)}</strong><small>{formatDate(entry.createdAt)} · {entry.actor}{entry.targetType ? ` · ${entry.targetType.replace(/_/g, ' ')}` : ''}</small></div>
          {auditSummary(entry) && <p className="muted small">{auditSummary(entry)}</p>}
        </li>
      ))}
    </ol>
  );
}

export function AuditHistory({ path, currentUser, setMessage }) {
  const [entries, setEntries] = useState(null);
  const allowed = currentUser.role === 'super_admin' || Boolean(currentUser.permissions?.auditView);
  if (!allowed) return null;
  return (
    <div className="audit-box">
      <div className="card-heading">
        <h3>Audit history</h3>
        <button type="button" className="secondary" onClick={() => (entries ? setEntries(null) : api(path).then((data) => setEntries(data.entries)).catch((error) => setMessage(error.message)))}>{entries ? 'Hide' : 'Show'}</button>
      </div>
      {entries && <AuditEntries entries={entries} />}
    </div>
  );
}

export function AccountRequestDetail({ requestId, currentUser, onClose, onChanged, setMessage }) {
  const [detail, setDetail] = useState(null);
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setDetail(await api(`/staff/account-requests/${requestId}`)); }
    catch (error) { setMessage(error.message); onClose(); }
  }, [requestId]);
  useEffect(() => { load(); }, [load]);

  async function act(path, body, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    try { setMessage((await post(path, body)).message); setReason(''); setPassword(''); await load(); onChanged(); }
    catch (error) { setMessage(error.message); await load(); }
    finally { setBusy(false); }
  }

  if (!detail) return <LoadingCard label="Loading request…" />;
  const { request, user, record, events, documents, correction, blockers } = detail;
  const open = ['pending', 'under_review'].includes(request.status);
  const deleted = user.account_status === 'deactivated';
  const base = `/staff/account-requests/${request.id}`;
  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <p className="eyebrow">{REQUEST_TYPE_LABELS[request.request_type].toUpperCase()} REQUEST</p>
          <h2>{request.reference_number}</h2>
          <p className="muted">{deleted ? 'Deleted user' : `${user.first_name} ${user.last_name} · ${user.email}`}</p>
        </div>
        <div className="button-row">
          <Pill tone={statusTone(request.status)}>{REQUEST_STATUS_LABELS[request.status] || request.status}</Pill>
          <button type="button" className="secondary" onClick={onClose}>Close</button>
        </div>
      </div>

      <div className="detail-grid">
        <div>
          {request.request_type === 'correction' && correction && (
            <>
              <h3>Requested change</h3>
              <div className="rows">
                <div><span>Field</span><strong>{correction.fieldLabel}</strong></div>
                <div><span>{open ? 'Current value' : 'Value before'}</span><strong>{displayValue(correction.field, open ? record?.[correction.field] : correction.oldValue)}</strong></div>
                <div><span>Requested value</span><strong>{displayValue(correction.field, correction.requestedValue)}</strong></div>
                <div><span>User's reason</span><strong>{correction.reason || '—'}</strong></div>
              </div>
              <h3>Supporting document</h3>
              {documents.length ? <DocumentViewer documents={documents} canView={currentUser.role === 'super_admin' || Boolean(currentUser.permissions?.documentAccess)} setMessage={setMessage} /> : <p className="empty">{correction.hasDocument ? 'The document was deleted under the retention rule.' : 'No document attached (optional for this field).'}</p>}
            </>
          )}
          {request.request_type === 'deletion' && (
            <>
              <h3>Account deletion</h3>
              <p className="muted small">Completing this erases the name, record, contact details, documents (from storage at once), correction values, and free text, and logs the person out everywhere. Reference numbers, status history, and audit entries stay, shown as "Deleted user". It cannot be undone. Decline instead if the institution must keep the records.</p>
              <div className="rows"><div><span>Message from user</span><strong>{request.user_message || '—'}</strong></div></div>
              {open && blockers.length > 0 && <div className="info-box"><p><strong>Cannot complete yet:</strong></p><ul>{blockers.map((text) => <li key={text}>{text}</li>)}</ul></div>}
            </>
          )}
          {request.request_type === 'data_copy' && (
            <>
              <h3>Copy of my data</h3>
              <p className="muted small">Preparing the copy takes a snapshot of the account, record, consents, requests with their timelines, and the document list (not the files). The user downloads it from My Requests for a limited time. Staff names and internal notes are not included.</p>
            </>
          )}
        </div>
        <div>
          <h3>Timeline</h3>
          <ol className="timeline-list">
            {events.map((event, index) => <li key={index}><strong>{REQUEST_STATUS_LABELS[event.to_status] || event.to_status}</strong><small>{formatDate(event.created_at)} · {event.actor || 'System'}{event.reason ? ` · ${event.reason}` : ''}</small></li>)}
          </ol>
          {request.staff_reason && !open && <p className="muted small">Reason given: {request.staff_reason}</p>}
        </div>
      </div>

      {open && (
        <div className="actions">
          {request.request_type === 'correction' && (
            <>
              <label>Reason (required to decline; shown to the user)<textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              <div className="button-row">
                <button type="button" disabled={busy} onClick={() => act(`${base}/correction`, { decision: 'applied', reason })}>Apply correction</button>
                <button type="button" className="danger" disabled={busy || !reason.trim()} onClick={() => act(`${base}/correction`, { decision: 'declined', reason })}>Decline</button>
              </div>
            </>
          )}
          {request.request_type === 'deletion' && (
            <>
              <label>Reason (required to decline; shown to the user)<textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              <label>Your password (required to complete a deletion)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
              <div className="button-row">
                <button type="button" className="danger" disabled={busy || !password || blockers.length > 0} onClick={() => act(`${base}/deletion`, { decision: 'completed', currentPassword: password }, `Delete this account now? Personal data and documents are erased and this cannot be undone.`)}>Complete deletion</button>
                <button type="button" className="secondary" disabled={busy || !reason.trim()} onClick={() => act(`${base}/deletion`, { decision: 'declined', reason })}>Decline</button>
              </div>
            </>
          )}
          {request.request_type === 'data_copy' && (
            <div className="button-row"><button type="button" disabled={busy || deleted} onClick={() => act(`${base}/data-copy`, {})}>Prepare copy</button></div>
          )}
        </div>
      )}
      {!deleted && <InternalNotes requestId={request.id} notes={detail.notes} onAdded={load} setMessage={setMessage} />}
      <AuditHistory path={`/staff/audit/requests/account_request/${request.id}`} currentUser={currentUser} setMessage={setMessage} />
    </section>
  );
}
