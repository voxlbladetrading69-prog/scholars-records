// Demo dataset for Scholars Records (Phases.md, Phase 6). Synthetic people only, never real alumni.
//
//   cd app
//   npm.cmd run dev            (in another terminal; the seed talks to the running API)
//   node scripts/seed-demo.mjs
//
// Demo Users get @scholars-demo.test addresses. Demo Staff need a sign-in code by email at every login (MFA),
// so they get "+demo-" aliases of a mailbox you control (default: SUPER_ADMIN_EMAIL, e.g. you+demo-rhea@gmail.com;
// override with DEMO_STAFF_EMAIL). Gmail delivers those aliases to your own inbox. All use DEMO_PASSWORD below.
// Requests are made through the API, so reference numbers, timelines, and audit entries are real.
// The only direct database write is giving the demo Staff accounts their role: the Super Admin is
// the bootstrap account from SUPER_ADMIN_EMAIL, and the seed never creates or uses one.
// The API must run with EMAIL_MODE=simulated (the seed reads codes and links from the Dev Outbox).
// If DATABASE_URL is not a local database, add --live to confirm you mean to seed it.
// The seed runs once; remove the demo accounts with `node scripts/cleanup-test-data.mjs --demo --apply`.
import 'dotenv/config';
import fs from 'node:fs/promises';
import pg from 'pg';

const API = process.env.SEED_API || 'http://127.0.0.1:4000/api';
const DEMO_DOMAIN = 'scholars-demo.test';
export const DEMO_PASSWORD = 'Demo-Records-2026!';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('synthetic demo document')]);

