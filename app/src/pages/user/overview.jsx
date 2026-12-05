import React, { useCallback, useEffect, useState } from 'react';
import { Pill, ProgressBar, LoadingCard } from '../../components/ui.jsx';
import { api, post } from '../../lib/api.js';
import { RECORD_STATUS_LABELS, ROLE_LABELS, formatDate, formatDay, accountStatusLabel, officeHoursText, closureTimeText, statusTone, closureDates, monthMatrix, recordPromptContent } from '../../lib/format.js';
import { AccountSettings, CorrectionForm } from './account.jsx';
import { RecordWizard, RecordPrompt, RecordPromptDialog, LockedFeatures } from './record.jsx';
import { MyRequests, FileRequestForm, PickupReminders } from './requests.jsx';

export function AnnouncementsFeed({ announcements }) {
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

export function ClosureDaysCard({ data, pickupDates = [] }) {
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

export function UserArea({ user, page = 'overview', navigate, setMessage, showLoginPrompt = false, onLoginPromptShown }) {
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
