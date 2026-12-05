

export const PERMISSIONS = [
  { key: 'accountRequests', label: 'Account Requests' },
  { key: 'documentAccess', label: 'Supporting documents', requires: 'Account Requests or Record lookup' },
  { key: 'recordLookup', label: 'Record lookup' },
  { key: 'recordEdit', label: 'Record editing', requires: 'Record lookup' },
  { key: 'fileRequests', label: 'File Requests' },
  { key: 'announcements', label: 'Announcements' },
  { key: 'closureDays', label: 'Closure days' },
  { key: 'auditView', label: 'Audit history' }
];

export const DEFAULT_PERMISSIONS = { accountRequests: true, documentAccess: false, recordLookup: true, recordEdit: false, fileRequests: true, announcements: false, closureDays: false, auditView: false };

export const RECORD_STATUS_LABELS = {
  not_started: 'Not started', draft: 'Draft', submitted: 'Submitted', under_review: 'Under review',
  needs_correction: 'Needs correction', approved: 'Approved', rejected: 'Rejected'
};

export const REQUEST_STATUS_LABELS = {
  pending: 'Pending', under_review: 'Under review', needs_correction: 'Needs correction',
  approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', completed: 'Completed',
  applied: 'Applied', declined: 'Declined'
};

export const REQUEST_TYPE_LABELS = { verification: 'Verification', correction: 'Correction', deletion: 'Account deletion', data_copy: 'Copy of my data' };

export const METHOD_LABELS = {
  supporting_document: 'Supporting document',
  registrar_record_match: 'Registrar record match (no document)',
  in_person: 'In-person verification'
};

export const ROLE_LABELS = { user: 'User', staff: 'Staff', super_admin: 'Super Admin' };

