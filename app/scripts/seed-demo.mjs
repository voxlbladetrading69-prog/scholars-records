// Demo dataset for Scholars Records (Phases.md, Phase 6). Synthetic people only, never real alumni.
//
//   cd app
//   npm.cmd run dev            (in another terminal; the seed talks to the running API)
//   node scripts/seed-demo.mjs
//
// Every demo account uses an @scholars-demo.test address and the password in DEMO_PASSWORD below.
// Requests are made through the API, so reference numbers, timelines, and audit entries are real.
// The only direct database write is giving the demo Staff accounts their role: the Super Admin is
// the bootstrap account from SUPER_ADMIN_EMAIL, and the seed never creates or uses one.
// The seed runs once; remove the demo accounts with `node scripts/cleanup-test-data.mjs --demo --apply`.
import 'dotenv/config';
import fs from 'node:fs/promises';
import pg from 'pg';

const API = process.env.SEED_API || 'http://127.0.0.1:4000/api';
const DEMO_DOMAIN = 'scholars-demo.test';
export const DEMO_PASSWORD = 'Demo-Records-2026!';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('synthetic demo document')]);

if (process.env.NODE_ENV === 'production') { console.error('The demo seed is for development only.'); process.exit(1); }
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

class Person {
  constructor(handle, firstName, lastName) { this.email = `${handle}@${DEMO_DOMAIN}`; this.firstName = firstName; this.lastName = lastName; this.cookie = ''; }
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
    const outbox = JSON.parse(await fs.readFile('data/dev-outbox.json', 'utf8'));
    const token = new URL(outbox.find((entry) => entry.to === this.email && entry.type === 'email_verification').link).searchParams.get('token');
    this.id = (await this.post('/auth/verify-email', { token })).user.id;
    return this;
  }
  login() { return this.post('/auth/login', { email: this.email, password: DEMO_PASSWORD }); }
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
  await pool.query(`insert into public.staff_assignments (user_id, position_title, ${columns.join(', ')}) values ($1, $2, ${columns.map((_, i) => `$${i + 3}`).join(', ')})`, [person.id, title, ...columns.map((c) => Boolean(permissions[c]))]);
  await pool.query("insert into public.audit_logs (action, target_type, target_id, metadata) values ('staff_role_assigned', 'user', $1, $2)", [person.id, JSON.stringify({ source: 'demo_seed', permissions })]);
  await person.login();
}

const existing = await pool.query('select count(*)::int as n from public.users where email like $1', [`%@${DEMO_DOMAIN}`]);
if (existing.rows[0].n) {
  console.log(`Demo data is already seeded (${existing.rows[0].n} accounts). To start over: node scripts/cleanup-test-data.mjs --demo --apply`);
  await pool.end();
  process.exit(0);
}
await fetch(`${API}/health`).catch(() => { console.error(`The API is not running at ${API}. Start it with npm.cmd run dev.`); process.exit(1); });

console.log('Creating demo Staff…');
const rhea = await new Person('rhea.registrar', 'Rhea', 'Registrar').register();
const felix = await new Person('felix.files', 'Felix', 'Filer').register();
const nina = await new Person('nina.notices', 'Nina', 'Notices').register();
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
const meta = await maria.get('/file-requests/meta');
const pickup = nextOfficeDay(addDays(today, 3), meta.closedDates || []);
const transcript = (await maria.post('/file-requests', { requestType: 'transcript', copies: 2, purpose: 'Employment application' })).request;
await felix.post(`/staff/file-requests/${transcript.id}/claim`);
await felix.post(`/staff/file-requests/${transcript.id}/ready`, { pickupDate: pickup });
const certificate = (await maria.post('/file-requests', { requestType: 'certificate_of_graduation', copies: 1, purpose: 'Board exam requirement' })).request;
await rhea.post(`/staff/file-requests/${certificate.id}/claim`);
await rhea.post(`/staff/file-requests/${certificate.id}/ready`, { pickupDate: pickup });
await felix.post(`/staff/file-requests/${certificate.id}/release`);
await grace.post('/file-requests', { requestType: 'transcript', copies: 1, purpose: 'Graduate school application' });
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

console.log('Creating announcements and closure days…');
await nina.post('/staff/announcements', { title: 'Transcript requests: allow 5 working days', body: 'Transcript of Records requests are processed within 5 working days. You will see "Ready for Pickup" with your Pickup Date in My Requests.', publish: true });
const pinned = (await nina.post('/staff/announcements', { title: 'Bring a valid ID when you pick up documents', body: 'Documents are released only to the requester. Bring one valid government-issued or school ID.', publish: true })).announcement;
await nina.post(`/staff/announcements/${pinned.id}/pin`);
await nina.post('/staff/announcements', { title: 'Draft: alumni homecoming schedule', body: 'Details to follow.' });
const holiday = nextOfficeDay(addDays(today, 21));
const closure = (await nina.post('/staff/closure-days', { title: 'Office closed: institutional holiday', details: 'The Registrar / Alumni Office is closed for the day.', startDate: holiday, endDate: holiday, fullDay: true })).closure;
await nina.post(`/staff/closure-days/${closure.id}/publish`);
const halfDay = nextOfficeDay(addDays(holiday, 3));
const reduced = (await nina.post('/staff/closure-days', { title: 'Half day: staff training', startDate: halfDay, endDate: halfDay, fullDay: false, openTime: '08:00', closeTime: '12:00' })).closure;
await nina.post(`/staff/closure-days/${reduced.id}/publish`);
await nina.post('/staff/closure-days', { title: 'Draft: year-end inventory', startDate: nextOfficeDay(addDays(today, 40)), endDate: nextOfficeDay(addDays(today, 40)) });

await pool.end();
console.log(`\nDone. ${3} Staff and ${9} Users created at @${DEMO_DOMAIN}; all use the password in scripts/seed-demo.mjs (DEMO_PASSWORD).`);
console.log('Log in as the Super Admin (SUPER_ADMIN_EMAIL) for Staff Accounts, the audit log, and System Settings.');
