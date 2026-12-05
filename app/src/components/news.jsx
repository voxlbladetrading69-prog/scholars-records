import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Briefcase, CalendarDays, ExternalLink, MapPin, Megaphone, Newspaper, Pin } from 'lucide-react';
import { API, api } from '../lib/api.js';
import { POST_KINDS, POST_KIND_LABELS, eventTile, formatEventRange, formatPostDate } from '../lib/format.js';
import { LoadError, LoadingCard, ViewSwitcher } from './ui.jsx';
import '../news.css';

export const KIND_ICONS = { news: Newspaper, event: CalendarDays, opportunity: Briefcase, office_notice: Megaphone };

export function KindLabel({ kind }) {
  const Icon = KIND_ICONS[kind] || Newspaper;
  return <span className={`news-kind kind-${kind}`}><Icon aria-hidden="true" />{POST_KIND_LABELS[kind] || 'News'}</span>;
}

const isPast = (post) => post.kind === 'event' && post.eventStartsAt && new Date(post.eventEndsAt || post.eventStartsAt) < new Date();

/** Loads posts: every published post for signed-in accounts, only public ones otherwise. */
export function usePosts({ signedIn, kind = 'all', limit }) {
  const [state, setState] = useState({ posts: null, timeZone: 'Asia/Manila', failed: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const query = kind && kind !== 'all' ? `?kind=${kind}` : '';
    setState((current) => ({ ...current, failed: false }));
    api(`${signedIn ? '' : '/public'}/announcements${query}`)
      .then((data) => { if (live) setState({ posts: limit ? data.announcements.slice(0, limit) : data.announcements, timeZone: data.timeZone || 'Asia/Manila', failed: false }); })
      .catch(() => { if (live) setState((current) => ({ ...current, failed: true })); });
    return () => { live = false; };
  }, [signedIn, kind, limit, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** One post as a card. The title is the link; the whole card is clickable through it. */
export function NewsCard({ post, timeZone, headingLevel = 3 }) {
  const Heading = `h${headingLevel}`;
  const tile = post.kind === 'event' && post.eventStartsAt ? eventTile(post.eventStartsAt, timeZone) : null;
  return (
    <article className={`news-card${post.cover ? ' has-cover' : ''}${post.pinned ? ' is-pinned' : ''}`}>
      {post.cover && <img className="news-card-cover" src={`${API}${post.cover.url}`} alt="" loading="lazy" decoding="async" />}
      <div className="news-card-body">
        <div className="news-card-meta">
          <KindLabel kind={post.kind} />
          {post.pinned && <span className="news-pinned"><Pin aria-hidden="true" />Pinned</span>}
        </div>
        <Heading className="news-card-title"><a href={`#/news/${post.id}`}>{post.title}</a></Heading>
        {tile ? (
          <p className="news-card-event">
            <span className="news-tile" aria-hidden="true"><span>{tile.month}</span><strong>{tile.day}</strong></span>
            <span>{formatEventRange(post.eventStartsAt, post.eventEndsAt, timeZone)}{post.eventLocation ? <><br />{post.eventLocation}</> : null}{isPast(post) && <><br /><em>This event has ended.</em></>}</span>
          </p>
        ) : null}
        <p className="news-card-excerpt">{post.excerpt}</p>
        <p className="news-card-date">{formatPostDate(post.publishedAt)}</p>
      </div>
    </article>
  );
}

/** Text from Staff: paragraphs split by blank lines, "- " lines as a list, web addresses as links. Never HTML. */
export function PostBody({ text }) {
  const blocks = String(text || '').replace(/\r\n/g, '\n').split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  return (
    <div className="news-body">
      {blocks.flatMap((block, index) => {
        // Within a block, runs of "- " lines become a list and other runs a paragraph.
        const runs = [];
        for (const line of block.split('\n')) {
          const bullet = /^\s*[-•]\s+/.test(line);
          const last = runs[runs.length - 1];
          if (last && last.bullet === bullet) last.lines.push(line); else runs.push({ bullet, lines: [line] });
        }
        return runs.map((run, r) => (run.bullet
          ? <ul key={`${index}-${r}`}>{run.lines.map((line, i) => <li key={i}><Linked text={line.replace(/^\s*[-•]\s+/, '')} /></li>)}</ul>
          : <p key={`${index}-${r}`}>{run.lines.map((line, i) => <React.Fragment key={i}>{i > 0 && <br />}<Linked text={line} /></React.Fragment>)}</p>));
      })}
    </div>
  );
}

function Linked({ text }) {
  const parts = text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])/g);
  return parts.map((part, index) => (/^https?:\/\//.test(part)
    ? <a key={index} href={part} target="_blank" rel="noopener noreferrer">{part}<span className="sr-only"> (opens in a new tab)</span></a>
    : <React.Fragment key={index}>{part}</React.Fragment>));
}

