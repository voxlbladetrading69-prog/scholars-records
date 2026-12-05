import React, { useEffect, useRef, useState } from 'react';
import { BadgeCheck, ChevronDown, Download, FilePlus2, FileQuestion, FileText, GraduationCap, Inbox, PenLine, Send, Trash2, X } from 'lucide-react';
import { Pill } from '../../components/ui.jsx';
import { post, downloadDataCopy } from '../../lib/api.js';
import { REQUEST_STATUS_LABELS, REQUEST_TYPE_LABELS, METHOD_LABELS, formatDate, USER_FILE_STATUS_LABELS, USER_FILE_EVENT_LABELS, formatDay, officeHoursText, closureTimeText, formatPeso, statusTone, closureDates, displayValue } from '../../lib/format.js';
import '../../requests.css';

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

const FILE_ICONS = { transcript: FileText, certificate_of_graduation: GraduationCap, other: FileQuestion };
const ACCOUNT_ICONS = { verification: BadgeCheck, correction: PenLine, deletion: Trash2, data_copy: Download };
const OPEN_FILE = ['pending', 'ongoing'];

/** One line that says when to expect the document. The payment step has its own box under the row. */
function fileNextStep(request) {
  if (['ready_for_pickup', 'not_collected'].includes(request.status) && request.pickupDate) return `Pickup from ${formatDay(request.pickupDate)}`;
  if (OPEN_FILE.includes(request.status) && request.estimatedReadyDate) return `Estimated ready ${formatDay(request.estimatedReadyDate)}`;
  return '';
}

