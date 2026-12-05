import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Pill, ViewSwitcher } from '../../components/ui.jsx';
import { api, post } from '../../lib/api.js';
import { formatDate, ANNOUNCEMENT_VIEWS } from '../../lib/format.js';

export function AnnouncementEditor({ initial, onSaved, onCancel, setMessage }) {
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

export function AnnouncementsPanel({ setMessage }) {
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
    <section className="dash-panel queue-panel" aria-labelledby="announcements-title">
      <div className="queue-head">
        <div><h2 id="announcements-title">Posts</h2><p className="queue-lead">Every signed-in user sees published posts, newest first, with pinned ones on top. They appear as from the Registrar / Alumni Office.</p></div>
        {editing === null && <button type="button" onClick={() => setEditing({})}><Plus aria-hidden="true" /> New announcement</button>}
      </div>
      {editing !== null && <AnnouncementEditor key={editing.id || 'new'} initial={editing} setMessage={setMessage} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      <ViewSwitcher label="Show" groups={[{ options: ANNOUNCEMENT_VIEWS }]} value={view} onChange={setView} />
      {items.length === 0 ? <p className="empty">{view === 'draft' ? 'No drafts.' : view === 'archived' ? 'Nothing archived.' : 'No published announcements. Users see an empty feed until you publish one.'}</p> : (
        <ul className="announcement-list">
          {items.map((item) => (
            <li key={item.id} className={item.pinned ? 'pinned' : ''}>
              <div className="announcement-head">
                <strong>{item.title}</strong>
                {item.pinned && <Pill tone="neutral">Pinned</Pill>}
              </div>
              <p className="announcement-body">{item.body}</p>
              <small>By {item.author}{item.editor && item.editor !== item.author ? `, edited by ${item.editor}` : ''}. {item.publishedAt ? `Published ${formatDate(item.publishedAt)}` : `Saved ${formatDate(item.updatedAt)}`}{item.edited && !(item.editor && item.editor !== item.author) ? ', edited' : ''}.</small>
              {item.status !== 'archived' && (
                <div className="button-row">
                  <button type="button" className="secondary" onClick={() => setEditing(item)}>Edit</button>
                  {item.status === 'draft' && <button type="button" onClick={() => act(item, 'publish')}>Publish</button>}
                  {item.status === 'published' && <button type="button" className="secondary" onClick={() => act(item, item.pinned ? 'unpin' : 'pin')}>{item.pinned ? 'Unpin' : 'Pin to top'}</button>}
                  {item.status === 'published' && <button type="button" className="secondary" onClick={() => act(item, 'unpublish')}>Unpublish</button>}
                  <button type="button" className="secondary" onClick={() => act(item, 'archive')}>Archive</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
