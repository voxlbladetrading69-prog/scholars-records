import React, { useState } from 'react';
import { Pill } from '../../components/ui.jsx';
import { post, downloadDataCopy } from '../../lib/api.js';
import { REQUEST_STATUS_LABELS, REQUEST_TYPE_LABELS, METHOD_LABELS, formatDate, USER_FILE_STATUS_LABELS, USER_FILE_EVENT_LABELS, formatDay, officeHoursText, closureTimeText, formatPeso, PAYMENT_LABELS, statusTone, closureDates, displayValue } from '../../lib/format.js';

/** The requester's side of the fee: what to pay, where, and the official receipt form. The site never takes payments. */
export function PaymentBox({ request, meta, onChanged, setMessage }) {
  const [form, setForm] = useState({ reference: '', paidOn: '' });
  const [busy, setBusy] = useState(false);
  const status = request.paymentStatus;
  const open = ['pending', 'ongoing'].includes(request.status);
  if (!open && !['confirmed', 'proof_submitted'].includes(status)) return null;
  if (status === 'not_required' && !request.estimatedReadyDate) return null;

  async function send(event) {
    event.preventDefault();
    setBusy(true);
    try { setMessage((await post(`/file-requests/${request.id}/payment`, form)).message); setForm({ reference: '', paidOn: '' }); await onChanged(); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  const estimate = open && request.estimatedReadyDate && <p className="small"><strong>Estimated ready by {formatDay(request.estimatedReadyDate)}.</strong> You will see the Pickup Date here once your file is ready.</p>;
  return (
    <div className={`payment-box payment-${status}`}>
      {status === 'awaiting_assessment' && <p className="small"><strong>Fee:</strong> the office will set the amount for this request. It will appear here, with how to pay.</p>}
      {status === 'awaiting_payment' && (
        <>
          <p className="payment-amount"><span>Amount to pay</span><strong>{formatPeso(request.feeAmount)}</strong></p>
          {request.paymentNote && <p className="message small">Note from the office: {request.paymentNote}</p>}
          {meta?.paymentInstructions && <p className="small">{meta.paymentInstructions}</p>}
          {meta?.paymentUrl && <p><a className="external-link" href={meta.paymentUrl} target="_blank" rel="noopener noreferrer">Open the University payment page (new tab)</a></p>}
          <form className="form" onSubmit={send}>
            <div className="form-row">
              <label>Official receipt (OR) number<input required maxLength={60} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></label>
              <label>Date paid<input type="date" required max={meta?.today} value={form.paidOn} onChange={(e) => setForm({ ...form, paidOn: e.target.value })} /></label>
            </div>
            <div className="button-row"><button disabled={busy}>{busy ? 'Sending…' : 'Send receipt details'}</button></div>
          </form>
          <p className="muted small">Processing starts after the office confirms your payment ({meta?.processingDays || 10} working days, regular processing).</p>
        </>
      )}
      {status === 'proof_submitted' && <p className="small"><strong>Receipt sent</strong> (OR {request.paymentReference}, paid {formatDay(request.paymentPaidOn)}, {formatPeso(request.feeAmount)}). The office is checking it.</p>}
      {status === 'confirmed' && <p className="small"><strong>Payment confirmed:</strong> {formatPeso(request.feeAmount)}, OR {request.paymentReference}.</p>}
      {status === 'waived' && open && <p className="small"><strong>No fee</strong> for this request.</p>}
      {estimate}
    </div>
  );
}

export function MyRequests({ requests, fileRequests = [], archivedCount = 0, includeArchived = false, onToggleArchived, onCancelFile, setMessage, meta, onChanged }) {
  const [open, setOpen] = useState(null);
  return (
    <section className="card">
      <div className="card-heading">
        <h2>My Requests</h2>
        {onToggleArchived && (archivedCount > 0 || includeArchived) && (
          <label className="check small"><input type="checkbox" checked={includeArchived} onChange={(e) => onToggleArchived(e.target.checked)} /> Include archived{!includeArchived && archivedCount ? ` (${archivedCount})` : ''}</label>
        )}
      </div>
      {fileRequests.length > 0 && (
        <>
          <h3>File requests</h3>
          <ul className="list">
            {fileRequests.map((request) => (
              <li key={request.id} className="request-item">
                <button type="button" className="list-row as-button" onClick={() => setOpen(open === request.id ? null : request.id)}>
                  <span>
                    <strong>{request.referenceNumber} · {request.requestTypeLabel}{request.copies > 1 ? ` × ${request.copies}` : ''}</strong>
                    <small>Requested {formatDate(request.createdAt)}{request.pickupDate && ['ready_for_pickup', 'not_collected'].includes(request.status) ? ` · Pickup from ${formatDay(request.pickupDate)}` : ''}{['pending', 'ongoing'].includes(request.status) && !['not_required', 'waived'].includes(request.paymentStatus) ? ` · ${PAYMENT_LABELS[request.paymentStatus]}` : ''}{request.archived ? ' · archived' : ''}</small>
                  </span>
                  <Pill tone={statusTone(request.status)}>{USER_FILE_STATUS_LABELS[request.status]}</Pill>
                </button>
                <PaymentBox request={request} meta={meta} onChanged={onChanged} setMessage={setMessage} />
                {open === request.id && (
                  <div className="timeline">
                    {request.description && <p className="muted small">Document needed: {request.description}</p>}
                    {request.purpose && <p className="muted small">Purpose: {request.purpose}</p>}
                    {request.staffReason && <p className="message">Staff reason: {request.staffReason}</p>}
                    <ol>
                      {request.timeline.map((event, index) => (
                        <li key={index}>
                          <strong>{USER_FILE_EVENT_LABELS[event.action] || event.action}{event.pickupDate ? ` · ${formatDay(event.pickupDate)}` : ''}</strong>
                          <small>{formatDate(event.createdAt)}{event.reason ? ` · ${event.reason}` : ''}</small>
                        </li>
                      ))}
                    </ol>
                    {request.status === 'pending' && onCancelFile && (
                      <div className="button-row"><button type="button" className="secondary" onClick={() => onCancelFile(request)}>Cancel this request</button></div>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {requests.length > 0 && <h3>Account requests</h3>}
        </>
      )}
      {requests.length === 0 && fileRequests.length === 0 ? <p className="empty">You have not made any requests yet.</p> : requests.length === 0 ? null : (
        <ul className="list">
          {requests.map((request) => (
            <li key={request.id} className="request-item">
              <button type="button" className="list-row as-button" onClick={() => setOpen(open === request.id ? null : request.id)}>
                <span>
                  <strong>{request.referenceNumber} · {REQUEST_TYPE_LABELS[request.requestType] || request.requestType}</strong>
                  <small>{request.requestType === 'verification' ? `${METHOD_LABELS[request.verificationMethod] || ''} · ` : request.correction ? `${request.correction.fieldLabel} · ` : ''}Requested {formatDate(request.createdAt)}</small>
                </span>
                <Pill tone={statusTone(request.status)}>{REQUEST_STATUS_LABELS[request.status] || request.status}</Pill>
              </button>
              {open === request.id && (
                <div className="timeline">
                  {request.correction && (
                    <p className="muted small">Change {request.correction.fieldLabel.toLowerCase()}{request.correction.oldValue !== null ? ` from "${displayValue(request.correction.field, request.correction.oldValue)}"` : ''} to "{displayValue(request.correction.field, request.correction.requestedValue)}". Reason: {request.correction.reason}</p>
                  )}
                  {request.requestType === 'data_copy' && request.status === 'completed' && (request.dataExport?.available
                    ? <div className="button-row"><button type="button" onClick={() => downloadDataCopy(request, setMessage)}>Download my data (JSON)</button><small className="muted">Available until {formatDate(request.dataExport.expiresAt)}</small></div>
                    : <p className="muted small">This copy has expired. You can request a new one in Account settings.</p>)}
                  {request.requestType === 'deletion' && request.status === 'pending' && <p className="muted small">Staff will erase your personal data when they complete this request.</p>}
                  {request.staffReason && <p className="message">Staff reason: {request.staffReason}</p>}
                  <ol>
                    {request.timeline.map((event, index) => (
                      <li key={index}>
                        <strong>{REQUEST_STATUS_LABELS[event.toStatus] || event.toStatus}</strong>
                        <small>{formatDate(event.createdAt)}{event.reason ? ` · ${event.reason}` : ''}</small>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PickupReminders({ fileRequests, meta, closures = [] }) {
  const ready = fileRequests.filter((request) => request.status === 'ready_for_pickup');
  const upcoming = closures.slice(0, 3);
  const missed = fileRequests.filter((request) => request.status === 'not_collected' && !request.archived);
  if (!ready.length && !missed.length) return null;
  return (
    <section className="pickup-reminders">
      {ready.map((request) => (
        <div key={request.id} className="record-prompt record-prompt-action">
          <div>
            <h2>{request.requestTypeLabel} ready for pickup</h2>
            <p>Your file ({request.referenceNumber}) is ready for pickup since {formatDay(request.pickupDate)}. Bring a valid ID to the Registrar / Alumni Office{meta ? `, open ${officeHoursText(meta.officeHours)}` : ''}.</p>
            {request.pickupClosure && (
              <p className="prompt-reason"><strong>The office is closed on your Pickup Date</strong> ({request.pickupClosure}). You can pick up your file on the next office day{request.nextOfficeDay ? `, ${formatDay(request.nextOfficeDay)}` : ''}.</p>
            )}
            {upcoming.length > 0 && <p className="small">Upcoming closures: {upcoming.map((closure) => `${closure.title} (${closureDates(closure)}, ${closureTimeText(closure).toLowerCase()})`).join('; ')}.</p>}
          </div>
        </div>
      ))}
      {missed.map((request) => (
        <div key={request.id} className="record-prompt record-prompt-feedback">
          <div>
            <h2>{request.requestTypeLabel} not collected</h2>
            <p>Your file ({request.referenceNumber}) was not picked up within the pickup window. You can make a new request, or ask the office whether they still have it.</p>
          </div>
        </div>
      ))}
    </section>
  );
}

export function FileRequestForm({ meta, fileRequests, onCreated, setMessage }) {
  const [form, setForm] = useState({ requestType: '', copies: '1', purpose: '', description: '' });
  const [busy, setBusy] = useState(false);
  const update = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const openTypes = new Set(fileRequests.filter((request) => ['pending', 'ongoing', 'ready_for_pickup'].includes(request.status)).map((request) => request.requestType));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const data = await post('/file-requests', { ...form, copies: Number(form.copies) });
      setMessage(data.message);
      setForm({ requestType: '', copies: '1', purpose: '', description: '' });
      await onCreated();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  if (!meta) return null;
  const perCopy = form.requestType ? meta.fees?.[form.requestType] ?? null : undefined;
  const copies = Math.max(1, Number(form.copies) || 1);
  return (
    <section className="card" id="file-request-form">
      <div className="card-heading">
        <div>
          <h2>Request a file</h2>
          <p className="muted">Regular processing takes about {meta.processingDays} working days after your payment is confirmed. Files are picked up at the Registrar / Alumni Office.</p>
        </div>
      </div>
      <dl className="rows office-info">
        <div><dt>Office hours</dt><dd>{officeHoursText(meta.officeHours)}</dd></div>
        <div><dt>Processing</dt><dd>Regular, about {meta.processingDays} working days</dd></div>
      </dl>
      <form className="form" onSubmit={submit}>
        <div className="form-row">
          <label>Document *
            <select required value={form.requestType} onChange={update('requestType')}>
              <option value="">Choose one</option>
              {Object.entries(meta.types).map(([value, label]) => <option key={value} value={value} disabled={openTypes.has(value)}>{label}{openTypes.has(value) ? ' (already requested)' : ''}</option>)}
            </select>
          </label>
          <label>Number of copies *
            <input type="number" min={1} max={meta.maxCopies} required value={form.copies} onChange={update('copies')} />
          </label>
        </div>
        {form.requestType === 'other' && (
          <label>Which document do you need? *<textarea required value={form.description} onChange={update('description')} /><small>The office may not be able to provide every document. If not, Staff will tell you why.</small></label>
        )}
        <label>Purpose (optional)<input value={form.purpose} onChange={update('purpose')} placeholder="For example, employment or further studies" /></label>
        {form.requestType && (
          <div className="fee-preview" role="status">
            {perCopy === null
              ? <p><strong>Fee:</strong> the office will tell you the amount after you submit. You pay once it is set.</p>
              : perCopy === 0
                ? <p><strong>No fee</strong> for this document.</p>
                : <p><strong>Fee: {formatPeso(perCopy * copies)}</strong>{copies > 1 ? ` (${formatPeso(perCopy)} × ${copies} copies)` : ''}. You pay the University after you submit, then enter your official receipt number here.</p>}
            <p className="muted small">If paid and confirmed today, your file would be ready around {formatDay(meta.estimatedReadyIfToday)}.</p>
          </div>
        )}
        <div className="button-row"><button disabled={busy || !form.requestType}>{busy ? 'Submitting…' : 'Submit request'}</button>{!form.requestType && <span className="button-hint">Choose a document first.</span>}</div>
      </form>
    </section>
  );
}
