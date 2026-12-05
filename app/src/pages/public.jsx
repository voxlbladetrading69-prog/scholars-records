import { ArrowLeft, ListChecks } from 'lucide-react';
import { LedgerBackground } from '../components/LedgerBackground.jsx';
import { PhotoSlot } from '../components/PhotoSlot.jsx';
import { ThemeSwitch } from '../components/ThemeSwitch.jsx';
import '../landing.css';
import { RequestSlip } from './landing.jsx';
import { HAVE_READY } from './landing-sections.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Wordmark } from '../components/ui.jsx';
import { useEmailMode, api, post } from '../lib/api.js';
import { formatDate, PRIVACY_NOTICE_VERSION } from '../lib/format.js';

export function DevOutbox() {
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

export function AuthCard({ onAuth, setMessage, initialMode = 'login' }) {
  const emailMode = useEmailMode();
  const [mode, setMode] = useState(initialMode);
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
      <h1 className="auth-card-title">{titles[mode]}</h1>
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

export function VerifyPage({ onAuth }) {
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
      <p className="detail-kind">Email confirmation</p>
      <h1 className="card-title">{status}</h1>
      <a className="link-button" href="/">Continue to Scholars Records</a>
    </section>
  );
}

export function ResetPasswordPage() {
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
      <p className="detail-kind">Account recovery</p>
      <h1 className="card-title">Choose a new password</h1>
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

export function ConfirmEmailPage() {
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
      <p className="detail-kind">Email change</p>
      <h1 className="card-title">{state.busy ? 'Confirming your new email…' : state.ok ? 'Email changed' : 'Could not change your email'}</h1>
      {!state.busy && <p className={state.ok ? 'message' : 'message message-bad'}>{state.message}</p>}
      {!state.busy && <a href="/">Go to Scholars Records</a>}
    </section>
  );
}

export function PrivacyNotice() {
  return (
    <article className="card doc">
      <p className="detail-kind">Privacy notice and terms of use</p>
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

/** Log in and Create account: the form beside a photo panel (Landing links here). */
export function AuthPage({ mode, onAuth, setMessage, navigate }) {
  return (
    <div className="auth-page">
      <LedgerBackground variant="calm" />
      <div className="auth-page-form">
        <div className="auth-top">
          <a className="auth-back" href="/" onClick={(event) => { event.preventDefault(); navigate(''); }}>
            <ArrowLeft aria-hidden="true" /> Back to home
          </a>
          <ThemeSwitch compact />
        </div>
        <Wordmark />
        <AuthCard key={mode} initialMode={mode} onAuth={onAuth} setMessage={setMessage} />
        <DevOutbox />
      </div>
      <PhotoSlot name="auth" className="auth-page-photo">
        {mode === 'register' ? (
          <aside className="auth-page-panel" aria-labelledby="auth-ready-title">
            <h2 id="auth-ready-title"><ListChecks aria-hidden="true" /> What to have ready</h2>
            <p>You fill in your record after you confirm your email. It saves as you type.</p>
            <ul>{HAVE_READY.map((item) => <li key={item}>{item}</li>)}</ul>
          </aside>
        ) : (
          <div className="auth-page-slip" aria-hidden="true"><RequestSlip /></div>
        )}
      </PhotoSlot>
    </div>
  );
}

/** Second sign-in step for Staff and the Super Admin: a 6-digit code emailed for this login. */
export function MfaCard({ user, setUser, onLogout, emailMode }) {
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
      <p className="detail-kind">Staff sign-in</p>
      <h1 id="mfa-title" className="card-title">Enter your sign-in code</h1>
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
