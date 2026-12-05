import { useCallback, useEffect, useState } from 'react';

export function useHashRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, '');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const navigate = useCallback((to) => { window.location.hash = `/${to}`; }, []);
  return [route, navigate];
}

export const USER_PAGES = [
  { key: 'overview', label: 'Overview' },
  { key: 'record', label: 'My record', subtitle: 'The details Staff use to verify you.' },
  { key: 'requests', label: 'My requests', subtitle: 'Follow each request from start to pickup, or ask for a new document.' },
  { key: 'news', label: 'News and events', subtitle: 'News, events and opportunities for alumni, and notices from the office.' },
  { key: 'account', label: 'Account', subtitle: 'Your sign-in details, and a copy or deletion of your data.' }
];

export const STAFF_PAGES = [
  { key: 'staff/requests', label: 'Account Requests', permission: 'accountRequests', subtitle: 'Verification, correction, deletion and data-copy requests waiting for a decision.' },
  { key: 'staff/files', label: 'File Requests', permission: 'fileRequests', subtitle: 'Claim requests oldest first and prepare them for pickup.' },
  { key: 'staff/lookup', label: 'Record Lookup', permission: 'recordLookup', subtitle: 'Find a record by name or student / alumni ID.' },
  { key: 'staff/announcements', label: 'Announcements', permission: 'announcements', subtitle: 'News, events, opportunities and office notices for alumni. Choose which ones the public can read too.' },
  { key: 'staff/closures', label: 'Closure Days', permission: 'closureDays', subtitle: 'Days the office is closed or has reduced hours.' }
];

export const ADMIN_PAGES = [
  { key: 'admin/staff', label: 'Staff Accounts', subtitle: 'Decide who has Staff access and what each person can do.' },
  { key: 'admin/audit', label: 'Audit Log', subtitle: 'Every sensitive view, change and role action, oldest entries kept.' },
  { key: 'admin/settings', label: 'System Settings', subtitle: 'Office hours, file request fees and payment, pickup window and retention periods.' }
];

export const ACK_PAGE = { key: 'staff/access', label: 'Staff access', subtitle: 'Read and acknowledge this notice to open your Staff tools.' };

export function navGroupsFor(user) {
  const isAdmin = user.role === 'super_admin';
  const groups = [];
  if (user.role === 'staff' && !user.confidentialityAcknowledged) groups.push({ title: 'Staff', pages: [ACK_PAGE] });
  else if (user.role !== 'user') {
    const staffPages = STAFF_PAGES.filter((item) => isAdmin || user.permissions?.[item.permission]);
    if (staffPages.length) groups.push({ title: 'Office work', pages: staffPages });
  }
  if (isAdmin) groups.push({ title: 'Administration', pages: ADMIN_PAGES });
  groups.push({ title: user.role === 'user' ? 'Menu' : 'My account', pages: USER_PAGES });
  return groups;
}