if (process.env.NODE_ENV === 'production') { console.error('The demo seed is for development only.'); process.exit(1); }
const isLocalDb = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL || '');
if (!isLocalDb && !process.argv.includes('--live')) { console.error('DATABASE_URL is not a local database. Add --live if you really mean to seed it.'); process.exit(1); }
const staffBase = (process.env.DEMO_STAFF_EMAIL || process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
if (!/^[^@+\s]+@[^@\s]+$/.test(staffBase)) { console.error('Set DEMO_STAFF_EMAIL (or SUPER_ADMIN_EMAIL) to a mailbox you control, without a "+".'); process.exit(1); }
const staffEmail = (handle) => staffBase.replace('@', `+demo-${handle}@`);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

async function outboxEntry(email, type) {
  const outbox = JSON.parse(await fs.readFile('data/dev-outbox.json', 'utf8'));
  const entry = outbox.find((item) => item.to === email && item.type === type);
  if (!entry) throw new Error(`No ${type} email for ${email} in the Dev Outbox. Is the API running with EMAIL_MODE=simulated?`);
  return entry;
}

class Person {
  constructor(handle, firstName, lastName, email) { this.email = email || `${handle}@${DEMO_DOMAIN}`; this.firstName = firstName; this.lastName = lastName; this.cookie = ''; }
  async call(method, path, body, headers = {}) {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(API + path, {
      method,
      headers: { 'X-Requested-With': 'ScholarsRecords', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers },
      body: body ? (raw ? body : JSON.stringify(body)) : undefined
    });
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${this.email} ${method} ${path} → ${res.status} ${data?.error || ''}`);
    return data;
  }
  post(path, body) { return this.call('POST', path, body || {}); }
  put(path, body) { return this.call('PUT', path, body); }
  get(path) { return this.call('GET', path); }
  async register() {
    await this.post('/auth/register', { email: this.email, password: DEMO_PASSWORD, firstName: this.firstName, lastName: this.lastName, consentAccepted: true });
    const token = new URL((await outboxEntry(this.email, 'email_verification')).link).searchParams.get('token');
    this.id = (await this.post('/auth/verify-email', { token })).user.id;
    return this;
  }
  async login() {
    const data = await this.post('/auth/login', { email: this.email, password: DEMO_PASSWORD });
    if (data.user.mfaPending) await this.post('/auth/mfa/verify', { code: (await outboxEntry(this.email, 'mfa_code')).code });
    return data;
  }
  upload(purpose, documentType) { return this.call('POST', '/records/me/documents', PNG, { 'Content-Type': 'image/png', 'X-Document-Type': documentType, 'X-Filename': `demo-${documentType}.png`, 'X-Document-Purpose': purpose }); }
  record(extra = {}) {
    return { firstName: this.firstName, lastName: this.lastName, dateOfBirth: '1998-03-14', studentAlumniId: `DEMO-${this.lastName.toUpperCase()}-0001`, academicStatus: 'alumnus', collegeDepartmentProgram: 'BS Information Technology', yearAdmitted: 2015, graduationYear: 2019, mobileNumber: '0917 000 0000', currentAddress: 'Synthetic Street, Demo City', ...extra };
  }
  async submit(method = 'in_person', extra = {}) {
    const record = this.record(extra);
    await this.put('/records/me', record);
    return (await this.post('/records/me/submit', { ...record, verificationMethod: method })).request;
  }
}

function addDays(date, days) { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
function nextOfficeDay(from, closed = []) { let d = from; while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) || closed.includes(d)) d = addDays(d, 1); return d; }
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());

async function makeStaff(person, permissions, title) {
  const columns = ['account_requests', 'document_access', 'record_lookup', 'record_edit', 'file_requests', 'announcements', 'closure_days', 'audit_view'];
  await pool.query("update public.users set role = 'staff', updated_at = now() where id = $1 and role = 'user'", [person.id]);
  // The demo Staff start with the confidentiality notice acknowledged, so their tools open straight away.
  await pool.query(`insert into public.staff_assignments (user_id, position_title, confidentiality_acknowledged_at, ${columns.join(', ')}) values ($1, $2, now(), ${columns.map((_, i) => `$${i + 3}`).join(', ')})`, [person.id, title, ...columns.map((c) => Boolean(permissions[c]))]);
  await pool.query("insert into public.audit_logs (action, target_type, target_id, metadata) values ('staff_role_assigned', 'user', $1, $2)", [person.id, JSON.stringify({ source: 'demo_seed', permissions })]);
  await person.login();
}

const existing = await pool.query("select count(*)::int as n from public.users where email like $1 or email like '%+demo-%@%'", [`%@${DEMO_DOMAIN}`]);
if (existing.rows[0].n) {
  console.log(`Demo data is already seeded (${existing.rows[0].n} accounts). To start over: node scripts/cleanup-test-data.mjs --demo --apply`);
  await pool.end();
  process.exit(0);
}
await fetch(`${API}/health`).catch(() => { console.error(`The API is not running at ${API}. Start it with npm.cmd run dev.`); process.exit(1); });

console.log('Creating demo Staff…');
const rhea = await new Person('rhea.registrar', 'Rhea', 'Registrar', staffEmail('rhea')).register();
const felix = await new Person('felix.files', 'Felix', 'Filer', staffEmail('felix')).register();
const nina = await new Person('nina.notices', 'Nina', 'Notices', staffEmail('nina')).register();
await makeStaff(rhea, { account_requests: true, document_access: true, record_lookup: true, record_edit: true, file_requests: true, audit_view: true }, 'Records Officer');
await makeStaff(felix, { file_requests: true, record_lookup: true }, 'Releasing Clerk');
await makeStaff(nina, { announcements: true, closure_days: true }, 'Office Coordinator');

console.log('Creating demo Users and their records…');
const maria = await new Person('maria.santos', 'Maria', 'Santos').register();
const jose = await new Person('jose.reyes', 'Jose', 'Reyes').register();
const andrea = await new Person('andrea.cruz', 'Andrea', 'Cruz').register();
const paolo = await new Person('paolo.garcia', 'Paolo', 'Garcia').register();
const liza = await new Person('liza.mendoza', 'Liza', 'Mendoza').register();
const carlo = await new Person('carlo.bautista', 'Carlo', 'Bautista').register();
const grace = await new Person('grace.lim', 'Grace', 'Lim').register();
const ramon = await new Person('ramon.villanueva', 'Ramon', 'Villanueva').register();
const teresa = await new Person('teresa.aquino', 'Teresa', 'Aquino').register();

// Approved records.
for (const [person, extra] of [[maria, {}], [grace, { graduationYear: 2021, yearAdmitted: 2017, collegeDepartmentProgram: 'BS Civil Engineering' }], [ramon, { graduationYear: 2012, yearAdmitted: 2008, collegeDepartmentProgram: 'BS Accountancy' }], [teresa, { academicStatus: 'graduating_student', graduationYear: 2027, yearAdmitted: 2023, collegeDepartmentProgram: 'BS Nursing' }]]) {
  const request = await person.submit('in_person', extra);
  await rhea.post(`/staff/account-requests/${request.id}/decision`, { decision: 'approved' });
}
// Under review, with a supporting document.
await jose.upload('verification', 'diploma');
const joseRequest = await jose.submit('supporting_document', { collegeDepartmentProgram: 'BS Computer Engineering' });
await rhea.post(`/staff/account-requests/${joseRequest.id}/start-review`);
await rhea.post(`/staff/account-requests/${joseRequest.id}/notes`, { body: 'Diploma looks consistent. Waiting for the registrar list to confirm the graduation year.' });
// Returned for correction.
const andreaRequest = await andrea.submit('registrar_record_match', { graduationYear: 2018 });
await rhea.post(`/staff/account-requests/${andreaRequest.id}/decision`, { decision: 'needs_correction', reason: 'Your graduation year does not match registrar records. Please check it and resubmit.' });
// Rejected.
const paoloRequest = await paolo.submit('registrar_record_match', { studentAlumniId: 'DEMO-UNKNOWN-9999' });
await rhea.post(`/staff/account-requests/${paoloRequest.id}/decision`, { decision: 'rejected', reason: 'No matching student record was found. You may visit the office for in-person verification.' });
// Draft only, and not started (Carlo only registered).
await liza.put('/records/me', { firstName: 'Liza', lastName: 'Mendoza', collegeDepartmentProgram: 'BS Psychology' });

console.log('Creating file requests…');
// Fees: the seed never changes System Settings. Whatever the fee setting, it brings each request to the payment
// state it needs: Staff set the fee if needed, the requester sends a (synthetic) receipt, Staff confirm it.
let receipt = 1000;
const paymentStatus = async (id) => (await pool.query('select payment_status from public.file_requests where id = $1', [id])).rows[0].payment_status;
async function feeAndReceipt(staff, owner, request, amount, { confirm = true } = {}) {
  if (await paymentStatus(request.id) === 'awaiting_assessment') await staff.post(`/staff/file-requests/${request.id}/fee`, { amount });
  if (await paymentStatus(request.id) === 'awaiting_payment') {
    await owner.post(`/file-requests/${request.id}/payment`, { reference: `OR-DEMO-${receipt++}`, paidOn: today });
    if (confirm) await staff.post(`/staff/file-requests/${request.id}/payment/confirm`);
  }
}
const meta = await maria.get('/file-requests/meta');
const pickup = nextOfficeDay(addDays(today, 3), meta.closedDates || []);
const transcript = (await maria.post('/file-requests', { requestType: 'transcript', copies: 2, purpose: 'Employment application' })).request;
await felix.post(`/staff/file-requests/${transcript.id}/claim`);
await feeAndReceipt(felix, maria, transcript, 300);
await felix.post(`/staff/file-requests/${transcript.id}/ready`, { pickupDate: pickup });
const certificate = (await maria.post('/file-requests', { requestType: 'certificate_of_graduation', copies: 1, purpose: 'Board exam requirement' })).request;
await rhea.post(`/staff/file-requests/${certificate.id}/claim`);
await feeAndReceipt(rhea, maria, certificate, 150);
await rhea.post(`/staff/file-requests/${certificate.id}/ready`, { pickupDate: pickup });
await felix.post(`/staff/file-requests/${certificate.id}/release`);
// Grace's transcript waits for Staff to confirm her receipt ("Payments to confirm").
const graceTranscript = (await grace.post('/file-requests', { requestType: 'transcript', copies: 1, purpose: 'Graduate school application' })).request;
await feeAndReceipt(felix, grace, graceTranscript, 150, { confirm: false });
const graceOther = (await grace.post('/file-requests', { requestType: 'other', description: 'Certified true copy of course descriptions', purpose: 'Credit transfer' })).request;
await felix.post(`/staff/file-requests/${graceOther.id}/claim`);
const teresaCert = (await teresa.post('/file-requests', { requestType: 'certificate_of_graduation', copies: 1 })).request;
await teresa.post(`/file-requests/${teresaCert.id}/cancel`);

console.log('Creating account requests…');
await maria.post('/corrections', { field: 'graduationYear', requestedValue: 2020, reason: 'I finished my last term in 2020, not 2019.' });
await grace.post('/account-requests/data-copy');
const copy = await maria.post('/account-requests/data-copy');
const mariaCopy = (await maria.get('/requests/me')).requests.find((request) => request.requestType === 'data_copy');
await rhea.post(`/staff/account-requests/${mariaCopy.id}/data-copy`);
await ramon.post('/account-requests/deletion', { currentPassword: DEMO_PASSWORD, message: 'I no longer need an account.' });
await rhea.post(`/staff/users/${teresa.id}/suspend`, { reason: 'Demo: the office is re-checking this account after a reported identity mix-up.' });

console.log('Creating announcements (news, events, opportunities, office notices) and closure days…');
// Posts have a type, can be public (landing page and News page, no login) or for logged-in users only, and can carry
// a cover photo. The cover reuses a photo already in app/public/photos.
const eventDay = nextOfficeDay(addDays(today, 30));
const homecoming = (await nina.post('/staff/announcements', { kind: 'event', title: 'Alumni Homecoming: games, talks and a campus tour', summary: 'Come back to campus for an afternoon with your batchmates. Open to all alumni and their families.', body: `The Registrar / Alumni Office invites all alumni to this year’s homecoming.

What to expect:
- A short welcome program
- Board game and quiz tables by batch
- A guided tour of the new buildings

Bring a valid ID at the gate.`, eventStarts: `${eventDay}T13:00`, eventEnds: `${eventDay}T18:00`, eventLocation: 'Main campus gym', linkUrl: 'https://example.test/homecoming', linkLabel: 'Register for homecoming', isPublic: true, publish: true })).announcement;
await nina.post(`/staff/announcements/${homecoming.id}/pin`);
const welcome = (await nina.post('/staff/announcements', { kind: 'news', title: 'Congratulations to our newest alumni', summary: 'Our newest graduates joined the alumni community at this year’s commencement exercises.', body: 'Welcome to the alumni community. Your record in Scholars Records lets you request your Transcript of Records and Certificate of Graduation online, and follow each request until it is ready for pickup.', isPublic: true, publish: true })).announcement;
try {
  const photo = await fs.readFile(new URL('../public/photos/graduation.webp', import.meta.url));
  await nina.put(`/staff/announcements/${welcome.id}/cover`, { data: photo.toString('base64'), alt: 'Graduates in maroon gowns and caps, seen from behind' });
} catch (error) { console.warn(`  Cover photo skipped: ${error.message}`); }
await nina.post('/staff/announcements', { kind: 'opportunity', title: 'Free study abroad counseling for alumni', summary: 'Education counselors will answer questions on graduate study abroad, applications and visas.', body: 'Partner education counselors will hold free one-on-one sessions for alumni. If you will need your Transcript of Records, request it early so it is ready in time.', linkUrl: 'https://example.test/study-abroad', linkLabel: 'Book a session', isPublic: true, publish: true });
await nina.post('/staff/announcements', { kind: 'opportunity', title: 'Job openings shared by alumni employers', summary: 'Alumni-owned companies are hiring. Shown to logged-in alumni only.', body: `Several alumni-owned companies asked us to share openings:
- Junior software developer
- Site engineer, civil works
- Accounting assistant

Apply directly to each company. The office does not collect applications.`, isPublic: false, publish: true });
await nina.post('/staff/announcements', { kind: 'office_notice', title: 'Transcript requests: allow 5 working days', body: 'Transcript of Records requests are processed within 5 working days. You will see "Ready for Pickup" with your Pickup Date in My Requests.', isPublic: true, publish: true });
const pinned = (await nina.post('/staff/announcements', { kind: 'office_notice', title: 'Bring a valid ID when you pick up documents', body: 'Documents are released only to the requester. Bring one valid government-issued or school ID.', isPublic: true, publish: true })).announcement;
await nina.post(`/staff/announcements/${pinned.id}/pin`);
await nina.post('/staff/announcements', { kind: 'event', title: 'Draft: alumni homecoming schedule', body: 'Details to follow.', eventStarts: `${eventDay}T13:00`, isPublic: true });
const holiday = nextOfficeDay(addDays(today, 21));
const closure = (await nina.post('/staff/closure-days', { title: 'Office closed: institutional holiday', details: 'The Registrar / Alumni Office is closed for the day.', startDate: holiday, endDate: holiday, fullDay: true })).closure;
await nina.post(`/staff/closure-days/${closure.id}/publish`);
const halfDay = nextOfficeDay(addDays(holiday, 3));
const reduced = (await nina.post('/staff/closure-days', { title: 'Half day: staff training', startDate: halfDay, endDate: halfDay, fullDay: false, openTime: '08:00', closeTime: '12:00' })).closure;
await nina.post(`/staff/closure-days/${reduced.id}/publish`);
await nina.post('/staff/closure-days', { title: 'Draft: year-end inventory', startDate: nextOfficeDay(addDays(today, 40)), endDate: nextOfficeDay(addDays(today, 40)) });

await pool.end();
console.log(`\nDone. 3 Staff (${[rhea, felix, nina].map((p) => p.email).join(', ')}) and 9 Users at @${DEMO_DOMAIN}.`);
console.log('All use the password in scripts/seed-demo.mjs (DEMO_PASSWORD). Staff sign-in codes go to the Staff aliases, so to your inbox.');
console.log('Log in as the Super Admin (SUPER_ADMIN_EMAIL) for Staff Accounts, the audit log, and System Settings.');
