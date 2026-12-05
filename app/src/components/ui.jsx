import React from 'react';
import { RECORD_STATUS_LABELS, officeHoursText, statusTone, pickupDateHint } from '../lib/format.js';

export function Pill({ children, tone = 'ok' }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

export function ProgressBar({ status, showStatus = true }) {
  const steps = ['Email confirmed', 'Record complete', 'Under review', 'Approved'];
  const reached = { not_started: 0, draft: 0, needs_correction: 1, rejected: 2, submitted: 1, under_review: 2, approved: 3 }[status] ?? 0;
  return (
    <div>
      <ol className="progress" aria-label="Verification steps">
        {steps.map((step, index) => <li key={step} className={index <= reached ? 'active' : ''}>{step}{index <= reached && <span className="sr-only"> (done)</span>}</li>)}
      </ol>
      {showStatus && <p className="muted">Current status: <Pill tone={statusTone(status)}>{RECORD_STATUS_LABELS[status] || status}</Pill></p>}
    </div>
  );
}

/**
 * Views inside a Staff page. Wide screens: segmented buttons, split into labelled groups.
 * Phones: when there are more than four views, one labelled dropdown (with the same groups) replaces them.
 */
export function ViewSwitcher({ label, groups, value, onChange, compact = false }) {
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

export function PickupDateField({ meta, value, onChange, label = 'Pickup Date' }) {
  const hint = pickupDateHint(value, meta);
  return (
    <label>{label}
      <input type="date" min={meta?.today} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(hint)} />
      {hint ? <small className="field-error">{hint}</small> : <small>Office days only ({officeHoursText(meta?.officeHours)}), not on published closure days.</small>}
    </label>
  );
}

export function LoadingCard({ label = 'Loading…' }) {
  return (
    <div className="loading-card" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <span className="skeleton skeleton-title" aria-hidden="true" />
      <span className="skeleton" aria-hidden="true" />
      <span className="skeleton skeleton-short" aria-hidden="true" />
    </div>
  );
}

/** Shown when a page could not load its data: what failed, and a way to try again. */
export function LoadError({ what = 'this page', onRetry }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="load-error" role="alert">
      <h2>We couldn’t load {what}</h2>
      <p>Check your internet connection, then try again. If it keeps happening, the service may be down for a moment.</p>
      {onRetry && <button type="button" className="secondary" disabled={busy} onClick={async () => { setBusy(true); try { await onRetry(); } finally { setBusy(false); } }}>{busy ? 'Trying again…' : 'Try again'}</button>}
    </div>
  );
}

export function Wordmark() {
  return (
    <a className="wordmark" href="/">
      <span className="wordmark-mark" aria-hidden="true">SR</span>
      <span className="wordmark-text">Scholars Records<small>Registrar / Alumni Office</small></span>
    </a>
  );
}

export const CHECK_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>;
