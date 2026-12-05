import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

// Locally the API runs on its own port; in production (Vercel) the site and the API share one address.
const API = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://127.0.0.1:4000/api' : '/api');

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
  approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', completed: 'Completed',
  applied: 'Applied', declined: 'Declined'
};
const REQUEST_TYPE_LABELS = { verification: 'Verification', correction: 'Correction', deletion: 'Account deletion', data_copy: 'Copy of my data' };
const METHOD_LABELS = {
  supporting_document: 'Supporting document',
  registrar_record_match: 'Registrar record match (no document)',
  in_person: 'In-person verification'
};
const ROLE_LABELS = { user: 'User', staff: 'Staff', super_admin: 'Super Admin' };

/** Email mode from the server: 'simulated' (Dev Outbox), or 'off' until an email provider is added. */
let emailModePromise = null;
function useEmailMode() {
  const [mode, setMode] = useState(null);
  useEffect(() => {
    emailModePromise ||= fetch(`${API}/health`).then((r) => r.json()).then((d) => d.email?.mode || 'simulated').catch(() => 'simulated');
    let live = true;
    emailModePromise.then((m) => { if (live) setMode(m); });
    return () => { live = false; };
  }, []);
  return mode;
}

async function api(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    credentials: 'include',
    ...options,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ScholarsRecords', ...(options.headers || {}) }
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
  not_collected: 'Not Collected', discarded: 'Discarded', cancelled: 'Cancelled',
  fee_set: 'Fee set', payment_submitted: 'Receipt sent', payment_confirmed: 'Payment confirmed', payment_rejected: 'Receipt returned'
};
const USER_FILE_EVENT_LABELS = { ...FILE_EVENT_LABELS, claimed: 'Processing started', unclaimed: 'Back in the queue', reassigned: 'Processing', fee_set: 'Fee set by the office', payment_rejected: 'Receipt not confirmed' };
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Formats a calendar date (YYYY-MM-DD) without shifting it across time zones. */
function formatDay(value) {
  if (!value) return '';
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** Formats a date of birth (YYYY-MM-DD) as, for example, "March 14, 1999". */
function formatBirthDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return value || '';
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

const ACCOUNT_STATUS_LABELS = { active: 'Active', suspended: 'Suspended', deactivated: 'Deactivated', pending_verification: 'Email not confirmed' };
const accountStatusLabel = (status) => ACCOUNT_STATUS_LABELS[status] || String(status || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

function formatClock(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function sessionsText(sessions) {
  return sessions.map(([open, close]) => `${formatClock(open)} to ${formatClock(close)}`).join(' and ');
}

/** "Monday to Friday, 8:00 AM to 12:00 PM and 1:30 PM to 5:00 PM; Saturday, 8:00 AM to 12:00 PM". Days with the same hours are grouped. */
function officeHoursText(hours) {
  if (!hours) return '';
  const schedule = hours.schedule || Object.fromEntries((hours.days || []).map((day) => [day, [[hours.open, hours.close]]]));
  const days = Object.keys(schedule).map(Number).sort((a, b) => a - b);
  const groups = [];
  for (const day of days) {
    const key = JSON.stringify(schedule[day]);
    const last = groups[groups.length - 1];
    if (last && last.key === key && last.days[last.days.length - 1] === day - 1) last.days.push(day);
    else groups.push({ key, days: [day], sessions: schedule[day] });
  }
  return groups.map((group) => {
    const first = WEEKDAY_NAMES[group.days[0]];
    const dayText = group.days.length === 1 ? first : group.days.length === 2 ? `${first} and ${WEEKDAY_NAMES[group.days[1]]}` : `${first} to ${WEEKDAY_NAMES[group.days[group.days.length - 1]]}`;
    return `${dayText}, ${sessionsText(group.sessions)}`;
  }).join('; ');
}

/** "Closed all day", "Open only 8:00 AM to 12:00 PM", or "Unavailable 2:00 PM to 4:00 PM". */
function closureTimeText(closure) {
  if (closure.kind === 'closed_between') return `Unavailable ${formatClock(closure.openTime)} to ${formatClock(closure.closeTime)}, open the rest of the day`;
  if (!closure.fullDay) return `Open only ${formatClock(closure.openTime)} to ${formatClock(closure.closeTime)}`;
  return 'Closed all day';
}

const PESO = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
const formatPeso = (amount) => PESO.format(Number(amount || 0));

const PAYMENT_LABELS = {
  not_required: 'No fee', awaiting_assessment: 'Waiting for the fee', awaiting_payment: 'Waiting for payment',
  proof_submitted: 'Receipt being checked', confirmed: 'Payment confirmed', waived: 'No fee'
};
const STAFF_PAYMENT_LABELS = { ...PAYMENT_LABELS, awaiting_assessment: 'Fee needed', proof_submitted: 'Payment to confirm' };
const paymentTone = (status) => ({ confirmed: 'ok', waived: 'ok', not_required: 'neutral', proof_submitted: 'warn', awaiting_payment: 'warn', awaiting_assessment: 'neutral' }[status] || 'neutral');

function statusTone(status) {
  if (['approved', 'completed', 'applied', 'ready_for_pickup', 'released'].includes(status)) return 'ok';
  if (['needs_correction', 'rejected', 'declined', 'discarded', 'not_collected'].includes(status)) return 'bad';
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
              <span><strong>{entry.type === 'mfa_code' ? 'Sign-in code' : entry.type.replaceAll('_', ' ')}</strong><small>{entry.to} · {formatDate(entry.createdAt)}</small></span>
              {entry.type === 'mfa_code' ? <code>{entry.code}</code> : <a href={entry.link}>Open link</a>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AuthCard({ onAuth, setMessage }) {
  const emailMode = useEmailMode();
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
        if (data.mfaError) setMessage(data.mfaError);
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
  const buttons = { login: 'Log in', register: 'Create account', forgot: 'Send reset link' };

  return (
    <section className="auth-card card">
      <h2>{titles[mode]}</h2>
      <p className="muted">
        {mode === 'forgot' && (emailMode === 'simulated' ? 'In simulated mode, the reset link appears in the Dev Outbox.' : 'Enter your account email and we will send you a link to choose a new password.')}
        {mode === 'login' && 'Log in with the email and password you registered with.'}
        {mode === 'register' && 'Start with your name and email. You will complete your record after you confirm your email.'}
      </p>
      <form onSubmit={submit} className="form">
        {mode === 'register' && (
          <div className="form-row">
            <label>First name<input required autoComplete="given-name" value={form.firstName} onChange={update('firstName')} /></label>
            <label>Last name<input required autoComplete="family-name" value={form.lastName} onChange={update('lastName')} /></label>
          </div>
        )}
        <label>Email<input type="email" autoComplete="email" required value={form.email} onChange={update('email')} /></label>
        {mode !== 'forgot' && (
          <label>Password
            <input type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} minLength={mode === 'register' ? 12 : undefined} required value={form.password} onChange={update('password')} />
            {mode === 'register' && <small>At least 12 characters. A short sentence is easy to remember.</small>}
          </label>
        )}
        {mode === 'register' && (
          <label className="check"><input type="checkbox" required checked={form.consentAccepted} onChange={update('consentAccepted')} /> <span>I have read and agree to the <a href="/privacy" target="_blank" rel="noopener">privacy notice and terms of use</a> (opens in a new tab).</span></label>
        )}
        <button disabled={busy}>{busy ? 'Working…' : buttons[mode]}</button>
      </form>
      {needsVerification && <button type="button" className="link-button" onClick={resend}>Send a new verification link</button>}
      <div className="auth-links">
        {mode === 'login' && emailMode !== 'off' && <button type="button" className="link-button" onClick={() => setMode('forgot')}>Forgot password?</button>}
        {mode === 'login' && emailMode === 'off' && <small className="muted">Forgot your password? Contact the Registrar / Alumni Office.</small>}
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
      <ol className="progress" aria-label="Verification steps">
        {steps.map((step, index) => <li key={step} className={index <= reached ? 'active' : ''}>{step}{index <= reached && <span className="sr-only"> (done)</span>}</li>)}
      </ol>
      <p className="muted">Current status: <Pill tone={statusTone(status)}>{RECORD_STATUS_LABELS[status] || status}</Pill></p>
    </div>
  );
}

const EMPTY_RECORD = {
  firstName: '', middleName: '', lastName: '', nameSuffix: '', formerOrMaidenName: '', dateOfBirth: '',
  studentAlumniId: '', academicStatus: '', collegeDepartmentProgram: '', yearAdmitted: '', graduationYear: '',
  mobileNumber: '', currentAddress: '', alternateEmail: '', verificationMethod: 'registrar_record_match', userMessage: ''
};

const WIZARD_STEPS = [
  { key: 'personal', label: 'Personal details' },
  { key: 'academic', label: 'Academic details' },
  { key: 'contact', label: 'Contact details' },
  { key: 'verify', label: 'Verify and submit' }
];
const REQUIRED_RECORD_FIELDS = ['firstName', 'lastName', 'dateOfBirth', 'studentAlumniId', 'academicStatus', 'collegeDepartmentProgram', 'graduationYear'];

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

  async function submit() {
    setBusy(true);
    try { setMessage((await post('/records/me/submit', form)).message); await reload(); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  const [step, setStep] = useState(0);
  const formRef = React.useRef(null);
  const stepHeadingRef = React.useRef(null);
  const lastStep = WIZARD_STEPS.length - 1;
  const goTo = (index) => { setStep(index); requestAnimationFrame(() => stepHeadingRef.current?.focus()); };
  function onFormSubmit(event) {
    event.preventDefault();
    if (step < lastStep) goTo(step + 1); // the browser has already checked this step's required fields
    else submit();
  }
  const requiredDone = REQUIRED_RECORD_FIELDS.filter((key) => String(form[key] || '').trim()).length;

  const field = (label, key, { type = 'text', required = false, autoComplete, hint } = {}) => (
    <label>
      <span>{label}{required && <span className="required" aria-hidden="true"> *</span>}</span>
      <input type={type} required={required} autoComplete={autoComplete} value={form[key] || ''} onChange={update(key)} />
      {hint && <small>{hint}</small>}
    </label>
  );
  const contactFields = (
    <>
      {field('Mobile number', 'mobileNumber', { type: 'tel', autoComplete: 'tel' })}
      <label>Current address<textarea autoComplete="street-address" value={form.currentAddress || ''} onChange={update('currentAddress')} /></label>
      {field('Alternate email', 'alternateEmail', { type: 'email', autoComplete: 'email', hint: 'Optional. A second address in case you lose access to your main one.' })}
    </>
  );

  let heading = 'Complete your record';
  if (approved) heading = 'Your record';
  else if (underReview) heading = 'Record submitted';
  else if (status === 'needs_correction') heading = 'Review Staff feedback';

  const rows = recordRows(form);
  const readOnlyRows = (list) => (
    <dl className="rows">
      {list.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ? value : <span className="not-provided">Not provided</span>}</dd></div>)}
    </dl>
  );

  return (
    <section className="card" id="record-wizard">
      <div className="card-heading">
        <div>
          <h2>{heading}</h2>
          <p className="muted">
            {approved && 'Your record is approved. You can update your contact details. Other changes need a correction request.'}
            {underReview && 'Staff are reviewing your record. It cannot be edited until they finish.'}
            {!identityLocked && 'Four short steps. Your draft saves automatically as you type, so you can stop and come back.'}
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

      {underReview && readOnlyRows(rows)}

      {approved && (
        <>
          {readOnlyRows(rows.slice(0, 8))}
          <h3>Contact details</h3>
          <form className="form" onSubmit={(event) => { event.preventDefault(); saveDraft(); }}>
            {contactFields}
            <div className="button-row"><button disabled={busy}>Save contact details</button></div>
          </form>
        </>
      )}

      {!identityLocked && (
        <>
          <ol className="wizard-steps" aria-label="Record steps">
            {WIZARD_STEPS.map((item, index) => (
              <li key={item.key}>
                <button type="button" aria-current={index === step ? 'step' : undefined} onClick={() => goTo(index)}>{item.label}</button>
              </li>
            ))}
          </ol>
          <p className="muted small" id="record-meter-label">{requiredDone} of {REQUIRED_RECORD_FIELDS.length} required fields filled in. Fields marked <span className="required">*</span> are required.</p>
          <div className="wizard-meter" role="progressbar" aria-labelledby="record-meter-label" aria-valuemin={0} aria-valuemax={REQUIRED_RECORD_FIELDS.length} aria-valuenow={requiredDone}>
            <span style={{ width: `${(requiredDone / REQUIRED_RECORD_FIELDS.length) * 100}%` }} />
          </div>

          <form ref={formRef} onSubmit={onFormSubmit} className="form">
            <fieldset className="form-section">
              <legend ref={stepHeadingRef} tabIndex={-1}>Step {step + 1} of {WIZARD_STEPS.length}: {WIZARD_STEPS[step].label}</legend>
              {step === 0 && (
                <>
                  <div className="form-row">{field('First name', 'firstName', { required: true, autoComplete: 'given-name' })}{field('Last name', 'lastName', { required: true, autoComplete: 'family-name' })}</div>
                  <div className="form-row">{field('Middle name', 'middleName', { autoComplete: 'additional-name' })}{field('Name suffix', 'nameSuffix', { autoComplete: 'honorific-suffix', hint: 'For example, Jr. or III.' })}</div>
                  {field('Former or maiden name', 'formerOrMaidenName', { hint: 'Only if your school records use a different name.' })}
                  {field('Date of birth', 'dateOfBirth', { type: 'date', required: true, autoComplete: 'bday' })}
                </>
              )}
              {step === 1 && (
                <>
                  <div className="form-row">
                    {field('Student / alumni ID', 'studentAlumniId', { required: true, hint: 'As printed on your school ID or records.' })}
                    <label>
                      <span>Status<span className="required" aria-hidden="true"> *</span></span>
                      <select required value={form.academicStatus || ''} onChange={update('academicStatus')}>
                        <option value="">Choose one</option>
                        <option value="graduating_student">Graduating student</option>
                        <option value="alumnus">Alumnus</option>
                      </select>
                    </label>
                  </div>
                  {field('College / department and program', 'collegeDepartmentProgram', { required: true, hint: 'For example, College of Engineering, BS Civil Engineering.' })}
                  <div className="form-row">{field('Year admitted', 'yearAdmitted', { type: 'number' })}{field('Graduation year (or expected)', 'graduationYear', { type: 'number', required: true })}</div>
                </>
              )}
              {step === 2 && (
                <>
                  <p className="muted small">All optional. Staff use these only to reach you about your requests.</p>
                  {contactFields}
                </>
              )}
              {step === 3 && (
                <>
                  <label>How should Staff verify you?
                    <select value={form.verificationMethod} onChange={update('verificationMethod')}>
                      {Object.entries(METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  {form.verificationMethod === 'registrar_record_match' && <p className="muted small">Staff compare your details with the Registrar's records. No document is needed when everything matches.</p>}
                  {form.verificationMethod === 'supporting_document' && <DocumentsSection setMessage={setMessage} />}
                  {form.verificationMethod === 'in_person' && <p className="muted small">Visit the Registrar / Alumni Office with a valid ID after submitting. Check closure days before your visit.</p>}
                  <label>Message to Staff (optional)<textarea value={form.userMessage} onChange={update('userMessage')} /></label>
                  <h3>Check your details</h3>
                  {readOnlyRows(rows)}
                </>
              )}
            </fieldset>
            <div className="wizard-nav">
              <div className="button-row">
                {step > 0 && <button type="button" className="secondary" onClick={() => goTo(step - 1)}>Back</button>}
                <button type="button" className="secondary" disabled={busy} onClick={saveDraft}>Save draft</button>
              </div>
              {step < lastStep
                ? <button>Next: {WIZARD_STEPS[step + 1].label}</button>
                : <button disabled={busy || resubmissionBlocked}>{busy ? 'Submitting…' : status === 'needs_correction' ? 'Resubmit with corrections' : 'Submit for verification'}</button>}
            </div>
          </form>
        </>
      )}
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
      const result = await sendDocument(file, documentType);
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

/** The requester's side of the fee: what to pay, where, and the official receipt form. The site never takes payments. */
function PaymentBox({ request, meta, onChanged, setMessage }) {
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

/** Staff side: set or change the fee, and confirm or reject the receipt the requester sent. */
function StaffPaymentPanel({ summary, busy, act }) {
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
const PAYMENT_DONE = ['not_required', 'confirmed', 'waived'];

function MyRequests({ requests, fileRequests = [], archivedCount = 0, includeArchived = false, onToggleArchived, onCancelFile, setMessage, meta, onChanged }) {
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

// Features already built. Sharing and privacy preferences are not specified yet.
const AVAILABLE_FEATURES = ['file_requests', 'corrections'];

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
                    <small>{closureDates(closure)} · {closureTimeText(closure)}{closure.details ? ` · ${closure.details}` : ''}</small>
                  </span>
                  {hitsPickup ? <Pill tone="bad">Affects your pickup</Pill> : <Pill tone={closure.fullDay ? 'warn' : 'neutral'}>{closure.fullDay ? 'Closed' : closure.kind === 'closed_between' ? 'Partly unavailable' : 'Reduced hours'}</Pill>}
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
              const label = `${formatDay(day)}${closure ? `: ${closure.title}, ${closureTimeText(closure).toLowerCase()}` : officeDay ? '' : ', office closed'}${pickupDates.includes(day) ? ', your Pickup Date' : ''}`;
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

function UserArea({ user, page = 'overview', navigate, setMessage, showLoginPrompt = false, onLoginPromptShown }) {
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
    const paid = ['proof_submitted', 'confirmed'].includes(request.paymentStatus);
    if (!window.confirm(`Cancel ${request.referenceNumber}? You can make a new request later.${paid ? ' You already sent a payment: ask the Registrar / Alumni Office about a refund.' : ''}`)) return;
    try { setMessage((await post(`/file-requests/${request.id}/cancel`)).message); await reload(); }
    catch (error) { setMessage(error.message); await reload(); }
  }

  // Shown once after each login, only to Users: Staff who are not alumni are never forced through it.
  useEffect(() => {
    if (!state || !showLoginPrompt) return;
    onLoginPromptShown?.();
    if (user.role === 'user' && state.recordStatus !== 'approved') setDialogOpen(true);
  }, [state, showLoginPrompt]);

  if (!state) return <LoadingCard label="Loading your record…" />;
  const prompt = recordPromptContent(state);
  const approved = state.recordStatus === 'approved';
  const goToRecord = () => navigate('record');
  const openFiles = state.fileRequests.filter((request) => ['pending', 'ongoing', 'ready_for_pickup'].includes(request.status)).length;
  const openAccount = state.requests.filter((request) => ['pending', 'under_review', 'needs_correction'].includes(request.status)).length;
  const dialog = dialogOpen && <RecordPromptDialog content={prompt} onAction={goToRecord} onClose={() => setDialogOpen(false)} />;

  if (page === 'record') {
    return (
      <>
        {dialog}
        <RecordWizard user={user} state={state} reload={reload} setMessage={setMessage} />
        {approved && <CorrectionForm record={state.record} requests={state.requests} setMessage={setMessage} onCreated={reload} />}
      </>
    );
  }

  if (page === 'requests') {
    return (
      <>
        {dialog}
        <PickupReminders fileRequests={state.fileRequests} meta={meta} closures={closureData?.closures} />
        {approved
          ? <FileRequestForm meta={meta} fileRequests={state.fileRequests} onCreated={reload} setMessage={setMessage} />
          : user.role === 'user' && <RecordPrompt content={{ ...(prompt || {}), title: 'File requests are locked', body: ['submitted', 'under_review'].includes(state.recordStatus) ? 'You can request files as soon as Staff approve your record.' : 'You can request files once Staff approve your record. Finish and submit it first.' }} onAction={goToRecord} />}
        <MyRequests requests={state.requests} fileRequests={state.fileRequests} archivedCount={state.archivedCount} includeArchived={includeArchived} onToggleArchived={setIncludeArchived} onCancelFile={cancelFile} setMessage={setMessage} meta={meta} onChanged={reload} />
      </>
    );
  }

  if (page === 'account') {
    return (
      <>
        <section className="card">
          <h2>Your account</h2>
          <dl className="rows">
            <div><dt>Name</dt><dd>{[user.firstName, user.lastName].filter(Boolean).join(' ') || '—'}</dd></div>
            <div><dt>Email</dt><dd>{user.email}</dd></div>
            <div><dt>Role</dt><dd>{ROLE_LABELS[user.role]}</dd></div>
            <div><dt>Account status</dt><dd><Pill tone={user.accountStatus === 'active' ? 'ok' : 'bad'}>{accountStatusLabel(user.accountStatus)}</Pill></dd></div>
            <div><dt>Verification</dt><dd><Pill tone={statusTone(state.recordStatus)}>{RECORD_STATUS_LABELS[state.recordStatus] || state.recordStatus}</Pill></dd></div>
          </dl>
        </section>
        <AccountSettings user={user} setMessage={setMessage} onChanged={reload} />
      </>
    );
  }

  return (
    <>
      {dialog}
      <RecordPrompt content={prompt} onAction={goToRecord} />
      <PickupReminders fileRequests={state.fileRequests} meta={meta} closures={closureData?.closures} />
      <section className="grid">
        <article className="card"><h2>Verification progress</h2><ProgressBar status={state.recordStatus} /></article>
        <article className="card">
          <h2>Your requests</h2>
          <dl className="rows">
            <div><dt>Open file requests</dt><dd>{openFiles}</dd></div>
            <div><dt>Open account requests</dt><dd>{openAccount}</dd></div>
          </dl>
          <div className="button-row" style={{ marginTop: 16 }}><button type="button" className="secondary" onClick={() => navigate('requests')}>View my requests</button></div>
        </article>
      </section>
      {user.role === 'user' && <LockedFeatures approved={approved} onLockedClick={() => setDialogOpen(true)} onOpen={(key) => navigate(key === 'corrections' ? 'record' : 'requests')} />}
      <AnnouncementsFeed announcements={announcements} />
      {closureData && <ClosureDaysCard data={closureData} pickupDates={state.fileRequests.filter((request) => request.status === 'ready_for_pickup').map((request) => request.pickupDate)} />}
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
    ['Date of birth', formatBirthDate(record.dateOfBirth)],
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

/** Suspend or reactivate an account (Final Draft, Sections 4.1 and 5.7). The server decides who may do it. */
function SuspendControl({ userId, accountStatus, suspensionReason, onDone, setMessage }) {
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
function InternalNotes({ requestId, notes = [], onAdded, setMessage }) {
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

const ACCOUNT_TYPE_FILTERS = [{ key: '', label: 'All types' }, ...Object.entries(REQUEST_TYPE_LABELS).map(([key, label]) => ({ key, label }))];

/**
 * Views inside a Staff page. Wide screens: segmented buttons, split into labelled groups.
 * Phones: when there are more than four views, one labelled dropdown (with the same groups) replaces them.
 */
function ViewSwitcher({ label, groups, value, onChange, compact = false }) {
  const options = groups.flatMap((group) => group.options);
  const text = (option) => `${option.label}${option.count ? ` (${option.count})` : ''}`;
  const collapses = options.length > 4;
  return (
    <div className={`view-switcher${collapses ? ' collapses' : ''}${compact ? ' compact' : ''}`}>
      <div className="view-groups" role="group" aria-label={label}>
        {groups.map((group, index) => (
          <div key={group.title || index} className="view-group" role={group.title ? 'group' : undefined} aria-label={group.title || undefined}>
            {group.title && <span className="view-group-label" aria-hidden="true">{group.title}</span>}
            <div className="tabs">
              {group.options.map((option) => (
                <button key={option.key} type="button" aria-pressed={value === option.key} className={value === option.key ? 'tab active' : 'tab'} onClick={() => onChange(option.key)}>{text(option)}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {collapses && (
        <label className="view-select">{label}
          <select value={value} onChange={(event) => onChange(event.target.value)}>
            {groups.map((group, index) => (group.title
              ? <optgroup key={group.title} label={group.title}>{group.options.map((option) => <option key={option.key} value={option.key}>{text(option)}</option>)}</optgroup>
              : group.options.map((option) => <option key={option.key || index} value={option.key}>{text(option)}</option>)))}
          </select>
        </label>
      )}
    </div>
  );
}

function AccountRequestsPanel({ currentUser, setMessage }) {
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

/* ------------------------------------------------------------------ staff: file requests */

const FILE_VIEWS = [
  { key: 'pending', label: 'Pending' },
  { key: 'ongoing', label: 'Ongoing' },
  { key: 'ready_for_pickup', label: 'Ready for Pickup' },
  { key: 'not_collected', label: 'Not Collected' },
  { key: 'payment', label: 'Payments to confirm', countKey: 'proof_submitted' },
  { key: 'fee', label: 'Fee needed', countKey: 'awaiting_assessment' },
  { key: 'mine', label: 'My Claimed Requests' },
  { key: 'handled', label: 'Handled by Me' },
  { key: 'closed', label: 'Closed' }
];
const FILE_VIEW_GROUPS = [
  { title: 'Queue', keys: ['pending', 'ongoing', 'ready_for_pickup', 'not_collected'] },
  { title: 'Payments', keys: ['payment', 'fee'] },
  { title: 'Yours', keys: ['mine', 'handled'] },
  { title: 'History', keys: ['closed'] }
];

/** Client-side copy of the server's Pickup Date rule, so Staff see the problem before saving. */
function pickupDateHint(value, meta) {
  if (!value || !meta) return '';
  if (value < meta.today) return 'That date is in the past.';
  const [year, month, day] = value.split('-').map(Number);
  if (!meta.officeHours.days.includes(new Date(year, month - 1, day).getDay())) return 'The office is closed that day. Choose an office day.';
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
      <ViewSwitcher label="Show" groups={[{ options: ANNOUNCEMENT_VIEWS }]} value={view} onChange={setView} />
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
const EMPTY_CLOSURE = { title: '', details: '', startDate: '', endDate: '', kind: 'full_day', openTime: '08:00', closeTime: '12:00' };

function ClosureEditor({ initial, today, onSaved, onCancel, setMessage }) {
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
      <ViewSwitcher label="Show" groups={[{ options: CLOSURE_VIEWS }]} value={view} onChange={setView} />
      {data.closures.length === 0 ? <p className="empty">Nothing here.</p> : (
        <ul className="list">
          {data.closures.map((closure) => (
            <li key={closure.id}>
              <div className="list-row">
                <span>
                  <strong>{closure.title}</strong>
                  <small>
                    {closureDates(closure)} · {closureTimeText(closure)}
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
                <small>{ROLE_LABELS[account.role]}{account.accountStatus === 'suspended' ? ' · SUSPENDED' : ''}{account.positionTitle ? ` · ${account.positionTitle}` : ''}{account.role === 'staff' ? ` · ${PERMISSIONS.filter((p) => account.permissions[p.key]).map((p) => p.label).join(', ') || 'no permissions'}` : ''}{account.role === 'staff' && !account.confidentialityAcknowledged ? ' · notice not yet acknowledged' : ''}{account.role === 'super_admin' ? ' · permanent, cannot be removed or suspended' : ''}</small>
              </span>
              {account.role === 'staff' && account.id !== currentUser.id && (
                <span className="button-row">
                  <button type="button" className="secondary" onClick={() => { setEditing(account.id); setEditPermissions(account.permissions); }}>Edit permissions</button>
                  <button type="button" className="danger" onClick={() => run('/staff/remove', { userId: account.id })}>Remove Staff</button>
                </span>
              )}
            </div>
            {account.role === 'staff' && account.id !== currentUser.id && <div className="inset"><SuspendControl userId={account.id} accountStatus={account.accountStatus} onDone={load} setMessage={setMessage} /></div>}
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

/* ------------------------------------------------------------------ Phase 5: data rights, account settings, audit, settings */

// Mirrors the server's CORRECTION_FIELDS (Final Draft, Section 9.2). Name and date-of-birth changes need a document.
const CORRECTION_FIELD_OPTIONS = [
  { key: 'firstName', label: 'First name', document: true },
  { key: 'middleName', label: 'Middle name', document: true },
  { key: 'lastName', label: 'Last name', document: true },
  { key: 'nameSuffix', label: 'Suffix', document: true },
  { key: 'formerOrMaidenName', label: 'Former or maiden name', document: true },
  { key: 'dateOfBirth', label: 'Date of birth', document: true, input: 'date' },
  { key: 'studentAlumniId', label: 'Student / alumni ID' },
  { key: 'academicStatus', label: 'Status (graduating student or alumnus)', input: 'status' },
  { key: 'collegeDepartmentProgram', label: 'College / department and program' },
  { key: 'yearAdmitted', label: 'Year admitted', input: 'year' },
  { key: 'graduationYear', label: 'Graduation year', input: 'year' }
];
const CORRECTION_DOCUMENT_TYPES = {
  marriage_certificate: 'Marriage certificate', court_order: 'Court order', birth_certificate: 'Birth certificate',
  school_id: 'School ID', alumni_id: 'Alumni ID', diploma: 'Diploma', other_correction_proof: 'Other proof for a correction'
};
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function displayValue(key, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'academicStatus') return value === 'alumnus' ? 'Alumnus' : value === 'graduating_student' ? 'Graduating student' : value;
  if (key === 'dateOfBirth') return formatBirthDate(String(value));
  return String(value);
}

/** Sends the file straight to private storage with a short-lived link, then asks the server to check and save it. */
async function sendDocument(file, documentType, purpose = 'verification') {
  const { uploadUrl, ticket } = await post('/records/me/documents/upload-url', { contentType: file.type, documentType, purpose, byteSize: file.size, filename: encodeURIComponent(file.name) });
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type, 'x-upsert': 'false' }, body: file });
  if (!put.ok) throw new Error('The file could not be uploaded. Try again.');
  return post('/records/me/documents/complete', { ticket });
}

async function uploadDocument(file, documentType, purpose) {
  return (await sendDocument(file, documentType, purpose)).document;
}

async function downloadDataCopy(request, setMessage) {
  try {
    const response = await fetch(`${API}/data-exports/${request.id}`, { credentials: 'include' });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Download failed.');
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `scholars-records-${request.referenceNumber}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { setMessage(error.message); }
}

function ConfirmEmailPage() {
  const [state, setState] = useState({ busy: true, message: '', ok: false });
  const started = React.useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = new URLSearchParams(window.location.search).get('token');
    post('/auth/confirm-email-change', { token })
      .then((data) => setState({ busy: false, message: data.message, ok: true }))
      .catch((error) => setState({ busy: false, message: error.message, ok: false }));
  }, []);
  return (
    <section className="card narrow">
      <p className="eyebrow">EMAIL CHANGE</p>
      <h2>{state.busy ? 'Confirming your new email…' : state.ok ? 'Email changed' : 'Could not change your email'}</h2>
      {!state.busy && <p className={state.ok ? 'message' : 'message message-bad'}>{state.message}</p>}
      {!state.busy && <a href="/">Go to Scholars Records</a>}
    </section>
  );
}

function AccountSettings({ user, setMessage, onChanged }) {
  const emailMode = useEmailMode();
  const [account, setAccount] = useState(null);
  const [emailForm, setEmailForm] = useState({ newEmail: '', currentPassword: '' });
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [deletionForm, setDeletionForm] = useState({ open: false, message: '', currentPassword: '', understood: false });
  const [busy, setBusy] = useState('');
  const load = useCallback(() => api('/account').then(setAccount).catch((error) => setMessage(error.message)), [setMessage]);
  useEffect(() => { load(); }, [load]);

  async function run(key, work) {
    setBusy(key);
    try { setMessage((await work()).message); await load(); onChanged?.(); return true; }
    catch (error) { setMessage(error.message); return false; }
    finally { setBusy(''); }
  }

  if (!account) return <LoadingCard label="Loading account settings…" />;
  const passwordMismatch = passwordForm.confirm && passwordForm.newPassword !== passwordForm.confirm;
  return (
    <section className="card" id="account-settings">
      <h2>Account settings</h2>
      <div className="settings-grid">
        <div>
          <h3>Email</h3>
          <p className="muted small">You log in with <strong>{account.email}</strong>.</p>
          {account.pendingEmail && (
            <div className="info-box">
              <p>Waiting for you to confirm <strong>{account.pendingEmail}</strong>. Open the link sent there; until then your current email stays in use.</p>
              <button type="button" className="secondary" disabled={busy === 'cancel-email'} onClick={() => run('cancel-email', () => api('/account/email/pending', { method: 'DELETE' }))}>Cancel email change</button>
            </div>
          )}
          {emailMode === 'off' ? <p className="muted small">Changing your email needs a confirmation email, which is not available yet. Contact the Registrar / Alumni Office.</p> : (
          <form className="form" onSubmit={async (event) => { event.preventDefault(); if (await run('email', () => post('/account/email', emailForm))) setEmailForm({ newEmail: '', currentPassword: '' }); }}>
            <label>New email<input type="email" value={emailForm.newEmail} onChange={(e) => setEmailForm({ ...emailForm, newEmail: e.target.value })} autoComplete="email" /></label>
            <label>Current password<input type="password" value={emailForm.currentPassword} onChange={(e) => setEmailForm({ ...emailForm, currentPassword: e.target.value })} autoComplete="current-password" /></label>
            <div className="button-row"><button type="submit" className="secondary" disabled={busy === 'email' || !emailForm.newEmail || !emailForm.currentPassword}>Send verification link</button></div>
          </form>)}
        </div>
        <div>
          <h3>Password</h3>
          <form className="form" onSubmit={async (event) => { event.preventDefault(); if (await run('password', () => post('/account/password', passwordForm))) setPasswordForm({ currentPassword: '', newPassword: '', confirm: '' }); }}>
            <label>Current password<input type="password" value={passwordForm.currentPassword} onChange={(e) => setPasswordForm({ ...passwordForm, currentPassword: e.target.value })} autoComplete="current-password" /></label>
            <label>New password (at least 12 characters)<input type="password" value={passwordForm.newPassword} onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })} autoComplete="new-password" minLength={12} /></label>
            <label>Repeat new password<input type="password" value={passwordForm.confirm} onChange={(e) => setPasswordForm({ ...passwordForm, confirm: e.target.value })} autoComplete="new-password" aria-invalid={Boolean(passwordMismatch)} /></label>
            {passwordMismatch && <p className="field-error">The new passwords do not match.</p>}
            <div className="button-row"><button type="submit" className="secondary" disabled={busy === 'password' || !passwordForm.currentPassword || passwordForm.newPassword.length < 12 || passwordForm.newPassword !== passwordForm.confirm}>Change password</button></div>
          </form>
        </div>
      </div>

      <h3>Your data</h3>
      <div className="settings-grid">
        <div>
          <p className="muted small">Get a copy of the personal data this system holds about you. Staff prepare it, then you can download it from My Requests for a limited time.</p>
          <button type="button" className="secondary" disabled={busy === 'copy' || account.openDataCopy} onClick={() => run('copy', () => post('/account-requests/data-copy'))}>{account.openDataCopy ? 'Copy requested' : 'Request a copy of my data'}</button>
        </div>
        <div>
          <p className="muted small">Deleting your account erases your name, record, contact details, and documents. Request numbers and history stay, shown as "Deleted user". This cannot be undone.</p>
          {account.openDeletion ? <p className="info-box">Your deletion request is waiting for Staff. You can keep using your account until then.</p>
            : account.deletionBlockers.length ? (
              <div className="info-box"><p><strong>You cannot request deletion yet:</strong></p><ul>{account.deletionBlockers.map((text) => <li key={text}>{text}</li>)}</ul></div>
            ) : !deletionForm.open ? (
              <button type="button" className="danger" onClick={() => setDeletionForm({ ...deletionForm, open: true })}>Request account deletion…</button>
            ) : (
              <form className="form inset" onSubmit={async (event) => {
                event.preventDefault();
                if (await run('delete', () => post('/account-requests/deletion', { message: deletionForm.message, currentPassword: deletionForm.currentPassword }))) setDeletionForm({ open: false, message: '', currentPassword: '', understood: false });
              }}>
                <label>Anything Staff should know (optional)<textarea value={deletionForm.message} onChange={(e) => setDeletionForm({ ...deletionForm, message: e.target.value })} maxLength={1000} /></label>
                <label>Current password<input type="password" value={deletionForm.currentPassword} onChange={(e) => setDeletionForm({ ...deletionForm, currentPassword: e.target.value })} autoComplete="current-password" /></label>
                <label className="check"><input type="checkbox" checked={deletionForm.understood} onChange={(e) => setDeletionForm({ ...deletionForm, understood: e.target.checked })} /> I understand my personal data will be erased once Staff complete this request.</label>
                <div className="button-row">
                  <button type="submit" className="danger" disabled={busy === 'delete' || !deletionForm.understood || !deletionForm.currentPassword}>Send deletion request</button>
                  <button type="button" className="secondary" onClick={() => setDeletionForm({ open: false, message: '', currentPassword: '', understood: false })}>Cancel</button>
                </div>
              </form>
            )}
          {user.role !== 'user' && <p className="muted small">Staff and Super Admin accounts need their role removed by a Super Admin before deletion.</p>}
        </div>
      </div>
    </section>
  );
}

function CorrectionForm({ record, requests, setMessage, onCreated }) {
  const empty = { field: '', requestedValue: '', reason: '', documentType: '' };
  const [form, setForm] = useState(empty);
  const [file, setFile] = useState(null);
  const [uploaded, setUploaded] = useState(null);
  const [inputKey, setInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const pendingFields = new Set(requests.filter((item) => item.requestType === 'correction' && ['pending', 'under_review'].includes(item.status)).map((item) => item.correction?.field));
  const option = CORRECTION_FIELD_OPTIONS.find((item) => item.key === form.field);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      let documentId = null;
      if (option?.document) {
        // Reuse an upload from a failed attempt, so a retry does not upload the same file twice.
        documentId = uploaded?.file === file ? uploaded.id : (await uploadDocument(file, form.documentType, 'correction')).id;
        setUploaded({ file, id: documentId });
      }
      const result = await post('/corrections', { field: form.field, requestedValue: form.requestedValue, reason: form.reason, documentId });
      setMessage(result.message);
      setForm(empty);
      setFile(null);
      setUploaded(null);
      setInputKey((key) => key + 1);
      onCreated();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  const ready = form.field && String(form.requestedValue).trim() && form.reason.trim() && (!option?.document || (file && form.documentType));
  return (
    <section className="card" id="correction-form">
      <h2>Request a correction</h2>
      <p className="muted">Your approved name, date of birth, ID, program, and years are locked. Ask Staff to change one here. Contact details you can edit yourself in your record.</p>
      <form className="form" onSubmit={submit}>
        <div className="form-row">
          <label>Field to correct
            <select value={form.field} onChange={(e) => setForm({ ...empty, field: e.target.value, reason: form.reason })}>
              <option value="">Choose one</option>
              {CORRECTION_FIELD_OPTIONS.map((item) => <option key={item.key} value={item.key} disabled={pendingFields.has(item.key)}>{item.label}{pendingFields.has(item.key) ? ' (correction pending)' : ''}</option>)}
            </select>
          </label>
          {option && <div className="current-value"><span>Current value</span><strong>{displayValue(option.key, record?.[option.key])}</strong></div>}
        </div>
        {option && (
          <>
            <label>New value
              {option.input === 'status' ? (
                <select value={form.requestedValue} onChange={(e) => setForm({ ...form, requestedValue: e.target.value })}>
                  <option value="">Choose one</option>
                  <option value="graduating_student">Graduating student</option>
                  <option value="alumnus">Alumnus</option>
                </select>
              ) : (
                <input type={option.input === 'date' ? 'date' : option.input === 'year' ? 'number' : 'text'} value={form.requestedValue} onChange={(e) => setForm({ ...form, requestedValue: e.target.value })} min={option.input === 'year' ? 1940 : undefined} />
              )}
            </label>
            <label>Reason<textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} maxLength={1000} placeholder="For example: a typo in my approved record, or a legal name change after marriage." /></label>
            {option.document && (
              <div className="inset">
                <p className="muted small">A supporting document is required for a name or date-of-birth change (for example, a marriage certificate or court order). PDF, JPEG, or PNG, up to 5 MB.</p>
                <div className="form-row">
                  <label>Document type
                    <select value={form.documentType} onChange={(e) => setForm({ ...form, documentType: e.target.value })}>
                      <option value="">Choose one</option>
                      {Object.entries(CORRECTION_DOCUMENT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  <label>File<input key={inputKey} type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => { setFile(e.target.files?.[0] || null); setUploaded(null); }} /></label>
                </div>
              </div>
            )}
          </>
        )}
        <div className="button-row"><button type="submit" disabled={busy || !ready}>{busy ? 'Sending…' : 'Send correction request'}</button></div>
      </form>
    </section>
  );
}

/* ---- staff: audit history and account request decisions */

function humanize(action) {
  return action.replace(/_/g, ' ').replace(/^./, (char) => char.toUpperCase());
}

/** "feeAmount" → "Fee amount", "request_type" → "Request type". */
const keyLabel = (key) => key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (char) => char.toUpperCase());
const auditValue = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'object') return JSON.stringify(value);
  return typeof value === 'string' && /^[a-z]+(_[a-z]+)+$/.test(value) ? value.replace(/_/g, ' ') : String(value);
};

function auditSummary(entry) {
  const parts = Object.entries(entry.metadata || {})
    .filter(([key]) => key !== 'subjectUserId')
    .map(([key, value]) => `${keyLabel(key)}: ${auditValue(value)}`);
  if (entry.personal) parts.push(...Object.entries(entry.personal).map(([key, value]) => `${keyLabel(key)}: ${auditValue(value)}`));
  return parts.join(' · ');
}

function AuditEntries({ entries }) {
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

function AuditHistory({ path, currentUser, setMessage }) {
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

function AccountRequestDetail({ requestId, currentUser, onClose, onChanged, setMessage }) {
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

/* ---- Super Admin: system-wide audit log and system settings */

function AuditLogPanel({ setMessage }) {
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
    <section className="card">
      <div className="card-heading">
        <div><h2>System-wide audit log</h2><p className="muted">Every important action, newest first. Entries cannot be edited or deleted, and there is no export.</p></div>
        <button type="button" className="secondary" onClick={load}>Refresh</button>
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
      <AuditEntries entries={data.entries} />
      {data.nextBefore && <div className="button-row"><button type="button" className="secondary" onClick={more}>Load older entries</button></div>}
    </section>
  );
}

function RetentionTool({ setMessage }) {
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

function SystemSettingsPanel({ setMessage }) {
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
    <section className="card">
      <h2>System settings</h2>
      <p className="muted">Changes apply immediately and are written to the audit log. Times are in {form.timeZone}.</p>
      <form className="form" onSubmit={save}>
        <fieldset className="form-section">
          <legend>Office hours</legend>
          <p className="muted small">Users see these on the file request form. Pickup Dates can fall only on open days. Add a break to split a day into two sessions.</p>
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
        <fieldset className="form-section">
          <legend>File request fees and payment</legend>
          <p className="muted small">The site never takes payments. Requesters pay the University (cashier or its own payment portal), then enter their official receipt number, and Staff confirm it. Leave a fee empty to have Staff set the amount for each request. "Other" documents are always set by Staff.</p>
          <div className="form-row">
            <label>Transcript of Records, per copy (PHP)<input type="number" min={0} step="0.01" value={fees.transcript ?? ''} onChange={(e) => setFee('transcript', e.target.value)} placeholder="Staff set it" /></label>
            <label>Certificate of Graduation, per copy (PHP)<input type="number" min={0} step="0.01" value={fees.certificate_of_graduation ?? ''} onChange={(e) => setFee('certificate_of_graduation', e.target.value)} placeholder="Staff set it" /></label>
          </div>
          <label>Payment instructions shown to requesters<textarea maxLength={1000} value={form.paymentInstructions} onChange={(e) => setForm({ ...form, paymentInstructions: e.target.value })} /></label>
          <label>Payment page link (optional)<input type="url" value={form.paymentUrl} onChange={(e) => setForm({ ...form, paymentUrl: e.target.value })} placeholder="https://" /><small>For example, the University's online payment portal. Must start with https://.</small></label>
          {numberField('processingDays', rules.processing_days, 'Regular processing time (working days)', 'Counted from payment confirmation, skipping closed days. Used for the estimated ready date.')}
        </fieldset>
        <div className="form-row">
          {numberField('pickupWindowDays', rules.pickup_window_days, 'Pickup window (days)', 'After the Pickup Date, then Not Collected.')}
          {numberField('archiveAfterDays', rules.archive_after_days, 'Archive after (days)', 'In a final status.')}
        </div>
        <div className="form-row">
          {numberField('documentRetentionDays', rules.document_retention_days, 'Document retention (days)', 'After a final decision. Confirmed default: 90.')}
          {numberField('dataCopyDays', rules.data_copy_days, 'Data copy available (days)', 'How long a user can download their copy.')}
        </div>
        <label>Your password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        <div className="button-row"><button type="submit" disabled={busy || !password}>Save settings</button><button type="button" className="secondary" onClick={load}>Reset</button></div>
      </form>
      <RetentionTool setMessage={setMessage} />
    </section>
  );
}

/* ------------------------------------------------------------------ dashboards */

/** Shown to a new Staff member before any staff tool opens (Final Draft, Section 5.4 step 6). */
function ConfidentialityNotice({ user, setUser, setMessage }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  async function acknowledge() {
    setBusy(true);
    try {
      const data = await api('/staff/confidentiality/acknowledge', { method: 'POST' });
      setUser(data.user);
      setMessage('Thank you. Your staff tools are now open.');
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }
  return (
    <section className="card">
      <p className="eyebrow">YOU NOW HAVE STAFF ACCESS</p>
      <h2>Confidentiality and data handling</h2>
      <p>{user.firstName ? `${user.firstName}, the` : 'The'} Super Admin has given your account the Staff role{user.positionTitle ? ` (${user.positionTitle})` : ''}. Before your staff tools open, read and acknowledge how you must handle the records you will see.</p>
      <ul>
        <li>The records, requests and supporting documents in Scholars Records are personal information protected by the Data Privacy Act of 2012 (RA 10173).</li>
        <li>Open a record or document only when your work on a request needs it. Every view is logged with your name.</li>
        <li>Do not copy, download, photograph, print or share personal information outside the system, and do not discuss it with anyone who has no work reason to know it.</li>
        <li>Never look up yourself, relatives, friends or colleagues out of curiosity, and do not handle your own requests.</li>
        <li>Keep your password to yourself, log out on shared computers, and report a suspected leak or mistake to the Super Admin right away.</li>
        <li>Misuse can lead to removal of Staff access and to action under school policy and the law.</li>
      </ul>
      <label className="check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I have read this notice and will handle personal information as it describes.</label>
      <div className="button-row">
        <button type="button" disabled={!agreed || busy} onClick={acknowledge}>Acknowledge and continue</button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ privacy notice */

// Must match PRIVACY_NOTICE_VERSION on the server, which stores it with each consent.
const PRIVACY_NOTICE_VERSION = '2026-12-05-draft';

function PrivacyNotice() {
  return (
    <article className="card doc">
      <p className="eyebrow">Privacy notice and terms of use</p>
      <h1>How Scholars Records handles your personal information</h1>
      <p className="muted">Version {PRIVACY_NOTICE_VERSION} · December 5, 2026</p>
      <p className="draft-banner" role="note">Draft for review. This notice has not yet been approved by the school's Data Protection Officer, and some details may change before it is final.</p>

      <p>Scholars Records is the online records and verification portal of the Registrar / Alumni Office, for alumni and graduating students. This notice explains, in plain language, what personal information the portal collects, why, who can see it, how long it is kept, and what rights you have under the Data Privacy Act of 2012 (Republic Act No. 10173).</p>

      <h2>What we collect and why</h2>
      <table>
        <thead><tr><th scope="col">Information</th><th scope="col">Why we need it</th></tr></thead>
        <tbody>
          <tr><td>Email address, first and last name, and your password (stored only in a scrambled form that cannot be read back)</td><td>To create your account, let you log in, and email you about your account and requests.</td></tr>
          <tr><td>Your consent: which version of this notice you agreed to, and when</td><td>To show that you agreed before we collected anything else.</td></tr>
          <tr><td>Your record: full name, former or maiden name, date of birth, student or alumni ID, whether you are an alumnus or graduating student, college and program, year admitted and graduation year</td><td>To match you with the school's records and verify who you are.</td></tr>
          <tr><td>Contact details (optional): mobile number, current address, alternate email</td><td>To reach you about your requests.</td></tr>
          <tr><td>Supporting documents, only if you choose that way of being verified or need one for a correction</td><td>To verify you or support a correction. We keep the document type and the file. We never store full government ID numbers as separate data.</td></tr>
          <tr><td>Your requests (file requests, verification, corrections, deletion and data copies), their status history, and messages you write</td><td>To handle each request and let you track it.</td></tr>
          <tr><td>An activity log: who viewed a document or record, who changed something, and when</td><td>To protect your information and find out about misuse. The log cannot be edited.</td></tr>
        </tbody>
      </table>
      <p>We do not ask for employment, family or social media details, and we do not use your information for marketing.</p>

      <h2>Who can see your information</h2>
      <ul>
        <li><strong>You.</strong> You can see your record and every request you make.</li>
        <li><strong>Staff of the Registrar / Alumni Office</strong>, only for the parts their work needs (each Staff member has specific permissions). Staff must re-enter their password to open a supporting document, every view is logged with their name, and each Staff member acknowledges a confidentiality notice before their tools open.</li>
        <li><strong>The Super Admin</strong> (the school's IT administrator), who manages Staff access and the system.</li>
      </ul>
      <p>There is no public alumni directory. Other users cannot search for you or see anything about you. We do not sell your information or export it in bulk.</p>
      <p><strong>Service providers.</strong> The portal runs on hosting and database services (Vercel and Supabase) that store the information on our behalf, and sends email through Google's mail service. Your browser also loads the portal's fonts from Google Fonts. These providers process data only to run the service.</p>

      <h2>How long we keep it</h2>
      <ul>
        <li><strong>Supporting documents:</strong> deleted 90 days after the final decision on the request they belong to.</li>
        <li><strong>A copy of your data</strong> that you request: available to download for 7 days, then deleted.</li>
        <li><strong>File requests:</strong> moved to your archive 3 days after they close. They stay in your history.</li>
        <li><strong>Your account and record:</strong> kept while your account exists.</li>
        <li><strong>If you ask us to delete your account,</strong> your personal details, documents and messages are erased. Request reference numbers and the activity log are kept without anything that identifies you, so the office's records stay consistent. The office may decline a deletion request, with a reason, when the law or school policy requires it to keep a record.</li>
      </ul>

      <h2>How we protect it</h2>
      <ul>
        <li>All connections to the portal are encrypted.</li>
        <li>Supporting documents are kept in private storage and opened only through short-lived links.</li>
        <li>Roles and permissions are checked on the server for every action.</li>
        <li>Important actions are written to an activity log that cannot be changed.</li>
      </ul>

      <h2>Your rights</h2>
      <p>Under the Data Privacy Act you have the right to be informed, to access your information, to object, to have it corrected, to have it erased or blocked, to data portability, to be compensated for damages, and to file a complaint. In the portal you can:</p>
      <ul>
        <li>see your record and requests at any time;</li>
        <li>correct your contact details yourself, and ask for other corrections from <strong>My record</strong>;</li>
        <li>download a copy of your data, or ask for your account to be deleted, from <strong>Account</strong>.</li>
      </ul>
      <p>If you believe your information has been mishandled, contact the Registrar / Alumni Office. You may also file a complaint with the National Privacy Commission (privacy.gov.ph).</p>

      <h2>Contact</h2>
      <p>Registrar / Alumni Office. The contact details of the school's Data Protection Officer will be added here once confirmed. Until then, ask at the office in person.</p>

      <h2>Terms of use</h2>
      <ul>
        <li>Create one account for yourself and give accurate details. Do not register for someone else.</li>
        <li>Keep your password private and log out on shared computers.</li>
        <li>Do not try to see other people's information or get around the portal's controls. Misuse can lead to your account being suspended.</li>
        <li>The portal helps you request documents. Their release follows the office's rules, and the office may decline a request with a reason.</li>
        <li>If this notice changes in an important way, you will be asked to read and agree to it again.</li>
      </ul>
    </article>
  );
}

/* ------------------------------------------------------------------ app shell */

function useHashRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, '');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const navigate = useCallback((to) => { window.location.hash = `/${to}`; }, []);
  return [route, navigate];
}

const USER_PAGES = [
  { key: 'overview', label: 'Overview', subtitle: 'Your record, requests and office notices at a glance.' },
  { key: 'record', label: 'My record', subtitle: 'The details Staff use to verify you.' },
  { key: 'requests', label: 'My requests', subtitle: 'Request files and follow every request you have made.' },
  { key: 'account', label: 'Account', subtitle: 'Your sign-in details, your data rights, and account requests.' }
];
const STAFF_PAGES = [
  { key: 'staff/requests', label: 'Account Requests', permission: 'accountRequests', subtitle: 'Verification, correction, deletion and data-copy requests waiting for a decision.' },
  { key: 'staff/files', label: 'File Requests', permission: 'fileRequests', subtitle: 'Claim requests oldest first and prepare them for pickup.' },
  { key: 'staff/lookup', label: 'Record Lookup', permission: 'recordLookup', subtitle: 'Find a record by name or student / alumni ID.' },
  { key: 'staff/announcements', label: 'Announcements', permission: 'announcements', subtitle: 'Notices every user sees on their overview.' },
  { key: 'staff/closures', label: 'Closure Days', permission: 'closureDays', subtitle: 'Days the office is closed or has reduced hours.' }
];
const ADMIN_PAGES = [
  { key: 'admin/staff', label: 'Staff Accounts', subtitle: 'Decide who has Staff access and what each person can do.' },
  { key: 'admin/audit', label: 'Audit Log', subtitle: 'Every sensitive view, change and role action, oldest entries kept.' },
  { key: 'admin/settings', label: 'System Settings', subtitle: 'Office hours, file request fees and payment, pickup window and retention periods.' }
];
const ACK_PAGE = { key: 'staff/access', label: 'Staff access', subtitle: 'Read and acknowledge this notice to open your Staff tools.' };

function navGroupsFor(user) {
  const isAdmin = user.role === 'super_admin';
  const groups = [];
  if (user.role === 'staff' && !user.confidentialityAcknowledged) groups.push({ title: 'Staff', pages: [ACK_PAGE] });
  else if (user.role !== 'user') {
    const staffPages = STAFF_PAGES.filter((item) => isAdmin || user.permissions?.[item.permission]);
    if (staffPages.length) groups.push({ title: 'Office work', pages: staffPages });
  }
  if (isAdmin) groups.push({ title: 'Administration', pages: ADMIN_PAGES });
  groups.push({ title: user.role === 'user' ? 'Menu' : 'My account', pages: USER_PAGES });
  return groups;
}

function StaffPage({ page, user, setUser, setMessage }) {
  switch (page) {
    case 'staff/access': return <ConfidentialityNotice user={user} setUser={setUser} setMessage={setMessage} />;
    case 'staff/requests': return <AccountRequestsPanel currentUser={user} setMessage={setMessage} />;
    case 'staff/files': return <FileRequestsPanel currentUser={user} setMessage={setMessage} />;
    case 'staff/lookup': return <RecordLookupPanel currentUser={user} setMessage={setMessage} />;
    case 'staff/announcements': return <AnnouncementsPanel setMessage={setMessage} />;
    case 'staff/closures': return <ClosureDaysPanel currentUser={user} setMessage={setMessage} />;
    case 'admin/staff': return <StaffAccountsPanel currentUser={user} setMessage={setMessage} />;
    case 'admin/audit': return <AuditLogPanel setMessage={setMessage} />;
    case 'admin/settings': return <SystemSettingsPanel setMessage={setMessage} />;
    default: return null;
  }
}

function LoadingCard({ label = 'Loading…' }) {
  return (
    <div className="loading-card" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <span className="skeleton skeleton-title" aria-hidden="true" />
      <span className="skeleton" aria-hidden="true" />
      <span className="skeleton skeleton-short" aria-hidden="true" />
    </div>
  );
}

function Wordmark() {
  return (
    <a className="wordmark" href="/">
      <span className="wordmark-mark" aria-hidden="true">SR</span>
      <span className="wordmark-text">Scholars Records<small>Registrar / Alumni Office</small></span>
    </a>
  );
}

function AppHeader({ user, onLogout, menuOpen, onToggleMenu, emailMode }) {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <Wordmark />
        <div className="header-user">
          {user ? (
            <>
              <div className="header-user-name"><strong>{[user.firstName, user.lastName].filter(Boolean).join(' ') || user.email}</strong><span>{ROLE_LABELS[user.role]}</span></div>
              {onToggleMenu && (
                <button type="button" className="secondary menu-toggle" aria-expanded={menuOpen} aria-controls="side-nav" onClick={onToggleMenu}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
                  <span className="menu-label">Menu</span>
                </button>
              )}
              <button type="button" className="secondary" onClick={onLogout}>Log out</button>
            </>
          ) : emailMode === 'simulated' && <Pill tone="warn">Simulated email</Pill>}
        </div>
      </div>
    </header>
  );
}

function AppFooter() {
  return (
    <footer className="app-footer">
      <p>No public alumni directory. Your record is visible only to you and authorized Staff.</p>
      <p><a href="/privacy">Privacy notice and terms of use</a></p>
    </footer>
  );
}

const CHECK_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>;

function Landing({ onAuth, setMessage }) {
  return (
    <div className="landing">
      <section className="landing-intro">
        <p className="eyebrow">Registrar / Alumni Office</p>
        <h1>Your school records, in one secure place</h1>
        <p>For alumni and graduating students. Verify your record once, then request your documents and follow every request online.</p>
        <ul className="landing-points">
          <li>{CHECK_ICON}<span><strong>Get verified</strong>By record match, supporting document, or in person.</span></li>
          <li>{CHECK_ICON}<span><strong>Request files</strong>Transcript of Records, Certificate of Graduation, and more, for pickup at the office.</span></li>
          <li>{CHECK_ICON}<span><strong>Private by design</strong>No public directory. Only you and authorized Staff see your record.</span></li>
        </ul>
      </section>
      <div className="landing-side">
        <AuthCard onAuth={onAuth} setMessage={setMessage} />
        <DevOutbox />
      </div>
    </div>
  );
}

/** Second sign-in step for Staff and the Super Admin: a 6-digit code emailed for this login. */
function MfaCard({ user, setUser, onLogout, emailMode }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const inputRef = useRef(null);
  const simulated = emailMode === 'simulated';

  async function send() {
    setError('');
    try { setNotice((await post('/auth/mfa/send')).message); inputRef.current?.focus(); }
    catch (err) { setError(err.message); }
  }
  // A Staff role given during a session, or an expired code: send one straight away.
  useEffect(() => { if (!user.mfaCodeActive) send(); else inputRef.current?.focus(); }, []);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await post('/auth/mfa/verify', { code });
      setUser(data.user);
    } catch (err) {
      setError(err.message);
      if (err.code === 'MFA_TOO_MANY' || err.code === 'MFA_CODE_EXPIRED') setCode('');
    } finally { setBusy(false); }
  }

  return (
    <section className="card auth-card mfa-card" aria-labelledby="mfa-title">
      <p className="eyebrow">STAFF SIGN-IN</p>
      <h2 id="mfa-title">Enter your sign-in code</h2>
      <p>Because your account can see other people's records, we also check a code sent to <strong>{user.email}</strong>. It works for 10 minutes.</p>
      {simulated && <p className="muted">Email is simulated here: the code is in the Dev Outbox, and it is always 123456.</p>}
      <form onSubmit={submit} noValidate>
        <label>6-digit code
          <input ref={inputRef} className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required
            aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'mfa-error' : undefined} />
        </label>
        {error && <p id="mfa-error" className="field-error" role="alert">{error}</p>}
        {!error && notice && <p className="muted" role="status">{notice}</p>}
        <button type="submit" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Continue'}</button>
      </form>
      <div className="button-row">
        <button type="button" className="link-button" onClick={send}>Send a new code</button>
        <button type="button" className="link-button" onClick={onLogout}>Log out</button>
      </div>
      <p className="muted small">No email? Check your spam folder. If it still does not arrive, contact the Super Admin.</p>
    </section>
  );
}

function App() {
  const [user, setUser] = useState(null);
  const [message, setMessage] = useState('');
  const [checking, setChecking] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [route, navigate] = useHashRoute();
  // True right after a login or email verification, so the record prompt appears once per login.
  const emailMode = useEmailMode();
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
    const timer = setTimeout(() => setMessage(''), 7000);
    return () => clearTimeout(timer);
  }, [message]);

  const groups = user ? navGroupsFor(user) : [];
  const pages = groups.flatMap((group) => group.pages);
  const current = pages.find((item) => item.key === route) || pages[0];

  // On every page change: close the phone menu, go to the top, and move focus to the page title.
  useEffect(() => {
    if (!user) return;
    setMenuOpen(false);
    window.scrollTo(0, 0);
    document.getElementById('page-title')?.focus({ preventScroll: true });
  }, [current?.key]);

  async function logout() {
    await post('/auth/logout').catch(() => {});
    setUser(null);
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    setMessage('You are logged out.');
  }

  const toast = message && (
    <p className={`message toast${/\b(not|failed|error|invalid|required|cannot|could not)\b/i.test(message) ? ' message-bad' : ''}`} role="status">
      <span>{message}</span>
      <button type="button" className="secondary" onClick={() => setMessage('')} aria-label="Dismiss message">Close</button>
    </p>
  );
  const plainPage = (children) => (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <AppHeader user={null} emailMode={emailMode} />
      <main id="main" className="shell">{children}</main>
      <AppFooter />
      {toast}
    </>
  );

  if (checking) return plainPage(<LoadingCard label="Loading Scholars Records…" />);
  const path = window.location.pathname;
  if (path === '/privacy') return plainPage(<PrivacyNotice />);
  if (path === '/verify-email') return plainPage(<VerifyPage onAuth={onAuth} />);
  if (path === '/reset-password') return plainPage(<ResetPasswordPage />);
  if (path === '/confirm-email') return plainPage(<ConfirmEmailPage />);
  if (!user) return plainPage(<Landing onAuth={onAuth} setMessage={setMessage} />);
  if (user.mfaPending) return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <AppHeader user={user} onLogout={logout} emailMode={emailMode} />
      <main id="main" className="shell"><MfaCard user={user} setUser={setUser} onLogout={logout} emailMode={emailMode} /></main>
      <AppFooter />
      {toast}
    </>
  );

  const isUserPage = USER_PAGES.some((item) => item.key === current.key);
  const title = current.key === 'overview' ? `Welcome, ${user.firstName || 'back'}` : current.label;

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <AppHeader user={user} onLogout={logout} menuOpen={menuOpen} onToggleMenu={() => setMenuOpen((open) => !open)} emailMode={emailMode} />
      <div className="app-body">
        <nav id="side-nav" className={`side-nav${menuOpen ? ' open' : ''}`} aria-label="Main">
          {groups.map((group) => (
            <div className="nav-group" key={group.title}>
              {groups.length > 1 && <h2>{group.title}</h2>}
              <ul>
                {group.pages.map((item) => (
                  <li key={item.key}><a className="nav-link" href={`#/${item.key}`} aria-current={item.key === current.key ? 'page' : undefined}>{item.label}</a></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <main id="main" className="content">
          <div className="page-head">
            <h1 id="page-title" tabIndex={-1}>{title}</h1>
            {isUserPage || current.key === 'staff/access' ? <p className="subtitle">{current.subtitle}</p> : null}
          </div>
          {isUserPage
            ? <UserArea user={user} page={current.key} navigate={navigate} setMessage={setMessage} showLoginPrompt={justLoggedIn} onLoginPromptShown={() => setJustLoggedIn(false)} />
            : <div className="staff-page"><StaffPage page={current.key} user={user} setUser={setUser} setMessage={setMessage} /></div>}
        </main>
      </div>
      <AppFooter />
      {toast}
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
