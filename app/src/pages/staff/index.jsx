import React, { useState } from 'react';
import { api } from '../../lib/api.js';
import { StaffAccountsPanel, AuditLogPanel, SystemSettingsPanel } from '../admin.jsx';
import { AccountRequestsPanel } from './account-requests.jsx';
import '../../dashboard.css';
import '../../staff.css';
import { AnnouncementsPanel } from './announcements.jsx';
import { ClosureDaysPanel } from './closures.jsx';
import { FileRequestsPanel } from './file-requests.jsx';
import { RecordLookupPanel } from './record-lookup.jsx';

/** Shown to a new Staff member before any staff tool opens (Final Draft, Section 5.4 step 6). */
export function ConfidentialityNotice({ user, setUser, setMessage }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  async function acknowledge() {
    setBusy(true);
    try {
      const data = await api('/staff/confidentiality/acknowledge', { method: 'POST' });
      setUser(data.user);
      setMessage('Thank you. Your staff tools are now open.');
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }
  return (
    <section className="card">
      <p className="detail-kind">You now have Staff access</p>
      <h2>Confidentiality and data handling</h2>
      <p>{user.firstName ? `${user.firstName}, the` : 'The'} Super Admin has given your account the Staff role{user.positionTitle ? ` (${user.positionTitle})` : ''}. Before your staff tools open, read and acknowledge how you must handle the records you will see.</p>
      <ul>
        <li>The records, requests and supporting documents in Scholars Records are personal information protected by the Data Privacy Act of 2012 (RA 10173).</li>
        <li>Open a record or document only when your work on a request needs it. Every view is logged with your name.</li>
        <li>Do not copy, download, photograph, print or share personal information outside the system, and do not discuss it with anyone who has no work reason to know it.</li>
        <li>Never look up yourself, relatives, friends or colleagues out of curiosity, and do not handle your own requests.</li>
        <li>Keep your password to yourself, log out on shared computers, and report a suspected leak or mistake to the Super Admin right away.</li>
        <li>Misuse can lead to removal of Staff access and to action under school policy and the law.</li>
      </ul>
      <label className="check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I have read this notice and will handle personal information as it describes.</label>
      <div className="button-row">
        <button type="button" disabled={!agreed || busy} onClick={acknowledge}>Acknowledge and continue</button>
      </div>
    </section>
  );
}

export function StaffPage({ page, user, setUser, setMessage }) {
  switch (page) {
    case 'staff/access': return <ConfidentialityNotice user={user} setUser={setUser} setMessage={setMessage} />;
    case 'staff/requests': return <AccountRequestsPanel currentUser={user} setMessage={setMessage} />;
    case 'staff/files': return <FileRequestsPanel currentUser={user} setMessage={setMessage} />;
    case 'staff/lookup': return <RecordLookupPanel currentUser={user} setMessage={setMessage} />;
    case 'staff/announcements': return <AnnouncementsPanel setMessage={setMessage} />;
    case 'staff/closures': return <ClosureDaysPanel currentUser={user} setMessage={setMessage} />;
    case 'admin/staff': return <StaffAccountsPanel currentUser={user} setMessage={setMessage} />;
    case 'admin/audit': return <AuditLogPanel setMessage={setMessage} />;
    case 'admin/settings': return <SystemSettingsPanel setMessage={setMessage} />;
    default: return null;
  }
}