function Timeline({ events }) {
  if (!events?.length) return null;
  return (
    <ol className="req-timeline" aria-label="History">
      {events.map((event, index) => (
        <li key={index} className={index === events.length - 1 ? 'is-current' : ''}>
          <span className="req-timeline-dot" aria-hidden="true" />
          <div>
            <strong>{event.label}</strong>
            <time dateTime={event.createdAt}>{formatDate(event.createdAt)}</time>
            {event.note && <p>{event.note}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function RequestRow({ id, icon: Icon, title, reference, next, status, tone, expanded, onToggle, archived, children, extra }) {
  const panelId = `request-detail-${id}`;
  return (
    <li className={`req${expanded ? ' is-open' : ''}`}>
      <button type="button" className="req-head" aria-expanded={expanded} aria-controls={panelId} onClick={onToggle}>
        <span className="request-rows-icon"><Icon aria-hidden="true" /></span>
        <span className="request-rows-text">
          <strong>{title}</strong>
          <span className="req-ref">{reference}{archived && <span className="req-archived">Archived</span>}</span>
          {next && <span className="req-next">{next}</span>}
        </span>
        <Pill tone={tone}>{status}</Pill>
        <ChevronDown className="req-chevron" aria-hidden="true" />
      </button>
      {extra}
      {expanded && <div className="req-detail" id={panelId}>{children}</div>}
    </li>
  );
}

/** Asks inside the row before cancelling, so the buttons can say what they do. */
function CancelFileRequest({ request, onCancel }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const keepRef = useRef(null);
  const askRef = useRef(null);
  const asked = useRef(false);
  // Focus the safe choice when the question opens, and return to the button when it closes.
  useEffect(() => { if (asking) { asked.current = true; keepRef.current?.focus(); } else if (asked.current) askRef.current?.focus(); }, [asking]);
  const paid = ['proof_submitted', 'confirmed'].includes(request.paymentStatus);
  if (!asking) return <div className="button-row"><button ref={askRef} type="button" className="secondary" onClick={() => setAsking(true)}><X aria-hidden="true" /> Cancel this request</button></div>;
  return (
    <div className="req-confirm" role="group" aria-labelledby={`cancel-${request.id}`}>
      <p id={`cancel-${request.id}`}><strong>Cancel {request.referenceNumber}?</strong> This can’t be undone. You can make a new request later.{paid && ' You already sent a payment: ask the Registrar / Alumni Office about a refund.'}</p>
      <div className="button-row">
        <button type="button" className="danger" disabled={busy} onClick={async () => { setBusy(true); await onCancel(request); setBusy(false); setAsking(false); }}>{busy ? 'Cancelling…' : 'Cancel request'}</button>
        <button ref={keepRef} type="button" className="secondary" disabled={busy} onClick={() => setAsking(false)}>Keep request</button>
      </div>
    </div>
  );
}

function Facts({ items }) {
  const shown = items.filter(([, value]) => value);
  if (!shown.length) return null;
  return <dl className="req-facts">{shown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function MyRequests({ requests, fileRequests = [], archivedCount = 0, includeArchived = false, onToggleArchived, onCancelFile, onNewRequest, setMessage, meta, onChanged }) {
  const [open, setOpen] = useState(null);
  const toggle = (key) => setOpen(open === key ? null : key);
  const archiveToggle = onToggleArchived && (archivedCount > 0 || includeArchived) && (
    <label className="check small"><input type="checkbox" checked={includeArchived} onChange={(e) => onToggleArchived(e.target.checked)} /> Show archived{!includeArchived && archivedCount ? ` (${archivedCount})` : ''}</label>
  );

  if (requests.length === 0 && fileRequests.length === 0) {
    return (
      <section className="dash-panel req-panel" aria-labelledby="my-requests-title">
        <div className="dash-panel-head"><h2 id="my-requests-title">Your requests</h2>{archiveToggle}</div>
        <div className="dash-empty">
          <Inbox aria-hidden="true" />
          <p><strong>No requests yet.</strong> When you request a document or ask for a change to your record, it shows here with its status and history.</p>
        </div>
        {onNewRequest && <div className="button-row dash-actions"><button type="button" onClick={onNewRequest}><FilePlus2 aria-hidden="true" /> Request a document</button></div>}
      </section>
    );
  }

  return (
    <>
      <section className="dash-panel req-panel" aria-labelledby="document-requests-title">
        <div className="dash-panel-head">
          <h2 id="document-requests-title">Document requests</h2>
          {archiveToggle}
        </div>
        {fileRequests.length === 0 ? (
          <div className="dash-empty">
            <FileText aria-hidden="true" />
            <p><strong>No document requests{includeArchived ? '' : ' open'}.</strong> Request a transcript, a certificate of graduation or another document below.</p>
          </div>
        ) : (
          <ul className="req-list">
            {fileRequests.map((request) => {
              const key = `file-${request.id}`;
              const events = request.timeline.map((event) => ({
                label: USER_FILE_EVENT_LABELS[event.action] || event.action,
                createdAt: event.createdAt,
                note: [event.pickupDate && `Pickup Date: ${formatDay(event.pickupDate)}.`, event.reason].filter(Boolean).join(' ')
              }));
              return (
                <RequestRow key={key} id={key} icon={FILE_ICONS[request.requestType] || FileText}
                  title={`${request.requestTypeLabel}${request.copies > 1 ? `, ${request.copies} copies` : ''}`}
                  reference={request.referenceNumber} next={fileNextStep(request)} archived={request.archived}
                  status={USER_FILE_STATUS_LABELS[request.status]} tone={statusTone(request.status)}
                  expanded={open === key} onToggle={() => toggle(key)}
                  extra={<PaymentBox request={request} meta={meta} onChanged={onChanged} setMessage={setMessage} />}>
                  <Facts items={[['Requested', formatDate(request.createdAt)], ['Copies', String(request.copies)], ['Document needed', request.description], ['Purpose', request.purpose]]} />
                  {request.staffReason && <p className="message">Note from the office: {request.staffReason}</p>}
                  <Timeline events={events} />
                  {request.status === 'pending' && onCancelFile && <CancelFileRequest request={request} onCancel={onCancelFile} />}
                </RequestRow>
              );
            })}
          </ul>
        )}
        {onNewRequest && fileRequests.length > 0 && <div className="button-row dash-actions"><button type="button" className="secondary" onClick={onNewRequest}><FilePlus2 aria-hidden="true" /> Request another document</button></div>}
      </section>

      {requests.length > 0 && (
        <section className="dash-panel req-panel" aria-labelledby="account-requests-title">
          <div className="dash-panel-head"><h2 id="account-requests-title">Account requests</h2></div>
          <ul className="req-list">
            {requests.map((request) => {
              const key = `account-${request.id}`;
              const detail = request.requestType === 'verification' ? METHOD_LABELS[request.verificationMethod] : request.correction ? request.correction.fieldLabel : '';
              const events = request.timeline.map((event) => ({ label: REQUEST_STATUS_LABELS[event.toStatus] || event.toStatus, createdAt: event.createdAt, note: event.reason }));
              return (
                <RequestRow key={key} id={key} icon={ACCOUNT_ICONS[request.requestType] || FileText}
                  title={REQUEST_TYPE_LABELS[request.requestType] || request.requestType}
                  reference={request.referenceNumber} next={detail}
                  status={REQUEST_STATUS_LABELS[request.status] || request.status} tone={statusTone(request.status)}
                  expanded={open === key} onToggle={() => toggle(key)}>
                  <Facts items={[['Requested', formatDate(request.createdAt)]]} />
                  {request.correction && (
                    <p className="req-text">Change {request.correction.fieldLabel.toLowerCase()}{request.correction.oldValue !== null ? ` from “${displayValue(request.correction.field, request.correction.oldValue)}”` : ''} to “{displayValue(request.correction.field, request.correction.requestedValue)}”. Reason: {request.correction.reason}</p>
                  )}
                  {request.requestType === 'data_copy' && request.status === 'completed' && (request.dataExport?.available
                    ? <div className="button-row"><button type="button" onClick={() => downloadDataCopy(request, setMessage)}><Download aria-hidden="true" /> Download my data (JSON)</button><small className="muted">Available until {formatDate(request.dataExport.expiresAt)}</small></div>
                    : <p className="req-text">This copy has expired. You can ask for a new one on the Account page.</p>)}
                  {request.requestType === 'deletion' && request.status === 'pending' && <p className="req-text">Staff will erase your personal data when they complete this request.</p>}
                  {request.staffReason && <p className="message">Note from the office: {request.staffReason}</p>}
                  <Timeline events={events} />
                </RequestRow>
              );
            })}
          </ul>
        </section>
      )}
    </>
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

function feePerCopyText(fee) {
  if (fee === null || fee === undefined) return 'Fee set by the office';
  if (fee === 0) return 'No fee';
  return `${formatPeso(fee)} per copy`;
}

export function FileRequestForm({ meta, fileRequests, onCreated, setMessage }) {
  const [form, setForm] = useState({ requestType: '', copies: '1', purpose: '', description: '' });
  const [busy, setBusy] = useState(false);
  const update = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const openTypes = new Set(fileRequests.filter((request) => ['pending', 'ongoing', 'ready_for_pickup'].includes(request.status)).map((request) => request.requestType));

  // "Request a document" elsewhere lands here: scroll to the form once it has loaded (the router owns the URL hash).
  useEffect(() => {
    if (!meta || sessionStorage.getItem('sr_focus') !== 'file-request-form') return;
    sessionStorage.removeItem('sr_focus');
    // After the app shell has moved focus to the page title on the route change.
    const timer = setTimeout(() => {
      const el = document.getElementById('file-request-form');
      el?.scrollIntoView({ block: 'start' });
      el?.querySelector('h2')?.focus({ preventScroll: true });
    }, 120);
    return () => clearTimeout(timer);
  }, [meta]);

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
    <section className="dash-panel req-form" id="file-request-form" aria-labelledby="file-request-title">
      <h2 id="file-request-title" tabIndex={-1}>Request a document</h2>
      <p className="req-form-lead">You pick it up at the Registrar / Alumni Office. Processing takes about {meta.processingDays} working days after the office confirms your payment.</p>
      <form className="form" onSubmit={submit}>
        <fieldset className="doc-choice">
          <legend>Document <span aria-hidden="true">*</span></legend>
          <div className="doc-choice-grid">
            {Object.entries(meta.types).map(([value, label]) => {
              const Icon = FILE_ICONS[value] || FileText;
              const taken = openTypes.has(value);
              return (
                <label key={value} className={`doc-option${form.requestType === value ? ' is-selected' : ''}${taken ? ' is-disabled' : ''}`}>
                  <input type="radio" name="requestType" value={value} required checked={form.requestType === value} disabled={taken} onChange={update('requestType')} />
                  <span className="doc-option-icon"><Icon aria-hidden="true" /></span>
                  <span className="doc-option-text">
                    <strong>{label}</strong>
                    <span>{taken ? 'You already have one open' : feePerCopyText(meta.fees?.[value] ?? null)}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        {form.requestType === 'other' && (
          <label>Which document do you need? *<textarea required value={form.description} onChange={update('description')} /><small>The office may not be able to provide every document. If it can’t, Staff will tell you why.</small></label>
        )}
        <div className="form-row req-form-row">
          <label className="req-copies">Copies *
            <input type="number" min={1} max={meta.maxCopies} required value={form.copies} onChange={update('copies')} />
          </label>
          <label>Purpose (optional)<input value={form.purpose} onChange={update('purpose')} placeholder="For example, employment or further studies" /></label>
        </div>
        {form.requestType && (
          <div className="fee-preview" role="status">
            {perCopy === null
              ? <p><strong>Fee:</strong> the office sets the amount after you send the request. You pay once it is set.</p>
              : perCopy === 0
                ? <p><strong>No fee</strong> for this document.</p>
                : <p><strong>Fee: {formatPeso(perCopy * copies)}</strong>{copies > 1 ? ` (${formatPeso(perCopy)} × ${copies} copies)` : ''}. You pay the University after you send the request, then enter your official receipt number here.</p>}
            <p className="muted small">If paid and confirmed today, it would be ready around {formatDay(meta.estimatedReadyIfToday)}.</p>
          </div>
        )}
        <div className="button-row"><button disabled={busy || !form.requestType}><Send aria-hidden="true" /> {busy ? 'Sending…' : 'Send request'}</button>{!form.requestType && <span className="button-hint">Choose a document first.</span>}</div>
      </form>
    </section>
  );
}
