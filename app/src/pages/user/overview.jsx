import React, { useCallback, useEffect, useState } from 'react';
import { Pill, ProgressBar, LoadingCard, LoadError } from '../../components/ui.jsx';
import { api, post } from '../../lib/api.js';
import { BadgeCheck, CalendarX, ChevronRight, FilePlus2, FileText, PenLine, Clock } from 'lucide-react';
import { RECORD_STATUS_LABELS, ROLE_LABELS, USER_FILE_STATUS_LABELS, formatDate, formatDay, accountStatusLabel, officeHoursText, closureTimeText, statusTone, closureDates, monthMatrix, recordPromptContent } from '../../lib/format.js';
import { openStatus } from '../../lib/office.js';
import { KIND_ICONS } from '../../components/news.jsx';
import { POST_KIND_LABELS, formatEventRange, formatPostDate } from '../../lib/format.js';
import '../../dashboard.css';
import { AccountSettings, CorrectionForm } from './account.jsx';
import { RecordWizard, RecordPrompt, RecordPromptDialog, LockedFeatures } from './record.jsx';
import { MyRequests, FileRequestForm, PickupReminders } from './requests.jsx';

/** Overview: the latest posts from the office, pinned first, with a way to the full News and events page. */
export function AnnouncementsFeed({ announcements, timeZone }) {
  if (!announcements.length) return null;
  return (
    <section className="dash-panel" aria-labelledby="office-posts-title">
      <h2 id="office-posts-title">From the office</h2>
      <ul className="office-posts">
        {announcements.slice(0, 4).map((item) => {
          const Icon = KIND_ICONS[item.kind] || KIND_ICONS.news;
          return (
            <li key={item.id}>
              <span className="office-post-icon" aria-hidden="true"><Icon /></span>
              <a href={`#/news/${item.id}`}>{item.title}</a>
              <small>
                {POST_KIND_LABELS[item.kind] || 'News'}{item.pinned ? ', pinned' : ''}.{' '}
                {item.kind === 'event' && item.eventStartsAt ? formatEventRange(item.eventStartsAt, item.eventEndsAt, timeZone) : `Posted ${formatPostDate(item.publishedAt)}`}
              </small>
            </li>
          );
        })}
      </ul>
      <a className="office-posts-more" href="#/news">All news and events{announcements.length > 4 ? ` (${announcements.length})` : ''}</a>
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
          <h2 tabIndex={-1}>Office closure days</h2>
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


/** Verification at the top of the dashboard: a seal once approved, otherwise the step tracker. */
function VerificationBand({ status, latestRequest }) {
  if (status === 'approved') {
    return (
      <section className="verify-band is-approved" aria-labelledby="verify-band-title">
        <span className="verify-band-seal"><BadgeCheck aria-hidden="true" /></span>
        <div>
          <h2 id="verify-band-title">Your record is verified</h2>
          <p>You can request documents and ask for corrections.{latestRequest ? ` Verification ${latestRequest.referenceNumber}.` : ''}</p>
        </div>
      </section>
    );
  }
  return (
    <section className="verify-band" aria-labelledby="verify-band-title">
      <h2 id="verify-band-title">Verification progress</h2>
      <ProgressBar status={status} />
    </section>
  );
}

const OPEN_FILE_STATUSES = ['pending', 'ongoing', 'ready_for_pickup'];

/** The latest file requests as rows, or a first-request prompt. */
function RecentRequests({ fileRequests, openAccount, approved, navigate }) {
  const recent = [...fileRequests].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 3);
  return (
    <section className="dash-panel" aria-labelledby="recent-title">
      <div className="dash-panel-head">
        <h2 id="recent-title">Your requests</h2>
        {recent.length > 0 && <button type="button" className="link-button" onClick={() => navigate('requests')}>See all <ChevronRight aria-hidden="true" /></button>}
      </div>
      {recent.length === 0 ? (
        <div className="dash-empty">
          <FileText aria-hidden="true" />
          <p><strong>No document requests yet.</strong> {approved ? 'Request a Transcript of Records, a Certificate of Graduation or another document, and follow it here.' : 'You can request documents once Staff approve your record.'}</p>
        </div>
      ) : (
        <ul className="request-rows">
          {recent.map((request) => (
            <li key={request.id}>
              <button type="button" onClick={() => navigate('requests')}>
                <span className="request-rows-icon"><FileText aria-hidden="true" /></span>
                <span className="request-rows-text">
                  <strong>{request.requestTypeLabel}</strong>
                  <span>{request.referenceNumber}{request.status === 'ready_for_pickup' && request.pickupDate ? `. Pickup from ${formatDay(request.pickupDate)}` : request.estimatedReadyDate && OPEN_FILE_STATUSES.includes(request.status) ? `. Estimated ready ${formatDay(request.estimatedReadyDate)}` : ''}</span>
                </span>
                <Pill tone={statusTone(request.status)}>{USER_FILE_STATUS_LABELS[request.status] || request.status}</Pill>
              </button>
            </li>
          ))}
        </ul>
      )}
      {openAccount > 0 && <p className="dash-note">{openAccount === 1 ? '1 account request is' : `${openAccount} account requests are`} open. <button type="button" className="link-button" onClick={() => navigate('requests')}>View</button></p>}
      {approved && (
        <div className="button-row dash-actions">
          <button type="button" onClick={() => { sessionStorage.setItem('sr_focus', 'file-request-form'); navigate('requests'); }}><FilePlus2 aria-hidden="true" /> Request a document</button>
          <button type="button" className="secondary" onClick={() => navigate('record')}><PenLine aria-hidden="true" /> Ask for a correction</button>
        </div>
      )}
    </section>
  );
}

/** Live open/closed line plus the next closure. */
function OfficeToday({ data }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60000); return () => clearInterval(t); }, []);
  if (!data) return null;
  const status = openStatus({ ...data, timeZone: data.timeZone || 'Asia/Manila' });
  const next = data.closures[0];
  return (
    <section className="dash-panel dash-office" aria-labelledby="office-today-title">
      <h2 id="office-today-title"><Clock aria-hidden="true" /> Office today</h2>
      <p className={`hours-status ${status.open ? 'is-open' : 'is-closed'}`}><span className="hours-dot" aria-hidden="true" />{status.text}</p>
      {next ? (
        <p className="dash-office-next"><CalendarX aria-hidden="true" /><span><strong>Next closure:</strong> {next.title}, {closureDates(next)}. {closureTimeText(next)}.</span></p>
      ) : <p className="dash-office-next">No closures are posted.</p>}
      {/* Scrolls by script: the router owns the URL hash. */}
      <button type="button" className="link-button" onClick={() => { const el = document.getElementById('closure-days'); el?.scrollIntoView({ block: 'start' }); el?.querySelector('h2')?.focus({ preventScroll: true }); }}>Office hours and closure calendar</button>
    </section>
  );
}

