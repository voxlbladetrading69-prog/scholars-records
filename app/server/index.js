import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const dataDir = path.join(appRoot, 'data');
const outboxPath = path.join(dataDir, 'dev-outbox.json');
const port = Number(process.env.PORT || 4000);
const nodeEnv = process.env.NODE_ENV || 'development';
const emailMode = process.env.EMAIL_MODE || 'simulated';
const clientOrigin = process.env.CLIENT_ORIGIN || 'http://127.0.0.1:5173';
const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
const sessionDays = 7;

if (emailMode === 'simulated' && nodeEnv === 'production') {
  throw new Error('EMAIL_MODE=simulated is not allowed when NODE_ENV=production.');
}

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  : null;

const app = express();
app.use(cors({ origin: clientOrigin, credentials: true }));
app.use(express.json({ limit: '1mb' }));

function requireDb(_req, res, next) {
  if (!pool) return res.status(503).json({ error: 'Database is not configured.' });
  next();
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function makeToken() {
  return randomBytes(32).toString('hex');
}

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
  const [algorithm, salt, expected] = String(stored || '').split('$');
  if (algorithm !== 'scrypt' || !salt || !expected) return false;
  const actual = scryptSync(password, salt, 64);
  const expectedBuffer = Buffer.from(expected, 'hex');
  return expectedBuffer.length === actual.length && timingSafeEqual(actual, expectedBuffer);
}

function parseCookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').filter(Boolean).map((part) => {
    const index = part.indexOf('=');
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }));
}

