import React, { useEffect, useRef } from 'react';
import { LogIn, UserPlus } from 'lucide-react';
import { LedgerBackground } from '../components/LedgerBackground.jsx';
import { NewsArticle, NewsFeed } from '../components/news.jsx';
import { LandingFooter, LandingNav } from './landing.jsx';
import '../landing.css';

/** "news" → the list; "news/<id>" → one post. */
export const newsArticleId = (route) => (route.startsWith('news/') ? decodeURIComponent(route.slice(5)) : null);

/** Signed out: the public News and events page, with the landing page's top bar and footer. */
export function PublicNewsPage({ route, navigate }) {
  const articleId = newsArticleId(route);
  const title = useRef(null);
  useEffect(() => { if (!articleId) { window.scrollTo(0, 0); title.current?.focus({ preventScroll: true }); } }, [articleId]);
  return (
    <div className="landing-page">
      <LedgerBackground />
      <a className="skip-link" href="#main">Skip to content</a>
      <LandingNav navigate={navigate} page="news" />
      <main id="main" className="news-page">
        {articleId ? <NewsArticle id={articleId} signedIn={false} headingLevel={1} /> : (
          <>
            <div className="news-page-head">
              <h1 ref={title} tabIndex={-1}>News and events</h1>
              <p>News, events and opportunities for alumni, and notices about the Registrar / Alumni Office, such as closures announced ahead of time.</p>
            </div>
            <NewsFeed signedIn={false} headingLevel={1} />
          </>
        )}
        <aside className="news-page-cta" aria-label="Your account">
          <p>Alumni see every post after they log in, including ones shared only with account holders.</p>
          <button type="button" className="btn-ghost" onClick={() => navigate('login')}><LogIn aria-hidden="true" /> Log in</button>
          <button type="button" className="btn-primary" onClick={() => navigate('register')}><UserPlus aria-hidden="true" /> Create account</button>
        </aside>
      </main>
      <LandingFooter />
    </div>
  );
}

/** Signed in: the same feed and articles inside the app. The page title (h1) comes from the app shell. */
export function SignedInNewsPage({ route }) {
  const articleId = newsArticleId(route);
  return articleId ? <NewsArticle id={articleId} signedIn headingLevel={2} /> : <NewsFeed signedIn headingLevel={1} />;
}
