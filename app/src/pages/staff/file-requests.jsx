import React, { useCallback, useEffect, useState } from 'react';
import { Pill, LoadingCard, ViewSwitcher, PickupDateField } from '../../components/ui.jsx';
import { api, post } from '../../lib/api.js';
import { formatDate, FILE_STATUS_LABELS, FILE_EVENT_LABELS, formatDay, formatPeso, STAFF_PAYMENT_LABELS, paymentTone, statusTone, PAYMENT_DONE, pickupDateHint, FILE_VIEWS, FILE_VIEW_GROUPS } from '../../lib/format.js';
import { AuditHistory } from './account-requests.jsx';

/** Staff side: set or change the fee, and confirm or reject the receipt the requester sent. */
export function StaffPaymentPanel({ summary, busy, act }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const status = summary.paymentStatus;
  const open = ['pending', 'ongoing'].includes(summary.status);
  return (
    <div className="form inset">
      <h3>Fee and payment</h3>
      <dl className="rows">
        <div><dt>Status</dt><dd><Pill tone={paymentTone(status)}>{STAFF_PAYMENT_LABELS[status] || status}</Pill></dd></div>
        <div><dt>Amount</dt><dd>{summary.feeAmount === null ? 'Not set yet' : formatPeso(summary.feeAmount)}{summary.copies > 1 ? ` (${summary.copies} copies)` : ''}</dd></div>
        {summary.paymentReference && <div><dt>OR number</dt><dd>{summary.paymentReference}</dd></div>}
        {summary.paymentPaidOn && <div><dt>Date paid</dt><dd>{formatDay(summary.paymentPaidOn)}</dd></div>}
        {summary.estimatedReadyDate && <div><dt>Estimated ready</dt><dd>{formatDay(summary.estimatedReadyDate)}</dd></div>}
      </dl>
      {open && status === 'proof_submitted' && (
        <>
          <p className="muted small">Check the OR number and amount against the cashier's or payment portal's records before confirming.</p>
          <div className="button-row"><button type="button" disabled={busy} onClick={() => act('payment/confirm')}>Confirm payment</button></div>
          <label>Or return it with a reason (shown to the requester)<input value={rejectReason} maxLength={500} onChange={(e) => setRejectReason(e.target.value)} placeholder="For example, no payment found for this OR number" /></label>
          <div className="button-row"><button type="button" className="secondary" disabled={busy || !rejectReason.trim()} onClick={() => act('payment/reject', { reason: rejectReason })}>Return receipt</button></div>
        </>
      )}
      {open && ['awaiting_assessment', 'awaiting_payment'].includes(status) && (
        <>
          <div className="form-row">
            <label>{status === 'awaiting_assessment' ? 'Set the fee (PHP, total)' : 'Change the fee (PHP, total)'}<input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /><small>Enter 0 if there is no fee.</small></label>
            <label>{status === 'awaiting_payment' ? 'Reason (required, shown to the requester)' : 'Note (optional, shown to the requester)'}<input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
          </div>
          <div className="button-row"><button type="button" disabled={busy || amount === '' || (status === 'awaiting_payment' && !reason.trim())} onClick={() => act('fee', { amount: Number(amount), reason })}>Save fee</button></div>
        </>
      )}
      {open && !PAYMENT_DONE.includes(status) && <p className="muted small">The request can be marked Ready for Pickup only after the payment is confirmed.</p>}
    </div>
  );
}