export function formatDate(value) {
  if (!value) return '';
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export const FILE_STATUS_LABELS = {
  pending: 'Pending', ongoing: 'Ongoing', ready_for_pickup: 'Ready for Pickup', released: 'Released',
  not_collected: 'Not Collected', discarded: 'Discarded', cancelled: 'Cancelled'
};

// Users see Ongoing as "Processing" (Final Draft, Section 10.2).
export const USER_FILE_STATUS_LABELS = { ...FILE_STATUS_LABELS, ongoing: 'Processing' };

export const FILE_EVENT_LABELS = {
  created: 'Requested', claimed: 'Claimed', unclaimed: 'Unclaimed (back to Pending)', reassigned: 'Reassigned',
  ready_for_pickup: 'Ready for Pickup', pickup_date_changed: 'Pickup Date changed', released: 'Released',
  not_collected: 'Not Collected', discarded: 'Discarded', cancelled: 'Cancelled',
  fee_set: 'Fee set', payment_submitted: 'Receipt sent', payment_confirmed: 'Payment confirmed', payment_rejected: 'Receipt returned'
};

export const USER_FILE_EVENT_LABELS = { ...FILE_EVENT_LABELS, claimed: 'Processing started', unclaimed: 'Back in the queue', reassigned: 'Processing', fee_set: 'Fee set by the office', payment_rejected: 'Receipt not confirmed' };

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Formats a calendar date (YYYY-MM-DD) without shifting it across time zones. */
export function formatDay(value) {
  if (!value) return '';
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** Formats a date of birth (YYYY-MM-DD) as, for example, "March 14, 1999". */
export function formatBirthDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return value || '';
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

export const ACCOUNT_STATUS_LABELS = { active: 'Active', suspended: 'Suspended', deactivated: 'Deactivated', pending_verification: 'Email not confirmed' };

export const accountStatusLabel = (status) => ACCOUNT_STATUS_LABELS[status] || String(status || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function formatClock(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function sessionsText(sessions) {
  return sessions.map(([open, close]) => `${formatClock(open)} to ${formatClock(close)}`).join(' and ');
}

/** "Monday to Friday, 8:00 AM to 12:00 PM and 1:30 PM to 5:00 PM; Saturday, 8:00 AM to 12:00 PM". Days with the same hours are grouped. */
export function officeHoursText(hours) {
  if (!hours) return '';
  const schedule = hours.schedule || Object.fromEntries((hours.days || []).map((day) => [day, [[hours.open, hours.close]]]));
  const days = Object.keys(schedule).map(Number).sort((a, b) => a - b);
  const groups = [];
  for (const day of days) {
    const key = JSON.stringify(schedule[day]);
    const last = groups[groups.length - 1];
    if (last && last.key === key && last.days[last.days.length - 1] === day - 1) last.days.push(day);
    else groups.push({ key, days: [day], sessions: schedule[day] });
  }
  return groups.map((group) => {
    const first = WEEKDAY_NAMES[group.days[0]];
    const dayText = group.days.length === 1 ? first : group.days.length === 2 ? `${first} and ${WEEKDAY_NAMES[group.days[1]]}` : `${first} to ${WEEKDAY_NAMES[group.days[group.days.length - 1]]}`;
    return `${dayText}, ${sessionsText(group.sessions)}`;
  }).join('; ');
}

/** "Closed all day", "Open only 8:00 AM to 12:00 PM", or "Unavailable 2:00 PM to 4:00 PM". */
export function closureTimeText(closure) {
  if (closure.kind === 'closed_between') return `Unavailable ${formatClock(closure.openTime)} to ${formatClock(closure.closeTime)}, open the rest of the day`;
  if (!closure.fullDay) return `Open only ${formatClock(closure.openTime)} to ${formatClock(closure.closeTime)}`;
  return 'Closed all day';
}

export const PESO = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

export const formatPeso = (amount) => PESO.format(Number(amount || 0));

export const PAYMENT_LABELS = {
  not_required: 'No fee', awaiting_assessment: 'Waiting for the fee', awaiting_payment: 'Waiting for payment',
  proof_submitted: 'Receipt being checked', confirmed: 'Payment confirmed', waived: 'No fee'
};

export const STAFF_PAYMENT_LABELS = { ...PAYMENT_LABELS, awaiting_assessment: 'Fee needed', proof_submitted: 'Payment to confirm' };

export const paymentTone = (status) => ({ confirmed: 'ok', waived: 'ok', not_required: 'neutral', proof_submitted: 'warn', awaiting_payment: 'warn', awaiting_assessment: 'neutral' }[status] || 'neutral');

export function statusTone(status) {
  if (['approved', 'completed', 'applied', 'ready_for_pickup', 'released'].includes(status)) return 'ok';
  if (['needs_correction', 'rejected', 'declined', 'discarded', 'not_collected'].includes(status)) return 'bad';
  if (['not_started', 'draft', 'cancelled'].includes(status)) return 'neutral';
  return 'warn';
}

export const EMPTY_RECORD = {
  firstName: '', middleName: '', lastName: '', nameSuffix: '', formerOrMaidenName: '', dateOfBirth: '',
  studentAlumniId: '', academicStatus: '', collegeDepartmentProgram: '', yearAdmitted: '', graduationYear: '',
  mobileNumber: '', currentAddress: '', alternateEmail: '', verificationMethod: 'registrar_record_match', userMessage: ''
};

// `required` lists the step's required fields, so a step can show as finished.
export const WIZARD_STEPS = [
  { key: 'personal', label: 'Personal details', required: ['firstName', 'lastName', 'dateOfBirth'] },
  { key: 'academic', label: 'Academic details', required: ['studentAlumniId', 'academicStatus', 'collegeDepartmentProgram', 'graduationYear'] },
  { key: 'contact', label: 'Contact details', required: [] },
  { key: 'verify', label: 'Verify and submit', required: null }
];

export const REQUIRED_RECORD_FIELDS = ['firstName', 'lastName', 'dateOfBirth', 'studentAlumniId', 'academicStatus', 'collegeDepartmentProgram', 'graduationYear'];

export function formatBytes(bytes) {
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const PAYMENT_DONE = ['not_required', 'confirmed', 'waived'];

/**
 * "Complete your record" prompt (Final Draft, Section 4, Role 1). The wording follows the record status:
 * complete (not started / draft), review staff feedback (needs correction), not approved (rejected),
 * or a status banner (submitted / under review). Returns null once the record is approved.
 */
export function recordPromptContent({ recordStatus, latestRequest, resubmissionBlocked, resubmissionBlockReason }) {
  const reference = latestRequest?.referenceNumber;
  switch (recordStatus) {
    case 'not_started':
      return { tone: 'action', title: 'Complete your record', body: 'Most features, including document requests, stay locked until Staff approve your record. It saves as you go, so you can finish it later.', action: 'Start my record' };
    case 'draft':
      return { tone: 'action', title: 'Complete your record', body: 'Your draft is saved. Finish the required fields and submit it for verification to unlock document requests and other features.', action: 'Continue my record' };
    case 'needs_correction':
      return { tone: 'feedback', title: 'Review staff feedback', body: 'Staff returned your record for correction. Update it and resubmit; your request keeps the same reference number.', reason: latestRequest?.staffReason, action: 'Review and resubmit' };
    case 'rejected':
      return resubmissionBlocked
        ? { tone: 'feedback', title: 'Your record was not approved', body: `Resubmission is blocked: ${resubmissionBlockReason || 'contact the Registrar / Alumni Office.'}`, reason: latestRequest?.staffReason }
        : { tone: 'feedback', title: 'Your record was not approved', body: 'You can correct your record and submit a new verification request.', reason: latestRequest?.staffReason, action: 'Update and submit again' };
    case 'submitted':
      return { tone: 'status', title: 'Your record has been submitted', body: `Staff will review it soon${reference ? ` (reference ${reference})` : ''}. Features unlock once it is approved.` };
    case 'under_review':
      return { tone: 'status', title: 'Your record is under review', body: `Staff are checking your record${reference ? ` (reference ${reference})` : ''}. Features unlock once it is approved.` };
    default:
      return null;
  }
}

export const USER_FEATURES = [
  { key: 'file_requests', label: 'Document requests', detail: 'Transcript of Records, Certificate of Graduation, and other documents.' },
  { key: 'corrections', label: 'Correction requests', detail: 'Ask Staff to fix a locked field in your approved record.' },
  { key: 'sharing', label: 'Sharing and privacy', detail: 'Choose what may be shared about you.' }
];

// Features already built. Sharing and privacy preferences are not specified yet.
export const AVAILABLE_FEATURES = ['file_requests', 'corrections'];

export function closureDates(closure) {
  return closure.startDate === closure.endDate ? formatDay(closure.startDate) : `${formatDay(closure.startDate)} to ${formatDay(closure.endDate)}`;
}

export function monthMatrix(year, month) {
  const first = new Date(year, month, 1);
  const days = new Date(year, month + 1, 0).getDate();
  const cells = Array(first.getDay()).fill(null);
  for (let day = 1; day <= days; day += 1) cells.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

export const STAFF_VIEWS = [
  { key: 'open', label: 'To review' },
  { key: 'waiting', label: 'Waiting on user' },
  { key: 'decided', label: 'Decided' }
];

export function recordRows(record) {
  if (!record) return [];
  return [
    ['Full name', [record.firstName, record.middleName, record.lastName, record.nameSuffix].filter(Boolean).join(' ')],
    ['Former or maiden name', record.formerOrMaidenName],
    ['Date of birth', formatBirthDate(record.dateOfBirth)],
    ['Student / alumni ID', record.studentAlumniId],
    ['Status', record.academicStatus === 'alumnus' ? 'Alumnus' : record.academicStatus === 'graduating_student' ? 'Graduating student' : ''],
    ['College / department and program', record.collegeDepartmentProgram],
    ['Year admitted', record.yearAdmitted],
    ['Graduation year', record.graduationYear],
    ['Mobile number', record.mobileNumber],
    ['Current address', record.currentAddress],
    ['Alternate email', record.alternateEmail]
  ];
}

export const ACCOUNT_TYPE_FILTERS = [{ key: '', label: 'All types' }, ...Object.entries(REQUEST_TYPE_LABELS).map(([key, label]) => ({ key, label }))];

export const FILE_VIEWS = [
  { key: 'pending', label: 'Pending' },
  { key: 'ongoing', label: 'Ongoing' },
  { key: 'ready_for_pickup', label: 'Ready for Pickup' },
  { key: 'not_collected', label: 'Not Collected' },
  { key: 'payment', label: 'Payments to confirm', countKey: 'proof_submitted' },
  { key: 'fee', label: 'Fee needed', countKey: 'awaiting_assessment' },
  { key: 'mine', label: 'My Claimed Requests' },
  { key: 'handled', label: 'Handled by Me' },
  { key: 'closed', label: 'Closed' }
];

export const FILE_VIEW_GROUPS = [
  { title: 'Queue', keys: ['pending', 'ongoing', 'ready_for_pickup', 'not_collected'] },
  { title: 'Payments', keys: ['payment', 'fee'] },
  { title: 'Yours', keys: ['mine', 'handled'] },
  { title: 'History', keys: ['closed'] }
];

/** Client-side copy of the server's Pickup Date rule, so Staff see the problem before saving. */
export function pickupDateHint(value, meta) {
  if (!value || !meta) return '';
  if (value < meta.today) return 'That date is in the past.';
  const [year, month, day] = value.split('-').map(Number);
  if (!meta.officeHours.days.includes(new Date(year, month - 1, day).getDay())) return 'The office is closed that day. Choose an office day.';
  if (meta.closedDates?.includes(value)) return 'The office is closed that day (published closure). Choose another day.';
  return '';
}

export const ANNOUNCEMENT_VIEWS = [{ key: 'published', label: 'Published' }, { key: 'draft', label: 'Drafts' }, { key: 'archived', label: 'Archived' }];

export const CLOSURE_VIEWS = [{ key: 'upcoming', label: 'Current and upcoming' }, { key: 'draft', label: 'Drafts' }, { key: 'past', label: 'Past' }, { key: 'cancelled', label: 'Cancelled' }];

export const EMPTY_CLOSURE = { title: '', details: '', startDate: '', endDate: '', kind: 'full_day', openTime: '08:00', closeTime: '12:00' };

export const STAFF_EDIT_FIELDS = [
  { key: 'firstName', label: 'First name' },
  { key: 'middleName', label: 'Middle name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'nameSuffix', label: 'Suffix' },
  { key: 'formerOrMaidenName', label: 'Former or maiden name' },
  { key: 'dateOfBirth', label: 'Date of birth', type: 'date' },
  { key: 'studentAlumniId', label: 'Student / alumni ID' },
  { key: 'academicStatus', label: 'Status', options: [['graduating_student', 'Graduating student'], ['alumnus', 'Alumnus']] },
  { key: 'collegeDepartmentProgram', label: 'College / department and program' },
  { key: 'yearAdmitted', label: 'Year admitted', type: 'number' },
  { key: 'graduationYear', label: 'Graduation year', type: 'number' }
];

// Mirrors the server's CORRECTION_FIELDS (Final Draft, Section 9.2). Name and date-of-birth changes need a document.
export const CORRECTION_FIELD_OPTIONS = [
  { key: 'firstName', label: 'First name', document: true },
  { key: 'middleName', label: 'Middle name', document: true },
  { key: 'lastName', label: 'Last name', document: true },
  { key: 'nameSuffix', label: 'Suffix', document: true },
  { key: 'formerOrMaidenName', label: 'Former or maiden name', document: true },
  { key: 'dateOfBirth', label: 'Date of birth', document: true, input: 'date' },
  { key: 'studentAlumniId', label: 'Student / alumni ID' },
  { key: 'academicStatus', label: 'Status (graduating student or alumnus)', input: 'status' },
  { key: 'collegeDepartmentProgram', label: 'College / department and program' },
  { key: 'yearAdmitted', label: 'Year admitted', input: 'year' },
  { key: 'graduationYear', label: 'Graduation year', input: 'year' }
];

export const CORRECTION_DOCUMENT_TYPES = {
  marriage_certificate: 'Marriage certificate', court_order: 'Court order', birth_certificate: 'Birth certificate',
  school_id: 'School ID', alumni_id: 'Alumni ID', diploma: 'Diploma', other_correction_proof: 'Other proof for a correction'
};

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function displayValue(key, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'academicStatus') return value === 'alumnus' ? 'Alumnus' : value === 'graduating_student' ? 'Graduating student' : value;
  if (key === 'dateOfBirth') return formatBirthDate(String(value));
  return String(value);
}

export function humanize(action) {
  return action.replace(/_/g, ' ').replace(/\bmfa\b/gi, 'MFA').replace(/^./, (char) => char.toUpperCase());
}

/** "feeAmount" → "Fee amount", "request_type" → "Request type". */
export const keyLabel = (key) => key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (char) => char.toUpperCase());

export const auditValue = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'object') return JSON.stringify(value);
  return typeof value === 'string' && /^[a-z]+(_[a-z]+)+$/.test(value) ? value.replace(/_/g, ' ') : String(value);
};

export function auditSummary(entry) {
  const parts = Object.entries(entry.metadata || {})
    .filter(([key]) => key !== 'subjectUserId')
    .map(([key, value]) => `${keyLabel(key)}: ${auditValue(value)}`);
  if (entry.personal) parts.push(...Object.entries(entry.personal).map(([key, value]) => `${keyLabel(key)}: ${auditValue(value)}`));
  return parts.join(' · ');
}

// Must match PRIVACY_NOTICE_VERSION on the server, which stores it with each consent.
export const PRIVACY_NOTICE_VERSION = '2026-12-05-draft';

/* ---- News and announcements ---- */

export const POST_KINDS = [
  { key: 'news', label: 'News', plural: 'News' },
  { key: 'event', label: 'Event', plural: 'Events' },
  { key: 'opportunity', label: 'Opportunity', plural: 'Opportunities' },
  { key: 'office_notice', label: 'Office notice', plural: 'Office notices' },
];
export const POST_KIND_LABELS = Object.fromEntries(POST_KINDS.map((kind) => [kind.key, kind.label]));

/** "Sat, Dec 20, 2026, 9:00 AM – 12:00 PM", in the office's time zone. */
export function formatEventRange(start, end, timeZone = 'Asia/Manila') {
  if (!start) return '';
  const day = { timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };
  const time = { timeZone, hour: 'numeric', minute: '2-digit' };
  const fmt = (value, options) => new Date(value).toLocaleString('en-US', options);
  const startText = `${fmt(start, day)}, ${fmt(start, time)}`;
  if (!end) return startText;
  const sameDay = fmt(start, day) === fmt(end, day);
  return sameDay ? `${startText} – ${fmt(end, time)}` : `${startText} – ${fmt(end, day)}, ${fmt(end, time)}`;
}

/** The parts of an event date for a calendar tile, in the office's time zone. */
export function eventTile(start, timeZone = 'Asia/Manila') {
  const date = new Date(start);
  return { month: date.toLocaleString('en-US', { timeZone, month: 'short' }), day: date.toLocaleString('en-US', { timeZone, day: 'numeric' }) };
}

export function formatPostDate(value) {
  if (!value) return '';
  return new Date(value).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}
