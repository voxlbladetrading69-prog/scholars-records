import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { Pill } from '../../components/ui.jsx';
import { api, post, sendDocument } from '../../lib/api.js';
import { METHOD_LABELS, formatDate, formatBytes, recordRows, EMPTY_RECORD, WIZARD_STEPS, REQUIRED_RECORD_FIELDS, USER_FEATURES, AVAILABLE_FEATURES } from '../../lib/format.js';

export function RecordWizard({ user, state, reload, setMessage }) {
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
            {WIZARD_STEPS.map((item, index) => {
              // Finished: every required field filled (steps with none count once visited past). The last step is never "finished" here.
              const done = item.required && index !== step && (item.required.length ? item.required.every((key) => String(form[key] || '').trim()) : index < step);
              return (
                <li key={item.key} className={done ? 'is-done' : undefined}>
                  <button type="button" aria-current={index === step ? 'step' : undefined} onClick={() => goTo(index)}>
                    <span className="wizard-step-mark" aria-hidden="true">{done ? <Check /> : index + 1}</span>
                    <span className="wizard-step-label">{item.label}</span>{done && <span className="sr-only"> (finished)</span>}
                  </button>
                </li>
              );
            })}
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

export function DocumentsSection({ setMessage }) {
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

export function RecordPrompt({ content, onAction, children }) {
  if (!content) return null;
  return (
    <section className={`record-prompt record-prompt-${content.tone}`} aria-live="polite">
      <div>
        <h2>{content.title}</h2>
        <p>{content.body}</p>
        {content.reason && <p className="prompt-reason"><strong>Staff feedback:</strong> {content.reason}</p>}
      </div>
      {content.action && <button type="button" onClick={onAction}>{content.action}</button>}
      {children && <div className="record-prompt-extra">{children}</div>}
    </section>
  );
}

export function RecordPromptDialog({ content, onAction, onClose }) {
  const ref = React.useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  if (!content) return null;
  return (
    <dialog ref={ref} className="prompt-dialog" aria-labelledby="record-prompt-title" onClose={onClose}>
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

export function LockedFeatures({ approved, onLockedClick, onOpen }) {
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