export function FileRequestDetail({ requestId, currentUser, meta, onClose, onChanged, setMessage }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pickupDate, setPickupDate] = useState('');
  const [newDate, setNewDate] = useState('');
  const [dateReason, setDateReason] = useState('');
  const [discardReason, setDiscardReason] = useState('');
  const [showDiscard, setShowDiscard] = useState(false);
  const [assignees, setAssignees] = useState([]);
  const [assignee, setAssignee] = useState('');
  const isSuperAdmin = currentUser.role === 'super_admin';

  const load = useCallback(async () => {
    try { setData(await api(`/staff/file-requests/${requestId}`)); }
    catch (error) { setMessage(error.message); onClose(); }
  }, [requestId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (isSuperAdmin) api('/staff/file-requests-assignees').then((result) => setAssignees(result.assignees)).catch(() => {}); }, [isSuperAdmin]);

  async function act(path, body) {
    setBusy(true);
    try {
      setMessage((await post(`/staff/file-requests/${requestId}/${path}`, body)).message);
      setShowDiscard(false); setDiscardReason(''); setDateReason('');
      await load();
      onChanged();
    } catch (error) { setMessage(error.message); await load(); }
    finally { setBusy(false); }
  }

  if (!data) return <LoadingCard label="Loading request…" />;
  const { summary, details } = data;
  const status = summary.status;
  const canDiscard = status === 'pending' || (status === 'ongoing' && (summary.claimedByMe || isSuperAdmin));

  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <p className="eyebrow">FILE REQUEST</p>
          <h2>{summary.referenceNumber} · {summary.requestTypeLabel}</h2>
          <p className="muted">Requested {formatDate(summary.createdAt)}{summary.claimedByName ? ` · Claimed by ${summary.claimedByMe ? 'you' : summary.claimedByName}` : ''}{summary.archived ? ' · archived' : ''}</p>
          {summary.pickupClosure && <p className="message message-bad">The office is closed on the Pickup Date ({summary.pickupClosure}). The user has been told they can come on the next office day; change the date below if needed.</p>}
        </div>
        <div className="button-row">
          <Pill tone={statusTone(status)}>{FILE_STATUS_LABELS[status]}</Pill>
          <button type="button" className="secondary" onClick={onClose}>Back to list</button>
        </div>
      </div>

      {!details ? (
        <div className="inset">
          {status === 'pending' && <p className="muted">Claim this request to see the requester's details and start processing it. Claimed requests are handled by one Staff member only.</p>}
          {status === 'ongoing' && <p className="muted">{summary.claimedByName} is handling this request. Only they, or a Super Admin, can act on it.</p>}
          {status === 'pending' && <div className="button-row"><button type="button" disabled={busy} onClick={() => act('claim')}>Claim</button></div>}
        </div>
      ) : (
        <div className="detail-grid">
          <div>
            <h3>Requester</h3>
            <div className="rows">
              <div><span>Name</span><strong>{details.requester.name || '—'}</strong></div>
              <div><span>Email</span><strong>{details.requester.email}</strong></div>
              <div><span>Student / alumni ID</span><strong>{details.requester.studentAlumniId || '—'}</strong></div>
              <div><span>Program</span><strong>{details.requester.collegeDepartmentProgram || '—'}</strong></div>
              <div><span>Graduation year</span><strong>{details.requester.graduationYear || '—'}</strong></div>
            </div>
            <h3>Request</h3>
            <div className="rows">
              <div><span>Copies</span><strong>{details.copies}</strong></div>
              <div><span>Purpose</span><strong>{details.purpose || '—'}</strong></div>
              {details.description && <div><span>Document needed</span><strong>{details.description}</strong></div>}
              {summary.pickupDate && <div><span>Pickup Date</span><strong>{formatDay(summary.pickupDate)}</strong></div>}
              {details.staffReason && <div><span>Reason</span><strong>{details.staffReason}</strong></div>}
            </div>
          </div>
          <div>
            <h3>Timeline</h3>
            <ol className="timeline-list">
              {details.timeline.map((event, index) => (
                <li key={index}>
                  <strong>{FILE_EVENT_LABELS[event.action] || event.action}{event.pickupDate ? ` · ${formatDay(event.pickupDate)}` : ''}</strong>
                  <small>{formatDate(event.createdAt)} · {event.actor}{event.reason ? ` · ${event.reason}` : ''}</small>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}

      <div className="actions">
        {(summary.paymentStatus !== 'not_required' || summary.feeAmount !== null) && <StaffPaymentPanel summary={summary} busy={busy} act={act} />}
        {status === 'ongoing' && summary.claimedByMe && (
          <div className="form inset">
            <h3>Mark Ready for Pickup</h3>
            <PickupDateField meta={meta} value={pickupDate} onChange={setPickupDate} />
            <div className="button-row">
              <button type="button" disabled={busy || !pickupDate || Boolean(pickupDateHint(pickupDate, meta)) || !PAYMENT_DONE.includes(summary.paymentStatus)} onClick={() => act('ready', { pickupDate })}>Mark Ready for Pickup</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => act('unclaim')}>Unclaim</button>
            </div>
          </div>
        )}
        {status === 'ongoing' && !summary.claimedByMe && isSuperAdmin && (
          <div className="form inset">
            <h3>Super Admin</h3>
            <label>Reassign to
              <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">Choose a Staff member</option>
                {assignees.map((person) => <option key={person.id} value={person.id}>{person.name}{person.role === 'super_admin' ? ' (Super Admin)' : ''}</option>)}
              </select>
            </label>
            <div className="button-row">
              <button type="button" disabled={busy || !assignee} onClick={() => act('reassign', { staffUserId: assignee })}>Reassign</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => act('unclaim')}>Unclaim (back to Pending)</button>
            </div>
          </div>
        )}
        {status === 'ready_for_pickup' && (
          <div className="form inset">
            <h3>Pickup</h3>
            <div className="button-row"><button type="button" disabled={busy} onClick={() => act('release')}>Mark Released (user collected the file)</button></div>
            <PickupDateField meta={meta} value={newDate} onChange={setNewDate} label="Change Pickup Date" />
            <label>Note for the timeline (optional)<input value={dateReason} onChange={(e) => setDateReason(e.target.value)} /></label>
            <div className="button-row"><button type="button" className="secondary" disabled={busy || !newDate || Boolean(pickupDateHint(newDate, meta))} onClick={() => act('pickup-date', { pickupDate: newDate, reason: dateReason })}>Change date</button></div>
          </div>
        )}
        {status === 'not_collected' && (
          <div className="form inset">
            <p className="muted">The user did not collect the file within the pickup window. If they come in and the office still has it, mark it Released.</p>
            <div className="button-row"><button type="button" disabled={busy} onClick={() => act('release')}>Mark Released</button></div>
          </div>
        )}
        {canDiscard && (showDiscard ? (
          <div className="form inset">
            <label>Reason for discarding (shown to the user)<textarea value={discardReason} onChange={(e) => setDiscardReason(e.target.value)} /></label>
            <div className="button-row">
              <button type="button" className="danger" disabled={busy || !discardReason.trim()} onClick={() => act('discard', { reason: discardReason })}>Discard request</button>
              <button type="button" className="secondary" onClick={() => setShowDiscard(false)}>Cancel</button>
            </div>
          </div>
        ) : <button type="button" className="link-button" onClick={() => setShowDiscard(true)}>Discard this request…</button>)}
      </div>
      <AuditHistory path={`/staff/audit/requests/file_request/${requestId}`} currentUser={currentUser} setMessage={setMessage} />
    </section>
  );
}

export function FileMaintenanceTool({ setMessage, onRan }) {
  const [open, setOpen] = useState(false);
  const [windowDays, setWindowDays] = useState('');
  const [archiveDays, setArchiveDays] = useState('');
  async function run() {
    try {
      setMessage((await post('/admin/jobs/file-requests', { pickupWindowDays: windowDays, archiveAfterDays: archiveDays })).message);
      onRan();
    } catch (error) { setMessage(error.message); }
  }
  if (!open) return <button type="button" className="link-button" onClick={() => setOpen(true)}>Run the daily job now…</button>;
  return (
    <div className="form inset">
      <h3>Daily job (Super Admin)</h3>
      <p className="muted small">Marks requests Not Collected after the pickup window and archives closed requests. It also runs automatically. Leave the fields empty to use the settings; shorter windows are for testing only and are refused in production.</p>
      <div className="form-row">
        <label>Pickup window (days)<input type="number" min={0} value={windowDays} onChange={(e) => setWindowDays(e.target.value)} placeholder="Setting (30)" /></label>
        <label>Archive after (days)<input type="number" min={0} value={archiveDays} onChange={(e) => setArchiveDays(e.target.value)} placeholder="Setting (3)" /></label>
      </div>
      <div className="button-row"><button type="button" onClick={run}>Run now</button><button type="button" className="secondary" onClick={() => setOpen(false)}>Close</button></div>
    </div>
  );
}

export function FileRequestsPanel({ currentUser, setMessage }) {
  const [view, setView] = useState('pending');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [data, setData] = useState({ requests: [], counts: {} });
  const [selected, setSelected] = useState(null);
  const [meta, setMeta] = useState(null);
  const load = useCallback(async () => {
    try { setData(await api(`/staff/file-requests?view=${view}${includeArchived ? '&includeArchived=1' : ''}`)); }
    catch (error) { setMessage(error.message); }
  }, [view, includeArchived, setMessage]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api('/file-requests/meta').then(setMeta).catch(() => {}); }, []);

  if (selected) return <FileRequestDetail requestId={selected} currentUser={currentUser} meta={meta} onClose={() => { setSelected(null); load(); }} onChanged={load} setMessage={setMessage} />;

  return (
    <section className="card">
      <div className="card-heading">
        <div><h2>File Requests</h2><p className="muted">Oldest first. Claim a request to see its details; your own requests never appear here.</p></div>
        <button type="button" className="secondary" onClick={load}>Refresh</button>
      </div>
      <ViewSwitcher label="Show" value={view} onChange={setView}
        groups={FILE_VIEW_GROUPS.map((group) => ({ title: group.title, options: group.keys.map((key) => { const item = FILE_VIEWS.find((view) => view.key === key); return { ...item, count: item.countKey ? data.paymentCounts?.[item.countKey] : data.counts[item.key] }; }) }))} />
      {data.flagged > 0 && <p className="message message-bad">{data.flagged} Ready for Pickup request{data.flagged === 1 ? ' has its' : 's have their'} Pickup Date on a published closure day. Open {data.flagged === 1 ? 'it' : 'them'} from Ready for Pickup to change the date.</p>}
      {view !== 'closed' && <label className="check small"><input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} /> Include archived</label>}
      {data.requests.length === 0 ? <p className="empty">No requests here.</p> : (
        <ul className="list">
          {data.requests.map((request) => (
            <li key={request.id}>
              <button type="button" className="list-row as-button" onClick={() => setSelected(request.id)}>
                <span>
                  <strong>{request.referenceNumber} · {request.requestTypeLabel}</strong>
                  <small>
                    Requested {formatDate(request.createdAt)}
                    {request.claimedByName ? ` · Claimed by ${request.claimedByMe ? 'you' : request.claimedByName}` : ''}
                    {request.pickupDate && ['ready_for_pickup', 'not_collected'].includes(request.status) ? ` · Pickup ${formatDay(request.pickupDate)}` : ''}
                    {request.archived ? ' · archived' : ''}
                  </small>
                </span>
                <span className="button-row">
                  {request.pickupClosure && <Pill tone="bad">Closed on Pickup Date</Pill>}
                  {['pending', 'ongoing'].includes(request.status) && !PAYMENT_DONE.includes(request.paymentStatus) && <Pill tone={paymentTone(request.paymentStatus)}>{STAFF_PAYMENT_LABELS[request.paymentStatus]}</Pill>}
                  <Pill tone={statusTone(request.status)}>{FILE_STATUS_LABELS[request.status]}</Pill>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {currentUser.role === 'super_admin' && <div className="actions"><FileMaintenanceTool setMessage={setMessage} onRan={load} /></div>}
    </section>
  );
}