function setSessionCookie(res, token, maxAgeSeconds) {
  const flags = [`sr_session=${encodeURIComponent(token)}`, `Max-Age=${maxAgeSeconds}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (nodeEnv === 'production') flags.push('Secure');
  res.setHeader('Set-Cookie', flags.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'sr_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax');
}

async function readOutbox() {
  try { return JSON.parse(await fs.readFile(outboxPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return []; }
}

async function writeOutbox(entries) {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(outboxPath, JSON.stringify(entries, null, 2), 'utf8');
}

async function sendEmail({ to, type, link }) {
  if (emailMode !== 'simulated') throw new Error('Only simulated email mode is implemented locally.');
  const entry = { id: randomUUID(), to, type, link, code: '123456', createdAt: new Date().toISOString() };
  const outbox = await readOutbox();
  outbox.unshift(entry);
  await writeOutbox(outbox);
  console.log(`[simulated-email] ${type} -> ${to}: ${link}`);
  return entry;
}

async function audit(client, { actorUserId = null, action, targetType = null, targetId = null, metadata = {} }) {
  await client.query(
    'insert into public.audit_logs (actor_user_id, action, target_type, target_id, metadata) values ($1, $2, $3, $4, $5)',
    [actorUserId, action, targetType, targetId, JSON.stringify(metadata)]
  );
}

async function createSession(client, userId) {
  const raw = makeToken();
  const expiresAt = new Date(Date.now() + sessionDays * 24 * 60 * 60 * 1000);
  await client.query('delete from public.auth_sessions where user_id = $1 and expires_at < now()', [userId]);
  await client.query('insert into public.auth_sessions (user_id, token_hash, expires_at) values ($1, $2, $3)', [userId, hashToken(raw), expiresAt]);
  return { raw, expiresAt };
}

async function currentUser(req) {
  if (!pool) return null;
  const raw = parseCookies(req).sr_session;
  if (!raw) return null;
  const result = await pool.query(`
    select u.id, u.email, u.role, u.account_status, u.email_verified_at,
           p.first_name, p.last_name,
           sa.position_title, sa.account_requests, sa.document_access, sa.record_lookup,
           sa.record_edit, sa.file_requests, sa.announcements, sa.closure_days, sa.audit_view
    from public.auth_sessions s
    join public.users u on u.id = s.user_id
    left join public.user_profiles p on p.user_id = u.id
    left join public.staff_assignments sa on sa.user_id = u.id and sa.ended_at is null
    where s.token_hash = $1 and s.expires_at > now()
  `, [hashToken(raw)]);
  if (!result.rowCount || result.rows[0].account_status !== 'active') return null;
  await pool.query('update public.auth_sessions set last_seen_at = now() where token_hash = $1', [hashToken(raw)]);
  return result.rows[0];
}

function publicUser(user) {
  if (!user) return null;
  return { id: user.id, email: user.email, role: user.role, accountStatus: user.account_status, emailVerified: Boolean(user.email_verified_at), firstName: user.first_name, lastName: user.last_name, permissions: user.role === 'user' ? {} : {
    accountRequests: Boolean(user.account_requests), documentAccess: Boolean(user.document_access), recordLookup: Boolean(user.record_lookup), recordEdit: Boolean(user.record_edit), fileRequests: Boolean(user.file_requests), announcements: Boolean(user.announcements), closureDays: Boolean(user.closure_days), auditView: Boolean(user.audit_view)
  }};
}

function requireAuth(req, res, next) {
  currentUser(req).then((user) => {
    if (!user) return res.status(401).json({ error: 'Authentication required.' });
    req.user = user;
    next();
  }).catch(next);
}

function requireRole(...roles) {
  return (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Insufficient role.' });
}

function requirePermission(permission) {
  return (req, res, next) => req.user.role === 'super_admin' || req.user[permission] ? next() : res.status(403).json({ error: 'Permission required.' });
}

async function databaseStatus() {
  if (!pool) return { configured: false, connected: false, message: 'DATABASE_URL is not configured.' };
  try { await pool.query('select 1 as ok'); return { configured: true, connected: true, message: 'Supabase PostgreSQL connection is healthy.' }; }
  catch (error) { return { configured: true, connected: false, message: error.message }; }
}

app.get('/api/health', async (_req, res) => res.json({ application: 'ok', phase: 1, email: { mode: emailMode, simulated: emailMode === 'simulated' }, database: await databaseStatus(), nodeEnv, timestamp: new Date().toISOString() }));

app.get('/api/phase0/dev-outbox', async (_req, res) => {
  if (emailMode !== 'simulated') return res.status(404).json({ error: 'Dev Outbox is disabled.' });
  res.json({ mode: emailMode, entries: await readOutbox() });
});

app.get('/api/phase0/synthetic-status', async (_req, res) => {
  const contents = JSON.parse(await fs.readFile(path.join(dataDir, 'synthetic-records.json'), 'utf8'));
  res.json({ generatedFor: contents.generatedFor, count: contents.records.length, records: contents.records });
});

app.post('/api/auth/register', requireDb, async (req, res, next) => {
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || '');
  const firstName = String(req.body?.firstName || '').trim();
  const lastName = String(req.body?.lastName || '').trim();
  if (!email || !email.includes('@') || password.length < 12 || !firstName || !lastName || req.body?.consentAccepted !== true) return res.status(400).json({ error: 'Email, 12-character password, first name, last name, and consent are required.' });
  const client = await pool.connect();
  try {
    await client.query('begin');
    const existing = await client.query('select id from public.users where email = $1', [email]);
    if (existing.rowCount) { await client.query('rollback'); return res.status(409).json({ error: 'An account with that email already exists.' }); }
    const userResult = await client.query('insert into public.users (email, password_hash) values ($1, $2) returning id, email, role, account_status', [email, hashPassword(password)]);
    const user = userResult.rows[0];
    await client.query('insert into public.user_profiles (user_id, first_name, last_name) values ($1, $2, $3)', [user.id, firstName, lastName]);
    await client.query('insert into public.consent_records (user_id, notice_version) values ($1, $2)', [user.id, 'phase1-v1']);
    const token = makeToken();
    await client.query("insert into public.email_action_tokens (user_id, token_hash, action, expires_at) values ($1, $2, 'verify_email', now() + interval '24 hours')", [user.id, hashToken(token)]);
    await audit(client, { action: 'account_registered', targetType: 'user', targetId: user.id, metadata: { email } });
    await client.query('commit');
    await sendEmail({ to: email, type: 'email_verification', link: `${clientOrigin}/verify-email?token=${token}` });
    res.status(201).json({ message: 'Account created. Check the Dev Outbox to verify the email.', user: publicUser({ ...user, first_name: firstName, last_name: lastName }) });
  } catch (error) { await client.query('rollback').catch(() => {}); next(error); } finally { client.release(); }
});

app.post('/api/auth/resend-verification', requireDb, async (req, res, next) => {
  const email = normalizeEmail(req.body?.email);
  try {
    const found = await pool.query("select id, email from public.users where email = $1 and account_status = 'unverified_email'", [email]);
    if (found.rowCount) {
      const token = makeToken();
      await pool.query("insert into public.email_action_tokens (user_id, token_hash, action, expires_at) values ($1, $2, 'verify_email', now() + interval '24 hours')", [found.rows[0].id, hashToken(token)]);
      await sendEmail({ to: email, type: 'email_verification', link: `${clientOrigin}/verify-email?token=${token}` });
    }
    res.json({ message: 'If the account exists and is unverified, a new verification link was created.' });
  } catch (error) { next(error); }
});

app.post('/api/auth/verify-email', requireDb, async (req, res, next) => {
  const tokenHash = hashToken(req.body?.token);
  const client = await pool.connect();
  try {
    await client.query('begin');
    const found = await client.query("select t.id as token_id, u.* from public.email_action_tokens t join public.users u on u.id = t.user_id where t.token_hash = $1 and t.action = 'verify_email' and t.consumed_at is null and t.expires_at > now() for update", [tokenHash]);
    if (!found.rowCount) { await client.query('rollback'); return res.status(400).json({ error: 'This verification link is invalid or expired.' }); }
    const user = found.rows[0];
    let role = user.role;
    if (role === 'user' && superAdminEmail && user.email === superAdminEmail) {
      const existingAdmin = await client.query("select id from public.users where role = 'super_admin' and account_status <> 'deactivated' limit 1");
      if (!existingAdmin.rowCount) role = 'super_admin';
    }
    const updated = await client.query("update public.users set account_status = 'active', email_verified_at = coalesce(email_verified_at, now()), role = $2, updated_at = now() where id = $1 returning *", [user.id, role]);
    await client.query('update public.email_action_tokens set consumed_at = now() where id = $1', [found.rows[0].token_id]);
    await audit(client, { action: role === 'super_admin' ? 'super_admin_bootstrap' : 'email_verified', targetType: 'user', targetId: user.id, metadata: { role } });
    await client.query('commit');
    const session = await pool.connect();
    try { const created = await createSession(session, user.id); await session.query('commit').catch(() => {}); setSessionCookie(res, created.raw, sessionDays * 24 * 60 * 60); } finally { session.release(); }
    res.json({ message: 'Email verified.', user: publicUser({ ...updated.rows[0], first_name: null, last_name: null }) });
  } catch (error) { await client.query('rollback').catch(() => {}); next(error); } finally { client.release(); }
});

app.post('/api/auth/login', requireDb, async (req, res, next) => {
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || '');
  try {
    const found = await pool.query('select u.*, p.first_name, p.last_name from public.users u left join public.user_profiles p on p.user_id = u.id where u.email = $1', [email]);
    if (!found.rowCount || !verifyPassword(password, found.rows[0].password_hash)) return res.status(401).json({ error: 'Email or password is incorrect.' });
    const user = found.rows[0];
    if (user.account_status === 'unverified_email') return res.status(403).json({ error: 'Please verify your email first.', code: 'EMAIL_NOT_VERIFIED' });
    if (user.account_status !== 'active') return res.status(403).json({ error: 'This account is not active.' });
    const client = await pool.connect();
    try { const session = await createSession(client, user.id); await audit(client, { actorUserId: user.id, action: 'login', targetType: 'user', targetId: user.id }); setSessionCookie(res, session.raw, sessionDays * 24 * 60 * 60); } finally { client.release(); }
    res.json({ user: publicUser(user) });
  } catch (error) { next(error); }
});

app.post('/api/auth/logout', requireDb, async (req, res, next) => {
  try { const raw = parseCookies(req).sr_session; if (raw) await pool.query('delete from public.auth_sessions where token_hash = $1', [hashToken(raw)]); clearSessionCookie(res); res.json({ message: 'Logged out.' }); } catch (error) { next(error); }
});

app.get('/api/auth/me', requireDb, async (req, res, next) => { try { res.json({ user: publicUser(await currentUser(req)) }); } catch (error) { next(error); } });

app.post('/api/auth/forgot-password', requireDb, async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const found = await pool.query('select id from public.users where email = $1 and account_status <> $2', [email, 'deactivated']);
    if (found.rowCount) { const token = makeToken(); await pool.query("insert into public.email_action_tokens (user_id, token_hash, action, expires_at) values ($1, $2, 'password_reset', now() + interval '1 hour')", [found.rows[0].id, hashToken(token)]); await sendEmail({ to: email, type: 'password_reset', link: `${clientOrigin}/reset-password?token=${token}` }); }
    res.json({ message: 'If the account exists, a password reset link was created.' });
  } catch (error) { next(error); }
});

app.post('/api/auth/reset-password', requireDb, async (req, res, next) => {
  const tokenHash = hashToken(req.body?.token);
  const password = String(req.body?.password || '');
  if (password.length < 12) return res.status(400).json({ error: 'Password must be at least 12 characters.' });
  const client = await pool.connect();
  try { await client.query('begin'); const found = await client.query("select t.id as token_id, u.id from public.email_action_tokens t join public.users u on u.id = t.user_id where t.token_hash = $1 and t.action = 'password_reset' and t.consumed_at is null and t.expires_at > now() for update", [tokenHash]); if (!found.rowCount) { await client.query('rollback'); return res.status(400).json({ error: 'This reset link is invalid or expired.' }); } const userId = found.rows[0].id; await client.query('update public.users set password_hash = $2, updated_at = now() where id = $1', [userId, hashPassword(password)]); await client.query('update public.email_action_tokens set consumed_at = now() where id = $1', [found.rows[0].token_id]); await client.query('delete from public.auth_sessions where user_id = $1', [userId]); await audit(client, { actorUserId: userId, action: 'password_reset', targetType: 'user', targetId: userId }); await client.query('commit'); res.json({ message: 'Password reset. You can log in now.' }); } catch (error) { await client.query('rollback').catch(() => {}); next(error); } finally { client.release(); }
});

app.get('/api/staff/accounts', requireDb, requireAuth, requireRole('super_admin'), async (_req, res, next) => { try { const result = await pool.query("select u.id, u.email, u.role, u.account_status, u.email_verified_at, p.first_name, p.last_name, sa.position_title, sa.account_requests, sa.document_access, sa.record_lookup, sa.record_edit, sa.file_requests, sa.announcements, sa.closure_days, sa.audit_view from public.users u left join public.user_profiles p on p.user_id = u.id left join public.staff_assignments sa on sa.user_id = u.id and sa.ended_at is null where u.account_status <> 'deactivated' order by u.created_at desc"); res.json({ accounts: result.rows.map(publicUser) }); } catch (error) { next(error); } });

app.post('/api/staff/assign', requireDb, requireAuth, requireRole('super_admin'), async (req, res, next) => {
  const targetId = req.body?.userId;
  const permissions = req.body?.permissions || {};
  const client = await pool.connect();
  try { await client.query('begin'); const found = await client.query("select id, email, role, account_status from public.users where id = $1 for update", [targetId]); if (!found.rowCount || found.rows[0].account_status !== 'active') { await client.query('rollback'); return res.status(400).json({ error: 'Only an active account can be assigned Staff.' }); } if (found.rows[0].id === req.user.id) { await client.query('rollback'); return res.status(400).json({ error: 'Choose another account.' }); } await client.query("update public.users set role = 'staff', updated_at = now() where id = $1", [targetId]); await client.query(`insert into public.staff_assignments (user_id, position_title, account_requests, document_access, record_lookup, record_edit, file_requests, announcements, closure_days, audit_view, assigned_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (user_id) do update set ended_at = null, position_title = excluded.position_title, account_requests = excluded.account_requests, document_access = excluded.document_access, record_lookup = excluded.record_lookup, record_edit = excluded.record_edit, file_requests = excluded.file_requests, announcements = excluded.announcements, closure_days = excluded.closure_days, audit_view = excluded.audit_view, assigned_by = excluded.assigned_by, assigned_at = now()`, [targetId, req.body?.positionTitle || null, permissions.accountRequests ?? true, permissions.documentAccess ?? false, permissions.recordLookup ?? true, permissions.recordEdit ?? false, permissions.fileRequests ?? true, permissions.announcements ?? false, permissions.closureDays ?? false, permissions.auditView ?? false, req.user.id]); await audit(client, { actorUserId: req.user.id, action: 'staff_role_assigned', targetType: 'user', targetId, metadata: { permissions } }); await client.query('delete from public.auth_sessions where user_id = $1', [targetId]); await client.query('commit'); res.json({ message: 'Staff role assigned. The account must log in again.' }); } catch (error) { await client.query('rollback').catch(() => {}); next(error); } finally { client.release(); }
});

app.post('/api/staff/remove', requireDb, requireAuth, requireRole('super_admin'), async (req, res, next) => {
  const targetId = req.body?.userId;
  if (targetId === req.user.id) return res.status(400).json({ error: 'You cannot remove your own role.' });
  const client = await pool.connect();
  try { await client.query('begin'); const found = await client.query("select id, role from public.users where id = $1 for update", [targetId]); if (!found.rowCount || found.rows[0].role !== 'staff') { await client.query('rollback'); return res.status(400).json({ error: 'That account is not Staff.' }); } await client.query("update public.users set role = 'user', updated_at = now() where id = $1", [targetId]); await client.query('update public.staff_assignments set ended_at = now() where user_id = $1 and ended_at is null', [targetId]); await client.query('delete from public.auth_sessions where user_id = $1', [targetId]); await audit(client, { actorUserId: req.user.id, action: 'staff_role_removed', targetType: 'user', targetId }); await client.query('commit'); res.json({ message: 'Staff role removed.' }); } catch (error) { await client.query('rollback').catch(() => {}); next(error); } finally { client.release(); }
});

function recordPayload(body = {}) {
  return {
    firstName: String(body.firstName || '').trim() || null,
    middleName: String(body.middleName || '').trim() || null,
    lastName: String(body.lastName || '').trim() || null,
    nameSuffix: String(body.nameSuffix || '').trim() || null,
    formerOrMaidenName: String(body.formerOrMaidenName || '').trim() || null,
    dateOfBirth: String(body.dateOfBirth || '').trim() || null,
    studentAlumniId: String(body.studentAlumniId || '').trim() || null,
    academicStatus: String(body.academicStatus || '').trim() || null,
    collegeDepartmentProgram: String(body.collegeDepartmentProgram || '').trim() || null,
    yearAdmitted: body.yearAdmitted ? Number(body.yearAdmitted) : null,
    graduationYear: body.graduationYear ? Number(body.graduationYear) : null,
    mobileNumber: String(body.mobileNumber || '').trim() || null,
    currentAddress: String(body.currentAddress || '').trim() || null,
    alternateEmail: String(body.alternateEmail || '').trim() || null
  };
}

function recordView(row) {
  if (!row) return null;
  return {
    id: row.id, userId: row.user_id, firstName: row.first_name, middleName: row.middle_name,
    lastName: row.last_name, nameSuffix: row.name_suffix, formerOrMaidenName: row.former_or_maiden_name,
    dateOfBirth: row.date_of_birth, studentAlumniId: row.student_alumni_id,
    academicStatus: row.academic_status, collegeDepartmentProgram: row.college_department_program,
    yearAdmitted: row.year_admitted, graduationYear: row.graduation_year,
    mobileNumber: row.mobile_number, currentAddress: row.current_address,
    alternateEmail: row.alternate_email, draftSavedAt: row.draft_saved_at,
    submittedAt: row.submitted_at, approvedAt: row.approved_at,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

app.get('/api/records/me', requireDb, requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query('select * from public.user_records where user_id = $1', [req.user.id]);
    const status = await pool.query('select record_status, resubmission_blocked, resubmission_block_reason from public.users where id = $1', [req.user.id]);
    res.json({ record: recordView(result.rows[0]), recordStatus: status.rows[0]?.record_status || 'not_started', resubmissionBlocked: Boolean(status.rows[0]?.resubmission_blocked), resubmissionBlockReason: status.rows[0]?.resubmission_block_reason || null });
  } catch (error) { next(error); }
});

app.put('/api/records/me', requireDb, requireAuth, async (req, res, next) => {
  const record = recordPayload(req.body);
  try {
    const result = await pool.query(`
      insert into public.user_records (user_id, first_name, middle_name, last_name, name_suffix, former_or_maiden_name, date_of_birth, student_alumni_id, academic_status, college_department_program, year_admitted, graduation_year, mobile_number, current_address, alternate_email, draft_saved_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now())
      on conflict (user_id) do update set first_name=$2,middle_name=$3,last_name=$4,name_suffix=$5,former_or_maiden_name=$6,date_of_birth=$7,student_alumni_id=$8,academic_status=$9,college_department_program=$10,year_admitted=$11,graduation_year=$12,mobile_number=$13,current_address=$14,alternate_email=$15,draft_saved_at=now(),updated_at=now()
      returning *`, [req.user.id, record.firstName, record.middleName, record.lastName, record.nameSuffix, record.formerOrMaidenName, record.dateOfBirth, record.studentAlumniId, record.academicStatus, record.collegeDepartmentProgram, record.yearAdmitted, record.graduationYear, record.mobileNumber, record.currentAddress, record.alternateEmail]);
    await pool.query("update public.users set record_status = case when record_status in ('not_started','draft') then 'draft' else record_status end, updated_at = now() where id = $1", [req.user.id]);
    res.json({ message: 'Draft saved.', record: recordView(result.rows[0]), recordStatus: 'draft' });
  } catch (error) { next(error); }
});

app.post('/api/records/me/submit', requireDb, requireAuth, async (req, res, next) => {
  const record = recordPayload(req.body);
  const missing = ['firstName', 'lastName', 'dateOfBirth', 'studentAlumniId', 'academicStatus', 'collegeDepartmentProgram', 'graduationYear'].filter((field) => !record[field]);
  if (missing.length || !['graduating_student', 'alumnus'].includes(record.academicStatus)) return res.status(400).json({ error: 'Complete all required record fields before submitting.', missing });
  try {
    const current = await pool.query('select record_status, resubmission_blocked from public.users where id = $1', [req.user.id]);
    if (current.rows[0]?.resubmission_blocked) return res.status(403).json({ error: 'Resubmission is blocked for this account.' });
    const client = await pool.connect();
    try {
      await client.query('begin');
      const saved = await client.query(`insert into public.user_records (user_id, first_name, middle_name, last_name, name_suffix, former_or_maiden_name, date_of_birth, student_alumni_id, academic_status, college_department_program, year_admitted, graduation_year, mobile_number, current_address, alternate_email, draft_saved_at, submitted_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now(),now()) on conflict (user_id) do update set first_name=$2,middle_name=$3,last_name=$4,name_suffix=$5,former_or_maiden_name=$6,date_of_birth=$7,student_alumni_id=$8,academic_status=$9,college_department_program=$10,year_admitted=$11,graduation_year=$12,mobile_number=$13,current_address=$14,alternate_email=$15,draft_saved_at=now(),submitted_at=now(),updated_at=now() returning *`, [req.user.id, record.firstName, record.middleName, record.lastName, record.nameSuffix, record.formerOrMaidenName, record.dateOfBirth, record.studentAlumniId, record.academicStatus, record.collegeDepartmentProgram, record.yearAdmitted, record.graduationYear, record.mobileNumber, record.currentAddress, record.alternateEmail]);
      const existing = await client.query("select id from public.account_requests where user_id=$1 and request_type='verification' and status in ('pending','under_review','needs_correction') limit 1 for update", [req.user.id]);
      if (existing.rowCount) { await client.query('rollback'); return res.status(409).json({ error: 'You already have an open verification request.' }); }
      const reference = `AR-${new Date().getUTCFullYear()}-${String((await client.query("select nextval('public.account_request_reference_seq') as value")).rows[0].value).padStart(6, '0')}`;
      const request = await client.query("insert into public.account_requests (reference_number,user_id,request_type,status,verification_method,user_message) values ($1,$2,'verification','pending',$3,$4) returning *", [reference, req.user.id, req.body.verificationMethod || 'registrar_record_match', req.body.userMessage || null]);
      await client.query("insert into public.account_request_events (request_id,actor_user_id,to_status) values ($1,$2,'pending')", [request.rows[0].id, req.user.id]);
      await client.query("update public.users set record_status='submitted', updated_at=now() where id=$1", [req.user.id]);
      await audit(client, { actorUserId: req.user.id, action: 'verification_request_submitted', targetType: 'account_request', targetId: request.rows[0].id, metadata: { reference, verificationMethod: req.body.verificationMethod || 'registrar_record_match' } });
      await client.query('commit');
      res.status(201).json({ message: 'Record submitted for verification.', record: recordView(saved.rows[0]), request: request.rows[0] });
    } catch (error) { await client.query('rollback').catch(() => {}); throw error; } finally { client.release(); }
  } catch (error) { next(error); }
});

app.get('/api/requests/me', requireDb, requireAuth, async (req, res, next) => {
  try { const result = await pool.query('select * from public.account_requests where user_id = $1 order by created_at desc', [req.user.id]); res.json({ requests: result.rows }); } catch (error) { next(error); }
});

app.get('/api/staff/account-requests', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  try { const result = await pool.query("select ar.*, p.first_name, p.last_name, u.email, u.record_status from public.account_requests ar join public.users u on u.id=ar.user_id left join public.user_profiles p on p.user_id=u.id where ar.request_type='verification' and ar.status in ('pending','under_review','needs_correction') order by ar.created_at asc"); res.json({ requests: result.rows }); } catch (error) { next(error); }
});

app.post('/api/staff/account-requests/:id/decision', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const decision = String(req.body?.decision || '');
  const reason = String(req.body?.reason || '').trim();
  if (!['approved', 'needs_correction', 'rejected'].includes(decision)) return res.status(400).json({ error: 'Decision must be approved, needs_correction, or rejected.' });
  if (decision !== 'approved' && !reason) return res.status(400).json({ error: 'A reason is required for this decision.' });
  const client = await pool.connect();
  try { await client.query('begin'); const found = await client.query("select * from public.account_requests where id=$1 and request_type='verification' for update", [req.params.id]); if (!found.rowCount) { await client.query('rollback'); return res.status(404).json({ error: 'Verification request not found.' }); } const request = found.rows[0]; if (!['pending','under_review','needs_correction'].includes(request.status)) { await client.query('rollback'); return res.status(409).json({ error: 'This request has already been decided.' }); } const nextRecord = decision === 'approved' ? 'approved' : decision; await client.query('update public.account_requests set status=$2,staff_reason=$3,handled_by=$4,decided_at=now(),updated_at=now() where id=$1', [request.id, decision, reason || null, req.user.id]); await client.query('insert into public.account_request_events (request_id,actor_user_id,from_status,to_status,reason) values ($1,$2,$3,$4,$5)', [request.id, req.user.id, request.status, decision, reason || null]); await client.query("update public.users set record_status=$2, updated_at=now() where id=$1", [request.user_id, nextRecord]); if (decision === 'approved') await client.query('update public.user_records set approved_at=now(), updated_at=now() where user_id=$1', [request.user_id]); await audit(client, { actorUserId: req.user.id, action: `verification_${decision}`, targetType: 'account_request', targetId: request.id, metadata: { reason: reason || null } }); await client.query('commit'); res.json({ message: `Verification request ${decision}.` }); } catch (error) { await client.query('rollback').catch(() => {}); next(error); } finally { client.release(); }
});

app.use((error, _req, res, _next) => { console.error(error); res.status(500).json({ error: 'Unexpected server error.' }); });
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

app.listen(port, '127.0.0.1', () => { console.log(`Scholars Records API listening on http://127.0.0.1:${port}`); console.log(`Email mode: ${emailMode}`); });
