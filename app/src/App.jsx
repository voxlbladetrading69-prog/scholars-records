import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Pill, LoadingCard, Wordmark } from './components/ui.jsx';
import { useEmailMode, api, post } from './lib/api.js';
import { ROLE_LABELS } from './lib/format.js';
import { useHashRoute, USER_PAGES, navGroupsFor } from './lib/navigation.js';
import { AppShell } from './components/AppShell.jsx';

// Each area loads only when it is first needed: the landing page (with its animation library), the sign-in and
// email pages, the User area, the Staff and Super Admin tools, and the News pages.
// Each page's code loads on its first visit. If that fails because a newer version was deployed while this tab was
// open (the old files are gone), reload once to pick up the new version. A second failure reaches the error screen.
const RELOAD_KEY = 'sr-page-reload';
function loadPage(load) {
  return load().then((module) => {
    try { sessionStorage.removeItem(RELOAD_KEY); } catch { /* storage unavailable */ }
    return module;
  }, (error) => {
    let reloadedAlready = true;
    try { reloadedAlready = sessionStorage.getItem(RELOAD_KEY) === '1'; if (!reloadedAlready) sessionStorage.setItem(RELOAD_KEY, '1'); } catch { /* storage unavailable: don't risk a reload loop */ }
    if (reloadedAlready) throw error;
    window.location.reload();
    return new Promise(() => {}); // keep showing "Loading…" until the reload
  });
}
const lazyNamed = (load, name) => lazy(() => loadPage(load).then((module) => ({ default: module[name] })));
const publicPages = () => import('./pages/public.jsx');
const newsPages = () => import('./pages/news.jsx');
const VerifyPage = lazyNamed(publicPages, 'VerifyPage');
const ResetPasswordPage = lazyNamed(publicPages, 'ResetPasswordPage');
const ConfirmEmailPage = lazyNamed(publicPages, 'ConfirmEmailPage');
const AuthPage = lazyNamed(publicPages, 'AuthPage');
const MfaCard = lazyNamed(publicPages, 'MfaCard');
const PrivacyNotice = lazyNamed(publicPages, 'PrivacyNotice');
const Landing = lazyNamed(() => import('./pages/landing.jsx'), 'Landing');
const StaffPage = lazyNamed(() => import('./pages/staff/index.jsx'), 'StaffPage');
const UserArea = lazyNamed(() => import('./pages/user/overview.jsx'), 'UserArea');
const PublicNewsPage = lazyNamed(newsPages, 'PublicNewsPage');
const SignedInNewsPage = lazyNamed(newsPages, 'SignedInNewsPage');
const pageLoading = <LoadingCard label="Loading…" />;

export function AppHeader({ user, onLogout, menuOpen, onToggleMenu, emailMode }) {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <Wordmark />
        <div className="header-user">
          {user ? (
            <>
              <div className="header-user-name"><strong>{[user.firstName, user.lastName].filter(Boolean).join(' ') || user.email}</strong><span>{ROLE_LABELS[user.role]}</span></div>
              {onToggleMenu && (
                <button type="button" className="secondary menu-toggle" aria-expanded={menuOpen} aria-controls="side-nav" onClick={onToggleMenu}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
                  <span className="menu-label">Menu</span>
                </button>
              )}
              <button type="button" className="secondary" onClick={onLogout}>Log out</button>
            </>
          ) : emailMode === 'simulated' && <Pill tone="warn">Simulated email</Pill>}
        </div>
      </div>
    </header>
  );
}

export function AppFooter() {
  return (
    <footer className="app-footer">
      <p>No public alumni directory. Your record is visible only to you and authorized Staff.</p>
      <p><a href="/privacy">Privacy notice and terms of use</a></p>
    </footer>
  );
}

