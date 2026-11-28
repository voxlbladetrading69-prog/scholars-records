import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const API = 'http://127.0.0.1:4000/api';

const PERMISSIONS = [
  { key: 'accountRequests', label: 'Account Requests' },
  { key: 'documentAccess', label: 'Supporting documents', requires: 'Account Requests or Record lookup' },
  { key: 'recordLookup', label: 'Record lookup' },
  { key: 'recordEdit', label: 'Record editing', requires: 'Record lookup' },
  { key: 'fileRequests', label: 'File Requests' },
  { key: 'announcements', label: 'Announcements' },
  { key: 'closureDays', label: 'Closure days' },
  { key: 'auditView', label: 'Audit history' }
];
const DEFAULT_PERMISSIONS = { accountRequests: true, documentAccess: false, recordLookup: true, recordEdit: false, fileRequests: true, announcements: false, closureDays: false, auditView: false };

const RECORD_STATUS_LABELS = {
  not_started: 'Not started', draft: 'Draft', submitted: 'Submitted', under_review: 'Under review',
  needs_correction: 'Needs correction', approved: 'Approved', rejected: 'Rejected'
};
const REQUEST_STATUS_LABELS = {
  pending: 'Pending', under_review: 'Under review', needs_correction: 'Needs correction',
  approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', completed: 'Completed'
};
const METHOD_LABELS = {
  supporting_document: 'Supporting document',
  registrar_record_match: 'Registrar record match (no document)',
  in_person: 'In-person verification'
};
const ROLE_LABELS = { user: 'User', staff: 'Staff', super_admin: 'Super Admin' };

async function api(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    credentials: 'include',
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed.');
    error.code = data.code;
    error.status = response.status;
    throw error;
  }
  return data;
}

const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) });

