import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, ExternalLink, Globe, ImagePlus, Lock, Plus, Trash2 } from 'lucide-react';
import { Pill, ViewSwitcher } from '../../components/ui.jsx';
import { KIND_ICONS } from '../../components/news.jsx';
import { API, api, post } from '../../lib/api.js';
import { formatDate, formatEventRange, ANNOUNCEMENT_VIEWS, POST_KINDS, POST_KIND_LABELS } from '../../lib/format.js';
import '../../news.css';

const KIND_HINTS = {
  news: 'Stories and updates for alumni.',
  event: 'Homecomings, talks, fairs. Has a date and place.',
  opportunity: 'Jobs, scholarships, programs.',
  office_notice: 'Disruptions and changes at the office, posted ahead of time.',
};
const COVER_MAX_BYTES = 700 * 1024;

/** Resizes a photo in the browser (longest side 1600px, then 1200px) and re-encodes it, which also drops its metadata. */
async function prepareCover(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Use a JPEG, PNG or WebP photo.');
  const bitmap = await createImageBitmap(file);
  for (const [side, quality] of [[1600, 0.82], [1600, 0.7], [1200, 0.7], [1000, 0.6]]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    const usable = blob && blob.type === 'image/webp' ? blob : await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (usable && usable.size <= COVER_MAX_BYTES) return usable;
  }
  throw new Error('This photo is too large even after resizing. Choose a smaller one.');
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1]);
  reader.onerror = () => reject(new Error('The photo could not be read.'));
  reader.readAsDataURL(blob);
});

function initialForm(initial) {
  return {
    kind: initial?.kind || 'news', title: initial?.title || '', summary: initial?.summary || '', body: initial?.body || '',
    eventStarts: initial?.eventStartsLocal || '', eventEnds: initial?.eventEndsLocal || '', eventLocation: initial?.eventLocation || '',
    linkUrl: initial?.linkUrl || '', linkLabel: initial?.linkLabel || '',
    // New posts are public unless Staff untick it; posts from before this change stay signed-in only.
    isPublic: initial?.id ? Boolean(initial.isPublic) : true,
  };
}