export function App() {
  const [user, setUser] = useState(null);
  const [message, setMessage] = useState('');
  const [checking, setChecking] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [route, navigate] = useHashRoute();
  // True right after a login or email verification, so the record prompt appears once per login.
  const emailMode = useEmailMode();
  const [justLoggedIn, setJustLoggedIn] = useState(false);
  const onAuth = useCallback((nextUser) => {
    setUser(nextUser); setJustLoggedIn(true);
    // "Log in to track it" on the landing page asks to open My requests after login.
    try {
      const next = sessionStorage.getItem('sr_after_login');
      sessionStorage.removeItem('sr_after_login');
      if (next === 'requests') navigate('requests');
    } catch { /* storage unavailable */ }
  }, [navigate]);
  useEffect(() => {
    try {
      if (sessionStorage.getItem('sr_record_prompt')) { sessionStorage.removeItem('sr_record_prompt'); setJustLoggedIn(true); }
    } catch { /* storage unavailable */ }
  }, []);

  useEffect(() => {
    api('/auth/me').then((data) => setUser(data.user)).catch(() => {}).finally(() => setChecking(false));
  }, []);

  // Keep role and permissions in sync with the server (they can change while someone is logged in).
  useEffect(() => {
    if (!user) return undefined;
    const timer = setInterval(() => {
      api('/auth/me').then((data) => {
        if (!data.user) { setUser(null); setMessage('Your session ended. Please log in again.'); return; }
        setUser((current) => (JSON.stringify(current) === JSON.stringify(data.user) ? current : data.user));
      }).catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [Boolean(user)]);

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(''), 7000);
    return () => clearTimeout(timer);
  }, [message]);

  const groups = user ? navGroupsFor(user) : [];
  const pages = groups.flatMap((group) => group.pages);
  // "news/<id>" opens one post inside the News and events page.
  const routeKey = route.startsWith('news/') ? 'news' : route;
  const current = pages.find((item) => item.key === routeKey) || pages[0];

  // On every page change: close the phone menu, go to the top, and move focus to the page title.
  useEffect(() => {
    if (!user) return;
    setMenuOpen(false);
    window.scrollTo(0, 0);
    document.getElementById('page-title')?.focus({ preventScroll: true });
  }, [current?.key]);
  // Signed out: moving between the landing page and log in / create account starts at the top.
  useEffect(() => { if (!user) window.scrollTo(0, 0); }, [route]);

  async function logout() {
    await post('/auth/logout').catch(() => {});
    setUser(null);
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    setMessage('You are logged out.');
  }

  const toast = message && (
    <p className={`message toast${/\b(not|failed|error|invalid|required|cannot|could not)\b/i.test(message) ? ' message-bad' : ''}`} role="status">
      <span>{message}</span>
      <button type="button" className="secondary" onClick={() => setMessage('')} aria-label="Dismiss message">Close</button>
    </p>
  );
  const plainPage = (children) => (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <AppHeader user={null} emailMode={emailMode} />
      <main id="main" className="shell"><Suspense fallback={pageLoading}>{children}</Suspense></main>
      <AppFooter />
      {toast}
    </>
  );

  if (checking) return plainPage(<LoadingCard label="Loading Scholars Records…" />);
  const path = window.location.pathname;
  if (path === '/privacy') return plainPage(<PrivacyNotice />);
  if (path === '/verify-email') return plainPage(<VerifyPage onAuth={onAuth} />);
  if (path === '/reset-password') return plainPage(<ResetPasswordPage />);
  if (path === '/confirm-email') return plainPage(<ConfirmEmailPage />);
  if (!user) {
    const authMode = route === 'register' ? 'register' : route === 'login' ? 'login' : null;
    return (
      <>
        <Suspense fallback={<main id="main" className="shell">{pageLoading}</main>}>
        {authMode
          ? <main id="main"><AuthPage mode={authMode} onAuth={onAuth} setMessage={setMessage} navigate={navigate} /></main>
          : route === 'news' || route.startsWith('news/')
            ? <PublicNewsPage route={route} navigate={navigate} />
            : <Landing navigate={navigate} />}
        </Suspense>
        {toast}
      </>
    );
  }
  if (user.mfaPending) return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <AppHeader user={user} onLogout={logout} emailMode={emailMode} />
      <main id="main" className="shell"><Suspense fallback={pageLoading}><MfaCard user={user} setUser={setUser} onLogout={logout} emailMode={emailMode} /></Suspense></main>
      <AppFooter />
      {toast}
    </>
  );

  const isUserPage = USER_PAGES.some((item) => item.key === current.key);
  const title = current.key === 'overview' ? `Welcome, ${user.firstName || 'back'}` : current.label;

  return (
    <>
      <AppShell user={user} groups={groups} current={current} menuOpen={menuOpen} setMenuOpen={setMenuOpen} onLogout={logout} emailMode={emailMode} footer={<AppFooter />}>
        <div className="page-head">
          <h1 id="page-title" tabIndex={-1}>{title}</h1>
          {(isUserPage || current.key === 'staff/access') && current.subtitle ? <p className="subtitle">{current.subtitle}</p> : null}
        </div>
        <Suspense fallback={pageLoading}>
        {current.key === 'news'
          ? <SignedInNewsPage route={route} />
          : isUserPage
          ? <UserArea user={user} page={current.key} navigate={navigate} setMessage={setMessage} showLoginPrompt={justLoggedIn} onLoginPromptShown={() => setJustLoggedIn(false)} />
          : <div className="staff-page"><StaffPage page={current.key} user={user} setUser={setUser} setMessage={setMessage} /></div>}
        </Suspense>
      </AppShell>
      {toast}
    </>
  );
}