function formatDate(value) {
  if (!value) return '';
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function Pill({ children, tone = 'ok' }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

const FILE_STATUS_LABELS = {
  pending: 'Pending', ongoing: 'Ongoing', ready_for_pickup: 'Ready for Pickup', released: 'Released',
  not_collected: 'Not Collected', discarded: 'Discarded', cancelled: 'Cancelled'
};
// Users see Ongoing as "Processing" (Final Draft, Section 10.2).
const USER_FILE_STATUS_LABELS = { ...FILE_STATUS_LABELS, ongoing: 'Processing' };
const FILE_EVENT_LABELS = {
  created: 'Requested', claimed: 'Claimed', unclaimed: 'Unclaimed (back to Pending)', reassigned: 'Reassigned',
  ready_for_pickup: 'Ready for Pickup', pickup_date_changed: 'Pickup Date changed', released: 'Released',
  not_collected: 'Not Collected', discarded: 'Discarded', cancelled: 'Cancelled'
};
const USER_FILE_EVENT_LABELS = { ...FILE_EVENT_LABELS, claimed: 'Processing started', unclaimed: 'Back in the queue', reassigned: 'Processing' };
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Formats a calendar date (YYYY-MM-DD) without shifting it across time zones. */
function formatDay(value) {
  if (!value) return '';
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function formatClock(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function officeHoursText(hours) {
  if (!hours) return '';
  const days = [...hours.days].sort();
  const contiguous = days.every((day, index) => index === 0 || day === days[index - 1] + 1);
  const dayText = contiguous && days.length > 1 ? `${WEEKDAY_NAMES[days[0]]} to ${WEEKDAY_NAMES[days[days.length - 1]]}` : days.map((day) => WEEKDAY_NAMES[day]).join(', ');
  return `${dayText}, ${formatClock(hours.open)} to ${formatClock(hours.close)}`;
}

function statusTone(status) {
  if (['approved', 'completed', 'ready_for_pickup', 'released'].includes(status)) return 'ok';
  if (['needs_correction', 'rejected', 'discarded', 'not_collected'].includes(status)) return 'bad';
  if (['not_started', 'draft', 'cancelled'].includes(status)) return 'neutral';
  return 'warn';
}

/* ------------------------------------------------------------------ public pages */

function DevOutbox() {
  const [entries, setEntries] = useState(null);
  const load = useCallback(() => {
    api('/phase0/dev-outbox').then((data) => setEntries(data.entries.slice(0, 5))).catch(() => setEntries(null));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!entries) return null;
  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <h2>Dev Outbox</h2>
          <p className="muted">Simulated email mode: no real emails are sent. Codes are always 123456.</p>
        </div>
        <button type="button" className="secondary" onClick={load}>Refresh</button>
      </div>
      {entries.length === 0 ? <p className="empty">No simulated emails yet.</p> : (
        <ul className="list">
          {entries.map((entry) => (
            <li key={entry.id} className="list-row">
              <span><strong>{entry.type.replace('_', ' ')}</strong><small>{entry.to} · {formatDate(entry.createdAt)}</small></span>
              <a href={entry.link}>Open link</a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AuthCard({ onAuth, setMessage }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ email: '', password: '', firstName: '', lastName: '', consentAccepted: false });
  const [busy, setBusy] = useState(false);
  const [needsVerification, setNeedsVerification] = useState(false);
  const update = (key) => (event) => setForm({ ...form, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value });

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setNeedsVerification(false);
    try {
      if (mode === 'login') {
        const data = await post('/auth/login', { email: form.email, password: form.password });
        onAuth(data.user);
        setMessage('Welcome to Scholars Records.');
      } else if (mode === 'register') {
        const data = await post('/auth/register', form);
        // Registration never logs the person in: the email must be verified first.
        setMessage(data.message);
        setMode('login');
        setForm({ ...form, password: '' });
      } else {
        const data = await post('/auth/forgot-password', { email: form.email });
        setMessage(data.message);
        setMode('login');
      }
    } catch (error) {
      if (error.code === 'EMAIL_NOT_VERIFIED') setNeedsVerification(true);
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    try { setMessage((await post('/auth/resend-verification', { email: form.email })).message); }
    catch (error) { setMessage(error.message); }
  }

  const titles = { login: 'Welcome back', register: 'Create your account', forgot: 'Reset your password' };
  const buttons = { login: 'Log in', register: 'Create User account', forgot: 'Send reset link' };

  return (
    <section className="auth-card card">
      <p className="eyebrow">{mode === 'forgot' ? 'ACCOUNT RECOVERY' : 'UNIFIED ACCESS'}</p>
      <h2>{titles[mode]}</h2>
      <p className="muted">
        {mode === 'forgot'
          ? 'In simulated mode, the reset link appears in the Dev Outbox.'
          : 'One account for Users, Staff, and Super Admins. Public registration always starts as a User account.'}
      </p>
      <form onSubmit={submit} className="form">
        {mode === 'register' && (
          <div className="form-row">
            <label>First name<input required value={form.firstName} onChange={update('firstName')} /></label>
            <label>Last name<input required value={form.lastName} onChange={update('lastName')} /></label>
          </div>
        )}
        <label>Email<input type="email" required value={form.email} onChange={update('email')} /></label>
        {mode !== 'forgot' && (
          <label>Password
            <input type="password" minLength={mode === 'register' ? 12 : undefined} required value={form.password} onChange={update('password')} />
            {mode === 'register' && <small>Minimum 12 characters.</small>}
          </label>
        )}
        {mode === 'register' && (
          <label className="check"><input type="checkbox" required checked={form.consentAccepted} onChange={update('consentAccepted')} /> I agree to the privacy notice and terms.</label>
        )}
        <button disabled={busy}>{busy ? 'Working…' : buttons[mode]}</button>
      </form>
      {needsVerification && <button type="button" className="link-button" onClick={resend}>Send a new verification link</button>}
      <div className="auth-links">
        {mode === 'login' && <button type="button" className="link-button" onClick={() => setMode('forgot')}>Forgot password?</button>}
        {mode === 'login'
          ? <button type="button" className="link-button" onClick={() => setMode('register')}>Create an account</button>
          : <button type="button" className="link-button" onClick={() => setMode('login')}>Back to login</button>}
      </div>
    </section>
  );
}

function VerifyPage({ onAuth }) {
  const [status, setStatus] = useState('Verifying…');
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token');
    if (!token) { setStatus('No verification token was found.'); return; }
    post('/auth/verify-email', { token })
      .then((data) => {
        setStatus(data.message);
        // The user continues with a full page load, so carry the "just logged in" signal across it.
        try { sessionStorage.setItem('sr_record_prompt', '1'); } catch { /* storage unavailable: no prompt */ }
        onAuth(data.user);
      })
      .catch((error) => setStatus(error.message));
  }, []);
  return (
    <section className="card centered">
      <p className="eyebrow">EMAIL VERIFICATION</p>
      <h2>{status}</h2>
      <a className="link-button" href="/">Continue to Scholars Records</a>
    </section>
  );
}

function ResetPasswordPage() {
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('');
  const [done, setDone] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const token = new URLSearchParams(window.location.search).get('token');
    try { setStatus((await post('/auth/reset-password', { token, password })).message); setDone(true); }
    catch (error) { setStatus(error.message); }
  }
  return (
    <section className="card auth-card">
      <p className="eyebrow">ACCOUNT RECOVERY</p>
      <h2>Choose a new password</h2>
      {status && <p className="message">{status}</p>}
      {!done && (
        <form onSubmit={submit} className="form">
          <label>New password<input type="password" minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} /><small>Minimum 12 characters.</small></label>
          <button>Reset password</button>
        </form>
      )}
      <a className="link-button" href="/">Back to login</a>
    </section>
  );
}

/* ------------------------------------------------------------------ user area */

function ProgressBar({ status }) {
  const steps = ['Email confirmed', 'Record complete', 'Under review', 'Approved'];
  const reached = { not_started: 0, draft: 0, needs_correction: 1, rejected: 2, submitted: 1, under_review: 2, approved: 3 }[status] ?? 0;
  return (
    <div>
      <div className="progress">
        {steps.map((step, index) => <span key={step} className={index <= reached ? 'active' : ''}>{step}</span>)}
      </div>
      <p className="muted">Current status: <Pill tone={statusTone(status)}>{RECORD_STATUS_LABELS[status] || status}</Pill></p>
    </div>
  );
}

const EMPTY_RECORD = {
  firstName: '', middleName: '', lastName: '', nameSuffix: '', formerOrMaidenName: '', dateOfBirth: '',
  studentAlumniId: '', academicStatus: '', collegeDepartmentProgram: '', yearAdmitted: '', graduationYear: '',
  mobileNumber: '', currentAddress: '', alternateEmail: '', verificationMethod: 'registrar_record_match', userMessage: ''
};

function RecordWizard({ user, state, reload, setMessage }) {
  // Prefill the name given at sign-up; any value already saved in the record replaces it.
  const [form, setForm] = useState(() => ({ ...EMPTY_RECORD, firstName: user?.firstName || '', lastName: user?.lastName || '' }));
  const [busy, setBusy] = useState(false);
  const [autosave, setAutosave] = useState({ state: 'idle', at: null, error: null });
  const dirty = React.useRef(false);
  const { recordStatus: status, record, resubmissionBlocked, resubmissionBlockReason, latestRequest } = state;

  useEffect(() => {
    // Never overwrite what the user is typing with an older copy from the server.
    if (!record || dirty.current) return;
    setForm((current) => ({
      ...current,
      ...Object.fromEntries(Object.entries(record).filter(([key, value]) => key in current && value !== null).map(([key, value]) => [key, String(value)]))
    }));
  }, [record]);

  const update = (key) => (event) => { dirty.current = true; setForm({ ...form, [key]: event.target.value }); };
  const underReview = ['submitted', 'under_review'].includes(status);
  const approved = status === 'approved';
  const identityLocked = underReview || approved;
  const contactLocked = underReview;

  // Autosave the draft 1.5 seconds after the user stops typing (Final Draft, Section 6, Step 2).
  // Approved records keep an explicit "Save contact details" button instead.
  useEffect(() => {
    if (identityLocked || !dirty.current) return undefined;
    const timer = setTimeout(async () => {
      dirty.current = false;
      setAutosave({ state: 'saving', at: null, error: null });
      try {
        const data = await api('/records/me', { method: 'PUT', body: JSON.stringify(form) });
        setAutosave({ state: 'saved', at: new Date(), error: null });
        if (data.recordStatus !== status) await reload();
      } catch (error) {
        dirty.current = true;
        setAutosave({ state: 'error', at: null, error: error.message });
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [form, identityLocked]);

  async function saveDraft() {
    setBusy(true);
    try { dirty.current = false; setMessage((await api('/records/me', { method: 'PUT', body: JSON.stringify(form) })).message); setAutosave({ state: 'saved', at: new Date(), error: null }); await reload(); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try { setMessage((await post('/records/me/submit', form)).message); await reload(); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  const field = (label, key, { type = 'text', required = false, locked = identityLocked } = {}) => (
    <label>{label}{required && !locked && ' *'}
      <input type={type} required={required && !locked} disabled={locked} value={form[key] || ''} onChange={update(key)} />
    </label>
  );

  let heading = 'Complete your record';
  if (approved) heading = 'Your record';
  else if (underReview) heading = 'Record submitted';
  else if (status === 'needs_correction') heading = 'Review Staff feedback';

  return (
    <section className="card" id="record-wizard">
      <div className="card-heading">
        <div>
          <h2>{heading}</h2>
          <p className="muted">
            {approved && 'Your record is approved. You can update your contact details. Other changes need a correction request.'}
            {underReview && 'Staff are reviewing your record. It cannot be edited until they finish.'}
            {!identityLocked && 'Fields marked * are required. Your draft saves automatically as you type.'}
          </p>
          {!identityLocked && (
            <p className={`autosave autosave-${autosave.state}`} role="status">
              {autosave.state === 'saving' && 'Saving draft…'}
              {autosave.state === 'saved' && `Draft saved at ${autosave.at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}
              {autosave.state === 'error' && `Draft not saved: ${autosave.error}`}
              {autosave.state === 'idle' && record?.draftSavedAt && `Last saved ${formatDate(record.draftSavedAt)}`}
            </p>
          )}
        </div>
        {latestRequest && <Pill tone="neutral">{latestRequest.referenceNumber}</Pill>}
      </div>

      {latestRequest?.staffReason && ['needs_correction', 'rejected', 'under_review'].includes(status) && (
        <p className="message">Staff feedback: {latestRequest.staffReason}</p>
      )}
      {resubmissionBlocked && <p className="message message-bad">Resubmission is blocked: {resubmissionBlockReason}</p>}

      <form onSubmit={submit} className="form">
        <div className="form-row">{field('First name', 'firstName', { required: true })}{field('Last name', 'lastName', { required: true })}</div>
        <div className="form-row">{field('Middle name', 'middleName')}{field('Name suffix', 'nameSuffix')}</div>
        {field('Former or maiden name', 'formerOrMaidenName')}
        <div className="form-row">{field('Date of birth', 'dateOfBirth', { type: 'date', required: true })}{field('Student / alumni ID', 'studentAlumniId', { required: true })}</div>
        <div className="form-row">
          <label>Status{!identityLocked && ' *'}
            <select required={!identityLocked} disabled={identityLocked} value={form.academicStatus || ''} onChange={update('academicStatus')}>
              <option value="">Choose one</option>
              <option value="graduating_student">Graduating student</option>
              <option value="alumnus">Alumnus</option>
            </select>
          </label>
          {field('Graduation year (or expected)', 'graduationYear', { type: 'number', required: true })}
        </div>
        {field('College / department and program', 'collegeDepartmentProgram', { required: true })}
        <div className="form-row">{field('Year admitted', 'yearAdmitted', { type: 'number' })}{field('Mobile number', 'mobileNumber', { locked: contactLocked })}</div>
        <label>Current address<textarea disabled={contactLocked} value={form.currentAddress || ''} onChange={update('currentAddress')} /></label>
        {field('Alternate email', 'alternateEmail', { type: 'email', locked: contactLocked })}

        {!identityLocked && (
          <>
            <label>Verification method
              <select value={form.verificationMethod} onChange={update('verificationMethod')}>
                {Object.entries(METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {form.verificationMethod === 'supporting_document' && <DocumentsSection setMessage={setMessage} />}
            {form.verificationMethod === 'in_person' && <p className="muted small">Visit the Registrar / Alumni Office with a valid ID after submitting. Check closure days before your visit.</p>}
            <label>Message to Staff (optional)<textarea value={form.userMessage} onChange={update('userMessage')} /></label>
            <div className="button-row">
              <button type="button" className="secondary" disabled={busy} onClick={saveDraft}>Save draft</button>
              <button disabled={busy || resubmissionBlocked}>{busy ? 'Submitting…' : status === 'needs_correction' ? 'Resubmit with corrections' : 'Submit for verification'}</button>
            </div>
          </>
        )}
        {approved && <div className="button-row"><button type="button" disabled={busy} onClick={saveDraft}>Save contact details</button></div>}
      </form>
    </section>
  );
}

function formatBytes(bytes) {
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function DocumentsSection({ setMessage }) {
  const [data, setData] = useState(null);
  const [documentType, setDocumentType] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [inputKey, setInputKey] = useState(0);

  const load = useCallback(() => api('/records/me/documents').then(setData).catch((error) => setMessage(error.message)), [setMessage]);
  useEffect(() => { load(); }, [load]);

  async function upload() {
    if (!file || !documentType) return;
    if (file.size > data.maxBytes) { setMessage('The file is too large. The limit is 5 MB.'); return; }
    setBusy(true);
    try {
      const response = await fetch(`${API}/records/me/documents`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': file.type, 'X-Document-Type': documentType, 'X-Filename': encodeURIComponent(file.name) },
        body: file
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Upload failed.');
      setMessage(result.message);
      setFile(null);
      setDocumentType('');
      setInputKey((key) => key + 1);
      await load();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  async function remove(id) {
    try { setMessage((await api(`/records/me/documents/${id}`, { method: 'DELETE' })).message); await load(); }
    catch (error) { setMessage(error.message); }
  }

  if (!data) return <p className="muted small">Loading documents…</p>;
  return (
    <div className="inset">
      <h3>Supporting Documents</h3>
      <p className="muted small">This can be an ID document or any other document that proves your alumni or student status (for example, a school ID, alumni ID, diploma, or certificate of graduation). PDF, JPEG, or PNG, up to 5 MB. Files are stored privately and only authorized Staff can open them.</p>
      {!data.storageConfigured && <p className="message message-bad">Document storage is not set up on the server yet.</p>}
      {data.documents.length > 0 && (
        <ul className="list">
          {data.documents.map((doc) => (
            <li key={doc.id} className="list-row">
              <span><strong>{doc.documentTypeLabel}</strong><small>{doc.originalFilename} · {formatBytes(doc.byteSize)} · {formatDate(doc.uploadedAt)}</small></span>
              <button type="button" className="secondary" onClick={() => remove(doc.id)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <div className="form-row">
        <label>Document type
          <select value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
            <option value="">Choose one</option>
            {Object.entries(data.documentTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>File<input key={inputKey} type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
      </div>
      <div className="button-row">
        <button type="button" className="secondary" disabled={busy || !file || !documentType || !data.storageConfigured} onClick={upload}>{busy ? 'Uploading…' : 'Upload document'}</button>
      </div>
    </div>
  );
}

function MyRequests({ requests, fileRequests = [], archivedCount = 0, includeArchived = false, onToggleArchived, onCancelFile }) {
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
                    <small>Requested {formatDate(request.createdAt)}{request.pickupDate && ['ready_for_pickup', 'not_collected'].includes(request.status) ? ` · Pickup from ${formatDay(request.pickupDate)}` : ''}{request.archived ? ' · archived' : ''}</small>
                  </span>
                  <Pill tone={statusTone(request.status)}>{USER_FILE_STATUS_LABELS[request.status]}</Pill>
                </button>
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
                  <strong>{request.referenceNumber} · Verification</strong>
                  <small>{METHOD_LABELS[request.verificationMethod] || ''} · Requested {formatDate(request.createdAt)}</small>
                </span>
                <Pill tone={statusTone(request.status)}>{REQUEST_STATUS_LABELS[request.status] || request.status}</Pill>
              </button>
              {open === request.id && (
                <div className="timeline">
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

/**
 * "Complete your record" prompt (Final Draft, Section 4, Role 1). The wording follows the record status:
 * complete (not started / draft), review staff feedback (needs correction), not approved (rejected),
 * or a status banner (submitted / under review). Returns null once the record is approved.
 */
function recordPromptContent({ recordStatus, latestRequest, resubmissionBlocked, resubmissionBlockReason }) {
  const reference = latestRequest?.referenceNumber;
  switch (recordStatus) {
    case 'not_started':
      return { tone: 'action', title: 'Complete your record', body: 'Most features, including file requests, stay locked until Staff approve your record. It saves as you go, so you can finish it later.', action: 'Start my record' };
    case 'draft':
      return { tone: 'action', title: 'Complete your record', body: 'Your draft is saved. Finish the required fields and submit it for verification to unlock file requests and other features.', action: 'Continue my record' };
    case 'needs_correction':
      return { tone: 'feedback', title: 'Review staff feedback', body: 'Staff returned your record for correction. Update it and resubmit; your request keeps the same reference number.', reason: latestRequest?.staffReason, action: 'Review and resubmit' };
    case 'rejected':
      return resubmissionBlocked
        ? { tone: 'feedback', title: 'Your record was not approved', body: `Resubmission is blocked: ${resubmissionBlockReason || 'contact the Registrar / Alumni Office.'}`, reason: latestRequest?.staffReason }
        : { tone: 'feedback', title: 'Your record was not approved', body: 'You can correct your record and submit a new verification request.', reason: latestRequest?.staffReason, action: 'Update and submit again' };
    case 'submitted':
      return { tone: 'status', title: 'Your record has been submitted', body: `Staff will review it soon${reference ? ` (reference ${reference})` : ''}. Features unlock once it is approved.` };
    case 'under_review':
      return { tone: 'status', title: 'Your record is under review', body: `Staff are checking your record${reference ? ` (reference ${reference})` : ''}. Features unlock once it is approved.` };
    default:
      return null;
  }
}

function RecordPrompt({ content, onAction }) {
  if (!content) return null;
  return (
    <section className={`record-prompt record-prompt-${content.tone}`} aria-live="polite">
      <div>
        <h2>{content.title}</h2>
        <p>{content.body}</p>
        {content.reason && <p className="prompt-reason"><strong>Staff feedback:</strong> {content.reason}</p>}
      </div>
      {content.action && <button type="button" onClick={onAction}>{content.action}</button>}
    </section>
  );
}

function RecordPromptDialog({ content, onAction, onClose }) {
  const ref = React.useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  if (!content) return null;
  return (
    <dialog ref={ref} className="prompt-dialog" aria-labelledby="record-prompt-title" onClose={onClose}>
      <p className="eyebrow">YOUR RECORD</p>
      <h2 id="record-prompt-title">{content.title}</h2>
      <p>{content.body}</p>
      {content.reason && <p className="prompt-reason"><strong>Staff feedback:</strong> {content.reason}</p>}
      <div className="button-row">
        {content.action && <button type="button" onClick={() => { ref.current?.close(); onAction(); }}>{content.action}</button>}
        <button type="button" className="secondary" onClick={() => ref.current?.close()}>{content.action ? 'Later' : 'Close'}</button>
      </div>
    </dialog>
  );
}

const USER_FEATURES = [
  { key: 'file_requests', label: 'File requests', detail: 'Transcript of Records, Certificate of Graduation, and other documents.' },
  { key: 'corrections', label: 'Correction requests', detail: 'Ask Staff to fix a locked field in your approved record.' },
  { key: 'sharing', label: 'Sharing and privacy', detail: 'Choose what may be shared about you.' }
];

// Features already built; the others arrive in Phase 5.
const AVAILABLE_FEATURES = ['file_requests'];

function LockedFeatures({ approved, onLockedClick, onOpen }) {
  return (
    <section className="card">
      <h2>Features</h2>
      <p className="muted">{approved ? 'Your record is approved, so these are open to you.' : 'These unlock once Staff approve your record.'}</p>
      <ul className="feature-grid">
        {USER_FEATURES.map((feature) => (
          <li key={feature.key}>
            <button type="button" className={`feature-tile${approved ? '' : ' locked'}`} aria-disabled={!approved || !AVAILABLE_FEATURES.includes(feature.key)} onClick={() => (!approved ? onLockedClick() : AVAILABLE_FEATURES.includes(feature.key) ? onOpen?.(feature.key) : null)}>
              <strong>{feature.label}</strong>
              <small>{feature.detail}</small>
              {!approved ? <Pill tone="warn">Locked</Pill> : AVAILABLE_FEATURES.includes(feature.key) ? <Pill tone="ok">Open</Pill> : <Pill tone="neutral">Coming soon</Pill>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function closureDates(closure) {
  return closure.startDate === closure.endDate ? formatDay(closure.startDate) : `${formatDay(closure.startDate)} to ${formatDay(closure.endDate)}`;
}

function AnnouncementsFeed({ announcements }) {
  const [expanded, setExpanded] = useState(false);
  if (!announcements.length) return null;
  const shown = expanded ? announcements : announcements.slice(0, 3);
  return (
    <section className="card">
      <h2>Announcements</h2>
      <ul className="announcement-list">
        {shown.map((item) => (
          <li key={item.id} className={item.pinned ? 'pinned' : ''}>
            <div className="announcement-head">
              <strong>{item.title}</strong>
              {item.pinned && <Pill tone="neutral">Pinned</Pill>}
            </div>
            <p className="announcement-body">{item.body}</p>
            <small>{item.author} · {formatDate(item.publishedAt)}{item.edited ? ' · edited' : ''}</small>
          </li>
        ))}
      </ul>
      {announcements.length > 3 && <button type="button" className="link-button" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : `Show all ${announcements.length}`}</button>}
    </section>
  );
}

function monthMatrix(year, month) {
  const first = new Date(year, month, 1);
  const days = new Date(year, month + 1, 0).getDate();
  const cells = Array(first.getDay()).fill(null);
  for (let day = 1; day <= days; day += 1) cells.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

function ClosureDaysCard({ data, pickupDates = [] }) {
  const [mode, setMode] = useState('list');
  const [year, todayMonth] = data.today.split('-').map(Number);
  const [cursor, setCursor] = useState({ year, month: todayMonth - 1 });
  const closureOn = (day) => data.closures.find((closure) => day >= closure.startDate && day <= closure.endDate);
  const cells = monthMatrix(cursor.year, cursor.month);
  const monthLabel = new Date(cursor.year, cursor.month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const shift = (delta) => setCursor(({ year: y, month: m }) => ({ year: m + delta < 0 ? y - 1 : m + delta > 11 ? y + 1 : y, month: (m + delta + 12) % 12 }));

  return (
    <section className="card" id="closure-days">
      <div className="card-heading">
        <div>
          <h2>Office closure days</h2>
          <p className="muted">The Registrar / Alumni Office is open {officeHoursText(data.officeHours)}. Check here before a visit or pickup.</p>
        </div>
        <div className="tabs compact" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'list'} className={mode === 'list' ? 'tab active' : 'tab'} onClick={() => setMode('list')}>List</button>
          <button type="button" role="tab" aria-selected={mode === 'calendar'} className={mode === 'calendar' ? 'tab active' : 'tab'} onClick={() => setMode('calendar')}>Calendar</button>
        </div>
      </div>
      {mode === 'list' ? (
        data.closures.length === 0 ? <p className="empty">No closures are scheduled.</p> : (
          <ul className="list">
            {data.closures.map((closure) => {
              const hitsPickup = closure.fullDay && pickupDates.some((day) => day >= closure.startDate && day <= closure.endDate);
              return (
                <li key={closure.id} className="list-row">
                  <span>
                    <strong>{closure.title}</strong>
                    <small>{closureDates(closure)} · {closure.fullDay ? 'Closed all day' : `Open ${formatClock(closure.openTime)} to ${formatClock(closure.closeTime)} only`}{closure.details ? ` · ${closure.details}` : ''}</small>
                  </span>
                  {hitsPickup ? <Pill tone="bad">Affects your pickup</Pill> : <Pill tone={closure.fullDay ? 'warn' : 'neutral'}>{closure.fullDay ? 'Closed' : 'Reduced hours'}</Pill>}
                </li>
              );
            })}
          </ul>
        )
      ) : (
        <div className="calendar">
          <div className="calendar-head">
            <button type="button" className="secondary" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
            <strong>{monthLabel}</strong>
            <button type="button" className="secondary" onClick={() => shift(1)} aria-label="Next month">›</button>
          </div>
          <div className="calendar-grid" role="grid" aria-label={`Closure days in ${monthLabel}`}>
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day} className="calendar-dow" role="columnheader">{day}</span>)}
            {cells.map((day, index) => {
              if (!day) return <span key={index} className="calendar-cell empty-cell" />;
              const closure = closureOn(day);
              const weekday = new Date(`${day}T00:00:00`).getDay();
              const officeDay = data.officeHours.days.includes(weekday);
              const classes = ['calendar-cell', closure ? (closure.fullDay ? 'closed' : 'reduced') : '', !officeDay ? 'weekend' : '', day === data.today ? 'today' : '', pickupDates.includes(day) ? 'pickup' : ''].filter(Boolean).join(' ');
              const label = `${formatDay(day)}${closure ? `: ${closure.title}${closure.fullDay ? ', closed' : `, open ${formatClock(closure.openTime)} to ${formatClock(closure.closeTime)}`}` : officeDay ? '' : ', office closed (weekend)'}${pickupDates.includes(day) ? ', your Pickup Date' : ''}`;
              return <span key={day} className={classes} role="gridcell" aria-label={label} title={label}>{Number(day.slice(8))}</span>;
            })}
          </div>
          <p className="calendar-legend small"><span className="swatch closed" /> Closed <span className="swatch reduced" /> Reduced hours <span className="swatch pickup" /> Your Pickup Date</p>
        </div>
      )}
    </section>
  );
}

function PickupReminders({ fileRequests, meta, closures = [] }) {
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
            {upcoming.length > 0 && <p className="small">Upcoming closures: {upcoming.map((closure) => `${closure.title} (${closureDates(closure)}${closure.fullDay ? '' : `, open ${formatClock(closure.openTime)}–${formatClock(closure.closeTime)}`})`).join('; ')}.</p>}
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

function FileRequestForm({ meta, fileRequests, onCreated, setMessage }) {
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
  return (
    <section className="card" id="file-request-form">
      <div className="card-heading">
        <div>
          <h2>Request a file</h2>
          <p className="muted">Files are picked up at the Registrar / Alumni Office ({officeHoursText(meta.officeHours)}). There are no fees or delivery in this prototype.</p>
        </div>
      </div>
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
        <div className="button-row"><button disabled={busy || !form.requestType}>{busy ? 'Submitting…' : 'Submit request'}</button></div>
      </form>
    </section>
  );
}

function UserArea({ user, setMessage, showLoginPrompt = false, onLoginPromptShown }) {
  const [state, setState] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [meta, setMeta] = useState(null);
  const reload = useCallback(async () => {
    try {
      const [recordData, requestData, fileData] = await Promise.all([api('/records/me'), api('/requests/me'), api(`/file-requests/me${includeArchived ? '?includeArchived=1' : ''}`)]);
      setState({ ...recordData, requests: requestData.requests, latestRequest: requestData.requests.find((item) => item.requestType === 'verification') || null, fileRequests: fileData.requests, archivedCount: fileData.archivedCount || 0 });
    } catch (error) { setMessage(error.message); }
  }, [setMessage, includeArchived]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { api('/file-requests/meta').then(setMeta).catch(() => {}); }, []);
  const [announcements, setAnnouncements] = useState([]);
  const [closureData, setClosureData] = useState(null);
  useEffect(() => {
    api('/announcements').then((data) => setAnnouncements(data.announcements)).catch(() => {});
    api('/closure-days').then(setClosureData).catch(() => {});
  }, []);

  async function cancelFile(request) {
    if (!window.confirm(`Cancel ${request.referenceNumber}? You can make a new request later.`)) return;
    try { setMessage((await post(`/file-requests/${request.id}/cancel`)).message); await reload(); }
    catch (error) { setMessage(error.message); await reload(); }
  }

  // Shown once after each login, only to Users: Staff who are not alumni are never forced through it.
  useEffect(() => {
    if (!state || !showLoginPrompt) return;
    onLoginPromptShown?.();
    if (user.role === 'user' && state.recordStatus !== 'approved') setDialogOpen(true);
  }, [state, showLoginPrompt]);

  if (!state) return <p className="muted">Loading your record…</p>;
  const prompt = recordPromptContent(state);
  const approved = state.recordStatus === 'approved';
  const goToRecord = () => document.getElementById('record-wizard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <>
      {dialogOpen && <RecordPromptDialog content={prompt} onAction={goToRecord} onClose={() => setDialogOpen(false)} />}
      <RecordPrompt content={prompt} onAction={goToRecord} />
      <section className="grid">
        <article className="card"><h2>Verification progress</h2><ProgressBar status={state.recordStatus} /></article>
        <article className="card">
          <h2>Account</h2>
          <div className="rows">
            <div><span>Email</span><strong>{user.email}</strong></div>
            <div><span>Role</span><Pill>{ROLE_LABELS[user.role]}</Pill></div>
            <div><span>Account status</span><Pill>{user.accountStatus}</Pill></div>
          </div>
        </article>
      </section>
      <PickupReminders fileRequests={state.fileRequests} meta={meta} closures={closureData?.closures} />
      {user.role === 'user' && <LockedFeatures approved={approved} onLockedClick={() => setDialogOpen(true)} onOpen={() => document.getElementById('file-request-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />}
      <AnnouncementsFeed announcements={announcements} />
      {approved && <FileRequestForm meta={meta} fileRequests={state.fileRequests} onCreated={reload} setMessage={setMessage} />}
      <RecordWizard user={user} state={state} reload={reload} setMessage={setMessage} />
      {closureData && <ClosureDaysCard data={closureData} pickupDates={state.fileRequests.filter((request) => request.status === 'ready_for_pickup').map((request) => request.pickupDate)} />}
      <MyRequests requests={state.requests} fileRequests={state.fileRequests} archivedCount={state.archivedCount} includeArchived={includeArchived} onToggleArchived={setIncludeArchived} onCancelFile={cancelFile} />
    </>
  );
}

/* ------------------------------------------------------------------ staff: account requests */

const STAFF_VIEWS = [
  { key: 'open', label: 'To review' },
  { key: 'waiting', label: 'Waiting on user' },
  { key: 'decided', label: 'Decided' }
];

function recordRows(record) {
  if (!record) return [];
  return [
    ['Full name', [record.firstName, record.middleName, record.lastName, record.nameSuffix].filter(Boolean).join(' ')],
    ['Former or maiden name', record.formerOrMaidenName],
    ['Date of birth', record.dateOfBirth],
    ['Student / alumni ID', record.studentAlumniId],
    ['Status', record.academicStatus === 'alumnus' ? 'Alumnus' : record.academicStatus === 'graduating_student' ? 'Graduating student' : ''],
    ['College / department and program', record.collegeDepartmentProgram],
    ['Year admitted', record.yearAdmitted],
    ['Graduation year', record.graduationYear],
    ['Mobile number', record.mobileNumber],
    ['Current address', record.currentAddress],
    ['Alternate email', record.alternateEmail]
  ];
}

function RequestDetail({ requestId, currentUser, onClose, onChanged, setMessage }) {
  const [detail, setDetail] = useState(null);
  const [reason, setReason] = useState('');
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

  if (!detail) return <section className="card"><p className="muted">Loading request…</p></section>;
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
          <div className="button-row">
            <button type="button" className="danger" disabled={busy || !reason.trim()} onClick={() => act(`/staff/account-requests/${request.id}/revoke`, { reason })}>Revoke approval</button>
          </div>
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
      </div>
    </section>
  );
}

function DocumentViewer({ documents, canView, setMessage }) {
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

function BlockForm({ onBlock, disabled }) {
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

function AccountRequestsPanel({ currentUser, setMessage }) {
  const [view, setView] = useState('open');
  const [requests, setRequests] = useState([]);
  const [selected, setSelected] = useState(null);
  const load = useCallback(async () => {
    try { setRequests((await api(`/staff/account-requests?view=${view}`)).requests); }
    catch (error) { setMessage(error.message); }
  }, [view, setMessage]);
  useEffect(() => { load(); }, [load]);

  if (selected) return <RequestDetail requestId={selected} currentUser={currentUser} onClose={() => { setSelected(null); load(); }} onChanged={load} setMessage={setMessage} />;

  return (
    <section className="card">
      <div className="card-heading">
        <div><h2>Account Requests</h2><p className="muted">Verification requests, oldest first. Your own requests never appear here.</p></div>
        <button type="button" className="secondary" onClick={load}>Refresh</button>
      </div>
      <div className="tabs">
        {STAFF_VIEWS.map((item) => <button key={item.key} type="button" className={view === item.key ? 'tab active' : 'tab'} onClick={() => setView(item.key)}>{item.label}</button>)}
      </div>
      {requests.length === 0 ? <p className="empty">No requests here.</p> : (
        <ul className="list">
          {requests.map((request) => (
            <li key={request.id}>
              <button type="button" className="list-row as-button" onClick={() => setSelected(request.id)}>
                <span>
                  <strong>{request.reference_number} · {request.first_name} {request.last_name}</strong>
                  <small>{METHOD_LABELS[request.verification_method]} · {formatDate(request.created_at)}{request.resubmission_blocked ? ' · resubmission blocked' : ''}</small>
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

/* ------------------------------------------------------------------ staff: file requests */

const FILE_VIEWS = [
  { key: 'pending', label: 'Pending' },
  { key: 'ongoing', label: 'Ongoing' },
  { key: 'ready_for_pickup', label: 'Ready for Pickup' },
  { key: 'not_collected', label: 'Not Collected' },
  { key: 'mine', label: 'My Claimed Requests' },
  { key: 'handled', label: 'Handled by Me' },
  { key: 'closed', label: 'Closed' }
];

/** Client-side copy of the server's Pickup Date rule, so Staff see the problem before saving. */
function pickupDateHint(value, meta) {
  if (!value || !meta) return '';
  if (value < meta.today) return 'That date is in the past.';
  const [year, month, day] = value.split('-').map(Number);
  if (!meta.officeHours.days.includes(new Date(year, month - 1, day).getDay())) return 'The office is closed that day. Choose a weekday.';
  if (meta.closedDates?.includes(value)) return 'The office is closed that day (published closure). Choose another day.';
  return '';
}

function PickupDateField({ meta, value, onChange, label = 'Pickup Date' }) {
  const hint = pickupDateHint(value, meta);
  return (
    <label>{label}
      <input type="date" min={meta?.today} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(hint)} />
      {hint ? <small className="field-error">{hint}</small> : <small>Office days only ({officeHoursText(meta?.officeHours)}), not on published closure days.</small>}
    </label>
  );
}

function FileRequestDetail({ requestId, currentUser, meta, onClose, onChanged, setMessage }) {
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

  if (!data) return <section className="card"><p className="muted">Loading request…</p></section>;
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
        {status === 'ongoing' && summary.claimedByMe && (
          <div className="form inset">
            <h3>Mark Ready for Pickup</h3>
            <PickupDateField meta={meta} value={pickupDate} onChange={setPickupDate} />
            <div className="button-row">
              <button type="button" disabled={busy || !pickupDate || Boolean(pickupDateHint(pickupDate, meta))} onClick={() => act('ready', { pickupDate })}>Mark Ready for Pickup</button>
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
    </section>
  );
}

function FileMaintenanceTool({ setMessage, onRan }) {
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

function FileRequestsPanel({ currentUser, setMessage }) {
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
      <div className="tabs">
        {FILE_VIEWS.map((item) => (
          <button key={item.key} type="button" className={view === item.key ? 'tab active' : 'tab'} onClick={() => setView(item.key)}>
            {item.label}{data.counts[item.key] ? ` (${data.counts[item.key]})` : ''}
          </button>
        ))}
      </div>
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

/* ------------------------------------------------------------------ staff: announcements */

const ANNOUNCEMENT_VIEWS = [{ key: 'published', label: 'Published' }, { key: 'draft', label: 'Drafts' }, { key: 'archived', label: 'Archived' }];

function AnnouncementEditor({ initial, onSaved, onCancel, setMessage }) {
  const [form, setForm] = useState({ title: initial?.title || '', body: initial?.body || '' });
  const [busy, setBusy] = useState(false);
  const editing = Boolean(initial?.id);
  async function save(publish) {
    setBusy(true);
    try {
      const data = editing
        ? await api(`/staff/announcements/${initial.id}`, { method: 'PUT', body: JSON.stringify(form) })
        : await post('/staff/announcements', { ...form, publish });
      setMessage(data.message);
      onSaved();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="form inset">
      <h3>{editing ? 'Edit announcement' : 'New announcement'}</h3>
      <label>Title<input value={form.title} maxLength={150} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
      <label>Text<textarea className="tall" value={form.body} maxLength={5000} onChange={(e) => setForm({ ...form, body: e.target.value })} /><small>Do not include private information about any person. {form.body.length}/5000</small></label>
      <div className="button-row">
        {editing ? (
          <button type="button" disabled={busy || !form.title.trim() || !form.body.trim()} onClick={() => save(false)}>Save changes</button>
        ) : (
          <>
            <button type="button" disabled={busy || !form.title.trim() || !form.body.trim()} onClick={() => save(true)}>Publish</button>
            <button type="button" className="secondary" disabled={busy || !form.title.trim() || !form.body.trim()} onClick={() => save(false)}>Save as draft</button>
          </>
        )}
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function AnnouncementsPanel({ setMessage }) {
  const [view, setView] = useState('published');
  const [items, setItems] = useState([]);
  const [editing, setEditing] = useState(null);
  const load = useCallback(async () => {
    try { setItems((await api(`/staff/announcements?view=${view}`)).announcements); }
    catch (error) { setMessage(error.message); }
  }, [view, setMessage]);
  useEffect(() => { load(); }, [load]);

  async function act(item, action) {
    if (action === 'archive' && !window.confirm(`Archive "${item.title}"? Users will no longer see it, and it cannot be edited afterwards.`)) return;
    try { setMessage((await post(`/staff/announcements/${item.id}/${action}`)).message); await load(); }
    catch (error) { setMessage(error.message); await load(); }
  }

  return (
    <section className="card">
      <div className="card-heading">
        <div><h2>Announcements</h2><p className="muted">Published announcements are shown to every signed-in user, newest first, with pinned ones on top. Users see them as from the Registrar / Alumni Office.</p></div>
        {editing === null && <button type="button" onClick={() => setEditing({})}>New announcement</button>}
      </div>
      {editing !== null && <AnnouncementEditor key={editing.id || 'new'} initial={editing} setMessage={setMessage} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      <div className="tabs">
        {ANNOUNCEMENT_VIEWS.map((item) => <button key={item.key} type="button" className={view === item.key ? 'tab active' : 'tab'} onClick={() => setView(item.key)}>{item.label}</button>)}
      </div>
      {items.length === 0 ? <p className="empty">Nothing here.</p> : (
        <ul className="announcement-list">
          {items.map((item) => (
            <li key={item.id} className={item.pinned ? 'pinned' : ''}>
              <div className="announcement-head">
                <strong>{item.title}</strong>
                {item.pinned && <Pill tone="neutral">Pinned</Pill>}
              </div>
              <p className="announcement-body">{item.body}</p>
              <small>By {item.author}{item.editor && item.editor !== item.author ? ` · edited by ${item.editor}` : ''} · {item.publishedAt ? `published ${formatDate(item.publishedAt)}` : `saved ${formatDate(item.updatedAt)}`}{item.edited ? ' · edited' : ''}</small>
              {item.status !== 'archived' && (
                <div className="button-row">
                  <button type="button" className="secondary" onClick={() => setEditing(item)}>Edit</button>
                  {item.status === 'draft' && <button type="button" onClick={() => act(item, 'publish')}>Publish</button>}
                  {item.status === 'published' && <button type="button" className="secondary" onClick={() => act(item, item.pinned ? 'unpin' : 'pin')}>{item.pinned ? 'Unpin' : 'Pin to top'}</button>}
                  {item.status === 'published' && <button type="button" className="secondary" onClick={() => act(item, 'unpublish')}>Unpublish</button>}
                  <button type="button" className="danger" onClick={() => act(item, 'archive')}>Archive</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ staff: closure days */

const CLOSURE_VIEWS = [{ key: 'upcoming', label: 'Current and upcoming' }, { key: 'draft', label: 'Drafts' }, { key: 'past', label: 'Past' }, { key: 'cancelled', label: 'Cancelled' }];
const EMPTY_CLOSURE = { title: '', details: '', startDate: '', endDate: '', fullDay: true, openTime: '08:00', closeTime: '12:00' };

function ClosureEditor({ initial, today, onSaved, onCancel, setMessage }) {
  const [form, setForm] = useState({ ...EMPTY_CLOSURE, ...(initial || {}), details: initial?.details || '', openTime: initial?.openTime || '08:00', closeTime: initial?.closeTime || '12:00' });
  const [busy, setBusy] = useState(false);
  const editing = Boolean(initial?.id);
  const update = (key) => (event) => setForm({ ...form, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value });
  const problem = !form.title.trim() ? 'Enter a title or reason.' : !form.startDate ? 'Choose a start date.' : form.endDate && form.endDate < form.startDate ? 'The end date is before the start date.' : !form.fullDay && form.closeTime <= form.openTime ? 'The closing time must be after the opening time.' : '';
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
      <label className="check"><input type="checkbox" checked={form.fullDay} onChange={update('fullDay')} /> Closed the whole day</label>
      {!form.fullDay && (
        <div className="form-row">
          <label>Opens at<input type="time" value={form.openTime} onChange={update('openTime')} /></label>
          <label>Closes at<input type="time" value={form.closeTime} onChange={update('closeTime')} /></label>
        </div>
      )}
      <p className="muted small">{form.fullDay ? 'Full-day closures block Pickup Dates. Existing Pickup Dates are not moved; those requests are flagged in File Requests and the user is told to come on the next office day.' : 'Reduced hours are shown to users but do not block Pickup Dates.'}</p>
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

function ClosureDaysPanel({ currentUser, setMessage }) {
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
    <section className="card">
      <div className="card-heading">
        <div><h2>Office closure days</h2><p className="muted">Published closures appear on every user's dashboard and block Pickup Dates.{currentUser.role === 'super_admin' ? ' As Super Admin you can also correct past closures.' : ''}</p></div>
        {editing === null && <button type="button" onClick={() => setEditing({})}>Add closure</button>}
      </div>
      {editing !== null && <ClosureEditor key={editing.id || 'new'} initial={editing} today={data.today} setMessage={setMessage} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      <div className="tabs">
        {CLOSURE_VIEWS.map((item) => <button key={item.key} type="button" className={view === item.key ? 'tab active' : 'tab'} onClick={() => setView(item.key)}>{item.label}</button>)}
      </div>
      {data.closures.length === 0 ? <p className="empty">Nothing here.</p> : (
        <ul className="list">
          {data.closures.map((closure) => (
            <li key={closure.id}>
              <div className="list-row">
                <span>
                  <strong>{closure.title}</strong>
                  <small>
                    {closureDates(closure)} · {closure.fullDay ? 'Closed all day' : `Open ${formatClock(closure.openTime)} to ${formatClock(closure.closeTime)}`}
                    {' · '}by {closure.author}{closure.editor && closure.editor !== closure.author ? `, edited by ${closure.editor}` : ''}
                    {closure.cancelReason ? ` · Cancelled: ${closure.cancelReason}` : ''}
                  </small>
                  {closure.details && <small>{closure.details}</small>}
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

/* ------------------------------------------------------------------ staff: private record lookup */

const STAFF_EDIT_FIELDS = [
  { key: 'firstName', label: 'First name' },
  { key: 'middleName', label: 'Middle name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'nameSuffix', label: 'Suffix' },
  { key: 'formerOrMaidenName', label: 'Former or maiden name' },
  { key: 'dateOfBirth', label: 'Date of birth', type: 'date' },
  { key: 'studentAlumniId', label: 'Student / alumni ID' },
  { key: 'academicStatus', label: 'Status', options: [['graduating_student', 'Graduating student'], ['alumnus', 'Alumnus']] },
  { key: 'collegeDepartmentProgram', label: 'College / department and program' },
  { key: 'yearAdmitted', label: 'Year admitted', type: 'number' },
  { key: 'graduationYear', label: 'Graduation year', type: 'number' }
];

function RecordEditForm({ userId, record, onSaved, onCancel, setMessage }) {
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

function RecordLookupDetail({ userId, currentUser, onClose, setMessage }) {
  const [detail, setDetail] = useState(null);
  const [editing, setEditing] = useState(false);
  const canEdit = currentUser.role === 'super_admin' || Boolean(currentUser.permissions?.recordEdit);
  const canViewDocuments = currentUser.role === 'super_admin' || Boolean(currentUser.permissions?.documentAccess);

  const load = useCallback(async () => {
    try { setDetail(await api(`/staff/records/${userId}`)); }
    catch (error) { setMessage(error.message); onClose(); }
  }, [userId]);
  useEffect(() => { load(); }, [load]);

  if (!detail) return <section className="card"><p className="muted">Loading record…</p></section>;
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
    </section>
  );
}

function RecordLookupPanel({ currentUser, setMessage }) {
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

/* ------------------------------------------------------------------ super admin: staff accounts */

function PermissionPicker({ value, onChange }) {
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

function StaffAccountsPanel({ currentUser, setMessage }) {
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
    <section className="card">
      <div className="card-heading">
        <div><h2>Staff Accounts</h2><p className="muted">Give the Staff role to an existing active, email-verified account.</p></div>
        <button type="button" className="secondary" onClick={load}>Refresh</button>
      </div>
      <div className="form">
        <label>Account
          <select value={selected} onChange={(e) => setSelected(e.target.value)}>
            <option value="">Choose an active User</option>
            {candidates.map((account) => <option key={account.id} value={account.id}>{account.firstName} {account.lastName} — {account.email}</option>)}
          </select>
        </label>
        <label>Position / title (optional)<input value={positionTitle} onChange={(e) => setPositionTitle(e.target.value)} /></label>
        <PermissionPicker value={permissions} onChange={setPermissions} />
        <label>Your password (to confirm)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <div className="button-row">
          <button type="button" disabled={!selected || !password} onClick={() => run('/staff/assign', { userId: selected, positionTitle, permissions, currentPassword: password }, () => { setSelected(''); setPositionTitle(''); setPermissions(DEFAULT_PERMISSIONS); })}>Assign Staff role</button>
        </div>
      </div>

      <h3>Staff and Super Admins</h3>
      <ul className="list">
        {elevated.map((account) => (
          <li key={account.id}>
            <div className="list-row">
              <span>
                <strong>{account.firstName} {account.lastName} · {account.email}</strong>
                <small>{ROLE_LABELS[account.role]}{account.positionTitle ? ` · ${account.positionTitle}` : ''}{account.role === 'staff' ? ` · ${PERMISSIONS.filter((p) => account.permissions[p.key]).map((p) => p.label).join(', ') || 'no permissions'}` : ''}</small>
              </span>
              {account.role === 'staff' && account.id !== currentUser.id && (
                <span className="button-row">
                  <button type="button" className="secondary" onClick={() => { setEditing(account.id); setEditPermissions(account.permissions); }}>Edit permissions</button>
                  <button type="button" className="danger" onClick={() => run('/staff/remove', { userId: account.id })}>Remove Staff</button>
                </span>
              )}
            </div>
            {editing === account.id && (
              <div className="form inset">
                <PermissionPicker value={editPermissions} onChange={setEditPermissions} />
                <label>Your password (to confirm)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
                <div className="button-row">
                  <button type="button" disabled={!password} onClick={() => run('/staff/permissions', { userId: account.id, permissions: editPermissions, currentPassword: password }, () => setEditing(null))}>Save permissions</button>
                  <button type="button" className="secondary" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ dashboards */

function StaffArea({ user, setMessage }) {
  const canAccountRequests = user.role === 'super_admin' || user.permissions?.accountRequests;
  const canRecordLookup = user.role === 'super_admin' || user.permissions?.recordLookup;
  const canFileRequests = user.role === 'super_admin' || user.permissions?.fileRequests;
  const canAnnouncements = user.role === 'super_admin' || user.permissions?.announcements;
  const canClosureDays = user.role === 'super_admin' || user.permissions?.closureDays;
  const tabs = [
    canAccountRequests && { key: 'requests', label: 'Account Requests' },
    canFileRequests && { key: 'files', label: 'File Requests' },
    canRecordLookup && { key: 'lookup', label: 'Record Lookup' },
    canAnnouncements && { key: 'announcements', label: 'Announcements' },
    canClosureDays && { key: 'closures', label: 'Closure Days' },
    user.role === 'super_admin' && { key: 'staff', label: 'Staff Accounts' },
    { key: 'mine', label: 'My Record' }
  ].filter(Boolean);
  const [tab, setTab] = useState(tabs[0].key);
  useEffect(() => { if (!tabs.some((item) => item.key === tab)) setTab(tabs[0].key); }, [user.role, canAccountRequests, canRecordLookup, canFileRequests, canAnnouncements, canClosureDays]);

  return (
    <>
      <div className="tabs">
        {tabs.map((item) => <button key={item.key} type="button" className={tab === item.key ? 'tab active' : 'tab'} onClick={() => setTab(item.key)}>{item.label}</button>)}
      </div>
      {tab === 'requests' && <AccountRequestsPanel currentUser={user} setMessage={setMessage} />}
      {tab === 'files' && <FileRequestsPanel currentUser={user} setMessage={setMessage} />}
      {tab === 'announcements' && <AnnouncementsPanel setMessage={setMessage} />}
      {tab === 'closures' && <ClosureDaysPanel currentUser={user} setMessage={setMessage} />}
      {tab === 'lookup' && <RecordLookupPanel currentUser={user} setMessage={setMessage} />}
      {tab === 'staff' && <StaffAccountsPanel currentUser={user} setMessage={setMessage} />}
      {tab === 'mine' && <UserArea user={user} setMessage={setMessage} />}
    </>
  );
}

function App() {
  const [user, setUser] = useState(null);
  const [message, setMessage] = useState('');
  const [checking, setChecking] = useState(true);
  // True right after a login or email verification, so the record prompt appears once per login.
  const [justLoggedIn, setJustLoggedIn] = useState(false);
  const onAuth = useCallback((nextUser) => { setUser(nextUser); setJustLoggedIn(true); }, []);
  useEffect(() => {
    try {
      if (sessionStorage.getItem('sr_record_prompt')) { sessionStorage.removeItem('sr_record_prompt'); setJustLoggedIn(true); }
    } catch { /* storage unavailable */ }
  }, []);

  useEffect(() => {
    api('/auth/me').then((data) => setUser(data.user)).catch(() => {}).finally(() => setChecking(false));
  }, []);

  // Keep role and permissions in sync with the server (they can change while someone is logged in).
  useEffect(() => {
    if (!user) return undefined;
    const timer = setInterval(() => {
      api('/auth/me').then((data) => {
        if (!data.user) { setUser(null); setMessage('Your session ended. Please log in again.'); return; }
        setUser((current) => (JSON.stringify(current) === JSON.stringify(data.user) ? current : data.user));
      }).catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [Boolean(user)]);

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  async function logout() {
    await post('/auth/logout').catch(() => {});
    setUser(null);
    setMessage('You are logged out.');
  }

  if (checking) return <main className="shell"><p className="muted">Loading Scholars Records…</p></main>;
  if (window.location.pathname === '/verify-email') return <main className="shell"><VerifyPage onAuth={onAuth} /></main>;
  if (window.location.pathname === '/reset-password') return <main className="shell"><ResetPasswordPage /></main>;

  const eyebrow = !user ? 'LOCAL PROTOTYPE' : user.role === 'super_admin' ? 'SUPER ADMIN DASHBOARD' : user.role === 'staff' ? 'STAFF DASHBOARD' : 'USER DASHBOARD';

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h1>{user ? `Welcome, ${user.firstName || user.email}` : 'Scholars Records'}</h1>
          <p className="subtitle">A secure, privacy-first records and verification portal.</p>
        </div>
        {user ? <button type="button" className="secondary" onClick={logout}>Log out</button> : <Pill tone="warn">Simulated email mode</Pill>}
      </header>
      {message && <p className="message" role="status">{message}</p>}
      {!user && (
        <div className="grid">
          <AuthCard onAuth={onAuth} setMessage={setMessage} />
          <DevOutbox />
        </div>
      )}
      {user && user.role === 'user' && <UserArea user={user} setMessage={setMessage} showLoginPrompt={justLoggedIn} onLoginPromptShown={() => setJustLoggedIn(false)} />}
      {user && user.role !== 'user' && <StaffArea user={user} setMessage={setMessage} />}
      <footer><p>No public alumni directory. Your record is visible only to you and authorized Staff.</p></footer>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