export function AnnouncementEditor({ initial, onSaved, onCancel, setMessage }) {
  const [form, setForm] = useState(() => initialForm(initial));
  const [cover, setCover] = useState({ blob: null, preview: initial?.cover ? `${API}${initial.cover.url}` : null, alt: initial?.cover?.alt || '', remove: false, changedAlt: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef(null);
  const editing = Boolean(initial?.id);
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value });
  useEffect(() => () => { if (cover.blob && cover.preview) URL.revokeObjectURL(cover.preview); }, [cover.preview]);

  async function chooseCover(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      setError('');
      const blob = await prepareCover(file);
      setCover((current) => ({ ...current, blob, preview: URL.createObjectURL(blob), remove: false }));
    } catch (problem) { setError(problem.message); }
  }

  const hasCover = Boolean(cover.preview) && !cover.remove;
  const missing = !form.title.trim() ? 'Add a title.' : !form.body.trim() ? 'Add the text of the post.'
    : form.kind === 'event' && !form.eventStarts ? 'Add when the event starts.'
      : hasCover && !cover.alt.trim() ? 'Describe the cover photo.' : '';

  async function save(publish) {
    setBusy(true); setError('');
    try {
      const body = { ...form, publish };
      const data = editing
        ? await api(`/staff/announcements/${initial.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : await post('/staff/announcements', body);
      const id = editing ? initial.id : data.announcement.id;
      try {
        if (cover.remove && initial?.cover) await api(`/staff/announcements/${id}/cover`, { method: 'DELETE' });
        else if (cover.blob) await api(`/staff/announcements/${id}/cover`, { method: 'PUT', body: JSON.stringify({ data: await toBase64(cover.blob), alt: cover.alt }) });
        else if (hasCover && cover.changedAlt) await api(`/staff/announcements/${id}/cover`, { method: 'PUT', body: JSON.stringify({ alt: cover.alt }) });
      } catch (problem) {
        setMessage(`${data.message} The cover photo was not saved: ${problem.message}`);
        onSaved();
        return;
      }
      setMessage(data.message);
      onSaved();
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }

  return (
    <form className="form inset post-editor" onSubmit={(event) => event.preventDefault()} aria-labelledby="post-editor-title">
      <h3 id="post-editor-title">{editing ? 'Edit post' : 'New post'}</h3>

      <fieldset className="post-kinds">
        <legend>Type</legend>
        <div className="post-kind-options">
          {POST_KINDS.map((kind) => {
            const Icon = KIND_ICONS[kind.key];
            return (
              <label key={kind.key} className={`post-kind${form.kind === kind.key ? ' is-selected' : ''}`}>
                <input type="radio" name="post-kind" value={kind.key} checked={form.kind === kind.key} onChange={set('kind')} />
                <span className="post-kind-name"><Icon aria-hidden="true" /> {kind.label}</span>
                <small>{KIND_HINTS[kind.key]}</small>
              </label>
            );
          })}
        </div>
      </fieldset>

      <label>Title<input value={form.title} maxLength={150} onChange={set('title')} /></label>
      <label>Summary (optional)<textarea rows={2} value={form.summary} maxLength={300} onChange={set('summary')} /><small>One or two sentences for the cards on the News page and the landing page. Without one, the start of the text is used. {form.summary.length}/300</small></label>
      <label>Text<textarea className="tall" value={form.body} maxLength={20000} onChange={set('body')} /><small>Leave a blank line between paragraphs. Start lines with "- " for a list. Web addresses become links. Do not include private information about any person. {form.body.length}/20000</small></label>

      {form.kind === 'event' && (
        <fieldset className="post-group">
          <legend><CalendarDays aria-hidden="true" /> Event details</legend>
          <div className="post-row">
            <label>Starts<input type="datetime-local" value={form.eventStarts} onChange={set('eventStarts')} required /></label>
            <label>Ends (optional)<input type="datetime-local" value={form.eventEnds} min={form.eventStarts || undefined} onChange={set('eventEnds')} /></label>
          </div>
          <label>Place (optional)<input value={form.eventLocation} maxLength={200} onChange={set('eventLocation')} placeholder="For example: Main campus gym" /></label>
          <small>Times are the office's local time.</small>
        </fieldset>
      )}

      <fieldset className="post-group">
        <legend><ExternalLink aria-hidden="true" /> Link (optional)</legend>
        <div className="post-row">
          <label>Web address<input type="url" inputMode="url" value={form.linkUrl} maxLength={500} onChange={set('linkUrl')} placeholder="https://" /></label>
          <label>Button text<input value={form.linkLabel} maxLength={60} onChange={set('linkLabel')} placeholder="For example: Register" disabled={!form.linkUrl.trim()} /></label>
        </div>
      </fieldset>

      <fieldset className="post-group">
        <legend><ImagePlus aria-hidden="true" /> Cover photo (optional)</legend>
        {hasCover ? (
          <div className="post-cover">
            <img src={cover.preview} alt="" />
            <div className="post-cover-fields">
              <label>Describe the photo<input value={cover.alt} maxLength={200} onChange={(e) => setCover({ ...cover, alt: e.target.value, changedAlt: true })} placeholder="For example: Graduates walking to the stage" /><small>Read aloud to people who cannot see it.</small></label>
              <div className="button-row">
                <button type="button" className="secondary" onClick={() => fileInput.current?.click()}><ImagePlus aria-hidden="true" /> Replace photo</button>
                <button type="button" className="secondary" onClick={() => setCover({ ...cover, blob: null, remove: true })}><Trash2 aria-hidden="true" /> Remove photo</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="button-row">
            <button type="button" className="secondary" onClick={() => fileInput.current?.click()}><ImagePlus aria-hidden="true" /> Choose a photo</button>
            <small>JPEG, PNG or WebP. Large photos are resized before upload. Only use photos the office may publish.</small>
          </div>
        )}
        <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={chooseCover} />
      </fieldset>

      <label className="check post-public">
        <input type="checkbox" checked={form.isPublic} onChange={set('isPublic')} />
        <span><strong>Show on the public site</strong><br /><small>Anyone can read it on the News page and the landing page, without an account. Untick to show it only to people who are logged in.</small></span>
      </label>

      {error && <p className="field-error" role="alert">{error}</p>}
      {missing && !error && <p className="muted post-missing">{missing}</p>}
      <div className="button-row">
        {editing ? (
          <button type="button" disabled={busy || Boolean(missing)} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save changes'}</button>
        ) : (
          <>
            <button type="button" disabled={busy || Boolean(missing)} onClick={() => save(true)}>{busy ? 'Publishing…' : 'Publish'}</button>
            <button type="button" className="secondary" disabled={busy || Boolean(missing)} onClick={() => save(false)}>Save as draft</button>
          </>
        )}
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function AnnouncementsPanel({ setMessage }) {
  const [view, setView] = useState('published');
  const [items, setItems] = useState([]);
  const [timeZone, setTimeZone] = useState('Asia/Manila');
  const [editing, setEditing] = useState(null);
  const load = useCallback(async () => {
    try { const data = await api(`/staff/announcements?view=${view}`); setItems(data.announcements); setTimeZone(data.timeZone || 'Asia/Manila'); }
    catch (error) { setMessage(error.message); }
  }, [view, setMessage]);
  useEffect(() => { load(); }, [load]);

  async function act(item, action) {
    if (action === 'archive' && !window.confirm(`Archive "${item.title}"? Nobody will see it any more, and it cannot be edited afterwards.`)) return;
    try { setMessage((await post(`/staff/announcements/${item.id}/${action}`)).message); await load(); }
    catch (error) { setMessage(error.message); await load(); }
  }

  return (
    <section className="dash-panel queue-panel" aria-labelledby="announcements-title">
      <div className="queue-head">
        <div><h2 id="announcements-title">Posts</h2><p className="queue-lead">News, events, opportunities and office notices for alumni. Logged-in users see every published post on News and events; posts marked public also show on the public site. They appear as from the Registrar / Alumni Office.</p></div>
        {editing === null && <button type="button" onClick={() => setEditing({})}><Plus aria-hidden="true" /> New post</button>}
      </div>
      {editing !== null && <AnnouncementEditor key={editing.id || 'new'} initial={editing} setMessage={setMessage} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      <ViewSwitcher label="Show" groups={[{ options: ANNOUNCEMENT_VIEWS }]} value={view} onChange={setView} />
      {items.length === 0 ? <p className="empty">{view === 'draft' ? 'No drafts.' : view === 'archived' ? 'Nothing archived.' : 'Nothing published yet. The News and events page stays empty until you publish a post.'}</p> : (
        <ul className="announcement-list staff-posts">
          {items.map((item) => {
            const Icon = KIND_ICONS[item.kind] || KIND_ICONS.news;
            return (
              <li key={item.id} className={item.pinned ? 'pinned' : ''}>
                <div className="staff-post">
                  {item.cover ? <img className="staff-post-thumb" src={`${API}${item.cover.url}`} alt="" /> : <span className="staff-post-thumb is-empty" aria-hidden="true"><Icon /></span>}
                  <div className="staff-post-text">
                    <div className="announcement-head">
                      <strong>{item.title}</strong>
                      <span className="staff-post-pills">
                        <Pill tone="neutral">{POST_KIND_LABELS[item.kind] || 'News'}</Pill>
                        {item.isPublic ? <Pill tone="info"><Globe aria-hidden="true" /> Public</Pill> : <Pill tone="neutral"><Lock aria-hidden="true" /> Logged-in users</Pill>}
                        {item.pinned && <Pill tone="warn">Pinned</Pill>}
                      </span>
                    </div>
                    {item.kind === 'event' && item.eventStartsAt && <p className="staff-post-event"><CalendarDays aria-hidden="true" /> {formatEventRange(item.eventStartsAt, item.eventEndsAt, timeZone)}{item.eventLocation ? `, ${item.eventLocation}` : ''}</p>}
                    <p className="announcement-body">{item.excerpt}</p>
                    <small>By {item.author}{item.editor && item.editor !== item.author ? `, edited by ${item.editor}` : ''}. {item.publishedAt ? `Published ${formatDate(item.publishedAt)}` : `Saved ${formatDate(item.updatedAt)}`}{item.edited && !(item.editor && item.editor !== item.author) ? ', edited' : ''}.</small>
                  </div>
                </div>
                {item.status !== 'archived' && (
                  <div className="button-row">
                    <button type="button" className="secondary" onClick={() => setEditing(item)}>Edit</button>
                    {item.status === 'draft' && <button type="button" onClick={() => act(item, 'publish')}>Publish</button>}
                    {item.status === 'published' && <a className="staff-post-open" href={`#/news/${item.id}`}>See it as users do</a>}
                    {item.status === 'published' && <button type="button" className="secondary" onClick={() => act(item, item.pinned ? 'unpin' : 'pin')}>{item.pinned ? 'Unpin' : 'Pin to top'}</button>}
                    {item.status === 'published' && <button type="button" className="secondary" onClick={() => act(item, 'unpublish')}>Unpublish</button>}
                    <button type="button" className="secondary" onClick={() => act(item, 'archive')}>Archive</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