const FILTERS = [{ key: 'all', label: 'All' }, ...POST_KINDS.map((kind) => ({ key: kind.key, label: kind.plural }))];

/** The full list with type filters (News and events page, signed in or public). */
export function NewsFeed({ signedIn, headingLevel = 2 }) {
  const [kind, setKind] = useState('all');
  const { posts, timeZone, failed, retry } = usePosts({ signedIn, kind });
  return (
    <div className="news-feed">
      <ViewSwitcher label="Show" groups={[{ options: FILTERS }]} value={kind} onChange={setKind} />
      {failed ? <LoadError what="the news" onRetry={retry} />
        : !posts ? <LoadingCard label="Loading news and events…" />
          : posts.length === 0 ? (
            <p className="empty news-empty">{kind === 'all' ? 'Nothing posted yet. News, events and notices from the Registrar / Alumni Office will appear here.' : `No ${FILTERS.find((f) => f.key === kind).label.toLowerCase()} right now.`}</p>
          ) : (
            <div className="news-grid">{posts.map((post) => <NewsCard key={post.id} post={post} timeZone={timeZone} headingLevel={headingLevel + 1} />)}</div>
          )}
    </div>
  );
}

/** One post in full. The title takes the given heading level, and gets focus when the article opens. */
export function NewsArticle({ id, signedIn, headingLevel = 1, onBack }) {
  const [state, setState] = useState({ post: null, timeZone: 'Asia/Manila', error: null });
  const heading = useRef(null);
  useEffect(() => {
    let live = true;
    setState({ post: null, timeZone: 'Asia/Manila', error: null });
    api(`${signedIn ? '' : '/public'}/announcements/${encodeURIComponent(id)}`)
      .then((data) => { if (live) setState({ post: data.announcement, timeZone: data.timeZone, error: null }); })
      .catch((error) => { if (live) setState({ post: null, timeZone: 'Asia/Manila', error }); });
    return () => { live = false; };
  }, [id, signedIn]);
  useEffect(() => {
    if (!state.post) return;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [state.post]);

  const back = <a className="news-back" href="#/news" onClick={onBack}><ArrowLeft aria-hidden="true" /> All news and events</a>;
  if (state.error) {
    return (
      <div className="news-article">
        {back}
        <div className="load-error" role="alert">
          <h2>{state.error.status === 404 || state.error.status === 400 ? 'This post is not available' : 'We couldn’t load this post'}</h2>
          <p>{state.error.status === 404 || state.error.status === 400 ? 'It may have been taken down, or you may need to log in to read it.' : 'Check your internet connection, then try again.'}</p>
        </div>
      </div>
    );
  }
  if (!state.post) return <LoadingCard label="Loading the post…" />;
  const { post, timeZone } = state;
  const Heading = `h${headingLevel}`;
  return (
    <article className="news-article">
      {back}
      <header className="news-article-head">
        <KindLabel kind={post.kind} />
        <Heading ref={heading} tabIndex={-1} className="news-article-title">{post.title}</Heading>
        {post.summary && <p className="news-article-summary">{post.summary}</p>}
        <p className="news-article-byline">{post.author}, {formatPostDate(post.publishedAt)}{post.edited ? ' (updated)' : ''}</p>
      </header>
      {post.cover && <img className="news-article-cover" src={`${API}${post.cover.url}`} alt={post.cover.alt} decoding="async" />}
      {(post.kind === 'event' && post.eventStartsAt) || post.linkUrl ? (
        <dl className="news-facts">
          {post.kind === 'event' && post.eventStartsAt && (
            <div><dt><CalendarDays aria-hidden="true" /> When</dt><dd>{formatEventRange(post.eventStartsAt, post.eventEndsAt, timeZone)}{isPast(post) && <> (this event has ended)</>}</dd></div>
          )}
          {post.kind === 'event' && post.eventLocation && <div><dt><MapPin aria-hidden="true" /> Where</dt><dd>{post.eventLocation}</dd></div>}
          {post.linkUrl && (
            <div className="news-facts-link">
              <dt className="sr-only">Link</dt>
              <dd><a className="btn-link-button" href={post.linkUrl} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" /> {post.linkLabel || 'Open the link'}<span className="sr-only"> (opens in a new tab)</span></a></dd>
            </div>
          )}
        </dl>
      ) : null}
      <PostBody text={post.body} />
    </article>
  );
}
