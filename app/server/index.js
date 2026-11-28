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

const VERIFICATION_METHODS = ['supporting_document', 'registrar_record_match', 'in_person'];
const OPEN_REVIEW_STATUSES = ['pending', 'under_review'];
const RECORD_LOCKED_STATUSES = ['submitted', 'under_review'];
const DOCUMENT_EDITABLE_STATUSES = ['not_started', 'draft', 'needs_correction', 'rejected'];
const DOCUMENT_TYPES = { school_id: 'School ID', alumni_id: 'Alumni ID', diploma: 'Diploma', certificate_of_graduation: 'Certificate of graduation', other_proof: 'Other proof of alumni or student status' };
const DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;
const DOCUMENT_CONTENT_TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const MAX_DOCUMENTS_PER_USER = 5;
const SIGNED_URL_SECONDS = 60;

// Supabase Storage (private bucket). The service key stays on the server and is never sent to the browser.
const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const documentsBucket = process.env.SUPABASE_DOCUMENTS_BUCKET || 'supporting-documents';
const storageConfigured = Boolean(supabaseUrl && supabaseServiceKey);

if (emailMode === 'simulated' && nodeEnv === 'production') {
  throw new Error('EMAIL_MODE=simulated is not allowed when NODE_ENV=production.');
}

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  : null;

const app = express();
app.use(cors({ origin: clientOrigin, credentials: true }));
app.use(express.json({ limit: '1mb' }));

/* ------------------------------------------------------------------ helpers */

function requireDb(_req, res, next) {
  if (!pool) return res.status(503).json({ error: 'Database is not configured.' });
  next();
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function hashToken(token) {
  return createHash('sha256').update(String(token || '')).digest('hex');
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
  const actual = scryptSync(String(password || ''), salt, 64);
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

async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

async function createSession(client, userId) {
  const raw = makeToken();
  const expiresAt = new Date(Date.now() + sessionDays * 24 * 60 * 60 * 1000);
  await client.query('delete from public.auth_sessions where user_id = $1 and expires_at < now()', [userId]);
  await client.query('insert into public.auth_sessions (user_id, token_hash, expires_at) values ($1, $2, $3)', [userId, hashToken(raw), expiresAt]);
  return { raw, expiresAt };
}

const USER_SELECT = `
  select u.id, u.email, u.role, u.account_status, u.email_verified_at,
         p.first_name, p.last_name,
         sa.position_title, sa.account_requests, sa.document_access, sa.record_lookup,
         sa.record_edit, sa.file_requests, sa.announcements, sa.closure_days, sa.audit_view
  from public.users u
  left join public.user_profiles p on p.user_id = u.id
  left join public.staff_assignments sa on sa.user_id = u.id and sa.ended_at is null`;

async function loadUser(client, userId) {
  const result = await client.query(`${USER_SELECT} where u.id = $1`, [userId]);
  return result.rows[0] || null;
}

async function currentUser(req) {
  if (!pool) return null;
  const raw = parseCookies(req).sr_session;
  if (!raw) return null;
  const result = await pool.query(`
    ${USER_SELECT}
    join public.auth_sessions s on s.user_id = u.id
    where s.token_hash = $1 and s.expires_at > now()
  `, [hashToken(raw)]);
  if (!result.rowCount || result.rows[0].account_status !== 'active') return null;
  await pool.query('update public.auth_sessions set last_seen_at = now() where token_hash = $1', [hashToken(raw)]);
  return result.rows[0];
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id, email: user.email, role: user.role, accountStatus: user.account_status,
    emailVerified: Boolean(user.email_verified_at), firstName: user.first_name, lastName: user.last_name,
    positionTitle: user.position_title || null,
    permissions: user.role === 'user' ? {} : {
      accountRequests: Boolean(user.account_requests), documentAccess: Boolean(user.document_access),
      recordLookup: Boolean(user.record_lookup), recordEdit: Boolean(user.record_edit),
      fileRequests: Boolean(user.file_requests), announcements: Boolean(user.announcements),
      closureDays: Boolean(user.closure_days), auditView: Boolean(user.audit_view)
    }
  };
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
  return (req, res, next) => req.user.role === 'super_admin' || (req.user.role === 'staff' && req.user[permission])
    ? next()
    : res.status(403).json({ error: 'Permission required.' });
}

async function confirmOwnPassword(client, userId, password) {
  const found = await client.query('select password_hash from public.users where id = $1', [userId]);
  if (!found.rowCount || !verifyPassword(password, found.rows[0].password_hash)) {
    throw new HttpError(403, 'Your password is incorrect.');
  }
}

/**
 * Super Admin bootstrap (Final Draft, Section 5.5).
 * Must be called inside a transaction. The advisory lock makes the check-and-grant atomic,
 * so two accounts can never both become the first Super Admin.
 */
async function bootstrapSuperAdminIfEligible(client, userId) {
  if (!superAdminEmail) return false;
  await client.query("select pg_advisory_xact_lock(hashtext('scholars-records-super-admin-bootstrap'))");
  const found = await client.query('select id, email, role, account_status, email_verified_at from public.users where id = $1 for update', [userId]);
  const user = found.rows[0];
  if (!user || user.role !== 'user' || user.email !== superAdminEmail || user.account_status !== 'active' || !user.email_verified_at) return false;
  const existing = await client.query("select 1 from public.users where role = 'super_admin' and account_status <> 'deactivated' limit 1");
  if (existing.rowCount) return false;
  await client.query("update public.users set role = 'super_admin', updated_at = now() where id = $1", [userId]);
  await audit(client, { action: 'super_admin_bootstrap', targetType: 'user', targetId: userId, metadata: { source: 'SUPER_ADMIN_EMAIL' } });
  return true;
}

function normalizePermissions(input = {}) {
  const pick = (key, fallback) => (typeof input[key] === 'boolean' ? input[key] : fallback);
  const permissions = {
    accountRequests: pick('accountRequests', true),
    documentAccess: pick('documentAccess', false),
    recordLookup: pick('recordLookup', true),
    recordEdit: pick('recordEdit', false),
    fileRequests: pick('fileRequests', true),
    announcements: pick('announcements', false),
    closureDays: pick('closureDays', false),
    auditView: pick('auditView', false)
  };
  // Dependencies from Final Draft, Section 4.1.
  if (!permissions.recordLookup) permissions.recordEdit = false;
  if (!permissions.accountRequests && !permissions.recordLookup) permissions.documentAccess = false;
  return permissions;
}

async function databaseStatus() {
  if (!pool) return { configured: false, connected: false, message: 'DATABASE_URL is not configured.' };
  try { await pool.query('select 1 as ok'); return { configured: true, connected: true, message: 'Supabase PostgreSQL connection is healthy.' }; }
  catch (error) { return { configured: true, connected: false, message: error.message }; }
}

/* ------------------------------------------------------------------ private document storage */

function storageHeaders(extra = {}) {
  const headers = { apikey: supabaseServiceKey, ...extra };
  // Legacy service_role keys are JWTs and go in Authorization too; new sb_secret_ keys use apikey only.
  if (supabaseServiceKey.startsWith('eyJ')) headers.Authorization = `Bearer ${supabaseServiceKey}`;
  return headers;
}

function encodeStoragePath(objectPath) {
  return objectPath.split('/').map(encodeURIComponent).join('/');
}

async function storageRequest(method, urlPath, { body, headers } = {}) {
  const response = await fetch(`${supabaseUrl}/storage/v1/${urlPath}`, { method, body, headers: storageHeaders(headers) });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
  if (!response.ok) {
    console.error(`[storage] ${method} ${urlPath} failed: ${response.status} ${text}`);
    throw new HttpError(502, 'Document storage is not available right now. Try again later.');
  }
  return data;
}

async function uploadToStorage(objectPath, buffer, contentType) {
  return storageRequest('POST', `object/${documentsBucket}/${encodeStoragePath(objectPath)}`, { body: buffer, headers: { 'Content-Type': contentType, 'x-upsert': 'false' } });
}

async function deleteFromStorage(objectPath) {
  return storageRequest('DELETE', `object/${documentsBucket}`, { body: JSON.stringify({ prefixes: [objectPath] }), headers: { 'Content-Type': 'application/json' } });
}

async function createSignedUrl(objectPath) {
  const data = await storageRequest('POST', `object/sign/${documentsBucket}/${encodeStoragePath(objectPath)}`, { body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS }), headers: { 'Content-Type': 'application/json' } });
  const signed = data?.signedURL || data?.signedUrl;
  if (!signed) throw new HttpError(502, 'Could not create a document link.');
  return signed.startsWith('http') ? signed : `${supabaseUrl}/storage/v1${signed.startsWith('/') ? '' : '/'}${signed}`;
}

/** Checks the file's first bytes, so a renamed file cannot pass as a PDF or image. */
function matchesFileSignature(buffer, contentType) {
  if (contentType === 'application/pdf') return buffer.subarray(0, 5).toString('latin1') === '%PDF-';
  if (contentType === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (contentType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return false;
}

function requireStorage(_req, res, next) {
  if (!storageConfigured) return res.status(503).json({ error: 'Document storage is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to .env.' });
  next();
}

function documentView(row) {
  return { id: row.id, documentType: row.document_type, documentTypeLabel: DOCUMENT_TYPES[row.document_type] || row.document_type, originalFilename: row.original_filename, contentType: row.content_type, byteSize: row.byte_size, uploadedAt: row.uploaded_at, requestId: row.request_id };
}

/* ------------------------------------------------------------------ system */

app.get('/api/health', async (_req, res) => res.json({ application: 'ok', phase: 4, email: { mode: emailMode, simulated: emailMode === 'simulated' }, database: await databaseStatus(), storage: { configured: storageConfigured, bucket: documentsBucket }, nodeEnv, timestamp: new Date().toISOString() }));

app.get('/api/phase0/dev-outbox', async (_req, res) => {
  if (emailMode !== 'simulated') return res.status(404).json({ error: 'Dev Outbox is disabled.' });
  res.json({ mode: emailMode, entries: await readOutbox() });
});

app.get('/api/phase0/synthetic-status', async (_req, res) => {
  const contents = JSON.parse(await fs.readFile(path.join(dataDir, 'synthetic-records.json'), 'utf8'));
  res.json({ generatedFor: contents.generatedFor, count: contents.records.length, records: contents.records });
});

/* ------------------------------------------------------------------ auth */

app.post('/api/auth/register', requireDb, async (req, res, next) => {
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || '');
  const firstName = String(req.body?.firstName || '').trim();
  const lastName = String(req.body?.lastName || '').trim();
  if (!email || !email.includes('@') || password.length < 12 || !firstName || !lastName || req.body?.consentAccepted !== true) {
    return res.status(400).json({ error: 'Email, 12-character password, first name, last name, and consent are required.' });
  }
  try {
    const token = makeToken();
    await withTransaction(async (client) => {
      const existing = await client.query('select id from public.users where email = $1', [email]);
      if (existing.rowCount) throw new HttpError(409, 'An account with that email already exists.');
      const userResult = await client.query('insert into public.users (email, password_hash) values ($1, $2) returning id', [email, hashPassword(password)]);
      const userId = userResult.rows[0].id;
      await client.query('insert into public.user_profiles (user_id, first_name, last_name) values ($1, $2, $3)', [userId, firstName, lastName]);
      await client.query('insert into public.consent_records (user_id, notice_version) values ($1, $2)', [userId, 'phase1-v1']);
      await client.query("insert into public.email_action_tokens (user_id, token_hash, action, expires_at) values ($1, $2, 'verify_email', now() + interval '24 hours')", [userId, hashToken(token)]);
      await audit(client, { action: 'account_registered', targetType: 'user', targetId: userId, metadata: { email } });
    });
    await sendEmail({ to: email, type: 'email_verification', link: `${clientOrigin}/verify-email?token=${token}` });
    // No session is created here: the account stays unverified until the email link is used.
    res.status(201).json({ message: 'Account created. Open the verification link in the Dev Outbox, then log in.' });
  } catch (error) { next(error); }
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
  try {
    const { user, session } = await withTransaction(async (client) => {
      const found = await client.query("select t.id as token_id, t.user_id from public.email_action_tokens t where t.token_hash = $1 and t.action = 'verify_email' and t.consumed_at is null and t.expires_at > now() for update", [tokenHash]);
      if (!found.rowCount) throw new HttpError(400, 'This verification link is invalid or expired.');
      const { token_id: tokenId, user_id: userId } = found.rows[0];
      const status = await client.query('select account_status from public.users where id = $1 for update', [userId]);
      if (['suspended', 'deactivated'].includes(status.rows[0]?.account_status)) throw new HttpError(403, 'This account is not active.');
      await client.query("update public.users set account_status = 'active', email_verified_at = coalesce(email_verified_at, now()), updated_at = now() where id = $1", [userId]);
      await client.query('update public.email_action_tokens set consumed_at = now() where id = $1', [tokenId]);
      await audit(client, { action: 'email_verified', targetType: 'user', targetId: userId });
      await bootstrapSuperAdminIfEligible(client, userId);
      const created = await createSession(client, userId);
      return { user: await loadUser(client, userId), session: created };
    });
    setSessionCookie(res, session.raw, sessionDays * 24 * 60 * 60);
    res.json({ message: 'Email verified.', user: publicUser(user) });
  } catch (error) { next(error); }
});

app.post('/api/auth/login', requireDb, async (req, res, next) => {
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || '');
  try {
    const found = await pool.query('select id, password_hash, account_status from public.users where email = $1', [email]);
    if (!found.rowCount || !verifyPassword(password, found.rows[0].password_hash)) return res.status(401).json({ error: 'Email or password is incorrect.' });
    const { id: userId, account_status: accountStatus } = found.rows[0];
    if (accountStatus === 'unverified_email') return res.status(403).json({ error: 'Please verify your email first.', code: 'EMAIL_NOT_VERIFIED' });
    if (accountStatus !== 'active') return res.status(403).json({ error: 'This account is not active.' });
    const { user, session } = await withTransaction(async (client) => {
      // Covers the case where the bootstrap email belongs to an account that was verified earlier.
      await bootstrapSuperAdminIfEligible(client, userId);
      const created = await createSession(client, userId);
      await audit(client, { actorUserId: userId, action: 'login', targetType: 'user', targetId: userId });
      return { user: await loadUser(client, userId), session: created };
    });
    setSessionCookie(res, session.raw, sessionDays * 24 * 60 * 60);
    res.json({ user: publicUser(user) });
  } catch (error) { next(error); }
});

