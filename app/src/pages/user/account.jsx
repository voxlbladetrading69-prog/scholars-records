import React, { useCallback, useEffect, useState } from 'react';
import { Download, KeyRound, Mail, Send, ShieldCheck, Trash2 } from 'lucide-react';
import { LoadingCard, LoadError } from '../../components/ui.jsx';
import '../../account.css';
import { useEmailMode, api, post, uploadDocument } from '../../lib/api.js';
import { displayValue, CORRECTION_FIELD_OPTIONS, CORRECTION_DOCUMENT_TYPES } from '../../lib/format.js';

export function AccountSettings({ user, setMessage, onChanged }) {
  const emailMode = useEmailMode();
  const [account, setAccount] = useState(null);
  const [emailForm, setEmailForm] = useState({ newEmail: '', currentPassword: '' });
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [deletionForm, setDeletionForm] = useState({ open: false, message: '', currentPassword: '', understood: false });
  const [busy, setBusy] = useState('');
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(() => { setLoadError(false); return api('/account').then(setAccount).catch(() => setLoadError(true)); }, []);
  useEffect(() => { load(); }, [load]);

  async function run(key, work) {
    setBusy(key);
    try { setMessage((await work()).message); await load(); onChanged?.(); return true; }
    catch (error) { setMessage(error.message); return false; }
    finally { setBusy(''); }
  }

  if (!account && loadError) return <LoadError what="your account settings" onRetry={load} />;
  if (!account) return <LoadingCard label="Loading account settings…" />;
  const passwordMismatch = passwordForm.confirm && passwordForm.newPassword !== passwordForm.confirm;
  const closeDeletion = () => setDeletionForm({ open: false, message: '', currentPassword: '', understood: false });
  return (
    <div id="account-settings">
      <div className="account-grid">
        <section className="dash-panel account-panel" aria-labelledby="account-email-title">
          <h2 id="account-email-title"><Mail aria-hidden="true" /> Sign-in email</h2>
          <p className="account-lead">You log in with <strong>{account.email}</strong>.</p>
          {account.pendingEmail && (
            <div className="info-box">
              <p>Waiting for you to confirm <strong>{account.pendingEmail}</strong>. Open the link sent there. Until then, your current email stays in use.</p>
              <button type="button" className="secondary" disabled={busy === 'cancel-email'} onClick={() => run('cancel-email', () => api('/account/email/pending', { method: 'DELETE' }))}>Cancel email change</button>
            </div>
          )}
          {emailMode === 'off' ? <p className="muted small">Changing your email needs a confirmation email, which is not available yet. Contact the Registrar / Alumni Office.</p> : (
          <form className="form" onSubmit={async (event) => { event.preventDefault(); if (await run('email', () => post('/account/email', emailForm))) setEmailForm({ newEmail: '', currentPassword: '' }); }}>
            <label>New email<input type="email" value={emailForm.newEmail} onChange={(e) => setEmailForm({ ...emailForm, newEmail: e.target.value })} autoComplete="email" /></label>
            <label>Current password<input type="password" value={emailForm.currentPassword} onChange={(e) => setEmailForm({ ...emailForm, currentPassword: e.target.value })} autoComplete="current-password" /><small>We send a confirmation link to the new email. Your email changes once you open it.</small></label>
            <div className="button-row"><button type="submit" className="secondary" disabled={busy === 'email' || !emailForm.newEmail || !emailForm.currentPassword}><Send aria-hidden="true" /> {busy === 'email' ? 'Sending…' : 'Send confirmation link'}</button></div>
          </form>)}
        </section>

        <section className="dash-panel account-panel" aria-labelledby="account-password-title">
          <h2 id="account-password-title"><KeyRound aria-hidden="true" /> Password</h2>
          <p className="account-lead">Use at least 12 characters. A short sentence is easier to remember.</p>
          <form className="form" onSubmit={async (event) => { event.preventDefault(); if (await run('password', () => post('/account/password', passwordForm))) setPasswordForm({ currentPassword: '', newPassword: '', confirm: '' }); }}>
            <label>Current password<input type="password" value={passwordForm.currentPassword} onChange={(e) => setPasswordForm({ ...passwordForm, currentPassword: e.target.value })} autoComplete="current-password" /></label>
            <label>New password<input type="password" value={passwordForm.newPassword} onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })} autoComplete="new-password" minLength={12} aria-describedby="new-password-hint" /><small id="new-password-hint">{passwordForm.newPassword && passwordForm.newPassword.length < 12 ? `${12 - passwordForm.newPassword.length} more characters needed.` : 'At least 12 characters.'}</small></label>
            <label>Repeat new password<input type="password" value={passwordForm.confirm} onChange={(e) => setPasswordForm({ ...passwordForm, confirm: e.target.value })} autoComplete="new-password" aria-invalid={Boolean(passwordMismatch)} aria-describedby={passwordMismatch ? 'password-mismatch' : undefined} />{passwordMismatch && <small id="password-mismatch" className="field-error">The new passwords don’t match.</small>}</label>
            <div className="button-row"><button type="submit" className="secondary" disabled={busy === 'password' || !passwordForm.currentPassword || passwordForm.newPassword.length < 12 || passwordForm.newPassword !== passwordForm.confirm}><KeyRound aria-hidden="true" /> {busy === 'password' ? 'Changing…' : 'Change password'}</button></div>
          </form>
        </section>
      </div>

      <section className="dash-panel account-panel account-data" aria-labelledby="account-data-title">
        <h2 id="account-data-title"><ShieldCheck aria-hidden="true" /> Your data</h2>
        <div className="account-data-grid">
          <div>
            <h3>Get a copy</h3>
            <p className="account-lead">Staff prepare a file with the personal data this system holds about you. You download it from My requests, for a limited time.</p>
            <button type="button" className="secondary" disabled={busy === 'copy' || account.openDataCopy} onClick={() => run('copy', () => post('/account-requests/data-copy'))}><Download aria-hidden="true" /> {account.openDataCopy ? 'Copy requested' : 'Request a copy of my data'}</button>
          </div>
          <div className="account-danger">
            <h3>Delete your account</h3>
            <p className="account-lead">This erases your name, record, contact details and documents. Request numbers and their history stay, shown as “Deleted user”. It can’t be undone.</p>
            {account.openDeletion ? <p className="info-box">Your deletion request is waiting for Staff. You can keep using your account until then.</p>
              : account.deletionBlockers.length ? (
                <div className="info-box"><p><strong>You can’t request deletion yet:</strong></p><ul>{account.deletionBlockers.map((text) => <li key={text}>{text}</li>)}</ul></div>
              ) : !deletionForm.open ? (
                <button type="button" className="danger" onClick={() => setDeletionForm({ ...deletionForm, open: true })}><Trash2 aria-hidden="true" /> Request account deletion…</button>
              ) : (
                <form className="form account-delete-form" onSubmit={async (event) => {
                  event.preventDefault();
                  if (await run('delete', () => post('/account-requests/deletion', { message: deletionForm.message, currentPassword: deletionForm.currentPassword }))) closeDeletion();
                }}>
                  <label>Anything Staff should know (optional)<textarea value={deletionForm.message} onChange={(e) => setDeletionForm({ ...deletionForm, message: e.target.value })} maxLength={1000} /></label>
                  <label>Current password<input type="password" value={deletionForm.currentPassword} onChange={(e) => setDeletionForm({ ...deletionForm, currentPassword: e.target.value })} autoComplete="current-password" /></label>
                  <label className="check"><input type="checkbox" checked={deletionForm.understood} onChange={(e) => setDeletionForm({ ...deletionForm, understood: e.target.checked })} /> I understand my personal data will be erased once Staff complete this request.</label>
                  <div className="button-row">
                    <button type="submit" className="danger" disabled={busy === 'delete' || !deletionForm.understood || !deletionForm.currentPassword}>{busy === 'delete' ? 'Sending…' : 'Send deletion request'}</button>
                    <button type="button" className="secondary" onClick={closeDeletion}>Keep my account</button>
                  </div>
                </form>
              )}
            {user.role !== 'user' && <p className="muted small">Staff and Super Admin accounts need their role removed by a Super Admin before deletion.</p>}
          </div>
        </div>
      </section>
    </div>
  );
}

export function CorrectionForm({ record, requests, setMessage, onCreated }) {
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
