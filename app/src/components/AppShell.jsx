import React, { useEffect } from 'react';
import {
  CalendarX, ClipboardCheck, FileText, FolderOpen, IdCard, LayoutDashboard, LogOut, Megaphone, Menu,
  ScrollText, Search, Settings, ShieldCheck, UserCog, Users, X,
} from 'lucide-react';
import { LedgerBackground } from './LedgerBackground.jsx';
import { ThemeSwitch } from './ThemeSwitch.jsx';
import { Pill } from './ui.jsx';
import { ROLE_LABELS } from '../lib/format.js';
import '../shell.css';

const PAGE_ICONS = {
  overview: LayoutDashboard,
  record: IdCard,
  requests: FileText,
  account: UserCog,
  'staff/access': ShieldCheck,
  'staff/requests': ClipboardCheck,
  'staff/files': FolderOpen,
  'staff/lookup': Search,
  'staff/announcements': Megaphone,
  'staff/closures': CalendarX,
  'admin/staff': Users,
  'admin/audit': ScrollText,
  'admin/settings': Settings,
};
// Short labels for the phone tab bar, where space is tight.
const SHORT_LABELS = { overview: 'Overview', record: 'Record', requests: 'Requests', account: 'Account', 'staff/requests': 'Accounts', 'staff/files': 'Files', 'staff/lookup': 'Lookup', 'staff/announcements': 'Notices', 'staff/closures': 'Closures', 'admin/staff': 'Staff', 'admin/audit': 'Audit', 'admin/settings': 'Settings', 'staff/access': 'Access' };

function PageIcon({ pageKey }) {
  const Icon = PAGE_ICONS[pageKey] || FileText;
  return <Icon aria-hidden="true" />;
}

const fullName = (user) => [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email;
const initials = (user) => ([user.firstName?.[0], user.lastName?.[0]].filter(Boolean).join('') || user.email[0]).toUpperCase();

/**
 * Signed-in layout. Desktop: a sidebar whose active item is a "folder tab" joined to the content sheet.
 * Phones: a top bar, a drawer for the full menu, and a bottom tab bar with up to four pages.
 */
export function AppShell({ user, groups, current, menuOpen, setMenuOpen, onLogout, emailMode, children, footer }) {
  const pages = groups.flatMap((group) => group.pages);
  const tabPages = pages.slice(0, 4);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen, setMenuOpen]);

  return (
    <div className="app-shell">
      <LedgerBackground variant="calm" />
      <a className="skip-link" href="#main">Skip to content</a>

      <header className="shell-topbar">
        <a className="shell-brand" href="#/overview" aria-label="Scholars Records, overview">
          <span className="wordmark-mark" aria-hidden="true">SR</span>
          <span>Scholars Records</span>
        </a>
        <button type="button" className="shell-icon-button" aria-expanded={menuOpen} aria-controls="side-nav" onClick={() => setMenuOpen((open) => !open)}>
          {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          <span className="sr-only">{menuOpen ? 'Close menu' : 'Open menu'}</span>
        </button>
      </header>

      {menuOpen && <button type="button" className="shell-scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}

      <aside id="side-nav" className={`shell-sidebar${menuOpen ? ' is-open' : ''}`}>
        <a className="shell-brand shell-brand-desktop" href="#/overview" aria-label="Scholars Records, overview">
          <span className="wordmark-mark" aria-hidden="true">SR</span>
          <span>Scholars Records<small>Registrar / Alumni Office</small></span>
        </a>

        <nav className="shell-nav" aria-label="Main">
          {groups.map((group) => (
            <div className="shell-nav-group" key={group.title}>
              {groups.length > 1 && <h2>{group.title}</h2>}
              <ul>
                {group.pages.map((item) => (
                  <li key={item.key}>
                    <a className="shell-nav-link" href={`#/${item.key}`} aria-current={item.key === current.key ? 'page' : undefined}>
                      <PageIcon pageKey={item.key} />
                      <span>{item.label}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="shell-sidebar-foot">
          <div className="shell-look">
            <span aria-hidden="true">Look</span>
            <ThemeSwitch />
          </div>
          <div className="shell-user">
            <span className="shell-avatar" aria-hidden="true">{initials(user)}</span>
            <span className="shell-user-text">
              <strong>{fullName(user)}</strong>
              <span>{ROLE_LABELS[user.role]}</span>
            </span>
            <button type="button" className="shell-icon-button" onClick={onLogout} title="Log out">
              <LogOut aria-hidden="true" /><span className="sr-only">Log out</span>
            </button>
          </div>
          {emailMode === 'simulated' && <Pill tone="warn">Simulated email</Pill>}
        </div>
      </aside>

      <div className="shell-sheet">
        <main id="main" className="shell-main">{children}</main>
        {footer}
      </div>

      <nav className="shell-tabbar" aria-label="Quick">
        {tabPages.map((item) => (
          <a key={item.key} href={`#/${item.key}`} className="shell-tab" aria-current={item.key === current.key ? 'page' : undefined}>
            <PageIcon pageKey={item.key} />
            <span>{SHORT_LABELS[item.key] || item.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