export function UserArea({ user, page = 'overview', navigate, setMessage, showLoginPrompt = false, onLoginPromptShown }) {
  const [state, setState] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [meta, setMeta] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const reload = useCallback(async () => {
    try {
      setLoadError(false);
      const [recordData, requestData, fileData] = await Promise.all([api('/records/me'), api('/requests/me'), api(`/file-requests/me${includeArchived ? '?includeArchived=1' : ''}`)]);
      setState({ ...recordData, requests: requestData.requests, latestRequest: requestData.requests.find((item) => item.requestType === 'verification') || null, fileRequests: fileData.requests, archivedCount: fileData.archivedCount || 0 });
    } catch (error) { setLoadError(true); }
  }, [setMessage, includeArchived]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { api('/file-requests/meta').then(setMeta).catch(() => {}); }, []);
  const [announcements, setAnnouncements] = useState([]);
  const [postsTimeZone, setPostsTimeZone] = useState('Asia/Manila');
  const [closureData, setClosureData] = useState(null);
  useEffect(() => {
    api('/announcements').then((data) => { setAnnouncements(data.announcements); setPostsTimeZone(data.timeZone); }).catch(() => {});
    api('/closure-days').then(setClosureData).catch(() => {});
  }, []);

  // Asked inside the request row first (CancelFileRequest).
  async function cancelFile(request) {
    try { setMessage((await post(`/file-requests/${request.id}/cancel`)).message); await reload(); }
    catch (error) { setMessage(error.message); await reload(); }
  }

  // Shown once after each login, only to Users: Staff who are not alumni are never forced through it.
  useEffect(() => {
    if (!state || !showLoginPrompt) return;
    onLoginPromptShown?.();
    if (user.role === 'user' && state.recordStatus !== 'approved') setDialogOpen(true);
  }, [state, showLoginPrompt]);

  if (!state && loadError) return <LoadError what="your record" onRetry={reload} />;
  if (!state) return <LoadingCard label="Loading your record…" />;
  const prompt = recordPromptContent(state);
  const approved = state.recordStatus === 'approved';
  const goToRecord = () => navigate('record');
  // Scrolls by script: the router owns the URL hash.
  const scrollToForm = () => { const el = document.getElementById('file-request-form'); el?.scrollIntoView({ block: 'start', behavior: 'smooth' }); el?.querySelector('h2')?.focus({ preventScroll: true }); };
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
        {!approved && user.role === 'user' && <RecordPrompt content={{ ...(prompt || {}), title: 'Document requests are locked', body: ['submitted', 'under_review'].includes(state.recordStatus) ? 'You can request documents as soon as Staff approve your record.' : 'You can request documents once Staff approve your record. Finish and submit it first.' }} onAction={goToRecord} />}
        <MyRequests requests={state.requests} fileRequests={state.fileRequests} archivedCount={state.archivedCount} includeArchived={includeArchived} onToggleArchived={setIncludeArchived} onCancelFile={cancelFile} onNewRequest={approved && meta ? scrollToForm : null} setMessage={setMessage} meta={meta} onChanged={reload} />
        {approved && <FileRequestForm meta={meta} fileRequests={state.fileRequests} onCreated={reload} setMessage={setMessage} />}
      </>
    );
  }

  if (page === 'account') {
    return (
      <>
        <section className="dash-panel account-profile" aria-labelledby="account-name">
          <span className="account-avatar" aria-hidden="true">{[user.firstName, user.lastName].filter(Boolean).map((part) => part[0]).join('').toUpperCase() || '?'}</span>
          <div className="account-profile-text">
            <h2 id="account-name">{[user.firstName, user.lastName].filter(Boolean).join(' ') || 'Your account'}</h2>
            <p>{user.email}</p>
          </div>
          <dl className="account-status">
            <div><dt>Account</dt><dd><Pill tone={user.accountStatus === 'active' ? 'ok' : 'bad'}>{accountStatusLabel(user.accountStatus)}</Pill></dd></div>
            <div><dt>Record</dt><dd><Pill tone={statusTone(state.recordStatus)}>{RECORD_STATUS_LABELS[state.recordStatus] || state.recordStatus}</Pill></dd></div>
            {user.role !== 'user' && <div><dt>Role</dt><dd><Pill tone="neutral">{ROLE_LABELS[user.role]}</Pill></dd></div>}
          </dl>
        </section>
        <AccountSettings user={user} setMessage={setMessage} onChanged={reload} />
      </>
    );
  }

  return (
    <>
      {dialog}
      {/* One block before approval: what to do next, with the verification steps inside it. */}
      {prompt
        ? <RecordPrompt content={prompt} onAction={goToRecord}><ProgressBar status={state.recordStatus} showStatus={false} /></RecordPrompt>
        : <VerificationBand status={state.recordStatus} latestRequest={state.latestRequest} />}
      <PickupReminders fileRequests={state.fileRequests} meta={meta} closures={closureData?.closures} />
      <div className="dash-grid">
        <RecentRequests fileRequests={state.fileRequests} openAccount={openAccount} approved={approved} navigate={navigate} />
        <OfficeToday data={closureData} />
      </div>
      {user.role === 'user' && !approved && <LockedFeatures approved={approved} onLockedClick={() => setDialogOpen(true)} onOpen={(key) => navigate(key === 'corrections' ? 'record' : 'requests')} />}
      <AnnouncementsFeed announcements={announcements} timeZone={postsTimeZone} />
      {closureData && <ClosureDaysCard data={closureData} pickupDates={state.fileRequests.filter((request) => request.status === 'ready_for_pickup').map((request) => request.pickupDate)} />}
    </>
  );
}