app.post('/api/auth/logout', requireDb, async (req, res, next) => {
  try {
    const raw = parseCookies(req).sr_session;
    if (raw) await pool.query('delete from public.auth_sessions where token_hash = $1', [hashToken(raw)]);
    clearSessionCookie(res);
    res.json({ message: 'Logged out.' });
  } catch (error) { next(error); }
});

app.get('/api/auth/me', requireDb, async (req, res, next) => { try { res.json({ user: publicUser(await currentUser(req)) }); } catch (error) { next(error); } });

app.post('/api/auth/forgot-password', requireDb, async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const found = await pool.query('select id from public.users where email = $1 and account_status <> $2', [email, 'deactivated']);
    if (found.rowCount) {
      const token = makeToken();
      await pool.query("insert into public.email_action_tokens (user_id, token_hash, action, expires_at) values ($1, $2, 'password_reset', now() + interval '1 hour')", [found.rows[0].id, hashToken(token)]);
      await sendEmail({ to: email, type: 'password_reset', link: `${clientOrigin}/reset-password?token=${token}` });
    }
    res.json({ message: 'If the account exists, a password reset link was created.' });
  } catch (error) { next(error); }
});

app.post('/api/auth/reset-password', requireDb, async (req, res, next) => {
  const tokenHash = hashToken(req.body?.token);
  const password = String(req.body?.password || '');
  if (password.length < 12) return res.status(400).json({ error: 'Password must be at least 12 characters.' });
  try {
    await withTransaction(async (client) => {
      const found = await client.query("select t.id as token_id, t.user_id from public.email_action_tokens t where t.token_hash = $1 and t.action = 'password_reset' and t.consumed_at is null and t.expires_at > now() for update", [tokenHash]);
      if (!found.rowCount) throw new HttpError(400, 'This reset link is invalid or expired.');
      const { token_id: tokenId, user_id: userId } = found.rows[0];
      await client.query('update public.users set password_hash = $2, updated_at = now() where id = $1', [userId, hashPassword(password)]);
      await client.query('update public.email_action_tokens set consumed_at = now() where id = $1', [tokenId]);
      await client.query('delete from public.auth_sessions where user_id = $1', [userId]);
      await audit(client, { actorUserId: userId, action: 'password_reset', targetType: 'user', targetId: userId });
    });
    res.json({ message: 'Password reset. You can log in now.' });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ staff accounts (Super Admin) */

app.get('/api/staff/accounts', requireDb, requireAuth, requireRole('super_admin'), async (_req, res, next) => {
  try {
    const result = await pool.query(`${USER_SELECT} where u.account_status <> 'deactivated' order by u.created_at desc`);
    res.json({ accounts: result.rows.map(publicUser) });
  } catch (error) { next(error); }
});

app.post('/api/staff/assign', requireDb, requireAuth, requireRole('super_admin'), async (req, res, next) => {
  const targetId = req.body?.userId;
  const permissions = normalizePermissions(req.body?.permissions);
  const positionTitle = String(req.body?.positionTitle || '').trim() || null;
  try {
    await withTransaction(async (client) => {
      await confirmOwnPassword(client, req.user.id, req.body?.currentPassword);
      const found = await client.query('select id, role, account_status, email_verified_at from public.users where id = $1 for update', [targetId]);
      const target = found.rows[0];
      if (!target || target.account_status !== 'active' || !target.email_verified_at) throw new HttpError(400, 'Only an active, email-verified account can be given the Staff role.');
      if (target.id === req.user.id) throw new HttpError(400, 'You cannot change your own role.');
      if (target.role !== 'user') throw new HttpError(400, 'That account already has an elevated role.');
      await client.query("update public.users set role = 'staff', updated_at = now() where id = $1", [targetId]);
      await client.query(`insert into public.staff_assignments (user_id, position_title, account_requests, document_access, record_lookup, record_edit, file_requests, announcements, closure_days, audit_view, assigned_by)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        on conflict (user_id) do update set ended_at = null, position_title = excluded.position_title, account_requests = excluded.account_requests, document_access = excluded.document_access, record_lookup = excluded.record_lookup, record_edit = excluded.record_edit, file_requests = excluded.file_requests, announcements = excluded.announcements, closure_days = excluded.closure_days, audit_view = excluded.audit_view, assigned_by = excluded.assigned_by, assigned_at = now()`,
        [targetId, positionTitle, permissions.accountRequests, permissions.documentAccess, permissions.recordLookup, permissions.recordEdit, permissions.fileRequests, permissions.announcements, permissions.closureDays, permissions.auditView, req.user.id]);
      await client.query('delete from public.auth_sessions where user_id = $1', [targetId]);
      await audit(client, { actorUserId: req.user.id, action: 'staff_role_assigned', targetType: 'user', targetId, metadata: { permissions, positionTitle } });
    });
    res.json({ message: 'Staff role assigned. The account must log in again.' });
  } catch (error) { next(error); }
});

app.post('/api/staff/permissions', requireDb, requireAuth, requireRole('super_admin'), async (req, res, next) => {
  const targetId = req.body?.userId;
  const permissions = normalizePermissions(req.body?.permissions);
  try {
    await withTransaction(async (client) => {
      await confirmOwnPassword(client, req.user.id, req.body?.currentPassword);
      const found = await client.query("select u.id from public.users u join public.staff_assignments sa on sa.user_id = u.id and sa.ended_at is null where u.id = $1 and u.role = 'staff' for update of u", [targetId]);
      if (!found.rowCount) throw new HttpError(400, 'That account is not Staff.');
      await client.query('update public.staff_assignments set account_requests=$2, document_access=$3, record_lookup=$4, record_edit=$5, file_requests=$6, announcements=$7, closure_days=$8, audit_view=$9 where user_id=$1 and ended_at is null',
        [targetId, permissions.accountRequests, permissions.documentAccess, permissions.recordLookup, permissions.recordEdit, permissions.fileRequests, permissions.announcements, permissions.closureDays, permissions.auditView]);
      // Without File Requests they can no longer act on what they claimed, so it goes back to Pending.
      if (!permissions.fileRequests) await releaseClaims(client, targetId, req.user.id, 'File Requests permission removed');
      await audit(client, { actorUserId: req.user.id, action: 'staff_permissions_changed', targetType: 'user', targetId, metadata: { permissions } });
    });
    res.json({ message: 'Permissions updated. They apply immediately.', permissions });
  } catch (error) { next(error); }
});

app.post('/api/staff/remove', requireDb, requireAuth, requireRole('super_admin'), async (req, res, next) => {
  const targetId = req.body?.userId;
  if (targetId === req.user.id) return res.status(400).json({ error: 'You cannot remove your own role.' });
  try {
    const returned = await withTransaction(async (client) => {
      const found = await client.query('select id, role from public.users where id = $1 for update', [targetId]);
      if (!found.rowCount || found.rows[0].role !== 'staff') throw new HttpError(400, 'That account is not Staff.');
      await client.query("update public.users set role = 'user', updated_at = now() where id = $1", [targetId]);
      await client.query('update public.staff_assignments set ended_at = now() where user_id = $1 and ended_at is null', [targetId]);
      await client.query('delete from public.auth_sessions where user_id = $1', [targetId]);
      // Their claimed file requests go back to Pending (Final Draft, Section 10.5).
      const returned = await releaseClaims(client, targetId, req.user.id, 'Staff role removed');
      await audit(client, { actorUserId: req.user.id, action: 'staff_role_removed', targetType: 'user', targetId, metadata: { fileRequestsReturned: returned } });
      return returned;
    });
    res.json({ message: returned ? `Staff role removed. ${returned} claimed file request${returned === 1 ? '' : 's'} returned to Pending.` : 'Staff role removed.' });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ user records */

const CONTACT_FIELDS = ['mobileNumber', 'currentAddress', 'alternateEmail'];
const REQUIRED_RECORD_FIELDS = ['firstName', 'lastName', 'dateOfBirth', 'studentAlumniId', 'academicStatus', 'collegeDepartmentProgram', 'graduationYear'];

function cleanText(value, max = 200) {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
}

function cleanYear(value) {
  if (value === undefined || value === null || value === '') return null;
  const year = Number(value);
  return Number.isInteger(year) ? year : NaN;
}

function recordPayload(body = {}) {
  return {
    firstName: cleanText(body.firstName, 100),
    middleName: cleanText(body.middleName, 100),
    lastName: cleanText(body.lastName, 100),
    nameSuffix: cleanText(body.nameSuffix, 20),
    formerOrMaidenName: cleanText(body.formerOrMaidenName, 100),
    dateOfBirth: cleanText(body.dateOfBirth, 10),
    studentAlumniId: cleanText(body.studentAlumniId, 40),
    academicStatus: cleanText(body.academicStatus, 40),
    collegeDepartmentProgram: cleanText(body.collegeDepartmentProgram, 200),
    yearAdmitted: cleanYear(body.yearAdmitted),
    graduationYear: cleanYear(body.graduationYear),
    mobileNumber: cleanText(body.mobileNumber, 30),
    currentAddress: cleanText(body.currentAddress, 300),
    alternateEmail: cleanText(body.alternateEmail, 200)
  };
}

/** Returns an error message for values that are present but invalid, or null. */
function recordFormatError(record) {
  const thisYear = new Date().getFullYear();
  if (record.dateOfBirth) {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(record.dateOfBirth) && !Number.isNaN(Date.parse(record.dateOfBirth));
    if (!valid || new Date(record.dateOfBirth) >= new Date()) return 'Date of birth must be a valid past date.';
  }
  if (record.academicStatus && !['graduating_student', 'alumnus'].includes(record.academicStatus)) return 'Status must be graduating student or alumnus.';
  if (Number.isNaN(record.yearAdmitted) || (record.yearAdmitted !== null && (record.yearAdmitted < 1940 || record.yearAdmitted > thisYear))) return 'Year admitted is not a valid year.';
  if (Number.isNaN(record.graduationYear) || (record.graduationYear !== null && (record.graduationYear < 1940 || record.graduationYear > thisYear + 6))) return 'Graduation year is not a valid year.';
  if (record.yearAdmitted && record.graduationYear && record.graduationYear < record.yearAdmitted) return 'Graduation year cannot be before the year admitted.';
  if (record.alternateEmail && !record.alternateEmail.includes('@')) return 'Alternate email is not a valid email address.';
  return null;
}

function recordView(row) {
  if (!row) return null;
  return {
    id: row.id, userId: row.user_id, firstName: row.first_name, middleName: row.middle_name,
    lastName: row.last_name, nameSuffix: row.name_suffix, formerOrMaidenName: row.former_or_maiden_name,
    dateOfBirth: row.date_of_birth ? new Date(row.date_of_birth).toISOString().slice(0, 10) : null,
    studentAlumniId: row.student_alumni_id,
    academicStatus: row.academic_status, collegeDepartmentProgram: row.college_department_program,
    yearAdmitted: row.year_admitted, graduationYear: row.graduation_year,
    mobileNumber: row.mobile_number, currentAddress: row.current_address,
    alternateEmail: row.alternate_email, draftSavedAt: row.draft_saved_at,
    submittedAt: row.submitted_at, approvedAt: row.approved_at,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

const UPSERT_RECORD_SQL = `
  insert into public.user_records (user_id, first_name, middle_name, last_name, name_suffix, former_or_maiden_name, date_of_birth, student_alumni_id, academic_status, college_department_program, year_admitted, graduation_year, mobile_number, current_address, alternate_email, draft_saved_at)
  values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now())
  on conflict (user_id) do update set first_name=$2,middle_name=$3,last_name=$4,name_suffix=$5,former_or_maiden_name=$6,date_of_birth=$7,student_alumni_id=$8,academic_status=$9,college_department_program=$10,year_admitted=$11,graduation_year=$12,mobile_number=$13,current_address=$14,alternate_email=$15,draft_saved_at=now(),updated_at=now()
  returning *`;

function recordParams(userId, record) {
  return [userId, record.firstName, record.middleName, record.lastName, record.nameSuffix, record.formerOrMaidenName, record.dateOfBirth, record.studentAlumniId, record.academicStatus, record.collegeDepartmentProgram, record.yearAdmitted, record.graduationYear, record.mobileNumber, record.currentAddress, record.alternateEmail];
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
  const formatError = recordFormatError(record);
  if (formatError) return res.status(400).json({ error: formatError });
  try {
    const result = await withTransaction(async (client) => {
      const status = (await client.query('select record_status from public.users where id = $1 for update', [req.user.id])).rows[0].record_status;
      if (RECORD_LOCKED_STATUSES.includes(status)) throw new HttpError(409, 'Your record is being reviewed and cannot be edited right now.');
      if (status === 'approved') {
        // After approval, only contact fields are user-editable (Final Draft, Section 6).
        const updated = await client.query('update public.user_records set mobile_number=$2, current_address=$3, alternate_email=$4, updated_at=now() where user_id=$1 returning *', [req.user.id, record.mobileNumber, record.currentAddress, record.alternateEmail]);
        await audit(client, { actorUserId: req.user.id, action: 'record_contact_updated', targetType: 'user', targetId: req.user.id, metadata: { fields: CONTACT_FIELDS } });
        return { message: 'Contact details saved.', record: updated.rows[0], recordStatus: 'approved' };
      }
      const saved = await client.query(UPSERT_RECORD_SQL, recordParams(req.user.id, record));
      // Draft saves keep needs_correction / rejected visible until the user resubmits.
      const nextStatus = ['not_started', 'draft'].includes(status) ? 'draft' : status;
      await client.query('update public.users set record_status = $2, updated_at = now() where id = $1', [req.user.id, nextStatus]);
      return { message: 'Draft saved.', record: saved.rows[0], recordStatus: nextStatus };
    });
    res.json({ ...result, record: recordView(result.record) });
  } catch (error) { next(error); }
});

app.post('/api/records/me/submit', requireDb, requireAuth, async (req, res, next) => {
  const record = recordPayload(req.body);
  const missing = REQUIRED_RECORD_FIELDS.filter((field) => !record[field]);
  if (missing.length) return res.status(400).json({ error: 'Complete all required record fields before submitting.', missing });
  const formatError = recordFormatError(record);
  if (formatError) return res.status(400).json({ error: formatError });
  const verificationMethod = String(req.body?.verificationMethod || '');
  if (!VERIFICATION_METHODS.includes(verificationMethod)) return res.status(400).json({ error: 'Choose a verification method.' });
  const userMessage = cleanText(req.body?.userMessage, 1000);
  try {
    const result = await withTransaction(async (client) => {
      const current = (await client.query('select record_status, resubmission_blocked from public.users where id = $1 for update', [req.user.id])).rows[0];
      if (current.resubmission_blocked) throw new HttpError(403, 'Resubmission is blocked for this account. See the reason on your dashboard.');
      if ([...RECORD_LOCKED_STATUSES, 'approved'].includes(current.record_status)) throw new HttpError(409, 'Your record is already submitted or approved.');
      const saved = await client.query(UPSERT_RECORD_SQL, recordParams(req.user.id, record));
      await client.query('update public.user_records set submitted_at = now() where user_id = $1', [req.user.id]);
      if (verificationMethod === 'supporting_document') {
        const docs = await client.query('select 1 from public.supporting_documents where user_id = $1 and deleted_at is null limit 1', [req.user.id]);
        if (!docs.rowCount) throw new HttpError(400, 'Upload at least one supporting document, or choose another verification method.');
      }
      const open = await client.query("select id from public.account_requests where user_id=$1 and request_type='verification' and status = any($2) limit 1", [req.user.id, OPEN_REVIEW_STATUSES]);
      if (open.rowCount) throw new HttpError(409, 'You already have an open verification request.');

      // A request returned for correction is reopened under the same reference number.
      const returned = await client.query("select * from public.account_requests where user_id=$1 and request_type='verification' and status='needs_correction' order by created_at desc limit 1 for update", [req.user.id]);
      let request;
      if (returned.rowCount) {
        request = (await client.query("update public.account_requests set status='pending', verification_method=$2, user_message=$3, updated_at=now(), decided_at=null where id=$1 returning *", [returned.rows[0].id, verificationMethod, userMessage])).rows[0];
        await client.query("insert into public.account_request_events (request_id, actor_user_id, from_status, to_status, reason) values ($1,$2,'needs_correction','pending','Resubmitted with corrections')", [request.id, req.user.id]);
      } else {
        const sequence = (await client.query("select nextval('public.account_request_reference_seq') as value")).rows[0].value;
        const reference = `AR-${new Date().getUTCFullYear()}-${String(sequence).padStart(6, '0')}`;
        request = (await client.query("insert into public.account_requests (reference_number,user_id,request_type,status,verification_method,user_message) values ($1,$2,'verification','pending',$3,$4) returning *", [reference, req.user.id, verificationMethod, userMessage])).rows[0];
        await client.query("insert into public.account_request_events (request_id,actor_user_id,to_status) values ($1,$2,'pending')", [request.id, req.user.id]);
      }
      await client.query('update public.supporting_documents set request_id = $2 where user_id = $1 and deleted_at is null and (request_id is null or request_id = $2)', [req.user.id, request.id]);
      await client.query("update public.users set record_status='submitted', updated_at=now() where id=$1", [req.user.id]);
      await audit(client, { actorUserId: req.user.id, action: returned.rowCount ? 'verification_request_resubmitted' : 'verification_request_submitted', targetType: 'account_request', targetId: request.id, metadata: { reference: request.reference_number, verificationMethod } });
      return { record: saved.rows[0], request };
    });
    res.status(201).json({ message: 'Record submitted for verification.', record: recordView(result.record), request: userRequestView(result.request, []) });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ supporting documents (user) */

app.get('/api/records/me/documents', requireDb, requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query('select * from public.supporting_documents where user_id = $1 and deleted_at is null order by uploaded_at desc', [req.user.id]);
    res.json({ documents: result.rows.map(documentView), documentTypes: DOCUMENT_TYPES, maxBytes: DOCUMENT_MAX_BYTES, storageConfigured });
  } catch (error) { next(error); }
});

app.post('/api/records/me/documents', requireDb, requireStorage, requireAuth,
  express.raw({ type: Object.keys(DOCUMENT_CONTENT_TYPES), limit: DOCUMENT_MAX_BYTES }),
  async (req, res, next) => {
    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim();
    const extension = DOCUMENT_CONTENT_TYPES[contentType];
    const documentType = String(req.headers['x-document-type'] || '');
    let originalFilename = 'document';
    try { originalFilename = decodeURIComponent(String(req.headers['x-filename'] || 'document')).replace(/[\\/\r\n]/g, '_').slice(0, 200) || 'document'; } catch { /* keep default */ }
    if (!extension) return res.status(400).json({ error: 'Only PDF, JPEG, and PNG files are accepted.' });
    if (!DOCUMENT_TYPES[documentType]) return res.status(400).json({ error: 'Choose a document type.' });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'The file is empty.' });
    if (!matchesFileSignature(req.body, contentType)) return res.status(400).json({ error: 'The file content does not match its type.' });
    const objectPath = `${req.user.id}/${randomUUID()}.${extension}`;
    try {
      const status = (await pool.query('select record_status from public.users where id = $1', [req.user.id])).rows[0].record_status;
      if (!DOCUMENT_EDITABLE_STATUSES.includes(status)) return res.status(409).json({ error: 'Documents can only be added before submitting, or when Staff return your record for correction.' });
      const count = (await pool.query('select count(*)::int as n from public.supporting_documents where user_id = $1 and deleted_at is null', [req.user.id])).rows[0].n;
      if (count >= MAX_DOCUMENTS_PER_USER) return res.status(409).json({ error: `You can keep up to ${MAX_DOCUMENTS_PER_USER} documents. Remove one first.` });
      // Upload first; the database row is written only once the file is safely stored.
      await uploadToStorage(objectPath, req.body, contentType);
      try {
        const saved = await withTransaction(async (client) => {
          const row = (await client.query('insert into public.supporting_documents (user_id, document_type, storage_path, original_filename, content_type, byte_size) values ($1,$2,$3,$4,$5,$6) returning *', [req.user.id, documentType, objectPath, originalFilename, contentType, req.body.length])).rows[0];
          await audit(client, { actorUserId: req.user.id, action: 'document_uploaded', targetType: 'supporting_document', targetId: row.id, metadata: { documentType, byteSize: req.body.length } });
          return row;
        });
        res.status(201).json({ message: 'Document uploaded.', document: documentView(saved) });
      } catch (error) {
        await deleteFromStorage(objectPath).catch(() => {});
        throw error;
      }
    } catch (error) { next(error); }
  });

app.delete('/api/records/me/documents/:id', requireDb, requireStorage, requireAuth, async (req, res, next) => {
  try {
    const row = await withTransaction(async (client) => {
      const status = (await client.query('select record_status from public.users where id = $1', [req.user.id])).rows[0].record_status;
      if (!DOCUMENT_EDITABLE_STATUSES.includes(status)) throw new HttpError(409, 'Documents cannot be removed while your record is under review or approved.');
      const found = await client.query('update public.supporting_documents set deleted_at = now() where id = $1 and user_id = $2 and deleted_at is null returning *', [req.params.id, req.user.id]);
      if (!found.rowCount) throw new HttpError(404, 'Document not found.');
      await audit(client, { actorUserId: req.user.id, action: 'document_removed', targetType: 'supporting_document', targetId: req.params.id });
      return found.rows[0];
    });
    await deleteFromStorage(row.storage_path).catch((error) => console.error('[storage] cleanup failed', error.message));
    res.json({ message: 'Document removed.' });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ my requests */

// Users never see which Staff member handled a request or any internal notes (Final Draft, Section 8.2).
function userRequestView(row, events) {
  return {
    id: row.id, referenceNumber: row.reference_number, requestType: row.request_type, status: row.status,
    verificationMethod: row.verification_method, userMessage: row.user_message, staffReason: row.staff_reason,
    createdAt: row.created_at, updatedAt: row.updated_at, decidedAt: row.decided_at,
    timeline: events.map((event) => ({ fromStatus: event.from_status, toStatus: event.to_status, reason: event.reason, createdAt: event.created_at }))
  };
}

app.get('/api/requests/me', requireDb, requireAuth, async (req, res, next) => {
  try {
    const requests = await pool.query('select * from public.account_requests where user_id = $1 order by created_at desc', [req.user.id]);
    const events = await pool.query('select e.* from public.account_request_events e join public.account_requests r on r.id = e.request_id where r.user_id = $1 order by e.created_at asc, e.id asc', [req.user.id]);
    res.json({ requests: requests.rows.map((row) => userRequestView(row, events.rows.filter((event) => event.request_id === row.id))) });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ staff: account requests */

const STAFF_VIEWS = {
  open: { statuses: ['pending', 'under_review'], order: 'ar.created_at asc' },
  waiting: { statuses: ['needs_correction'], order: 'ar.updated_at desc' },
  decided: { statuses: ['approved', 'rejected'], order: 'ar.decided_at desc nulls last' }
};

async function loadStaffRequest(client, requestId, staffUserId, { lock = false } = {}) {
  const found = await client.query(`select * from public.account_requests where id=$1 and request_type='verification'${lock ? ' for update' : ''}`, [requestId]);
  if (!found.rowCount) throw new HttpError(404, 'Verification request not found.');
  if (found.rows[0].user_id === staffUserId) throw new HttpError(403, 'You cannot handle your own request.');
  return found.rows[0];
}

app.get('/api/staff/account-requests', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const view = STAFF_VIEWS[req.query.view] ? req.query.view : 'open';
  try {
    const result = await pool.query(`
      select ar.id, ar.reference_number, ar.request_type, ar.status, ar.verification_method, ar.created_at, ar.updated_at, ar.decided_at,
             p.first_name, p.last_name, u.email, u.record_status, u.resubmission_blocked
      from public.account_requests ar
      join public.users u on u.id = ar.user_id
      left join public.user_profiles p on p.user_id = u.id
      where ar.request_type = 'verification' and ar.status = any($1) and ar.user_id <> $2
      order by ${STAFF_VIEWS[view].order}
      limit 100`, [STAFF_VIEWS[view].statuses, req.user.id]);
    res.json({ view, requests: result.rows });
  } catch (error) { next(error); }
});

app.get('/api/staff/account-requests/:id', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  try {
    const detail = await withTransaction(async (client) => {
      const request = await loadStaffRequest(client, req.params.id, req.user.id);
      const user = (await client.query('select u.id, u.email, u.record_status, u.resubmission_blocked, u.resubmission_block_reason, p.first_name, p.last_name from public.users u left join public.user_profiles p on p.user_id = u.id where u.id = $1', [request.user_id])).rows[0];
      const record = (await client.query('select * from public.user_records where user_id = $1', [request.user_id])).rows[0];
      const events = await client.query(`select e.from_status, e.to_status, e.reason, e.created_at, coalesce(nullif(trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')), ''), u.email) as actor
        from public.account_request_events e left join public.users u on u.id = e.actor_user_id left join public.user_profiles p on p.user_id = u.id
        where e.request_id = $1 order by e.created_at asc, e.id asc`, [request.id]);
      const documents = await client.query('select id, document_type, original_filename, content_type, byte_size, uploaded_at from public.supporting_documents where user_id = $1 and deleted_at is null order by uploaded_at desc', [request.user_id]);
      await audit(client, { actorUserId: req.user.id, action: 'record_viewed', targetType: 'account_request', targetId: request.id, metadata: { subjectUserId: request.user_id } });
      return { request, user, record: recordView(record), events: events.rows, documents: documents.rows.map(documentView) };
    });
    res.json(detail);
  } catch (error) { next(error); }
});

app.post('/api/staff/account-requests/:id/start-review', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  try {
    await withTransaction(async (client) => {
      const request = await loadStaffRequest(client, req.params.id, req.user.id, { lock: true });
      if (request.status !== 'pending') return;
      await client.query("update public.account_requests set status='under_review', updated_at=now() where id=$1", [request.id]);
      await client.query("insert into public.account_request_events (request_id, actor_user_id, from_status, to_status) values ($1,$2,'pending','under_review')", [request.id, req.user.id]);
      await client.query("update public.users set record_status='under_review', updated_at=now() where id=$1 and record_status='submitted'", [request.user_id]);
      await audit(client, { actorUserId: req.user.id, action: 'verification_review_started', targetType: 'account_request', targetId: request.id });
    });
    res.json({ message: 'Review started.' });
  } catch (error) { next(error); }
});

app.post('/api/staff/account-requests/:id/decision', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const decision = String(req.body?.decision || '');
  const reason = cleanText(req.body?.reason, 1000);
  if (!['approved', 'needs_correction', 'rejected'].includes(decision)) return res.status(400).json({ error: 'Decision must be approved, needs_correction, or rejected.' });
  if (decision !== 'approved' && !reason) return res.status(400).json({ error: 'A reason is required for this decision.' });
  try {
    await withTransaction(async (client) => {
      const request = await loadStaffRequest(client, req.params.id, req.user.id, { lock: true });
      if (!OPEN_REVIEW_STATUSES.includes(request.status)) throw new HttpError(409, 'This request has already been decided.');
      await client.query('update public.account_requests set status=$2, staff_reason=$3, handled_by=$4, decided_at=now(), updated_at=now() where id=$1', [request.id, decision, reason, req.user.id]);
      await client.query('insert into public.account_request_events (request_id, actor_user_id, from_status, to_status, reason) values ($1,$2,$3,$4,$5)', [request.id, req.user.id, request.status, decision, reason]);
      await client.query('update public.users set record_status=$2, updated_at=now() where id=$1', [request.user_id, decision]);
      await client.query(`update public.user_records set approved_at = ${decision === 'approved' ? 'now()' : 'null'}, updated_at=now() where user_id=$1`, [request.user_id]);
      await audit(client, { actorUserId: req.user.id, action: `verification_${decision}`, targetType: 'account_request', targetId: request.id, metadata: { reason } });
    });
    res.json({ message: `Verification request ${decision.replace('_', ' ')}.` });
  } catch (error) { next(error); }
});

app.post('/api/staff/account-requests/:id/revoke', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const reason = cleanText(req.body?.reason, 1000);
  if (!reason) return res.status(400).json({ error: 'A reason is required to revoke an approval.' });
  try {
    await withTransaction(async (client) => {
      const request = await loadStaffRequest(client, req.params.id, req.user.id, { lock: true });
      const user = (await client.query('select record_status from public.users where id = $1 for update', [request.user_id])).rows[0];
      if (request.status !== 'approved' || user.record_status !== 'approved') throw new HttpError(409, 'Only a current approval can be revoked.');
      await client.query("update public.account_requests set status='under_review', staff_reason=$2, handled_by=$3, decided_at=null, updated_at=now() where id=$1", [request.id, reason, req.user.id]);
      await client.query("insert into public.account_request_events (request_id, actor_user_id, from_status, to_status, reason) values ($1,$2,'approved','under_review',$3)", [request.id, req.user.id, reason]);
      await client.query("update public.users set record_status='under_review', updated_at=now() where id=$1", [request.user_id]);
      await client.query('update public.user_records set approved_at=null, updated_at=now() where user_id=$1', [request.user_id]);
      await audit(client, { actorUserId: req.user.id, action: 'verification_approval_revoked', targetType: 'account_request', targetId: request.id, metadata: { reason } });
    });
    res.json({ message: 'Approval revoked. The record is back under review.' });
  } catch (error) { next(error); }
});

app.post('/api/staff/documents/:id/view', requireDb, requireStorage, requireAuth, requirePermission('document_access'), async (req, res, next) => {
  try {
    const url = await withTransaction(async (client) => {
      // Password re-entry before every document view (Final Draft, Section 11F).
      await confirmOwnPassword(client, req.user.id, req.body?.currentPassword);
      const found = await client.query('select * from public.supporting_documents where id = $1 and deleted_at is null', [req.params.id]);
      if (!found.rowCount) throw new HttpError(404, 'Document not found.');
      const doc = found.rows[0];
      if (doc.user_id === req.user.id) throw new HttpError(403, 'You cannot review your own documents.');
      await audit(client, { actorUserId: req.user.id, action: 'document_viewed', targetType: 'supporting_document', targetId: doc.id, metadata: { subjectUserId: doc.user_id } });
      return createSignedUrl(doc.storage_path);
    });
    res.json({ url, expiresInSeconds: SIGNED_URL_SECONDS });
  } catch (error) { next(error); }
});

app.post('/api/staff/users/:userId/resubmission-block', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const blocked = req.body?.blocked === true;
  const reason = cleanText(req.body?.reason, 1000);
  if (blocked && !reason) return res.status(400).json({ error: 'A reason is required to block resubmission.' });
  if (req.params.userId === req.user.id) return res.status(403).json({ error: 'You cannot change your own resubmission block.' });
  try {
    await withTransaction(async (client) => {
      const found = await client.query('update public.users set resubmission_blocked=$2, resubmission_block_reason=$3, updated_at=now() where id=$1 returning id', [req.params.userId, blocked, blocked ? reason : null]);
      if (!found.rowCount) throw new HttpError(404, 'Account not found.');
      await audit(client, { actorUserId: req.user.id, action: blocked ? 'resubmission_blocked' : 'resubmission_unblocked', targetType: 'user', targetId: req.params.userId, metadata: { reason } });
    });
    res.json({ message: blocked ? 'Resubmission blocked.' : 'Resubmission block lifted.' });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ staff: private record lookup and editing */

// Staff-controlled fields (Final Draft, Section 6). Contact fields stay with the user.
const STAFF_EDITABLE_COLUMNS = {
  firstName: 'first_name', middleName: 'middle_name', lastName: 'last_name', nameSuffix: 'name_suffix',
  formerOrMaidenName: 'former_or_maiden_name', dateOfBirth: 'date_of_birth', studentAlumniId: 'student_alumni_id',
  academicStatus: 'academic_status', collegeDepartmentProgram: 'college_department_program',
  yearAdmitted: 'year_admitted', graduationYear: 'graduation_year'
};
const LOOKUP_RESULT_LIMIT = 25;

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

app.get('/api/staff/records', requireDb, requireAuth, requirePermission('record_lookup'), async (req, res, next) => {
  const q = cleanText(req.query.q, 100);
  const graduationYear = cleanYear(req.query.graduationYear);
  if (Number.isNaN(graduationYear)) return res.status(400).json({ error: 'Graduation year is not a valid year.' });
  // A search term is required, so the lookup can never be used to list or export every record.
  if ((!q || q.length < 2) && graduationYear === null) return res.status(400).json({ error: 'Enter at least 2 characters, or a graduation year.' });
  try {
    const conditions = ['r.user_id <> $1', "u.account_status <> 'deactivated'"];
    const params = [req.user.id];
    if (q) {
      params.push(`%${escapeLike(q)}%`);
      const p = `$${params.length}`;
      conditions.push(`(r.first_name ilike ${p} or r.last_name ilike ${p} or r.middle_name ilike ${p} or r.former_or_maiden_name ilike ${p}
        or (coalesce(r.first_name,'') || ' ' || coalesce(r.last_name,'')) ilike ${p} or r.student_alumni_id ilike ${p} or r.college_department_program ilike ${p})`);
    }
    if (graduationYear !== null) { params.push(graduationYear); conditions.push(`r.graduation_year = $${params.length}`); }
    const result = await pool.query(`
      select r.user_id, r.first_name, r.middle_name, r.last_name, r.name_suffix, r.student_alumni_id, r.college_department_program, r.graduation_year, u.record_status
      from public.user_records r join public.users u on u.id = r.user_id
      where ${conditions.join(' and ')}
      order by r.last_name nulls last, r.first_name nulls last
      limit ${LOOKUP_RESULT_LIMIT + 1}`, params);
    // Search terms are not stored in the audit log: they can contain personal data that deletion must remove.
    await audit(pool, { actorUserId: req.user.id, action: 'record_search', metadata: { filters: [q && 'text', graduationYear !== null && 'graduation_year'].filter(Boolean), resultCount: Math.min(result.rowCount, LOOKUP_RESULT_LIMIT) } });
    res.json({
      results: result.rows.slice(0, LOOKUP_RESULT_LIMIT).map((row) => ({ userId: row.user_id, name: [row.first_name, row.middle_name, row.last_name, row.name_suffix].filter(Boolean).join(' '), studentAlumniId: row.student_alumni_id, collegeDepartmentProgram: row.college_department_program, graduationYear: row.graduation_year, recordStatus: row.record_status })),
      truncated: result.rowCount > LOOKUP_RESULT_LIMIT
    });
  } catch (error) { next(error); }
});

app.get('/api/staff/records/:userId', requireDb, requireAuth, requirePermission('record_lookup'), async (req, res, next) => {
  if (req.params.userId === req.user.id) return res.status(403).json({ error: 'Use My Record to see your own record.' });
  try {
    const detail = await withTransaction(async (client) => {
      const found = await client.query("select r.*, u.email, u.record_status, u.account_status from public.user_records r join public.users u on u.id = r.user_id where r.user_id = $1 and u.account_status <> 'deactivated'", [req.params.userId]);
      if (!found.rowCount) throw new HttpError(404, 'Record not found.');
      const row = found.rows[0];
      const documents = await client.query('select id, document_type, original_filename, content_type, byte_size, uploaded_at, request_id from public.supporting_documents where user_id = $1 and deleted_at is null order by uploaded_at desc', [row.user_id]);
      await audit(client, { actorUserId: req.user.id, action: 'record_viewed', targetType: 'user', targetId: row.user_id, metadata: { source: 'record_lookup' } });
      return { user: { id: row.user_id, email: row.email, recordStatus: row.record_status, accountStatus: row.account_status }, record: recordView(row), documents: documents.rows.map(documentView) };
    });
    res.json(detail);
  } catch (error) { next(error); }
});

app.put('/api/staff/records/:userId', requireDb, requireAuth, requirePermission('record_lookup'), requirePermission('record_edit'), async (req, res, next) => {
  const changes = req.body?.changes && typeof req.body.changes === 'object' ? req.body.changes : {};
  const reason = cleanText(req.body?.reason, 1000);
  const unknown = Object.keys(changes).filter((key) => !STAFF_EDITABLE_COLUMNS[key]);
  if (unknown.length) return res.status(400).json({ error: 'Only staff-controlled fields can be edited here. Contact details are changed by the user.', fields: unknown });
  if (!reason) return res.status(400).json({ error: 'A reason is required for every record change.' });
  if (req.params.userId === req.user.id) return res.status(403).json({ error: 'You cannot edit your own record here.' });
  try {
    const result = await withTransaction(async (client) => {
      const found = await client.query("select r.* from public.user_records r join public.users u on u.id = r.user_id where r.user_id = $1 and u.account_status <> 'deactivated' for update of r", [req.params.userId]);
      if (!found.rowCount) throw new HttpError(404, 'Record not found.');
      const current = recordView(found.rows[0]);
      const merged = recordPayload({ ...current, ...changes });
      const formatError = recordFormatError(merged);
      if (formatError) throw new HttpError(400, formatError);
      const cleared = REQUIRED_RECORD_FIELDS.filter((field) => field in changes && !merged[field] && current[field]);
      if (cleared.length) throw new HttpError(400, 'Required fields cannot be left empty.', { fields: cleared });
      const changed = Object.keys(changes).filter((key) => String(merged[key] ?? '') !== String(current[key] ?? ''));
      if (!changed.length) throw new HttpError(400, 'Nothing was changed.');
      const params = [req.params.userId, ...changed.map((key) => merged[key])];
      const sets = changed.map((key, index) => `${STAFF_EDITABLE_COLUMNS[key]} = $${index + 2}`);
      const updated = await client.query(`update public.user_records set ${sets.join(', ')}, updated_at = now() where user_id = $1 returning *`, params);
      // Field names and the reason are logged; old and new values are not, so the log holds no extra personal data.
      await audit(client, { actorUserId: req.user.id, action: 'record_edited_by_staff', targetType: 'user', targetId: req.params.userId, metadata: { fields: changed, reason } });
      return { record: updated.rows[0], changed };
    });
    res.json({ message: `Record updated (${result.changed.length} field${result.changed.length === 1 ? '' : 's'}).`, record: recordView(result.record), changed: result.changed });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ settings */

const DEFAULT_SETTINGS = {
  office_hours: { days: [1, 2, 3, 4, 5], open: '08:00', close: '17:00' },
  pickup_window_days: 30,
  archive_after_days: 3,
  time_zone: 'Asia/Manila'
};

async function getSettings(client = pool) {
  const result = await client.query('select key, value from public.app_settings');
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(result.rows.map((row) => [row.key, row.value])) };
}

/** Today's date (YYYY-MM-DD) in the office's time zone. */
function officeToday(settings) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: settings.time_zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** 0 = Sunday … 6 = Saturday, for a YYYY-MM-DD date. */
function weekdayOf(dateString) {
  return new Date(`${dateString}T00:00:00Z`).getUTCDay();
}

/** Pickup Date rules (Final Draft, Section 10.6): office days only, not in the past, not a published full-day closure. */
async function pickupDateError(client, dateString, settings) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateString || '')) || Number.isNaN(Date.parse(dateString))) return 'Choose a valid Pickup Date.';
  if (dateString < officeToday(settings)) return 'The Pickup Date cannot be in the past.';
  if (!settings.office_hours.days.includes(weekdayOf(dateString))) return 'The office is closed that day. Choose a weekday.';
  const closure = await closureOn(client, dateString);
  if (closure) return `The office is closed that day (${closure.title}). Choose another day.`;
  return null;
}

/* ------------------------------------------------------------------ file requests (Final Draft, Section 10) */

const FILE_REQUEST_TYPES = { transcript: 'Transcript of Records', certificate_of_graduation: 'Certificate of Graduation', other: 'Other' };
const FILE_OPEN_STATUSES = ['pending', 'ongoing', 'ready_for_pickup'];
const FILE_CLOSING_STATUSES = ['released', 'not_collected', 'discarded', 'cancelled'];
const FILE_MAX_COPIES = 5;

async function fileEvent(client, requestId, actorUserId, action, { from = null, to = null, pickupDate = null, reason = null } = {}) {
  await client.query('insert into public.file_request_events (request_id, actor_user_id, action, from_status, to_status, pickup_date, reason) values ($1,$2,$3,$4,$5,$6,$7)', [requestId, actorUserId, action, from, to, pickupDate, reason]);
}

function isoDate(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  // pg returns DATE columns as local-midnight Date objects; rebuild the calendar date from local parts.
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

// Users never see which Staff member handled their request (Final Draft, Section 8.2).
function userFileRequestView(row, events) {
  return {
    id: row.id, referenceNumber: row.reference_number, requestType: row.request_type, requestTypeLabel: FILE_REQUEST_TYPES[row.request_type],
    copies: row.copies, purpose: row.purpose, description: row.description, status: row.status, staffReason: row.staff_reason,
    pickupDate: isoDate(row.pickup_date), readyAt: row.ready_at, closedAt: row.closed_at, archived: Boolean(row.archived_at),
    pickupClosure: row.pickup_closure || null, nextOfficeDay: row.next_office_day || null,
    createdAt: row.created_at, updatedAt: row.updated_at,
    timeline: events.map((event) => ({ action: event.action, fromStatus: event.from_status, toStatus: event.to_status, pickupDate: isoDate(event.pickup_date), reason: event.reason, createdAt: event.created_at }))
  };
}

app.get('/api/file-requests/meta', requireDb, requireAuth, async (_req, res, next) => {
  try {
    const settings = await getSettings();
    const today = officeToday(settings);
    res.json({ types: FILE_REQUEST_TYPES, maxCopies: FILE_MAX_COPIES, officeHours: settings.office_hours, pickupWindowDays: settings.pickup_window_days, today, timeZone: settings.time_zone, closedDates: await closedDates(pool, today, 120) });
  } catch (error) { next(error); }
});

app.post('/api/file-requests', requireDb, requireAuth, async (req, res, next) => {
  const requestType = String(req.body?.requestType || '');
  const copies = req.body?.copies === undefined || req.body?.copies === '' ? 1 : Number(req.body.copies);
  const purpose = cleanText(req.body?.purpose, 300);
  const description = cleanText(req.body?.description, 1000);
  if (!FILE_REQUEST_TYPES[requestType]) return res.status(400).json({ error: 'Choose a request type.' });
  if (!Number.isInteger(copies) || copies < 1 || copies > FILE_MAX_COPIES) return res.status(400).json({ error: `Number of copies must be between 1 and ${FILE_MAX_COPIES}.` });
  if (requestType === 'other' && !description) return res.status(400).json({ error: 'Describe the document you need.' });
  try {
    const created = await withTransaction(async (client) => {
      const status = (await client.query('select record_status from public.users where id = $1', [req.user.id])).rows[0].record_status;
      if (status !== 'approved') throw new HttpError(403, 'File requests open once your record is approved.', { code: 'RECORD_NOT_APPROVED' });
      const open = await client.query('select reference_number from public.file_requests where user_id = $1 and request_type = $2 and status = any($3) limit 1', [req.user.id, requestType, FILE_OPEN_STATUSES]);
      if (open.rowCount) throw new HttpError(409, `You already have an open ${FILE_REQUEST_TYPES[requestType]} request (${open.rows[0].reference_number}).`);
      const sequence = (await client.query("select nextval('public.file_request_reference_seq') as value")).rows[0].value;
      const reference = `FR-${new Date().getUTCFullYear()}-${String(sequence).padStart(6, '0')}`;
      const row = (await client.query('insert into public.file_requests (reference_number, user_id, request_type, copies, purpose, description) values ($1,$2,$3,$4,$5,$6) returning *', [reference, req.user.id, requestType, copies, purpose, requestType === 'other' ? description : null])).rows[0];
      await fileEvent(client, row.id, req.user.id, 'created', { to: 'pending' });
      await audit(client, { actorUserId: req.user.id, action: 'file_request_created', targetType: 'file_request', targetId: row.id, metadata: { reference, requestType, copies } });
      return row;
    });
    res.status(201).json({ message: `Request ${created.reference_number} submitted.`, request: userFileRequestView(created, []) });
  } catch (error) {
    // The unique index is the final guard against two requests submitted at the same moment.
    if (error.code === '23505' && error.constraint === 'file_requests_one_open_per_type') return res.status(409).json({ error: `You already have an open ${FILE_REQUEST_TYPES[requestType]} request.` });
    next(error);
  }
});

app.get('/api/file-requests/me', requireDb, requireAuth, async (req, res, next) => {
  const includeArchived = req.query.includeArchived === '1';
  try {
    const requests = await pool.query(`select fr.*, (select c.title from public.office_closure_days c where c.status = 'published' and c.full_day and fr.status = 'ready_for_pickup' and fr.pickup_date between c.start_date and c.end_date limit 1) as pickup_closure
      from public.file_requests fr where fr.user_id = $1 ${includeArchived ? '' : 'and fr.archived_at is null'} order by fr.created_at desc`, [req.user.id]);
    // A closure published over a Pickup Date does not move it; the user is told the next office day instead (Section 10.6).
    if (requests.rows.some((row) => row.pickup_closure)) {
      const settings = await getSettings();
      for (const row of requests.rows.filter((item) => item.pickup_closure)) {
        const from = isoDate(row.pickup_date);
        row.next_office_day = nextOfficeDay(from, settings, await closedDates(pool, from, 90));
      }
    }
    const events = await pool.query('select e.* from public.file_request_events e join public.file_requests r on r.id = e.request_id where r.user_id = $1 order by e.created_at asc, e.id asc', [req.user.id]);
    const archivedCount = includeArchived ? null : (await pool.query('select count(*)::int as n from public.file_requests where user_id = $1 and archived_at is not null', [req.user.id])).rows[0].n;
    res.json({ requests: requests.rows.map((row) => userFileRequestView(row, events.rows.filter((event) => event.request_id === row.id))), archivedCount });
  } catch (error) { next(error); }
});

app.post('/api/file-requests/:id/cancel', requireDb, requireAuth, async (req, res, next) => {
  try {
    await withTransaction(async (client) => {
      const found = await client.query('select * from public.file_requests where id = $1 and user_id = $2 for update', [req.params.id, req.user.id]);
      if (!found.rowCount) throw new HttpError(404, 'Request not found.');
      if (found.rows[0].status !== 'pending') throw new HttpError(409, 'Only a Pending request can be cancelled. A Staff member is already working on this one.');
      await client.query("update public.file_requests set status = 'cancelled', closed_at = now(), updated_at = now() where id = $1", [req.params.id]);
      await fileEvent(client, req.params.id, req.user.id, 'cancelled', { from: 'pending', to: 'cancelled' });
      await audit(client, { actorUserId: req.user.id, action: 'file_request_cancelled', targetType: 'file_request', targetId: req.params.id });
    });
    res.json({ message: 'Request cancelled.' });
  } catch (error) { next(error); }
});

/* ---- staff side */

const STAFF_FILE_VIEWS = {
  pending: { where: "fr.status = 'pending'" },
  ongoing: { where: "fr.status = 'ongoing'" },
  ready_for_pickup: { where: "fr.status = 'ready_for_pickup'" },
  not_collected: { where: "fr.status = 'not_collected'" },
  mine: { where: "fr.status = 'ongoing' and fr.claimed_by = $1" },
  handled: { where: 'fr.handled_by = $1' },
  closed: { where: "fr.status in ('released', 'discarded', 'cancelled')" }
};

const STAFF_NAME_SQL = (alias) => `coalesce(nullif(trim(coalesce(${alias}p.first_name,'') || ' ' || coalesce(${alias}p.last_name,'')), ''), ${alias}u.email)`;

async function loadFileRequestForStaff(client, id, staffUserId, { lock = false } = {}) {
  const found = await client.query(`select * from public.file_requests where id = $1${lock ? ' for update' : ''}`, [id]);
  if (!found.rowCount) throw new HttpError(404, 'File request not found.');
  if (found.rows[0].user_id === staffUserId) throw new HttpError(403, 'You cannot handle your own file request.');
  return found.rows[0];
}

/** Full details open to the Staff member who claimed it, to Super Admins, and to anyone once it has left Ongoing. */
function canSeeFileDetails(row, user) {
  if (user.role === 'super_admin') return true;
  if (row.status === 'pending') return false;
  if (row.status === 'ongoing') return row.claimed_by === user.id;
  return true;
}

app.get('/api/staff/file-requests', requireDb, requireAuth, requirePermission('file_requests'), async (req, res, next) => {
  const view = STAFF_FILE_VIEWS[req.query.view] ? req.query.view : 'pending';
  const includeArchived = req.query.includeArchived === '1' || view === 'closed';
  try {
    // Summary only: reference, type, date, status, and who claimed it (Final Draft, Section 10.5).
    const result = await pool.query(`
      select fr.id, fr.reference_number, fr.request_type, fr.copies, fr.status, fr.created_at, fr.updated_at, fr.pickup_date, fr.claimed_by, fr.archived_at,
             case when fr.claimed_by is null then null else ${STAFF_NAME_SQL('c')} end as claimed_by_name,
             (select oc.title from public.office_closure_days oc where oc.status = 'published' and oc.full_day and fr.status = 'ready_for_pickup' and fr.pickup_date between oc.start_date and oc.end_date limit 1) as pickup_closure
      from public.file_requests fr
      left join public.users cu on cu.id = fr.claimed_by
      left join public.user_profiles cp on cp.user_id = fr.claimed_by
      where ${STAFF_FILE_VIEWS[view].where} and fr.user_id <> $1 ${includeArchived ? '' : 'and fr.archived_at is null'}
      order by fr.created_at asc
      limit 200`, [req.user.id]);
    const counts = await pool.query("select status, count(*)::int as n from public.file_requests where user_id <> $1 and archived_at is null and status in ('pending','ongoing','ready_for_pickup','not_collected') group by status", [req.user.id]);
    const flagged = (await pool.query(`select count(*)::int as n from public.file_requests fr where fr.user_id <> $1 and fr.status = 'ready_for_pickup'
      and exists (select 1 from public.office_closure_days oc where oc.status = 'published' and oc.full_day and fr.pickup_date between oc.start_date and oc.end_date)`, [req.user.id])).rows[0].n;
    res.json({
      view,
      flagged,
      counts: Object.fromEntries(counts.rows.map((row) => [row.status, row.n])),
      requests: result.rows.map((row) => ({ id: row.id, referenceNumber: row.reference_number, requestType: row.request_type, requestTypeLabel: FILE_REQUEST_TYPES[row.request_type], copies: row.copies, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at, pickupDate: isoDate(row.pickup_date), claimedByName: row.claimed_by_name, claimedByMe: row.claimed_by === req.user.id, archived: Boolean(row.archived_at), pickupClosure: row.pickup_closure || null }))
    });
  } catch (error) { next(error); }
});

app.get('/api/staff/file-requests/:id', requireDb, requireAuth, requirePermission('file_requests'), async (req, res, next) => {
  try {
    const detail = await withTransaction(async (client) => {
      const row = await loadFileRequestForStaff(client, req.params.id, req.user.id);
      const claimer = row.claimed_by ? (await client.query(`select ${STAFF_NAME_SQL('c')} as name from public.users cu left join public.user_profiles cp on cp.user_id = cu.id where cu.id = $1`, [row.claimed_by])).rows[0]?.name : null;
      const closure = row.status === 'ready_for_pickup' ? await closureOn(client, isoDate(row.pickup_date)) : null;
      const summary = { pickupClosure: closure?.title || null, id: row.id, referenceNumber: row.reference_number, requestType: row.request_type, requestTypeLabel: FILE_REQUEST_TYPES[row.request_type], status: row.status, createdAt: row.created_at, claimedByName: claimer, claimedByMe: row.claimed_by === req.user.id, pickupDate: isoDate(row.pickup_date), archived: Boolean(row.archived_at) };
      if (!canSeeFileDetails(row, req.user)) return { summary, details: null };
      const requester = (await client.query('select u.email, r.first_name, r.middle_name, r.last_name, r.name_suffix, r.student_alumni_id, r.college_department_program, r.graduation_year, r.academic_status from public.users u left join public.user_records r on r.user_id = u.id where u.id = $1', [row.user_id])).rows[0];
      const events = await client.query(`select e.action, e.from_status, e.to_status, e.pickup_date, e.reason, e.created_at, case when e.actor_user_id is null then 'System' else ${STAFF_NAME_SQL('c')} end as actor
        from public.file_request_events e left join public.users cu on cu.id = e.actor_user_id left join public.user_profiles cp on cp.user_id = cu.id
        where e.request_id = $1 order by e.created_at asc, e.id asc`, [row.id]);
      await audit(client, { actorUserId: req.user.id, action: 'file_request_viewed', targetType: 'file_request', targetId: row.id, metadata: { subjectUserId: row.user_id } });
      return {
        summary,
        details: {
          copies: row.copies, purpose: row.purpose, description: row.description, staffReason: row.staff_reason, readyAt: row.ready_at, closedAt: row.closed_at,
          requester: { email: requester.email, name: [requester.first_name, requester.middle_name, requester.last_name, requester.name_suffix].filter(Boolean).join(' '), studentAlumniId: requester.student_alumni_id, collegeDepartmentProgram: requester.college_department_program, graduationYear: requester.graduation_year, academicStatus: requester.academic_status },
          timeline: events.rows.map((event) => ({ action: event.action, fromStatus: event.from_status, toStatus: event.to_status, pickupDate: isoDate(event.pickup_date), reason: event.reason, actor: event.actor, createdAt: event.created_at }))
        }
      };
    });
    res.json(detail);
  } catch (error) { next(error); }
});

/** Runs one Staff action on a locked file request inside a transaction. */
function fileAction(handler) {
  return async (req, res, next) => {
    try {
      const message = await withTransaction(async (client) => {
        const row = await loadFileRequestForStaff(client, req.params.id, req.user.id, { lock: true });
        return handler(client, row, req);
      });
      res.json({ message });
    } catch (error) { next(error); }
  };
}

function requireClaimer(row, user) {
  if (row.status !== 'ongoing') throw new HttpError(409, 'This request is not Ongoing.');
  if (row.claimed_by !== user.id) throw new HttpError(403, 'Only the Staff member who claimed this request can do that.');
}

const staffFile = [requireDb, requireAuth, requirePermission('file_requests')];

app.post('/api/staff/file-requests/:id/claim', ...staffFile, fileAction(async (client, row, req) => {
  if (row.status !== 'pending') throw new HttpError(409, row.status === 'ongoing' ? 'Another Staff member already claimed this request.' : 'Only a Pending request can be claimed.');
  await client.query("update public.file_requests set status = 'ongoing', claimed_by = $2, claimed_at = now(), updated_at = now() where id = $1", [row.id, req.user.id]);
  await fileEvent(client, row.id, req.user.id, 'claimed', { from: 'pending', to: 'ongoing' });
  await audit(client, { actorUserId: req.user.id, action: 'file_request_claimed', targetType: 'file_request', targetId: row.id });
  return 'Request claimed. It is now Ongoing.';
}));

app.post('/api/staff/file-requests/:id/unclaim', ...staffFile, fileAction(async (client, row, req) => {
  if (row.status !== 'ongoing') throw new HttpError(409, 'Only an Ongoing request can be unclaimed.');
  if (row.claimed_by !== req.user.id && req.user.role !== 'super_admin') throw new HttpError(403, 'Only the Staff member who claimed it, or a Super Admin, can unclaim it.');
  await client.query("update public.file_requests set status = 'pending', claimed_by = null, claimed_at = null, updated_at = now() where id = $1", [row.id]);
  await fileEvent(client, row.id, req.user.id, 'unclaimed', { from: 'ongoing', to: 'pending' });
  await audit(client, { actorUserId: req.user.id, action: 'file_request_unclaimed', targetType: 'file_request', targetId: row.id, metadata: { previousClaimer: row.claimed_by } });
  return 'Request unclaimed. It is back in Pending.';
}));

app.get('/api/staff/file-requests-assignees', requireDb, requireAuth, requireRole('super_admin'), async (_req, res, next) => {
  try {
    const result = await pool.query(`select u.id, u.role, ${STAFF_NAME_SQL('')} as name from public.users u left join public.user_profiles p on p.user_id = u.id
      left join public.staff_assignments sa on sa.user_id = u.id and sa.ended_at is null
      where u.account_status = 'active' and (u.role = 'super_admin' or (u.role = 'staff' and sa.file_requests)) order by name`);
    res.json({ assignees: result.rows });
  } catch (error) { next(error); }
});

app.post('/api/staff/file-requests/:id/reassign', requireDb, requireAuth, requireRole('super_admin'), fileAction(async (client, row, req) => {
  if (row.status !== 'ongoing') throw new HttpError(409, 'Only an Ongoing (claimed) request can be reassigned.');
  const targetId = req.body?.staffUserId;
  if (targetId === row.user_id) throw new HttpError(400, 'A request cannot be assigned to the person who made it.');
  if (targetId === row.claimed_by) throw new HttpError(400, 'That Staff member already has this request.');
  const target = await client.query(`select u.id from public.users u left join public.staff_assignments sa on sa.user_id = u.id and sa.ended_at is null
    where u.id = $1 and u.account_status = 'active' and (u.role = 'super_admin' or (u.role = 'staff' and sa.file_requests))`, [targetId]);
  if (!target.rowCount) throw new HttpError(400, 'Choose an active Staff member with the File Requests permission.');
  await client.query('update public.file_requests set claimed_by = $2, claimed_at = now(), updated_at = now() where id = $1', [row.id, targetId]);
  await fileEvent(client, row.id, req.user.id, 'reassigned', { from: 'ongoing', to: 'ongoing' });
  await audit(client, { actorUserId: req.user.id, action: 'file_request_reassigned', targetType: 'file_request', targetId: row.id, metadata: { from: row.claimed_by, to: targetId } });
  return 'Request reassigned.';
}));

app.post('/api/staff/file-requests/:id/ready', ...staffFile, fileAction(async (client, row, req) => {
  requireClaimer(row, req.user);
  const pickupDate = String(req.body?.pickupDate || '');
  const dateError = await pickupDateError(client, pickupDate, await getSettings(client));
  if (dateError) throw new HttpError(400, dateError);
  await client.query("update public.file_requests set status = 'ready_for_pickup', pickup_date = $2, ready_at = now(), handled_by = $3, updated_at = now() where id = $1", [row.id, pickupDate, req.user.id]);
  await fileEvent(client, row.id, req.user.id, 'ready_for_pickup', { from: 'ongoing', to: 'ready_for_pickup', pickupDate });
  await audit(client, { actorUserId: req.user.id, action: 'file_request_ready', targetType: 'file_request', targetId: row.id, metadata: { pickupDate } });
  return `Marked Ready for Pickup from ${pickupDate}.`;
}));

app.post('/api/staff/file-requests/:id/pickup-date', ...staffFile, fileAction(async (client, row, req) => {
  if (row.status !== 'ready_for_pickup') throw new HttpError(409, 'The Pickup Date can only be changed while the request is Ready for Pickup.');
  const pickupDate = String(req.body?.pickupDate || '');
  const dateError = await pickupDateError(client, pickupDate, await getSettings(client));
  if (dateError) throw new HttpError(400, dateError);
  const previous = isoDate(row.pickup_date);
  if (pickupDate === previous) throw new HttpError(400, 'That is already the Pickup Date.');
  const reason = cleanText(req.body?.reason, 500);
  await client.query('update public.file_requests set pickup_date = $2, updated_at = now() where id = $1', [row.id, pickupDate]);
  await fileEvent(client, row.id, req.user.id, 'pickup_date_changed', { from: 'ready_for_pickup', to: 'ready_for_pickup', pickupDate, reason });
  await audit(client, { actorUserId: req.user.id, action: 'file_request_pickup_date_changed', targetType: 'file_request', targetId: row.id, metadata: { from: previous, to: pickupDate } });
  return `Pickup Date changed to ${pickupDate}.`;
}));

app.post('/api/staff/file-requests/:id/release', ...staffFile, fileAction(async (client, row, req) => {
  // Any Staff member with file_requests may release, since the user may arrive while the claimer is away.
  if (!['ready_for_pickup', 'not_collected'].includes(row.status)) throw new HttpError(409, 'Only a request that is Ready for Pickup or Not Collected can be released.');
  // Released restarts the archive delay, so a late release stays visible for a few days.
  await client.query("update public.file_requests set status = 'released', closed_at = now(), archived_at = null, updated_at = now() where id = $1", [row.id]);
  await fileEvent(client, row.id, req.user.id, 'released', { from: row.status, to: 'released' });
  await audit(client, { actorUserId: req.user.id, action: 'file_request_released', targetType: 'file_request', targetId: row.id, metadata: { from: row.status } });
  return 'Marked Released. The request is complete.';
}));

app.post('/api/staff/file-requests/:id/discard', ...staffFile, fileAction(async (client, row, req) => {
  const reason = cleanText(req.body?.reason, 1000);
  if (!reason) throw new HttpError(400, 'A reason is required to discard a request. The user will see it.');
  if (row.status === 'ongoing') {
    if (row.claimed_by !== req.user.id && req.user.role !== 'super_admin') throw new HttpError(403, 'Only the Staff member who claimed this request can discard it.');
  } else if (row.status !== 'pending') {
    throw new HttpError(409, 'Only a Pending or Ongoing request can be discarded.');
  }
  await client.query("update public.file_requests set status = 'discarded', staff_reason = $2, handled_by = $3, closed_at = now(), updated_at = now() where id = $1", [row.id, reason, req.user.id]);
  await fileEvent(client, row.id, req.user.id, 'discarded', { from: row.status, to: 'discarded', reason });
  await audit(client, { actorUserId: req.user.id, action: 'file_request_discarded', targetType: 'file_request', targetId: row.id, metadata: { from: row.status, reason } });
  return 'Request discarded. The user can see your reason.';
}));

/** Returns a Staff member's Ongoing requests to Pending (role removed, or File Requests permission taken away). */
async function releaseClaims(client, staffUserId, actorUserId, reason) {
  const claimed = await client.query("update public.file_requests set status = 'pending', claimed_by = null, claimed_at = null, updated_at = now() where claimed_by = $1 and status = 'ongoing' returning id", [staffUserId]);
  for (const row of claimed.rows) {
    await fileEvent(client, row.id, actorUserId, 'unclaimed', { from: 'ongoing', to: 'pending', reason });
    await audit(client, { actorUserId, action: 'file_request_unclaimed', targetType: 'file_request', targetId: row.id, metadata: { previousClaimer: staffUserId, reason } });
  }
  return claimed.rowCount;
}

/* ---- daily job: pickup window and archiving (Final Draft, Sections 10.3 and 10.4) */

async function runFileRequestMaintenance({ pickupWindowDays, archiveAfterDays, actorUserId = null } = {}) {
  return withTransaction(async (client) => {
    await client.query("select pg_advisory_xact_lock(hashtext('scholars-records-file-maintenance'))");
    const settings = await getSettings(client);
    const windowDays = Number.isInteger(pickupWindowDays) ? pickupWindowDays : Number(settings.pickup_window_days);
    const archiveDays = Number.isInteger(archiveAfterDays) ? archiveAfterDays : Number(settings.archive_after_days);
    const today = officeToday(settings);
    // Still Ready for Pickup more than the window after the Pickup Date → Not Collected.
    const expired = await client.query(`update public.file_requests set status = 'not_collected', closed_at = now(), updated_at = now()
      where status = 'ready_for_pickup' and pickup_date + $1::int < $2::date returning id`, [windowDays, today]);
    for (const row of expired.rows) {
      await fileEvent(client, row.id, null, 'not_collected', { from: 'ready_for_pickup', to: 'not_collected', reason: `Not collected within ${windowDays} days of the Pickup Date.` });
      await audit(client, { actorUserId, action: 'file_request_not_collected', targetType: 'file_request', targetId: row.id, metadata: { windowDays, source: actorUserId ? 'manual_run' : 'daily_job' } });
    }
    const archived = await client.query(`update public.file_requests set archived_at = now()
      where archived_at is null and status = any($1) and closed_at <= now() - make_interval(days => $2::int) returning id`, [FILE_CLOSING_STATUSES, archiveDays]);
    if (expired.rowCount || archived.rowCount || actorUserId) {
      await audit(client, { actorUserId, action: 'file_request_maintenance_run', metadata: { notCollected: expired.rowCount, archived: archived.rowCount, windowDays, archiveDays, source: actorUserId ? 'manual_run' : 'daily_job' } });
    }
    return { notCollected: expired.rowCount, archived: archived.rowCount, windowDays, archiveDays };
  });
}

app.post('/api/admin/jobs/file-requests', requireDb, requireAuth, requireRole('super_admin'), async (req, res, next) => {
  // Shortened windows are for testing only and are refused in production.
  const override = (value) => (value === undefined || value === null || value === '' ? undefined : Number(value));
  const pickupWindowDays = override(req.body?.pickupWindowDays);
  const archiveAfterDays = override(req.body?.archiveAfterDays);
  if ((pickupWindowDays !== undefined || archiveAfterDays !== undefined) && nodeEnv === 'production') return res.status(403).json({ error: 'Test windows cannot be used in production.' });
  if ([pickupWindowDays, archiveAfterDays].some((value) => value !== undefined && (!Number.isInteger(value) || value < 0 || value > 365))) return res.status(400).json({ error: 'Windows must be whole days between 0 and 365.' });
  try {
    const result = await runFileRequestMaintenance({ pickupWindowDays, archiveAfterDays, actorUserId: req.user.id });
    res.json({ message: `Job ran: ${result.notCollected} marked Not Collected, ${result.archived} archived.`, ...result });
  } catch (error) { next(error); }
});

function scheduleFileRequestMaintenance() {
  if (!pool) return;
  const run = () => runFileRequestMaintenance()
    .then((result) => { if (result.notCollected || result.archived) console.log(`[daily-job] ${result.notCollected} not collected, ${result.archived} archived`); })
    .catch((error) => console.error('[daily-job] failed:', error.message));
  // Once shortly after startup, then every hour. The job is idempotent, so running it more than daily is safe
  // and keeps it on time even when the prototype server is not running around the clock.
  setTimeout(run, 10_000);
  setInterval(run, 60 * 60 * 1000);
}

/* ------------------------------------------------------------------ announcements (Final Draft, Section 11 G) */

function announcementView(row, { forStaff = false } = {}) {
  const view = { id: row.id, title: row.title, body: row.body, pinned: row.pinned, publishedAt: row.published_at, updatedAt: row.updated_at, edited: Boolean(row.published_at && row.updated_at > row.published_at) };
  // Users see the office as the author; Staff names stay internal (Final Draft, Section 8.2).
  if (!forStaff) return { ...view, author: 'Registrar / Alumni Office' };
  return { ...view, status: row.status, createdAt: row.created_at, archivedAt: row.archived_at, author: row.author_name || 'Former staff', editor: row.editor_name || null };
}

const ANNOUNCEMENT_SELECT = `
  select a.*, ${STAFF_NAME_SQL('c')} as author_name, ${STAFF_NAME_SQL('e')} as editor_name
  from public.announcements a
  left join public.users cu on cu.id = a.created_by left join public.user_profiles cp on cp.user_id = a.created_by
  left join public.users eu on eu.id = a.updated_by left join public.user_profiles ep on ep.user_id = a.updated_by`;

// Any active, signed-in account can read published announcements, whatever its record status.
app.get('/api/announcements', requireDb, requireAuth, async (_req, res, next) => {
  try {
    const result = await pool.query("select * from public.announcements where status = 'published' order by pinned desc, published_at desc limit 50");
    res.json({ announcements: result.rows.map((row) => announcementView(row)) });
  } catch (error) { next(error); }
});

const staffAnnouncements = [requireDb, requireAuth, requirePermission('announcements')];

app.get('/api/staff/announcements', ...staffAnnouncements, async (req, res, next) => {
  const view = ['draft', 'published', 'archived'].includes(req.query.view) ? req.query.view : 'published';
  try {
    const result = await pool.query(`${ANNOUNCEMENT_SELECT} where a.status = $1 order by a.pinned desc, coalesce(a.published_at, a.updated_at) desc limit 200`, [view]);
    res.json({ view, announcements: result.rows.map((row) => announcementView(row, { forStaff: true })) });
  } catch (error) { next(error); }
});

function announcementInput(body = {}) {
  const title = cleanText(body.title, 150);
  const text = String(body.body ?? '').trim();
  if (!title) throw new HttpError(400, 'A title is required.');
  if (!text) throw new HttpError(400, 'The announcement text is required.');
  if (text.length > 5000) throw new HttpError(400, 'The announcement is too long (5,000 characters at most).');
  return { title, body: text };
}

app.post('/api/staff/announcements', ...staffAnnouncements, async (req, res, next) => {
  try {
    const input = announcementInput(req.body);
    const publish = req.body?.publish === true;
    const row = await withTransaction(async (client) => {
      const created = (await client.query(`insert into public.announcements (title, body, status, pinned, created_by, updated_by, published_at) values ($1,$2,$3,$4,$5,$5,$6) returning *`,
        [input.title, input.body, publish ? 'published' : 'draft', req.body?.pinned === true, req.user.id, publish ? new Date() : null])).rows[0];
      await audit(client, { actorUserId: req.user.id, action: publish ? 'announcement_published' : 'announcement_drafted', targetType: 'announcement', targetId: created.id, metadata: { title: input.title } });
      return created;
    });
    res.status(201).json({ message: publish ? 'Announcement published.' : 'Draft saved.', announcement: announcementView(row, { forStaff: true }) });
  } catch (error) { next(error); }
});

app.put('/api/staff/announcements/:id', ...staffAnnouncements, async (req, res, next) => {
  try {
    const input = announcementInput(req.body);
    await withTransaction(async (client) => {
      const found = await client.query('select status from public.announcements where id = $1 for update', [req.params.id]);
      if (!found.rowCount) throw new HttpError(404, 'Announcement not found.');
      if (found.rows[0].status === 'archived') throw new HttpError(409, 'Archived announcements cannot be edited.');
      await client.query('update public.announcements set title = $2, body = $3, updated_by = $4, updated_at = now() where id = $1', [req.params.id, input.title, input.body, req.user.id]);
      await audit(client, { actorUserId: req.user.id, action: 'announcement_edited', targetType: 'announcement', targetId: req.params.id, metadata: { status: found.rows[0].status } });
    });
    res.json({ message: 'Announcement saved.' });
  } catch (error) { next(error); }
});

// publish / unpublish (back to draft) / archive / pin / unpin
const ANNOUNCEMENT_ACTIONS = {
  publish: { from: ['draft'], sql: "status = 'published', published_at = now()", done: 'published', message: 'Announcement published.' },
  unpublish: { from: ['published'], sql: "status = 'draft', pinned = false", done: 'unpublished', message: 'Announcement unpublished. It is a draft again.' },
  archive: { from: ['draft', 'published'], sql: "status = 'archived', pinned = false, archived_at = now()", done: 'archived', message: 'Announcement archived.' },
  pin: { from: ['published'], sql: 'pinned = true', done: 'pinned', message: 'Announcement pinned to the top.' },
  unpin: { from: ['published'], sql: 'pinned = false', done: 'unpinned', message: 'Announcement unpinned.' }
};

app.post('/api/staff/announcements/:id/:action', ...staffAnnouncements, async (req, res, next) => {
  const action = ANNOUNCEMENT_ACTIONS[req.params.action];
  if (!action) return res.status(404).json({ error: 'Not found' });
  try {
    await withTransaction(async (client) => {
      const found = await client.query('select status from public.announcements where id = $1 for update', [req.params.id]);
      if (!found.rowCount) throw new HttpError(404, 'Announcement not found.');
      if (!action.from.includes(found.rows[0].status)) throw new HttpError(409, `This announcement cannot be ${action.done} while it is ${found.rows[0].status}.`);
      // Pin and unpin are display order only; they do not count as an edit.
      const touch = ['pin', 'unpin'].includes(req.params.action) ? '' : ', updated_by = $2, updated_at = now()';
      await client.query(`update public.announcements set ${action.sql}${touch} where id = $1`, touch ? [req.params.id, req.user.id] : [req.params.id]);
      await audit(client, { actorUserId: req.user.id, action: `announcement_${action.done}`, targetType: 'announcement', targetId: req.params.id });
    });
    res.json({ message: action.message });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ office closure days (Final Draft, Sections 11 H and 10.6) */

function closureView(row, { forStaff = false } = {}) {
  const view = {
    id: row.id, title: row.title, details: row.details, startDate: isoDate(row.start_date), endDate: isoDate(row.end_date),
    fullDay: row.full_day, openTime: row.open_time ? String(row.open_time).slice(0, 5) : null, closeTime: row.close_time ? String(row.close_time).slice(0, 5) : null
  };
  if (!forStaff) return view;
  return { ...view, status: row.status, cancelReason: row.cancel_reason, publishedAt: row.published_at, cancelledAt: row.cancelled_at, updatedAt: row.updated_at, author: row.author_name || 'Former staff', editor: row.editor_name || null, affectedPickups: row.affected_pickups ?? null };
}

/** Published full-day closure covering this date, if any. Only full-day closures block a Pickup Date. */
async function closureOn(client, dateString) {
  const found = await client.query("select title from public.office_closure_days where status = 'published' and full_day and $1::date between start_date and end_date limit 1", [dateString]);
  return found.rows[0] || null;
}

/** Every date from `from` (inclusive) for `days` days that falls in a published full-day closure. */
async function closedDates(client, from, days) {
  const result = await client.query(`select to_char(d, 'YYYY-MM-DD') as day from generate_series($1::date, $1::date + $2::int, interval '1 day') d
    where exists (select 1 from public.office_closure_days c where c.status = 'published' and c.full_day and d::date between c.start_date and c.end_date)`, [from, days]);
  return result.rows.map((row) => row.day);
}

/** First office day after `dateString` that is not a weekend or a published full-day closure. */
function nextOfficeDay(dateString, settings, closed) {
  const closedSet = new Set(closed);
  const date = new Date(`${dateString}T00:00:00Z`);
  for (let i = 0; i < 90; i += 1) {
    date.setUTCDate(date.getUTCDate() + 1);
    const candidate = date.toISOString().slice(0, 10);
    if (settings.office_hours.days.includes(date.getUTCDay()) && !closedSet.has(candidate)) return candidate;
  }
  return null;
}

const CLOSURE_SELECT = `
  select c.*, ${STAFF_NAME_SQL('a')} as author_name, ${STAFF_NAME_SQL('e')} as editor_name,
         (select count(*)::int from public.file_requests fr where fr.status = 'ready_for_pickup' and c.full_day and fr.pickup_date between c.start_date and c.end_date) as affected_pickups
  from public.office_closure_days c
  left join public.users au on au.id = c.created_by left join public.user_profiles ap on ap.user_id = c.created_by
  left join public.users eu on eu.id = c.updated_by left join public.user_profiles ep on ep.user_id = c.updated_by`;

// Users: current and upcoming published closures, plus office hours.
app.get('/api/closure-days', requireDb, requireAuth, async (_req, res, next) => {
  try {
    const settings = await getSettings();
    const today = officeToday(settings);
    const result = await pool.query("select * from public.office_closure_days where status = 'published' and end_date >= $1 order by start_date limit 100", [today]);
    res.json({ today, officeHours: settings.office_hours, closures: result.rows.map((row) => closureView(row)) });
  } catch (error) { next(error); }
});

const staffClosures = [requireDb, requireAuth, requirePermission('closure_days')];

app.get('/api/staff/closure-days', ...staffClosures, async (req, res, next) => {
  const view = ['upcoming', 'past', 'draft', 'cancelled'].includes(req.query.view) ? req.query.view : 'upcoming';
  try {
    const today = officeToday(await getSettings());
    const where = {
      upcoming: "c.status = 'published' and c.end_date >= $1",
      past: "c.status = 'published' and c.end_date < $1",
      draft: "c.status = 'draft' and $1::date is not null",
      cancelled: "c.status = 'cancelled' and $1::date is not null"
    }[view];
    const result = await pool.query(`${CLOSURE_SELECT} where ${where} order by c.start_date ${view === 'past' ? 'desc' : 'asc'} limit 200`, [today]);
    res.json({ view, today, closures: result.rows.map((row) => closureView(row, { forStaff: true })) });
  } catch (error) { next(error); }
});

function closureInput(body = {}, settings) {
  const title = cleanText(body.title, 150);
  const details = cleanText(body.details, 1000);
  const startDate = String(body.startDate || '');
  const endDate = String(body.endDate || body.startDate || '');
  const fullDay = body.fullDay !== false;
  const openTime = fullDay ? null : String(body.openTime || '');
  const closeTime = fullDay ? null : String(body.closeTime || '');
  const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  if (!title) throw new HttpError(400, 'Enter a title or reason, such as a holiday or office maintenance.');
  if (!isDate(startDate) || !isDate(endDate)) throw new HttpError(400, 'Choose valid dates.');
  if (endDate < startDate) throw new HttpError(400, 'The end date cannot be before the start date.');
  if (Date.parse(endDate) - Date.parse(startDate) > 60 * 24 * 60 * 60 * 1000) throw new HttpError(400, 'A closure can cover at most 60 days. Split longer periods.');
  if (!fullDay) {
    const isTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    if (!isTime(openTime) || !isTime(closeTime)) throw new HttpError(400, 'Enter the opening and closing times, or mark it as a full-day closure.');
    if (closeTime <= openTime) throw new HttpError(400, 'The closing time must be after the opening time.');
  }
  return { title, details, startDate, endDate, fullDay, openTime, closeTime, today: officeToday(settings) };
}

async function auditClosure(client, actorUserId, action, row, extra = {}) {
  const affected = row.status === 'published' && row.full_day
    ? (await client.query("select count(*)::int as n from public.file_requests where status = 'ready_for_pickup' and pickup_date between $1 and $2", [row.start_date, row.end_date])).rows[0].n
    : 0;
  await audit(client, { actorUserId, action, targetType: 'closure_day', targetId: row.id, metadata: { title: row.title, startDate: isoDate(row.start_date), endDate: isoDate(row.end_date), fullDay: row.full_day, affectedPickups: affected, ...extra } });
  return affected;
}

app.post('/api/staff/closure-days', ...staffClosures, async (req, res, next) => {
  try {
    const input = closureInput(req.body, await getSettings());
    if (input.endDate < input.today) throw new HttpError(400, 'A new closure cannot be entirely in the past.');
    const publish = req.body?.publish === true;
    const { row, affected } = await withTransaction(async (client) => {
      const created = (await client.query(`insert into public.office_closure_days (title, details, start_date, end_date, full_day, open_time, close_time, status, created_by, updated_by, published_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10) returning *`, [input.title, input.details, input.startDate, input.endDate, input.fullDay, input.openTime, input.closeTime, publish ? 'published' : 'draft', req.user.id, publish ? new Date() : null])).rows[0];
      return { row: created, affected: await auditClosure(client, req.user.id, publish ? 'closure_day_published' : 'closure_day_drafted', created) };
    });
    res.status(201).json({ message: closureMessage(publish ? 'Closure published.' : 'Draft saved.', affected), closure: closureView(row, { forStaff: true }), affectedPickups: affected });
  } catch (error) { next(error); }
});

function closureMessage(base, affected) {
  return affected ? `${base} ${affected} file request${affected === 1 ? ' has its' : 's have their'} Pickup Date on this closure; ${affected === 1 ? 'it is' : 'they are'} flagged in File Requests.` : base;
}

/** Staff may change only current or future closures; a Super Admin may also correct past ones. */
async function loadEditableClosure(client, id, user, settings) {
  const found = await client.query('select * from public.office_closure_days where id = $1 for update', [id]);
  if (!found.rowCount) throw new HttpError(404, 'Closure day not found.');
  const row = found.rows[0];
  if (row.status === 'cancelled') throw new HttpError(409, 'This closure was cancelled.');
  if (isoDate(row.end_date) < officeToday(settings) && user.role !== 'super_admin') throw new HttpError(409, 'Past closures can only be corrected by a Super Admin.');
  return row;
}

app.put('/api/staff/closure-days/:id', ...staffClosures, async (req, res, next) => {
  try {
    const settings = await getSettings();
    const input = closureInput(req.body, settings);
    const { affected } = await withTransaction(async (client) => {
      const row = await loadEditableClosure(client, req.params.id, req.user, settings);
      if (input.endDate < input.today && req.user.role !== 'super_admin') throw new HttpError(400, 'A closure cannot be moved entirely into the past.');
      const updated = (await client.query(`update public.office_closure_days set title=$2, details=$3, start_date=$4, end_date=$5, full_day=$6, open_time=$7, close_time=$8, updated_by=$9, updated_at=now() where id=$1 returning *`,
        [row.id, input.title, input.details, input.startDate, input.endDate, input.fullDay, input.openTime, input.closeTime, req.user.id])).rows[0];
      return { affected: await auditClosure(client, req.user.id, 'closure_day_edited', updated, { previous: { startDate: isoDate(row.start_date), endDate: isoDate(row.end_date), fullDay: row.full_day } }) };
    });
    res.json({ message: closureMessage('Closure saved.', affected), affectedPickups: affected });
  } catch (error) { next(error); }
});

app.post('/api/staff/closure-days/:id/publish', ...staffClosures, async (req, res, next) => {
  try {
    const settings = await getSettings();
    const affected = await withTransaction(async (client) => {
      const row = await loadEditableClosure(client, req.params.id, req.user, settings);
      if (row.status !== 'draft') throw new HttpError(409, 'Only a draft can be published.');
      const updated = (await client.query("update public.office_closure_days set status='published', published_at=now(), updated_by=$2, updated_at=now() where id=$1 returning *", [row.id, req.user.id])).rows[0];
      return auditClosure(client, req.user.id, 'closure_day_published', updated);
    });
    res.json({ message: closureMessage('Closure published. Users can see it now.', affected), affectedPickups: affected });
  } catch (error) { next(error); }
});

app.post('/api/staff/closure-days/:id/cancel', ...staffClosures, async (req, res, next) => {
  const reason = cleanText(req.body?.reason, 500);
  try {
    const settings = await getSettings();
    await withTransaction(async (client) => {
      const row = await loadEditableClosure(client, req.params.id, req.user, settings);
      if (row.status === 'draft') {
        // A draft was never shown to anyone, so it is simply removed.
        await client.query('delete from public.office_closure_days where id = $1', [row.id]);
        await audit(client, { actorUserId: req.user.id, action: 'closure_day_draft_deleted', targetType: 'closure_day', targetId: row.id, metadata: { title: row.title } });
        return;
      }
      if (!reason) throw new HttpError(400, 'Give a reason for cancelling a published closure.');
      const updated = (await client.query("update public.office_closure_days set status='cancelled', cancel_reason=$2, cancelled_at=now(), updated_by=$3, updated_at=now() where id=$1 returning *", [row.id, reason, req.user.id])).rows[0];
      await audit(client, { actorUserId: req.user.id, action: 'closure_day_cancelled', targetType: 'closure_day', targetId: row.id, metadata: { title: updated.title, reason } });
    });
    res.json({ message: 'Closure removed.' });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ errors */

app.use((error, _req, res, _next) => {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, ...error.extra });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'The file is too large. The limit is 5 MB.' });
  // Invalid input that reached PostgreSQL (bad uuid, date, or number) is a client error, not a crash.
  if (['22P02', '22007', '22008', '22003'].includes(error.code)) return res.status(400).json({ error: 'Some of the submitted values are not valid.' });
  console.error(error);
  res.status(500).json({ error: 'Unexpected server error.' });
});
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

scheduleFileRequestMaintenance();

app.listen(port, '127.0.0.1', () => {
  console.log(`Scholars Records API listening on http://127.0.0.1:${port}`);
  console.log(`Email mode: ${emailMode}`);
  if (!pool) console.log('Database: not configured yet; add DATABASE_URL to .env after creating Supabase project.');
  if (!superAdminEmail) console.log('Warning: SUPER_ADMIN_EMAIL is empty, so no Super Admin can be bootstrapped.');
  console.log(storageConfigured ? `Document storage: Supabase bucket "${documentsBucket}"` : 'Document storage: not configured (add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to .env).');
});
