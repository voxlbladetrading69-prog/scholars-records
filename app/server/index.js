import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual, createHash, createHmac } from 'node:crypto';
import pg from 'pg';
import { createSmtpSender } from './email.js';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const dataDir = path.join(appRoot, 'data');
const outboxPath = path.join(dataDir, 'dev-outbox.json');
const port = Number(process.env.PORT || 4000);
const nodeEnv = process.env.NODE_ENV || 'development';
// EMAIL_MODE: 'simulated' (Dev Outbox, development only), 'smtp' (real email, e.g. Gmail with an app password),
// or 'off' (no email at all).
const emailMode = process.env.EMAIL_MODE || 'simulated';
const emailOff = emailMode === 'off';
if (!['simulated', 'smtp', 'off'].includes(emailMode)) throw new Error(`Unknown EMAIL_MODE "${emailMode}". Use simulated, smtp or off.`);
const smtpSend = emailMode === 'smtp' ? createSmtpSender(process.env) : null;
const onVercel = Boolean(process.env.VERCEL);
// On Vercel the site and the API share one address; Vercel provides the production host name.
const clientOrigin = process.env.CLIENT_ORIGIN
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://127.0.0.1:5173');
const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
const sessionDays = 7;
// Stored with each sign-up consent. Must match PRIVACY_NOTICE_VERSION in src/main.jsx (the /privacy page).
const PRIVACY_NOTICE_VERSION = '2026-12-05-draft';

const VERIFICATION_METHODS = ['supporting_document', 'registrar_record_match', 'in_person'];
const OPEN_REVIEW_STATUSES = ['pending', 'under_review'];
const RECORD_LOCKED_STATUSES = ['submitted', 'under_review'];
const DOCUMENT_EDITABLE_STATUSES = ['not_started', 'draft', 'needs_correction', 'rejected'];
const DOCUMENT_TYPES = { school_id: 'School ID', alumni_id: 'Alumni ID', diploma: 'Diploma', certificate_of_graduation: 'Certificate of graduation', other_proof: 'Other proof of alumni or student status', marriage_certificate: 'Marriage certificate', court_order: 'Court order', birth_certificate: 'Birth certificate', other_correction_proof: 'Other proof for a correction' };
const DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;
const DOCUMENT_CONTENT_TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const MAX_DOCUMENTS_PER_USER = 5;
const MAX_UNATTACHED_CORRECTION_DOCUMENTS = 3;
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
  // Serverless functions each hold their own pool, so keep it small and use Supabase's pooler URL there.
  // A local test database without TLS can opt out with ?sslmode=disable in DATABASE_URL.
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: /sslmode=disable/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false }, max: onVercel ? 2 : 10 })
  : null;

const app = express();
app.use(cors({ origin: clientOrigin, credentials: true }));

// Security baseline (Final Draft, Section 14). In production the app sits behind an HTTPS proxy.
if (nodeEnv === 'production') app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  if (nodeEnv === 'production') {
    if (!req.secure) return res.status(403).json({ error: 'HTTPS is required.' });
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

/**
 * CSRF protection. Every state-changing API request must carry a custom header, which another site cannot
 * add without passing a CORS preflight (only the app's own origin passes), and, when the browser sends an
 * Origin, it must be the app's own. Session cookies are also SameSite=Lax and HttpOnly.
 */
const CSRF_HEADER_VALUE = 'ScholarsRecords';
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if ((origin && origin !== clientOrigin) || req.headers['x-requested-with'] !== CSRF_HEADER_VALUE) {
    return res.status(403).json({ error: 'This request was blocked because it did not come from the Scholars Records app.', code: 'CSRF_BLOCKED' });
  }
  next();
});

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

const EMAIL_UNAVAILABLE = 'Email is not available yet, so this cannot be done online. Contact the Registrar / Alumni Office.';

async function sendEmail({ to, type, link, code }) {
  if (emailOff) return null;
  if (smtpSend) {
    try { return await smtpSend({ to, type, link, code }); }
    catch (error) {
      console.error(`[email] ${type} could not be sent: ${error.message}`);
      throw new HttpError(502, 'The email could not be sent right now. Try again in a few minutes.');
    }
  }
  const entry = { id: randomUUID(), to, type, link, code: code || '123456', createdAt: new Date().toISOString() };
  const outbox = await readOutbox();
  outbox.unshift(entry);
  await writeOutbox(outbox);
  console.log(`[simulated-email] ${type} -> ${to}: ${link}`);
  return entry;
}

/**
 * Appends an audit entry. audit_logs is append-only and must hold no personal data, so personal values
 * (emails, corrected values) go in `personal`, stored in audit_personal_details against `subjectUserId`.
 * Deletion erases that side table for the person, and the audit entry itself stays.
 */
async function audit(client, { actorUserId = null, action, targetType = null, targetId = null, metadata = {}, personal = null, subjectUserId = null }) {
  const inserted = await client.query(
    'insert into public.audit_logs (actor_user_id, action, target_type, target_id, metadata) values ($1, $2, $3, $4, $5) returning id',
    [actorUserId, action, targetType, targetId, JSON.stringify(metadata)]
  );
  if (personal && subjectUserId) {
    await client.query('insert into public.audit_personal_details (audit_log_id, subject_user_id, details) values ($1, $2, $3)', [inserted.rows[0].id, subjectUserId, JSON.stringify(personal)]);
  }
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
  const inserted = await client.query('insert into public.auth_sessions (user_id, token_hash, expires_at) values ($1, $2, $3) returning id', [userId, hashToken(raw), expiresAt]);
  return { raw, expiresAt, id: inserted.rows[0].id };
}

const USER_SELECT = `
  select u.id, u.email, u.role, u.account_status, u.email_verified_at,
         p.first_name, p.last_name,
         sa.position_title, sa.account_requests, sa.document_access, sa.record_lookup,
         sa.record_edit, sa.file_requests, sa.announcements, sa.closure_days, sa.audit_view,
         sa.confidentiality_acknowledged_at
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
    ${USER_SELECT.replace('select u.id,', 'select s.id as session_id, s.mfa_verified_at, coalesce(s.mfa_code_expires_at > now(), false) as mfa_code_active, u.id,')}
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
    // Staff acknowledge the confidentiality notice before any staff tool opens (Final Draft, Section 5.4).
    confidentialityAcknowledged: user.role !== 'staff' || Boolean(user.confidentiality_acknowledged_at),
    // Staff and the Super Admin enter an emailed code once per session before their tools open.
    // Only rows read with their session (currentUser, or a login that sets it to null) carry mfa_verified_at.
    mfaPending: isElevated(user) && user.mfa_verified_at === null,
    mfaCodeActive: Boolean(user.mfa_code_active),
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

const isElevated = (user) => user?.role === 'staff' || user?.role === 'super_admin';
const MFA_REQUIRED = { error: 'Enter the sign-in code we emailed you before using Staff tools.', code: 'MFA_REQUIRED' };

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Insufficient role.' });
    if (isElevated(req.user) && !req.user.mfa_verified_at) return res.status(403).json(MFA_REQUIRED);
    next();
  };
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (isElevated(req.user) && !req.user.mfa_verified_at) return res.status(403).json(MFA_REQUIRED);
    if (req.user.role === 'super_admin') return next();
    if (req.user.role !== 'staff' || !req.user[permission]) return res.status(403).json({ error: 'Permission required.' });
    if (!req.user.confidentiality_acknowledged_at) return res.status(403).json({ error: 'Acknowledge the confidentiality and data-handling notice first.', code: 'CONFIDENTIALITY_REQUIRED' });
    next();
  };
}

const MFA_CODE_MINUTES = 10;
const MFA_MAX_ATTEMPTS = 5;
const MFA_RESEND_SECONDS = 30;
const mfaCodeHash = (sessionId, code) => hashToken(`mfa:${sessionId}:${code}`);

/**
 * Emails a new 6-digit sign-in code for one session and replaces any earlier code.
 * Simulated email always uses 123456 (development rule); real email uses a random code.
 */
async function issueMfaCode(sessionId, email) {
  if (emailOff) throw new HttpError(503, 'Staff and Super Admin accounts need a sign-in code by email, and email is turned off. Turn email back on (EMAIL_MODE=smtp) to use Staff tools.', { code: 'EMAIL_UNAVAILABLE' });
  const code = smtpSend ? String(randomInt(0, 1000000)).padStart(6, '0') : '123456';
  await pool.query(
    `update public.auth_sessions set mfa_code_hash = $2, mfa_code_expires_at = now() + interval '${MFA_CODE_MINUTES} minutes', mfa_attempts = 0, mfa_sent_at = now() where id = $1`,
    [sessionId, mfaCodeHash(sessionId, code)]
  );
  await sendEmail({ to: email, type: 'mfa_code', code, link: clientOrigin });
}

/** After a login of a Staff or Super Admin account: send the code, and report a failure without undoing the login. */
async function startMfa(sessionId, user) {
  try { await issueMfaCode(sessionId, user.email); return null; }
  catch (error) { return error instanceof HttpError ? error.message : 'The sign-in code could not be sent. Try "Send a new code".'; }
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
  // Only once, ever (Final Draft, Section 19): an earlier bootstrap, even of an account since removed, blocks another.
  const before = await client.query("select 1 from public.audit_logs where action = 'super_admin_bootstrap' limit 1");
  if (before.rowCount) return false;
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
  return { id: row.id, documentType: row.document_type, documentTypeLabel: DOCUMENT_TYPES[row.document_type] || row.document_type, originalFilename: row.original_filename, contentType: row.content_type, byteSize: row.byte_size, uploadedAt: row.uploaded_at, requestId: row.request_id, purpose: row.purpose || 'verification' };
}

/* ------------------------------------------------------------------ system */

app.get('/api/health', async (_req, res) => res.json({ application: 'ok', phase: 6, email: { mode: emailMode, simulated: emailMode === 'simulated', enabled: !emailOff }, database: await databaseStatus(), storage: { configured: storageConfigured, bucket: documentsBucket }, nodeEnv, timestamp: new Date().toISOString() }));

app.get('/api/phase0/dev-outbox', async (_req, res) => {
  if (emailMode !== 'simulated') return res.status(404).json({ error: 'Dev Outbox is disabled.' });
  res.json({ mode: emailMode, entries: await readOutbox() });
});

app.get('/api/phase0/synthetic-status', async (_req, res) => {
  if (nodeEnv === 'production') return res.status(404).json({ error: 'Not found' });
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
      await client.query('insert into public.consent_records (user_id, notice_version) values ($1, $2)', [userId, PRIVACY_NOTICE_VERSION]);
      await audit(client, { action: 'account_registered', targetType: 'user', targetId: userId, personal: { email }, subjectUserId: userId });
      if (emailOff) {
        // Deferred: without email the address cannot be verified, so the account is active at once.
        await client.query("update public.users set account_status = 'active', email_verified_at = now(), updated_at = now() where id = $1", [userId]);
        await audit(client, { action: 'email_verified', targetType: 'user', targetId: userId, metadata: { method: 'email_off' } });
      } else {
        await client.query("insert into public.email_action_tokens (user_id, token_hash, action, expires_at) values ($1, $2, 'verify_email', now() + interval '24 hours')", [userId, hashToken(token)]);
      }
    });
    if (emailOff) return res.status(201).json({ message: 'Account created. You can log in now.' });
    // No session is created here: the account stays unverified until the email link is used.
    try {
      await sendEmail({ to: email, type: 'email_verification', link: `${clientOrigin}/verify-email?token=${token}` });
    } catch {
      return res.status(201).json({ message: 'Account created, but the verification email could not be sent. Log in and choose "Send a new verification link".' });
    }
    res.status(201).json({ message: smtpSend ? `Account created. We sent a verification link to ${email}. Open it, then log in.` : 'Account created. Open the verification link in the Dev Outbox, then log in.' });
  } catch (error) { next(error); }
});

app.post('/api/auth/resend-verification', requireDb, async (req, res, next) => {
  if (emailOff) return res.status(503).json({ error: EMAIL_UNAVAILABLE, code: 'EMAIL_UNAVAILABLE' });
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
    if (!isElevated(user)) return res.json({ message: 'Email verified.', user: publicUser(user) });
    user.mfa_verified_at = null;
    const mfaError = await startMfa(session.id, user);
    user.mfa_code_active = !mfaError;
    res.json({ message: 'Email verified.', user: publicUser(user), mfaError });
  } catch (error) { next(error); }
});

app.post('/api/auth/login', requireDb, async (req, res, next) => {
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || '');
  try {
    const found = await pool.query('select id, password_hash, account_status, suspension_reason from public.users where email = $1', [email]);
    if (!found.rowCount || !verifyPassword(password, found.rows[0].password_hash)) return res.status(401).json({ error: 'Email or password is incorrect.' });
    const { id: userId, account_status: accountStatus } = found.rows[0];
    if (accountStatus === 'unverified_email') return res.status(403).json({ error: 'Please verify your email first.', code: 'EMAIL_NOT_VERIFIED' });
    if (accountStatus === 'suspended') return res.status(403).json({ error: `This account is suspended${found.rows[0].suspension_reason ? `: ${found.rows[0].suspension_reason}` : ''}. Contact the Registrar / Alumni Office.`, code: 'ACCOUNT_SUSPENDED' });
    if (accountStatus !== 'active') return res.status(403).json({ error: 'This account is not active.' });
    const { user, session } = await withTransaction(async (client) => {
      // Covers the case where the bootstrap email belongs to an account that was verified earlier.
      await bootstrapSuperAdminIfEligible(client, userId);
      const created = await createSession(client, userId);
      await audit(client, { actorUserId: userId, action: 'login', targetType: 'user', targetId: userId });
      return { user: await loadUser(client, userId), session: created };
    });
    setSessionCookie(res, session.raw, sessionDays * 24 * 60 * 60);
    if (!isElevated(user)) return res.json({ user: publicUser(user) });
    user.mfa_verified_at = null;
    const mfaError = await startMfa(session.id, user);
    user.mfa_code_active = !mfaError;
    res.json({ user: publicUser(user), mfaError });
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

// Multi-factor sign-in for Staff and the Super Admin (Final Draft, Section 18): one emailed code per session.
app.post('/api/auth/mfa/send', requireDb, requireAuth, async (req, res, next) => {
  try {
    if (!isElevated(req.user)) return res.status(400).json({ error: 'This account does not need a sign-in code.' });
    if (req.user.mfa_verified_at) return res.json({ message: 'You are already signed in.', user: publicUser(req.user) });
    const recent = await pool.query(`select 1 from public.auth_sessions where id = $1 and mfa_sent_at > now() - interval '${MFA_RESEND_SECONDS} seconds'`, [req.user.session_id]);
    if (recent.rowCount) return res.status(400).json({ error: `A code was just sent. Wait ${MFA_RESEND_SECONDS} seconds before asking for another.`, code: 'MFA_WAIT' });
    await issueMfaCode(req.user.session_id, req.user.email);
    res.json({ message: smtpSend ? `We sent a new code to ${req.user.email}.` : 'A new code is in the Dev Outbox (123456).' });
  } catch (error) { next(error); }
});

app.post('/api/auth/mfa/verify', requireDb, requireAuth, async (req, res, next) => {
  try {
    if (!isElevated(req.user)) return res.status(400).json({ error: 'This account does not need a sign-in code.' });
    if (req.user.mfa_verified_at) return res.json({ user: publicUser(req.user) });
    const code = String(req.body?.code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the 6-digit code from the email.' });
    const sessionId = req.user.session_id;
    // Wrong tries are counted and committed, so the outcome is returned instead of thrown.
    const outcome = await withTransaction(async (client) => {
      const found = await client.query('select mfa_code_hash, mfa_attempts, coalesce(mfa_code_expires_at > now(), false) as code_valid from public.auth_sessions where id = $1 for update', [sessionId]);
      const row = found.rows[0];
      if (!row?.mfa_code_hash || !row.code_valid) return { status: 400, error: 'This code has expired. Send a new code.', code: 'MFA_CODE_EXPIRED' };
      if (row.mfa_attempts >= MFA_MAX_ATTEMPTS) return { status: 400, error: 'Too many wrong codes. Send a new code.', code: 'MFA_TOO_MANY' };
      const expected = Buffer.from(row.mfa_code_hash);
      const given = Buffer.from(mfaCodeHash(sessionId, code));
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
        const attempts = row.mfa_attempts + 1;
        await client.query('update public.auth_sessions set mfa_attempts = $2 where id = $1', [sessionId, attempts]);
        await audit(client, { actorUserId: req.user.id, action: 'mfa_code_failed', targetType: 'user', targetId: req.user.id, metadata: { attempt: attempts } });
        const left = MFA_MAX_ATTEMPTS - attempts;
        return { status: 400, error: left > 0 ? `That code is not correct. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Send a new code.', code: left > 0 ? 'MFA_CODE_WRONG' : 'MFA_TOO_MANY' };
      }
      await client.query('update public.auth_sessions set mfa_verified_at = now(), mfa_code_hash = null, mfa_code_expires_at = null, mfa_attempts = 0 where id = $1', [sessionId]);
      await audit(client, { actorUserId: req.user.id, action: 'mfa_verified', targetType: 'user', targetId: req.user.id });
      return { status: 200 };
    });
    if (outcome.status !== 200) return res.status(outcome.status).json({ error: outcome.error, code: outcome.code });
    res.json({ user: publicUser(await currentUser(req)) });
  } catch (error) { next(error); }
});

app.post('/api/auth/forgot-password', requireDb, async (req, res, next) => {
  if (emailOff) return res.status(503).json({ error: 'Password reset by email is not available yet. Contact the Registrar / Alumni Office.', code: 'EMAIL_UNAVAILABLE' });
  try {
    const email = normalizeEmail(req.body?.email);
    const found = await pool.query('select id from public.users where email = $1 and account_status <> $2', [email, 'deactivated']);
    if (found.rowCount) {
      const token = makeToken();
      await pool.query("insert into public.email_action_tokens (user_id, token_hash, action, expires_at) values ($1, $2, 'password_reset', now() + interval '1 hour')", [found.rows[0].id, hashToken(token)]);
      // A send failure is logged but not shown, so the reply never reveals whether the account exists.
      await sendEmail({ to: email, type: 'password_reset', link: `${clientOrigin}/reset-password?token=${token}` }).catch(() => {});
    }
    res.json({ message: smtpSend ? 'If an account uses that email, we sent it a password reset link.' : 'If the account exists, a password reset link was created.' });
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

/** Version of the notice text shown in the app, kept in the audit entry so it is clear what was acknowledged. */
const CONFIDENTIALITY_NOTICE_VERSION = '2026-12-05';

app.post('/api/staff/confidentiality/acknowledge', requireDb, requireAuth, requireRole('staff'), async (req, res, next) => {
  try {
    await withTransaction(async (client) => {
      const updated = await client.query('update public.staff_assignments set confidentiality_acknowledged_at = now() where user_id = $1 and ended_at is null and confidentiality_acknowledged_at is null returning id', [req.user.id]);
      if (updated.rowCount) await audit(client, { actorUserId: req.user.id, action: 'confidentiality_acknowledged', targetType: 'user', targetId: req.user.id, metadata: { noticeVersion: CONFIDENTIALITY_NOTICE_VERSION } });
    });
    res.json({ user: publicUser(await loadUser(pool, req.user.id)) });
  } catch (error) { next(error); }
});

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
        on conflict (user_id) do update set ended_at = null, position_title = excluded.position_title, account_requests = excluded.account_requests, document_access = excluded.document_access, record_lookup = excluded.record_lookup, record_edit = excluded.record_edit, file_requests = excluded.file_requests, announcements = excluded.announcements, closure_days = excluded.closure_days, audit_view = excluded.audit_view, assigned_by = excluded.assigned_by, assigned_at = now(), confidentiality_acknowledged_at = null`,
        [targetId, positionTitle, permissions.accountRequests, permissions.documentAccess, permissions.recordLookup, permissions.recordEdit, permissions.fileRequests, permissions.announcements, permissions.closureDays, permissions.auditView, req.user.id]);
      await client.query('delete from public.auth_sessions where user_id = $1', [targetId]);
      await audit(client, { actorUserId: req.user.id, action: 'staff_role_assigned', targetType: 'user', targetId, metadata: { permissions }, personal: positionTitle ? { positionTitle } : null, subjectUserId: targetId });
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
      if (found.rows[0]?.role === 'super_admin') throw new HttpError(403, 'The Super Admin role can never be removed.');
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
    dateOfBirth: row.date_of_birth ? isoDate(row.date_of_birth) : null,
    studentAlumniId: row.student_alumni_id,
    academicStatus: row.academic_status, collegeDepartmentProgram: row.college_department_program,
    yearAdmitted: row.year_admitted, graduationYear: row.graduation_year,
    mobileNumber: row.mobile_number, currentAddress: row.current_address,
    alternateEmail: row.alternate_email, draftSavedAt: row.draft_saved_at,
    submittedAt: row.submitted_at, approvedAt: row.approved_at,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

/**
 * Keeps the sign-up name (shown in the greeting and Staff lists) in step with the official record
 * after Staff change a name in an approved record, through a correction or a direct edit.
 */
async function syncProfileName(client, userId, record) {
  if (!record?.firstName || !record?.lastName) return;
  await client.query('update public.user_profiles set first_name = $2, last_name = $3, updated_at = now() where user_id = $1 and (first_name, last_name) is distinct from ($2, $3)', [userId, record.firstName, record.lastName]);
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
        const docs = await client.query("select 1 from public.supporting_documents where user_id = $1 and deleted_at is null and purpose = 'verification' limit 1", [req.user.id]);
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
      // Every verification document the user still has goes with this request, including ones kept from a rejected one.
      await client.query("update public.supporting_documents set request_id = $2 where user_id = $1 and deleted_at is null and purpose = 'verification'", [req.user.id, request.id]);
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
    const result = await pool.query("select * from public.supporting_documents where user_id = $1 and deleted_at is null and purpose = 'verification' order by uploaded_at desc", [req.user.id]);
    res.json({ documents: result.rows.map(documentView), documentTypes: DOCUMENT_TYPES, maxBytes: DOCUMENT_MAX_BYTES, storageConfigured });
  } catch (error) { next(error); }
});

/** Refuses a new document when the record's status or the per-user limits do not allow it. */
async function assertCanAddDocument(client, userId, purpose) {
  const status = (await client.query('select record_status from public.users where id = $1', [userId])).rows[0].record_status;
  if (purpose === 'correction') {
    if (status !== 'approved') throw new HttpError(409, 'Correction documents can only be added once your record is approved.');
    const unattached = (await client.query("select count(*)::int as n from public.supporting_documents where user_id = $1 and deleted_at is null and purpose = 'correction' and request_id is null", [userId])).rows[0].n;
    if (unattached >= MAX_UNATTACHED_CORRECTION_DOCUMENTS) throw new HttpError(409, 'Submit or remove your earlier correction uploads first.');
  } else {
    if (!DOCUMENT_EDITABLE_STATUSES.includes(status)) throw new HttpError(409, 'Documents can only be added before submitting, or when Staff return your record for correction.');
    const count = (await client.query("select count(*)::int as n from public.supporting_documents where user_id = $1 and deleted_at is null and purpose = 'verification'", [userId])).rows[0].n;
    if (count >= MAX_DOCUMENTS_PER_USER) throw new HttpError(409, `You can keep up to ${MAX_DOCUMENTS_PER_USER} documents. Remove one first.`);
  }
}

function cleanFilename(raw) {
  try { return decodeURIComponent(String(raw || 'document')).replace(/[\\/\r\n]/g, '_').slice(0, 200) || 'document'; } catch { return 'document'; }
}

/** Writes the database row for a file already in Storage. On any failure the file is removed again. */
async function recordDocument(req, res, { objectPath, documentType, contentType, originalFilename, purpose, byteSize }) {
  try {
    const saved = await withTransaction(async (client) => {
      await assertCanAddDocument(client, req.user.id, purpose);
      const row = (await client.query('insert into public.supporting_documents (user_id, document_type, storage_path, original_filename, content_type, byte_size, purpose) values ($1,$2,$3,$4,$5,$6,$7) returning *', [req.user.id, documentType, objectPath, originalFilename, contentType, byteSize, purpose])).rows[0];
      await audit(client, { actorUserId: req.user.id, action: 'document_uploaded', targetType: 'supporting_document', targetId: row.id, metadata: { documentType, byteSize, purpose, subjectUserId: req.user.id } });
      return row;
    });
    res.status(201).json({ message: 'Document uploaded.', document: documentView(saved) });
  } catch (error) {
    await deleteFromStorage(objectPath).catch(() => {});
    throw error;
  }
}

// Upload through the API (used locally and by the automated tests).
app.post('/api/records/me/documents', requireDb, requireStorage, requireAuth,
  express.raw({ type: Object.keys(DOCUMENT_CONTENT_TYPES), limit: DOCUMENT_MAX_BYTES }),
  async (req, res, next) => {
    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim();
    const extension = DOCUMENT_CONTENT_TYPES[contentType];
    const documentType = String(req.headers['x-document-type'] || '');
    // A correction document supports a correction request on an approved record (Final Draft, Section 9.2).
    const purpose = req.headers['x-document-purpose'] === 'correction' ? 'correction' : 'verification';
    const originalFilename = cleanFilename(req.headers['x-filename']);
    if (!extension) return res.status(400).json({ error: 'Only PDF, JPEG, and PNG files are accepted.' });
    if (!DOCUMENT_TYPES[documentType]) return res.status(400).json({ error: 'Choose a document type.' });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'The file is empty.' });
    if (!matchesFileSignature(req.body, contentType)) return res.status(400).json({ error: 'The file content does not match its type.' });
    const objectPath = `${req.user.id}/${randomUUID()}.${extension}`;
    try {
      await withTransaction((client) => assertCanAddDocument(client, req.user.id, purpose));
      // Upload first; the database row is written only once the file is safely stored.
      await uploadToStorage(objectPath, req.body, contentType);
      await recordDocument(req, res, { objectPath, documentType, contentType, originalFilename, purpose, byteSize: req.body.length });
    } catch (error) { next(error); }
  });

/*
 * Direct upload (used by the app, and required on Vercel): 1) the server checks the request and hands out a
 * short-lived Supabase signed upload link plus a signed ticket; 2) the browser sends the file straight to the
 * private bucket; 3) the server downloads it, checks size and file signature, and only then records it.
 */
const UPLOAD_TICKET_MS = 2 * 60 * 60 * 1000; // Supabase signed upload links last two hours.
function signTicket(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${createHmac('sha256', supabaseServiceKey).update(body).digest('base64url')}`;
}
function readTicket(ticket, userId) {
  const [body, mac] = String(ticket || '').split('.');
  const expected = body ? createHmac('sha256', supabaseServiceKey).update(body).digest('base64url') : '';
  if (!mac || mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) throw new HttpError(400, 'This upload is not valid. Try again.');
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (payload.userId !== userId || !payload.objectPath.startsWith(`${userId}/`)) throw new HttpError(403, 'This upload belongs to another account.');
  if (Date.now() > payload.expiresAt) throw new HttpError(400, 'This upload expired. Choose the file again.');
  return payload;
}

app.post('/api/records/me/documents/upload-url', requireDb, requireStorage, requireAuth, async (req, res, next) => {
  const contentType = String(req.body?.contentType || '');
  const extension = DOCUMENT_CONTENT_TYPES[contentType];
  const documentType = String(req.body?.documentType || '');
  const purpose = req.body?.purpose === 'correction' ? 'correction' : 'verification';
  const byteSize = Number(req.body?.byteSize);
  if (!extension) return res.status(400).json({ error: 'Only PDF, JPEG, and PNG files are accepted.' });
  if (!DOCUMENT_TYPES[documentType]) return res.status(400).json({ error: 'Choose a document type.' });
  if (!Number.isInteger(byteSize) || byteSize <= 0) return res.status(400).json({ error: 'The file is empty.' });
  if (byteSize > DOCUMENT_MAX_BYTES) return res.status(413).json({ error: 'The file is too large. The limit is 5 MB.' });
  try {
    await withTransaction((client) => assertCanAddDocument(client, req.user.id, purpose));
    const objectPath = `${req.user.id}/${randomUUID()}.${extension}`;
    const data = await storageRequest('POST', `object/upload/sign/${documentsBucket}/${encodeStoragePath(objectPath)}`, { headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!data?.url) throw new HttpError(502, 'Could not prepare the upload. Try again later.');
    const uploadUrl = `${supabaseUrl}/storage/v1${data.url.startsWith('/') ? '' : '/'}${data.url}`;
    const ticket = signTicket({ userId: req.user.id, objectPath, contentType, documentType, purpose, filename: cleanFilename(req.body?.filename), expiresAt: Date.now() + UPLOAD_TICKET_MS });
    res.json({ uploadUrl, ticket });
  } catch (error) { next(error); }
});

app.post('/api/records/me/documents/complete', requireDb, requireStorage, requireAuth, async (req, res, next) => {
  try {
    const ticket = readTicket(req.body?.ticket, req.user.id);
    if ((await pool.query('select 1 from public.supporting_documents where storage_path = $1', [ticket.objectPath])).rowCount) throw new HttpError(409, 'This upload was already saved.');
    const response = await fetch(`${supabaseUrl}/storage/v1/object/${documentsBucket}/${encodeStoragePath(ticket.objectPath)}`, { headers: storageHeaders() });
    if (response.status === 400 || response.status === 404) throw new HttpError(400, 'The file did not arrive. Try uploading it again.');
    if (!response.ok) throw new HttpError(502, 'Document storage is not available right now. Try again later.');
    const buffer = Buffer.from(await response.arrayBuffer());
    const reject = async (status, message) => { await deleteFromStorage(ticket.objectPath).catch(() => {}); throw new HttpError(status, message); };
    if (!buffer.length) await reject(400, 'The file is empty.');
    if (buffer.length > DOCUMENT_MAX_BYTES) await reject(413, 'The file is too large. The limit is 5 MB.');
    if (!matchesFileSignature(buffer, ticket.contentType)) await reject(400, 'The file content does not match its type.');
    await recordDocument(req, res, { objectPath: ticket.objectPath, documentType: ticket.documentType, contentType: ticket.contentType, originalFilename: ticket.filename, purpose: ticket.purpose, byteSize: buffer.length });
  } catch (error) { next(error); }
});

app.delete('/api/records/me/documents/:id', requireDb, requireStorage, requireAuth, async (req, res, next) => {
  try {
    const row = await withTransaction(async (client) => {
      const status = (await client.query('select record_status from public.users where id = $1', [req.user.id])).rows[0].record_status;
      const doc = (await client.query('select purpose, request_id from public.supporting_documents where id = $1 and user_id = $2 and deleted_at is null for update', [req.params.id, req.user.id])).rows[0];
      if (!doc) throw new HttpError(404, 'Document not found.');
      // An unsent correction upload can always be removed; one attached to a request stays with it.
      if (doc.purpose === 'correction' ? doc.request_id : !DOCUMENT_EDITABLE_STATUSES.includes(status)) throw new HttpError(409, doc.purpose === 'correction' ? 'This document belongs to a correction request.' : 'Documents cannot be removed while your record is under review or approved.');
      const found = await client.query('update public.supporting_documents set deleted_at = now() where id = $1 and user_id = $2 and deleted_at is null returning *', [req.params.id, req.user.id]);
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
    correction: row.correction_field ? { field: row.correction_field, fieldLabel: CORRECTION_FIELDS[row.correction_field]?.label || row.correction_field, oldValue: row.correction_old_value, requestedValue: row.correction_requested_value, reason: row.correction_reason, hasDocument: Boolean(row.correction_document_id) } : null,
    dataExport: row.export_id ? { expiresAt: row.export_expires_at, available: new Date(row.export_expires_at) > new Date() } : null,
    timeline: events.map((event) => ({ fromStatus: event.from_status, toStatus: event.to_status, reason: event.reason, createdAt: event.created_at }))
  };
}

const ACCOUNT_REQUEST_SELECT = `
  select ar.*, cd.field as correction_field, cd.old_value as correction_old_value, cd.requested_value as correction_requested_value,
         cd.reason as correction_reason, cd.document_id as correction_document_id, de.id as export_id, de.expires_at as export_expires_at
  from public.account_requests ar
  left join public.correction_details cd on cd.request_id = ar.id
  left join public.data_exports de on de.request_id = ar.id`;

app.get('/api/requests/me', requireDb, requireAuth, async (req, res, next) => {
  try {
    const requests = await pool.query(`${ACCOUNT_REQUEST_SELECT} where ar.user_id = $1 order by ar.created_at desc`, [req.user.id]);
    const events = await pool.query('select e.* from public.account_request_events e join public.account_requests r on r.id = e.request_id where r.user_id = $1 order by e.created_at asc, e.id asc', [req.user.id]);
    res.json({ requests: requests.rows.map((row) => userRequestView(row, events.rows.filter((event) => event.request_id === row.id))) });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ staff: account requests */

const ACCOUNT_REQUEST_TYPES = ['verification', 'correction', 'deletion', 'data_copy'];
const FINAL_REQUEST_STATUSES = ['approved', 'rejected', 'applied', 'declined', 'completed', 'cancelled'];
const STAFF_VIEWS = {
  open: { statuses: ['pending', 'under_review'], order: 'ar.created_at asc' },
  waiting: { statuses: ['needs_correction'], order: 'ar.updated_at desc' },
  decided: { statuses: FINAL_REQUEST_STATUSES, order: 'ar.decided_at desc nulls last' }
};

/** Loads an account request for a Staff decision. Staff can never handle their own (Final Draft, Section 4.1). */
async function loadAccountRequest(client, requestId, staffUserId, { lock = false, type = null } = {}) {
  const found = await client.query(`select * from public.account_requests where id=$1${lock ? ' for update' : ''}`, [requestId]);
  if (!found.rowCount || (type && found.rows[0].request_type !== type)) throw new HttpError(404, 'Request not found.');
  if (found.rows[0].user_id === staffUserId) throw new HttpError(403, 'You cannot handle your own request.');
  return found.rows[0];
}

const loadStaffRequest = (client, requestId, staffUserId, options = {}) => loadAccountRequest(client, requestId, staffUserId, { ...options, type: 'verification' });

/** First decision saved wins (Final Draft, Section 9). */
function requireOpen(request) {
  if (!OPEN_REVIEW_STATUSES.includes(request.status)) throw new HttpError(409, 'This request was already handled by another Staff member.');
}

async function requestEvent(client, requestId, actorUserId, from, to, reason = null) {
  await client.query('insert into public.account_request_events (request_id, actor_user_id, from_status, to_status, reason) values ($1,$2,$3,$4,$5)', [requestId, actorUserId, from, to, reason]);
}

async function decideRequest(client, request, staffUserId, status, reason = null) {
  await client.query('update public.account_requests set status=$2, staff_reason=$3, handled_by=$4, decided_at=now(), updated_at=now() where id=$1', [request.id, status, reason, staffUserId]);
  await requestEvent(client, request.id, staffUserId, request.status, status, reason);
}

app.get('/api/staff/account-requests', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const view = STAFF_VIEWS[req.query.view] ? req.query.view : 'open';
  const type = ACCOUNT_REQUEST_TYPES.includes(req.query.type) ? req.query.type : null;
  try {
    const params = [STAFF_VIEWS[view].statuses, req.user.id];
    if (type) params.push(type);
    const result = await pool.query(`
      select ar.id, ar.reference_number, ar.request_type, ar.status, ar.verification_method, ar.created_at, ar.updated_at, ar.decided_at,
             cd.field as correction_field, p.first_name, p.last_name, u.email, u.record_status, u.resubmission_blocked, u.account_status
      from public.account_requests ar
      join public.users u on u.id = ar.user_id
      left join public.user_profiles p on p.user_id = u.id
      left join public.correction_details cd on cd.request_id = ar.id
      where ar.status = any($1) and ar.user_id <> $2${type ? ' and ar.request_type = $3' : ''}
      order by ${STAFF_VIEWS[view].order}
      limit 100`, params);
    const counts = await pool.query("select request_type, count(*)::int as n from public.account_requests where status = any($1) and user_id <> $2 group by request_type", [STAFF_VIEWS.open.statuses, req.user.id]);
    res.json({ view, type, requests: result.rows.map((row) => ({ ...row, correction_field_label: row.correction_field ? CORRECTION_FIELDS[row.correction_field]?.label : null })), openCounts: Object.fromEntries(counts.rows.map((row) => [row.request_type, row.n])) });
  } catch (error) { next(error); }
});

/** What blocks a deletion right now (Final Draft, Section 9.3). */
async function deletionBlockers(client, userId) {
  const user = (await client.query('select role from public.users where id = $1', [userId])).rows[0];
  const open = (await client.query('select count(*)::int as n from public.file_requests where user_id = $1 and status = any($2)', [userId, FILE_OPEN_STATUSES])).rows[0].n;
  const blockers = [];
  if (user?.role !== 'user') blockers.push('The account still has the Staff or Super Admin role. A Super Admin must remove it first.');
  if (open) blockers.push(`The account has ${open} open file request${open === 1 ? '' : 's'} (Pending, Processing, or Ready for Pickup). Cancel ${open === 1 ? 'it' : 'them'} or wait for ${open === 1 ? 'it' : 'them'} to finish.`);
  return blockers;
}

app.get('/api/staff/account-requests/:id', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  try {
    const detail = await withTransaction(async (client) => {
      const request = (await loadAccountRequest(client, req.params.id, req.user.id));
      const full = (await client.query(`${ACCOUNT_REQUEST_SELECT} where ar.id = $1`, [request.id])).rows[0];
      const user = (await client.query('select u.id, u.email, u.role, u.account_status, u.suspension_reason, u.record_status, u.resubmission_blocked, u.resubmission_block_reason, p.first_name, p.last_name from public.users u left join public.user_profiles p on p.user_id = u.id where u.id = $1', [request.user_id])).rows[0];
      const notes = await client.query(`select n.id, n.body, n.created_at, ${STAFF_NAME_SQL('')} as author
        from public.account_request_notes n left join public.users u on u.id = n.author_id left join public.user_profiles p on p.user_id = n.author_id
        where n.request_id = $1 order by n.created_at, n.id`, [request.id]);
      const record = (await client.query('select * from public.user_records where user_id = $1', [request.user_id])).rows[0];
      const events = await client.query(`select e.from_status, e.to_status, e.reason, e.created_at, ${STAFF_NAME_SQL('')} as actor
        from public.account_request_events e left join public.users u on u.id = e.actor_user_id left join public.user_profiles p on p.user_id = u.id
        where e.request_id = $1 order by e.created_at asc, e.id asc`, [request.id]);
      let documents;
      if (request.request_type === 'correction') {
        documents = await client.query('select id, document_type, original_filename, content_type, byte_size, uploaded_at, purpose from public.supporting_documents where id = $1 and deleted_at is null', [full.correction_document_id]);
      } else if (request.request_type === 'verification') {
        documents = await client.query("select id, document_type, original_filename, content_type, byte_size, uploaded_at, purpose from public.supporting_documents where user_id = $1 and deleted_at is null and purpose = 'verification' order by uploaded_at desc", [request.user_id]);
      }
      const blockers = request.request_type === 'deletion' && OPEN_REVIEW_STATUSES.includes(request.status) ? await deletionBlockers(client, request.user_id) : [];
      await audit(client, { actorUserId: req.user.id, action: 'record_viewed', targetType: 'account_request', targetId: request.id, metadata: { subjectUserId: request.user_id, requestType: request.request_type } });
      return { request, user, record: recordView(record), events: events.rows, documents: (documents?.rows || []).map(documentView), correction: userRequestView(full, []).correction, blockers, notes: notes.rows };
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
  const suspend = req.body?.suspend === true;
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
      await audit(client, { actorUserId: req.user.id, action: 'verification_approval_revoked', targetType: 'account_request', targetId: request.id, metadata: { reason, suspended: suspend } });
      if (suspend) await suspendAccount(client, request.user_id, req.user, reason);
    });
    res.json({ message: suspend ? 'Approval revoked and the account suspended.' : 'Approval revoked. The record is back under review.' });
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

/* ---- account suspension (Final Draft, Sections 4.1, 5.7 and 5.8) */

/**
 * Staff with account_requests can suspend a User account; only a Super Admin can suspend Staff.
 * Super Admin accounts are never suspended here. Sessions end at once, and a suspended Staff member's
 * claimed file requests go back to Pending.
 */
async function suspendAccount(client, targetId, actor, reason) {
  const target = (await client.query('select id, role, account_status from public.users where id = $1 for update', [targetId])).rows[0];
  if (!target) throw new HttpError(404, 'Account not found.');
  if (target.id === actor.id) throw new HttpError(403, 'You cannot suspend your own account.');
  if (target.role === 'super_admin') throw new HttpError(403, 'A Super Admin account cannot be suspended.');
  if (target.role === 'staff' && actor.role !== 'super_admin') throw new HttpError(403, 'Only a Super Admin can suspend a Staff account.');
  if (target.account_status !== 'active') throw new HttpError(409, 'Only an active account can be suspended.');
  await client.query("update public.users set account_status = 'suspended', suspension_reason = $2, suspended_at = now(), suspended_by = $3, updated_at = now() where id = $1", [targetId, reason, actor.id]);
  await client.query('delete from public.auth_sessions where user_id = $1', [targetId]);
  const returned = target.role === 'staff' ? await releaseClaims(client, targetId, actor.id, 'Staff account suspended') : 0;
  await audit(client, { actorUserId: actor.id, action: 'account_suspended', targetType: 'user', targetId, metadata: { reason, role: target.role, fileRequestsReturned: returned } });
  return returned;
}

app.post('/api/staff/users/:userId/suspend', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const reason = cleanText(req.body?.reason, 1000);
  if (!reason) return res.status(400).json({ error: 'A reason is required to suspend an account.' });
  try {
    const returned = await withTransaction((client) => suspendAccount(client, req.params.userId, req.user, reason));
    res.json({ message: `Account suspended and logged out everywhere.${returned ? ` ${returned} claimed file request${returned === 1 ? '' : 's'} returned to Pending.` : ''}` });
  } catch (error) { next(error); }
});

app.post('/api/staff/users/:userId/reactivate', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const reason = cleanText(req.body?.reason, 1000);
  try {
    await withTransaction(async (client) => {
      const target = (await client.query('select id, role, account_status from public.users where id = $1 for update', [req.params.userId])).rows[0];
      if (!target) throw new HttpError(404, 'Account not found.');
      if (target.id === req.user.id) throw new HttpError(403, 'You cannot reactivate your own account.');
      if (target.role === 'staff' && req.user.role !== 'super_admin') throw new HttpError(403, 'Only a Super Admin can reactivate a Staff account.');
      if (target.account_status !== 'suspended') throw new HttpError(409, 'Only a suspended account can be reactivated.');
      await client.query("update public.users set account_status = 'active', suspension_reason = null, suspended_at = null, suspended_by = null, updated_at = now() where id = $1", [target.id]);
      await audit(client, { actorUserId: req.user.id, action: 'account_reactivated', targetType: 'user', targetId: target.id, metadata: { reason, role: target.role } });
    });
    res.json({ message: 'Account reactivated. The person can log in again.' });
  } catch (error) { next(error); }
});

/* ---- internal review notes (Final Draft, Section 12 D): Staff only, never shown to the user */

app.post('/api/staff/account-requests/:id/notes', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const body = cleanText(req.body?.body, 2000);
  if (!body) return res.status(400).json({ error: 'Write the note first.' });
  try {
    await withTransaction(async (client) => {
      const request = await loadAccountRequest(client, req.params.id, req.user.id);
      await client.query('insert into public.account_request_notes (request_id, author_id, body) values ($1, $2, $3)', [request.id, req.user.id, body]);
      // The note text stays out of the audit log; it is deleted with the person's data.
      await audit(client, { actorUserId: req.user.id, action: 'internal_note_added', targetType: 'account_request', targetId: request.id, metadata: { subjectUserId: request.user_id } });
    });
    res.status(201).json({ message: 'Internal note added. Only Staff can see it.' });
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
      const found = await client.query("select r.*, u.email, u.role, u.record_status, u.account_status, u.suspension_reason from public.user_records r join public.users u on u.id = r.user_id where r.user_id = $1 and u.account_status <> 'deactivated'", [req.params.userId]);
      if (!found.rowCount) throw new HttpError(404, 'Record not found.');
      const row = found.rows[0];
      const documents = await client.query('select id, document_type, original_filename, content_type, byte_size, uploaded_at, request_id, purpose from public.supporting_documents where user_id = $1 and deleted_at is null order by uploaded_at desc', [row.user_id]);
      await audit(client, { actorUserId: req.user.id, action: 'record_viewed', targetType: 'user', targetId: row.user_id, metadata: { source: 'record_lookup' } });
      return { user: { id: row.user_id, email: row.email, role: row.role, recordStatus: row.record_status, accountStatus: row.account_status, suspensionReason: row.suspension_reason }, record: recordView(row), documents: documents.rows.map(documentView) };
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
      if (changed.some((key) => ['firstName', 'lastName'].includes(key))) await syncProfileName(client, req.params.userId, merged);
      // Field names and the reason are logged; old and new values are not, so the log holds no extra personal data.
      await audit(client, { actorUserId: req.user.id, action: 'record_edited_by_staff', targetType: 'user', targetId: req.params.userId, metadata: { fields: changed, reason } });
      return { record: updated.rows[0], changed };
    });
    res.json({ message: `Record updated (${result.changed.length} field${result.changed.length === 1 ? '' : 's'}).`, record: recordView(result.record), changed: result.changed });
  } catch (error) { next(error); }
});

/* ------------------------------------------------------------------ settings */

const DEFAULT_SETTINGS = {
  // One or two sessions per weekday (0 = Sunday … 6 = Saturday); a gap between sessions is a break.
  office_hours: { schedule: { 1: [['08:00', '12:00'], ['13:30', '17:00']], 2: [['08:00', '12:00'], ['13:30', '17:00']], 3: [['08:00', '12:00'], ['13:30', '17:00']], 4: [['08:00', '12:00'], ['13:30', '17:00']], 5: [['08:00', '12:00'], ['13:30', '17:00']], 6: [['08:00', '12:00']] } },
  processing_days: 10,
  file_request_fees: { transcript: null, certificate_of_graduation: null },
  payment_instructions: '',
  payment_url: '',
  pickup_window_days: 30,
  archive_after_days: 3,
  document_retention_days: 90,
  data_copy_days: 7,
  time_zone: 'Asia/Manila'
};

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Office hours as { schedule: { weekday: [[open, close], …] }, days: [office weekdays] }. Accepts the old { days, open, close } shape. */
function normalizeHours(value) {
  const schedule = {};
  if (value && value.schedule) {
    for (const [day, sessions] of Object.entries(value.schedule)) if (Array.isArray(sessions) && sessions.length) schedule[String(day)] = sessions;
  } else {
    for (const day of value?.days || [1, 2, 3, 4, 5]) schedule[String(day)] = [[value?.open || '08:00', value?.close || '17:00']];
  }
  return { schedule, days: Object.keys(schedule).map(Number).sort((a, b) => a - b) };
}

async function getSettings(client = pool) {
  const result = await client.query('select key, value from public.app_settings');
  const settings = { ...DEFAULT_SETTINGS, ...Object.fromEntries(result.rows.map((row) => [row.key, row.value])) };
  settings.office_hours = normalizeHours(settings.office_hours);
  settings.file_request_fees = { ...DEFAULT_SETTINGS.file_request_fees, ...(settings.file_request_fees || {}) };
  return settings;
}

/** The date `count` office days after `from`, skipping non-office weekdays and published full-day closures. */
function addOfficeDays(from, count, settings, closed) {
  const closedSet = new Set(closed);
  const date = new Date(`${from}T00:00:00Z`);
  let added = 0;
  for (let i = 0; i < 400 && added < count; i += 1) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (settings.office_hours.days.includes(date.getUTCDay()) && !closedSet.has(date.toISOString().slice(0, 10))) added += 1;
  }
  return date.toISOString().slice(0, 10);
}

async function estimateReadyDate(client, settings) {
  const today = officeToday(settings);
  const days = Number(settings.processing_days) || 10;
  return addOfficeDays(today, days, settings, await closedDates(client, today, days * 3 + 30));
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
  if (!settings.office_hours.days.includes(weekdayOf(dateString))) return 'The office is closed that day. Choose an office day.';
  const closure = await closureOn(client, dateString);
  if (closure) return `The office is closed that day (${closure.title}). Choose another day.`;
  return null;
}

/* ------------------------------------------------------------------ file requests (Final Draft, Section 10) */

const WEEKDAY_NAMES_SERVER = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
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
    ...paymentView(row),
    createdAt: row.created_at, updatedAt: row.updated_at,
    timeline: events.map((event) => ({ action: event.action, fromStatus: event.from_status, toStatus: event.to_status, pickupDate: isoDate(event.pickup_date), reason: event.reason, createdAt: event.created_at }))
  };
}

const PAYMENT_OK = ['not_required', 'confirmed', 'waived'];
const PAYMENT_STATUS_LABELS = {
  not_required: 'No fee', awaiting_assessment: 'Waiting for the fee', awaiting_payment: 'Waiting for payment',
  proof_submitted: 'Payment to confirm', confirmed: 'Payment confirmed', waived: 'No fee'
};

function paymentView(row) {
  return {
    feeAmount: row.fee_amount === null || row.fee_amount === undefined ? null : Number(row.fee_amount),
    paymentStatus: row.payment_status || 'not_required', paymentReference: row.payment_reference || null,
    paymentPaidOn: isoDate(row.payment_paid_on), paymentSubmittedAt: row.payment_submitted_at || null,
    paymentConfirmedAt: row.payment_confirmed_at || null, paymentNote: row.payment_note || null,
    estimatedReadyDate: isoDate(row.estimated_ready_date)
  };
}

/** Fee per copy for a request type from settings, or null when Staff must assess it ("Other", or no amount set). */
function feePerCopy(settings, requestType) {
  if (requestType === 'other') return null;
  const value = settings.file_request_fees?.[requestType];
  return value === null || value === undefined || value === '' ? null : Number(value);
}

function peso(amount) {
  return `PHP ${Number(amount).toFixed(2)}`;
}

app.get('/api/file-requests/meta', requireDb, requireAuth, async (_req, res, next) => {
  try {
    const settings = await getSettings();
    const today = officeToday(settings);
    res.json({
      types: FILE_REQUEST_TYPES, maxCopies: FILE_MAX_COPIES, officeHours: settings.office_hours, pickupWindowDays: settings.pickup_window_days, today, timeZone: settings.time_zone, closedDates: await closedDates(pool, today, 120),
      fees: { transcript: feePerCopy(settings, 'transcript'), certificate_of_graduation: feePerCopy(settings, 'certificate_of_graduation'), other: null },
      processingDays: Number(settings.processing_days) || 10, paymentInstructions: settings.payment_instructions || '', paymentUrl: settings.payment_url || '',
      estimatedReadyIfToday: await estimateReadyDate(pool, settings)
    });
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
      // The fee comes from the Super Admin's fee schedule; "Other", or a type with no amount set, waits for Staff to assess it.
      const settings = await getSettings(client);
      const perCopy = feePerCopy(settings, requestType);
      const feeAmount = perCopy === null ? null : perCopy * copies;
      const paymentStatus = perCopy === null ? 'awaiting_assessment' : feeAmount > 0 ? 'awaiting_payment' : 'not_required';
      const estimated = paymentStatus === 'not_required' ? await estimateReadyDate(client, settings) : null;
      const row = (await client.query('insert into public.file_requests (reference_number, user_id, request_type, copies, purpose, description, fee_amount, payment_status, estimated_ready_date) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *', [reference, req.user.id, requestType, copies, purpose, requestType === 'other' ? description : null, feeAmount, paymentStatus, estimated])).rows[0];
      await fileEvent(client, row.id, req.user.id, 'created', { to: 'pending' });
      await audit(client, { actorUserId: req.user.id, action: 'file_request_created', targetType: 'file_request', targetId: row.id, metadata: { reference, requestType, copies, feeAmount, paymentStatus } });
      return row;
    });
    const next = { awaiting_payment: ` Pay ${peso(created.fee_amount)}, then enter your official receipt number in My requests.`, awaiting_assessment: ' The office will tell you the fee here.', not_required: '' }[created.payment_status] || '';
    res.status(201).json({ message: `Request ${created.reference_number} submitted.${next}`, request: userFileRequestView(created, []) });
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

app.post('/api/file-requests/:id/payment', requireDb, requireAuth, async (req, res, next) => {
  const reference = cleanText(req.body?.reference, 60);
  const paidOn = String(req.body?.paidOn || '');
  if (!reference) return res.status(400).json({ error: 'Enter the official receipt (OR) number.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(Date.parse(paidOn))) return res.status(400).json({ error: 'Enter the date you paid.' });
  try {
    await withTransaction(async (client) => {
      const settings = await getSettings(client);
      if (paidOn > officeToday(settings)) throw new HttpError(400, 'The payment date cannot be in the future.');
      const found = await client.query('select * from public.file_requests where id = $1 and user_id = $2 for update', [req.params.id, req.user.id]);
      if (!found.rowCount) throw new HttpError(404, 'Request not found.');
      const row = found.rows[0];
      if (!FILE_OPEN_STATUSES.includes(row.status) || row.status === 'ready_for_pickup') throw new HttpError(409, 'This request no longer needs a payment.');
      if (row.payment_status !== 'awaiting_payment') throw new HttpError(409, row.payment_status === 'proof_submitted' ? 'You already sent your receipt. The office is checking it.' : 'This request is not waiting for a payment.');
      await client.query("update public.file_requests set payment_status = 'proof_submitted', payment_reference = $2, payment_paid_on = $3, payment_submitted_at = now(), payment_note = null, updated_at = now() where id = $1", [row.id, reference, paidOn]);
      await fileEvent(client, row.id, req.user.id, 'payment_submitted');
      await audit(client, { actorUserId: req.user.id, action: 'file_payment_submitted', targetType: 'file_request', targetId: row.id });
    });
    res.json({ message: 'Receipt sent. The office will confirm your payment.' });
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
  closed: { where: "fr.status in ('released', 'discarded', 'cancelled')" },
  payment: { where: "fr.payment_status = 'proof_submitted' and fr.status in ('pending', 'ongoing')" },
  fee: { where: "fr.payment_status = 'awaiting_assessment' and fr.status in ('pending', 'ongoing')" }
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
      select fr.id, fr.reference_number, fr.request_type, fr.copies, fr.status, fr.created_at, fr.updated_at, fr.pickup_date, fr.claimed_by, fr.archived_at, fr.payment_status, fr.fee_amount,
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
      requests: result.rows.map((row) => ({ id: row.id, referenceNumber: row.reference_number, requestType: row.request_type, requestTypeLabel: FILE_REQUEST_TYPES[row.request_type], copies: row.copies, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at, pickupDate: isoDate(row.pickup_date), claimedByName: row.claimed_by_name, claimedByMe: row.claimed_by === req.user.id, archived: Boolean(row.archived_at), pickupClosure: row.pickup_closure || null, paymentStatus: row.payment_status, feeAmount: row.fee_amount === null ? null : Number(row.fee_amount) })),
      paymentCounts: Object.fromEntries((await pool.query("select payment_status, count(*)::int as n from public.file_requests where user_id <> $1 and status in ('pending','ongoing') and payment_status in ('proof_submitted','awaiting_assessment') group by payment_status", [req.user.id])).rows.map((row) => [row.payment_status, row.n]))
    });
  } catch (error) { next(error); }
});

app.get('/api/staff/file-requests/:id', requireDb, requireAuth, requirePermission('file_requests'), async (req, res, next) => {
  try {
    const detail = await withTransaction(async (client) => {
      const row = await loadFileRequestForStaff(client, req.params.id, req.user.id);
      const claimer = row.claimed_by ? (await client.query(`select ${STAFF_NAME_SQL('c')} as name from public.users cu left join public.user_profiles cp on cp.user_id = cu.id where cu.id = $1`, [row.claimed_by])).rows[0]?.name : null;
      const closure = row.status === 'ready_for_pickup' ? await closureOn(client, isoDate(row.pickup_date)) : null;
      const summary = { pickupClosure: closure?.title || null, id: row.id, referenceNumber: row.reference_number, requestType: row.request_type, requestTypeLabel: FILE_REQUEST_TYPES[row.request_type], status: row.status, createdAt: row.created_at, claimedByName: claimer, claimedByMe: row.claimed_by === req.user.id, pickupDate: isoDate(row.pickup_date), archived: Boolean(row.archived_at), copies: row.copies, ...paymentView(row) };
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

/** A YYYY-MM-DD day as people read it in messages, such as "Thu, Dec 17, 2026". */
function readableDay(day) {
  const ymd = day instanceof Date ? day.toISOString().slice(0, 10) : String(day).slice(0, 10);
  const date = new Date(`${ymd}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? String(day) : new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

app.post('/api/staff/file-requests/:id/ready', ...staffFile, fileAction(async (client, row, req) => {
  requireClaimer(row, req.user);
  if (!PAYMENT_OK.includes(row.payment_status)) throw new HttpError(409, `Confirm the payment first (${PAYMENT_STATUS_LABELS[row.payment_status] || row.payment_status}).`);
  const pickupDate = String(req.body?.pickupDate || '');
  const dateError = await pickupDateError(client, pickupDate, await getSettings(client));
  if (dateError) throw new HttpError(400, dateError);
  await client.query("update public.file_requests set status = 'ready_for_pickup', pickup_date = $2, ready_at = now(), handled_by = $3, updated_at = now() where id = $1", [row.id, pickupDate, req.user.id]);
  await fileEvent(client, row.id, req.user.id, 'ready_for_pickup', { from: 'ongoing', to: 'ready_for_pickup', pickupDate });
  await audit(client, { actorUserId: req.user.id, action: 'file_request_ready', targetType: 'file_request', targetId: row.id, metadata: { pickupDate } });
  return `Marked Ready for Pickup from ${readableDay(pickupDate)}.`;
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

function requireOpenForPayment(row) {
  if (!['pending', 'ongoing'].includes(row.status)) throw new HttpError(409, 'Payments can only be handled while the request is Pending or Ongoing.');
}

app.post('/api/staff/file-requests/:id/fee', ...staffFile, fileAction(async (client, row, req) => {
  requireOpenForPayment(row);
  if (!['awaiting_assessment', 'awaiting_payment'].includes(row.payment_status)) throw new HttpError(409, row.payment_status === 'proof_submitted' ? 'The requester already sent a receipt. Confirm or reject it first.' : 'The fee can no longer be changed.');
  const amount = Number(req.body?.amount);
  if (req.body?.amount === '' || req.body?.amount === null || !Number.isFinite(amount) || amount < 0 || amount > 100000 || Math.round(amount * 100) !== amount * 100) throw new HttpError(400, 'Enter the fee in pesos, for example 150 or 150.50. Enter 0 if there is no fee.');
  const reason = cleanText(req.body?.reason, 300);
  if (row.payment_status === 'awaiting_payment' && !reason) throw new HttpError(400, 'Give a reason for changing the fee. The requester will see it.');
  const settings = await getSettings(client);
  const status = amount > 0 ? 'awaiting_payment' : 'waived';
  const estimated = status === 'waived' ? await estimateReadyDate(client, settings) : null;
  await client.query('update public.file_requests set fee_amount = $2, payment_status = $3, payment_note = $4, estimated_ready_date = coalesce($5, estimated_ready_date), updated_at = now() where id = $1', [row.id, amount, status, reason, estimated]);
  await fileEvent(client, row.id, req.user.id, 'fee_set', { reason: `${peso(amount)}${reason ? ` · ${reason}` : ''}` });
  await audit(client, { actorUserId: req.user.id, action: 'file_fee_set', targetType: 'file_request', targetId: row.id, metadata: { from: row.fee_amount === null ? null : Number(row.fee_amount), to: amount, reason } });
  return status === 'waived' ? 'No fee for this request. It can be processed now.' : `Fee set to ${peso(amount)}. The requester can now pay.`;
}));

app.post('/api/staff/file-requests/:id/payment/confirm', ...staffFile, fileAction(async (client, row, req) => {
  requireOpenForPayment(row);
  if (row.payment_status !== 'proof_submitted') throw new HttpError(409, 'There is no receipt to confirm.');
  const estimated = await estimateReadyDate(client, await getSettings(client));
  await client.query("update public.file_requests set payment_status = 'confirmed', payment_confirmed_at = now(), payment_confirmed_by = $2, payment_note = null, estimated_ready_date = $3, updated_at = now() where id = $1", [row.id, req.user.id, estimated]);
  await fileEvent(client, row.id, req.user.id, 'payment_confirmed');
  await audit(client, { actorUserId: req.user.id, action: 'file_payment_confirmed', targetType: 'file_request', targetId: row.id, metadata: { amount: Number(row.fee_amount) } });
  return `Payment confirmed. Estimated ready by ${readableDay(estimated)}.`;
}));

app.post('/api/staff/file-requests/:id/payment/reject', ...staffFile, fileAction(async (client, row, req) => {
  requireOpenForPayment(row);
  if (row.payment_status !== 'proof_submitted') throw new HttpError(409, 'There is no receipt to reject.');
  const reason = cleanText(req.body?.reason, 500);
  if (!reason) throw new HttpError(400, 'Say why the receipt could not be confirmed. The requester will see it.');
  await client.query("update public.file_requests set payment_status = 'awaiting_payment', payment_note = $2, updated_at = now() where id = $1", [row.id, reason]);
  await fileEvent(client, row.id, req.user.id, 'payment_rejected', { reason });
  await audit(client, { actorUserId: req.user.id, action: 'file_payment_rejected', targetType: 'file_request', targetId: row.id, metadata: { reason } });
  return 'Receipt returned to the requester with your reason.';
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

/** Vercel Cron (see vercel.json) calls this once a day with Authorization: Bearer CRON_SECRET. */
app.get('/api/cron/daily', requireDb, async (req, res, next) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Not allowed.' });
  try {
    const files = await runFileRequestMaintenance();
    const retention = await runRetentionMaintenance();
    console.log('[daily-job]', JSON.stringify({ files, retention }));
    res.json({ files, retention });
  } catch (error) { next(error); }
});

function scheduleFileRequestMaintenance() {
  if (!pool || onVercel) return;
  const run = () => runFileRequestMaintenance()
    .then((result) => { if (result.notCollected || result.archived) console.log(`[daily-job] ${result.notCollected} not collected, ${result.archived} archived`); })
    .catch((error) => console.error('[daily-job] failed:', error.message))
    .then(() => runRetentionMaintenance())
    .then((result) => { if (result?.documentsDeleted || result?.dataCopiesExpired) console.log(`[daily-job] ${result.documentsDeleted} documents deleted, ${result.dataCopiesExpired} data copies expired`); })
    .catch((error) => console.error('[daily-job] retention failed:', error.message));
  // Once shortly after startup, then every hour. The job is idempotent, so running it more than daily is safe
  // and keeps it on time even when the prototype server is not running around the clock.
  setTimeout(run, 10_000);
  setInterval(run, 60 * 60 * 1000);
}

/* ------------------------------------------------------------------ announcements and alumni news (Final Draft, Section 11 G) */
// A post is news, an event, an opportunity or an office notice. Staff choose whether it also shows on the public
// site; otherwise only signed-in accounts see it. Posts never name Staff to Users or the public (Section 8.2).

const ANNOUNCEMENT_KINDS = ['news', 'event', 'opportunity', 'office_notice'];
const COVER_MAX_BYTES = 700 * 1024;
const BODY_MAX = 20000;

/** "2026-12-20T09:00" in the office time zone, for the Staff editor's date-time fields. */
function localInputValue(date, timeZone) {
  if (!date) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(date)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function excerptOf(row) {
  if (row.summary) return row.summary;
  const flat = String(row.body || '').replace(/\s+/g, ' ').trim();
  return flat.length > 220 ? `${flat.slice(0, 217).replace(/\s+\S*$/, '')}…` : flat;
}

function announcementView(row, { forStaff = false, full = false, timeZone = 'Asia/Manila' } = {}) {
  const view = {
    id: row.id, kind: row.kind || 'news', title: row.title, summary: row.summary || null, excerpt: excerptOf(row),
    pinned: row.pinned, isPublic: Boolean(row.is_public), publishedAt: row.published_at, updatedAt: row.updated_at,
    edited: Boolean(row.published_at && row.updated_at > row.published_at),
    eventStartsAt: row.event_starts_at || null, eventEndsAt: row.event_ends_at || null, eventLocation: row.event_location || null,
    linkUrl: row.link_url || null, linkLabel: row.link_label || null,
    cover: row.cover_alt ? { url: `/announcements/${row.id}/cover?v=${new Date(row.cover_updated_at).getTime()}`, alt: row.cover_alt } : null
  };
  if (full || forStaff) view.body = row.body;
  // Users and the public see the office as the author; Staff names stay internal.
  if (!forStaff) return { ...view, author: 'Registrar / Alumni Office' };
  return {
    ...view, status: row.status, createdAt: row.created_at, archivedAt: row.archived_at, author: row.author_name || 'Former staff', editor: row.editor_name || null,
    eventStartsLocal: localInputValue(row.event_starts_at, timeZone), eventEndsLocal: localInputValue(row.event_ends_at, timeZone)
  };
}

const COVER_JOIN = 'left join public.announcement_covers cv on cv.announcement_id = a.id';
const POST_SELECT = `select a.*, cv.alt_text as cover_alt, cv.updated_at as cover_updated_at from public.announcements a ${COVER_JOIN}`;
const ANNOUNCEMENT_SELECT = `
  select a.*, cv.alt_text as cover_alt, cv.updated_at as cover_updated_at,
         case when cu.account_status = 'deactivated' then null else ${STAFF_NAME_SQL('c')} end as author_name,
         case when eu.account_status = 'deactivated' then 'Former staff' else ${STAFF_NAME_SQL('e')} end as editor_name
  from public.announcements a ${COVER_JOIN}
  left join public.users cu on cu.id = a.created_by left join public.user_profiles cp on cp.user_id = a.created_by
  left join public.users eu on eu.id = a.updated_by left join public.user_profiles ep on ep.user_id = a.updated_by`;
const FEED_ORDER = 'order by a.pinned desc, a.published_at desc';
const kindFilter = (value) => (ANNOUNCEMENT_KINDS.includes(value) ? value : null);

// Public, read-only: posts Staff marked for the public site. No login needed.
app.get('/api/public/announcements', requireDb, async (req, res, next) => {
  try {
    const kind = kindFilter(req.query.kind);
    const result = await pool.query(`${POST_SELECT} where a.status = 'published' and a.is_public and ($1::text is null or a.kind = $1) ${FEED_ORDER} limit 30`, [kind]);
    res.json({ timeZone: (await getSettings()).time_zone, announcements: result.rows.map((row) => announcementView(row)) });
  } catch (error) { next(error); }
});

app.get('/api/public/announcements/:id', requireDb, async (req, res, next) => {
  try {
    const result = await pool.query(`${POST_SELECT} where a.id = $1 and a.status = 'published' and a.is_public`, [req.params.id]);
    if (!result.rowCount) throw new HttpError(404, 'This post is not available.');
    res.json({ timeZone: (await getSettings()).time_zone, announcement: announcementView(result.rows[0], { full: true }) });
  } catch (error) { next(error); }
});

// Any active, signed-in account can read every published post, public or not, whatever its record status.
app.get('/api/announcements', requireDb, requireAuth, async (req, res, next) => {
  try {
    const kind = kindFilter(req.query.kind);
    const result = await pool.query(`${POST_SELECT} where a.status = 'published' and ($1::text is null or a.kind = $1) ${FEED_ORDER} limit 50`, [kind]);
    res.json({ timeZone: (await getSettings()).time_zone, announcements: result.rows.map((row) => announcementView(row)) });
  } catch (error) { next(error); }
});

app.get('/api/announcements/:id', requireDb, requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(`${POST_SELECT} where a.id = $1 and a.status = 'published'`, [req.params.id]);
    if (!result.rowCount) throw new HttpError(404, 'This post is not available.');
    res.json({ timeZone: (await getSettings()).time_zone, announcement: announcementView(result.rows[0], { full: true }) });
  } catch (error) { next(error); }
});

// Cover photo. Public posts' covers are public; other covers need a signed-in account, and Staff with the
// announcements permission can see covers of drafts while they edit.
app.get('/api/announcements/:id/cover', requireDb, async (req, res, next) => {
  try {
    const result = await pool.query('select a.status, a.is_public, cv.content_type, cv.bytes from public.announcement_covers cv join public.announcements a on a.id = cv.announcement_id where cv.announcement_id = $1', [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Not found' });
    const cover = result.rows[0];
    const isPublic = cover.status === 'published' && cover.is_public;
    if (!isPublic) {
      const user = await currentUser(req);
      const staffView = user && (user.role === 'super_admin' || (user.role === 'staff' && user.announcements)) && user.mfa_verified_at;
      if (!user || (cover.status !== 'published' && !staffView)) return res.status(404).json({ error: 'Not found' });
    }
    res.setHeader('Content-Type', cover.content_type);
    res.setHeader('Cache-Control', isPublic ? 'public, max-age=86400' : 'private, max-age=300');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(cover.bytes);
  } catch (error) { next(error); }
});

const staffAnnouncements = [requireDb, requireAuth, requirePermission('announcements')];

app.get('/api/staff/announcements', ...staffAnnouncements, async (req, res, next) => {
  const view = ['draft', 'published', 'archived'].includes(req.query.view) ? req.query.view : 'published';
  try {
    const timeZone = (await getSettings()).time_zone;
    const result = await pool.query(`${ANNOUNCEMENT_SELECT} where a.status = $1 order by a.pinned desc, coalesce(a.published_at, a.updated_at) desc limit 200`, [view]);
    res.json({ view, timeZone, announcements: result.rows.map((row) => announcementView(row, { forStaff: true, timeZone })) });
  } catch (error) { next(error); }
});

const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function announcementInput(body = {}) {
  const title = cleanText(body.title, 150);
  const text = String(body.body ?? '').trim();
  if (!title) throw new HttpError(400, 'A title is required.');
  if (!text) throw new HttpError(400, 'The post text is required.');
  if (text.length > BODY_MAX) throw new HttpError(400, 'The post is too long (20,000 characters at most).');
  const kind = body.kind === undefined ? 'news' : kindFilter(body.kind);
  if (!kind) throw new HttpError(400, 'Choose a post type.');
  const summary = cleanText(body.summary, 300);
  let eventStarts = null; let eventEnds = null; let eventLocation = null;
  if (kind === 'event') {
    eventStarts = String(body.eventStarts || '').trim();
    eventEnds = String(body.eventEnds || '').trim() || null;
    if (!LOCAL_DATETIME.test(eventStarts)) throw new HttpError(400, 'Enter when the event starts.');
    if (eventEnds && !LOCAL_DATETIME.test(eventEnds)) throw new HttpError(400, 'The end time is not valid.');
    if (eventEnds && eventEnds < eventStarts) throw new HttpError(400, 'The event cannot end before it starts.');
    eventLocation = cleanText(body.eventLocation, 200);
  }
  let linkUrl = String(body.linkUrl || '').trim() || null;
  if (linkUrl) {
    let parsed;
    try { parsed = new URL(linkUrl); } catch { throw new HttpError(400, 'The link must be a full web address, starting with https://'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || linkUrl.length > 500) throw new HttpError(400, 'The link must be a full web address, starting with https://');
    linkUrl = parsed.href;
  }
  const linkLabel = linkUrl ? cleanText(body.linkLabel, 60) : null;
  return { title, body: text, kind, summary, isPublic: body.isPublic === true, eventStarts, eventEnds, eventLocation, linkUrl, linkLabel };
}

// Event times arrive as the office's local time and are stored as timestamps in that time zone.
const POST_FIELDS = `kind = $3, summary = $4, is_public = $5,
  event_starts_at = ($6::timestamp at time zone $11), event_ends_at = ($7::timestamp at time zone $11), event_location = $8, link_url = $9, link_label = $10`;
const postParams = (input, timeZone) => [input.kind, input.summary, input.isPublic, input.eventStarts, input.eventEnds, input.eventLocation, input.linkUrl, input.linkLabel, timeZone];

app.post('/api/staff/announcements', ...staffAnnouncements, async (req, res, next) => {
  try {
    const input = announcementInput(req.body);
    const publish = req.body?.publish === true;
    const timeZone = (await getSettings()).time_zone;
    const row = await withTransaction(async (client) => {
      const created = (await client.query(`insert into public.announcements (title, body, status, pinned, created_by, updated_by, published_at) values ($1,$2,$3,$4,$5,$5,$6) returning id`,
        [input.title, input.body, publish ? 'published' : 'draft', req.body?.pinned === true, req.user.id, publish ? new Date() : null])).rows[0];
      await client.query(`update public.announcements set ${POST_FIELDS} where id = $1 and $2::text is not null`, [created.id, 'new', ...postParams(input, timeZone)]);
      await audit(client, { actorUserId: req.user.id, action: publish ? 'announcement_published' : 'announcement_drafted', targetType: 'announcement', targetId: created.id, metadata: { title: input.title, kind: input.kind, public: input.isPublic } });
      return (await client.query(`${ANNOUNCEMENT_SELECT} where a.id = $1`, [created.id])).rows[0];
    });
    res.status(201).json({ message: publish ? 'Post published.' : 'Draft saved.', announcement: announcementView(row, { forStaff: true, timeZone }) });
  } catch (error) { next(error); }
});

app.put('/api/staff/announcements/:id', ...staffAnnouncements, async (req, res, next) => {
  try {
    const input = announcementInput(req.body);
    const timeZone = (await getSettings()).time_zone;
    await withTransaction(async (client) => {
      const found = await client.query('select status from public.announcements where id = $1 for update', [req.params.id]);
      if (!found.rowCount) throw new HttpError(404, 'Post not found.');
      if (found.rows[0].status === 'archived') throw new HttpError(409, 'Archived posts cannot be edited.');
      await client.query(`update public.announcements set title = $12, body = $2, ${POST_FIELDS}, updated_by = $13, updated_at = now() where id = $1`,
        [req.params.id, input.body, ...postParams(input, timeZone), input.title, req.user.id]);
      await audit(client, { actorUserId: req.user.id, action: 'announcement_edited', targetType: 'announcement', targetId: req.params.id, metadata: { status: found.rows[0].status, kind: input.kind, public: input.isPublic } });
    });
    res.json({ message: 'Post saved.' });
  } catch (error) { next(error); }
});

/** The file's own first bytes decide its type; the name or the browser's claim does not. */
function imageTypeOf(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// Cover photo: sent as base64 JSON after the browser has resized it (at most 700 KB).
app.put('/api/staff/announcements/:id/cover', ...staffAnnouncements, async (req, res, next) => {
  try {
    const alt = cleanText(req.body?.alt, 200);
    if (!alt) throw new HttpError(400, 'Describe the photo for people who cannot see it.');
    let bytes = null;
    if (req.body?.data !== undefined) {
      bytes = Buffer.from(String(req.body.data), 'base64');
      if (!bytes.length) throw new HttpError(400, 'Choose a photo.');
      if (bytes.length > COVER_MAX_BYTES) throw new HttpError(413, 'The photo is too large. Choose a smaller one.');
    }
    const contentType = bytes ? imageTypeOf(bytes) : null;
    if (bytes && !contentType) throw new HttpError(400, 'Use a JPEG, PNG or WebP photo.');
    await withTransaction(async (client) => {
      const found = await client.query('select status from public.announcements where id = $1 for update', [req.params.id]);
      if (!found.rowCount) throw new HttpError(404, 'Post not found.');
      if (found.rows[0].status === 'archived') throw new HttpError(409, 'Archived posts cannot be edited.');
      if (bytes) {
        await client.query(`insert into public.announcement_covers (announcement_id, content_type, bytes, alt_text, uploaded_by) values ($1,$2,$3,$4,$5)
          on conflict (announcement_id) do update set content_type = excluded.content_type, bytes = excluded.bytes, alt_text = excluded.alt_text, uploaded_by = excluded.uploaded_by, updated_at = now()`,
          [req.params.id, contentType, bytes, alt, req.user.id]);
      } else {
        const updated = await client.query('update public.announcement_covers set alt_text = $2 where announcement_id = $1', [req.params.id, alt]);
        if (!updated.rowCount) throw new HttpError(400, 'Choose a photo.');
      }
      await audit(client, { actorUserId: req.user.id, action: bytes ? 'announcement_cover_set' : 'announcement_cover_described', targetType: 'announcement', targetId: req.params.id, metadata: bytes ? { byteSize: bytes.length, contentType } : {} });
    });
    res.json({ message: bytes ? 'Cover photo saved.' : 'Photo description saved.' });
  } catch (error) { next(error); }
});

app.delete('/api/staff/announcements/:id/cover', ...staffAnnouncements, async (req, res, next) => {
  try {
    await withTransaction(async (client) => {
      const found = await client.query('select status from public.announcements where id = $1 for update', [req.params.id]);
      if (!found.rowCount) throw new HttpError(404, 'Post not found.');
      if (found.rows[0].status === 'archived') throw new HttpError(409, 'Archived posts cannot be edited.');
      const removed = await client.query('delete from public.announcement_covers where announcement_id = $1', [req.params.id]);
      if (removed.rowCount) await audit(client, { actorUserId: req.user.id, action: 'announcement_cover_removed', targetType: 'announcement', targetId: req.params.id });
    });
    res.json({ message: 'Cover photo removed.' });
  } catch (error) { next(error); }
});

// publish / unpublish (back to draft) / archive / pin / unpin
const ANNOUNCEMENT_ACTIONS = {
  publish: { from: ['draft'], sql: "status = 'published', published_at = now()", done: 'published', message: 'Post published.' },
  unpublish: { from: ['published'], sql: "status = 'draft', pinned = false", done: 'unpublished', message: 'Post unpublished. It is a draft again.' },
  archive: { from: ['draft', 'published'], sql: "status = 'archived', pinned = false, archived_at = now()", done: 'archived', message: 'Post archived.' },
  pin: { from: ['published'], sql: 'pinned = true', done: 'pinned', message: 'Post pinned to the top.' },
  unpin: { from: ['published'], sql: 'pinned = false', done: 'unpinned', message: 'Post unpinned.' }
};

app.post('/api/staff/announcements/:id/:action', ...staffAnnouncements, async (req, res, next) => {
  const action = ANNOUNCEMENT_ACTIONS[req.params.action];
  if (!action) return res.status(404).json({ error: 'Not found' });
  try {
    await withTransaction(async (client) => {
      const found = await client.query('select status from public.announcements where id = $1 for update', [req.params.id]);
      if (!found.rowCount) throw new HttpError(404, 'Post not found.');
      if (!action.from.includes(found.rows[0].status)) throw new HttpError(409, `This post cannot be ${action.done} while it is ${found.rows[0].status}.`);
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
    fullDay: row.full_day, kind: row.kind || (row.full_day ? 'full_day' : 'open_only'),
    openTime: row.open_time ? String(row.open_time).slice(0, 5) : null, closeTime: row.close_time ? String(row.close_time).slice(0, 5) : null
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
  select c.*, case when au.account_status = 'deactivated' then null else ${STAFF_NAME_SQL('a')} end as author_name,
         case when eu.account_status = 'deactivated' then 'Former staff' else ${STAFF_NAME_SQL('e')} end as editor_name,
         (select count(*)::int from public.file_requests fr where fr.status = 'ready_for_pickup' and c.full_day and fr.pickup_date between c.start_date and c.end_date) as affected_pickups
  from public.office_closure_days c
  left join public.users au on au.id = c.created_by left join public.user_profiles ap on ap.user_id = c.created_by
  left join public.users eu on eu.id = c.updated_by left join public.user_profiles ep on ep.user_id = c.updated_by`;

// Public, read-only (landing page): office hours, the next published closures, processing time and fees.
// No login needed, so it returns settings and closure dates only: no notes, authors or personal data.
app.get('/api/public/office-info', requireDb, async (_req, res, next) => {
  try {
    const settings = await getSettings();
    const today = officeToday(settings);
    const result = await pool.query("select title, start_date, end_date, full_day, kind, open_time, close_time from public.office_closure_days where status = 'published' and end_date >= $1 order by start_date limit 5", [today]);
    res.json({
      today, timeZone: settings.time_zone, officeHours: settings.office_hours, processingDays: Number(settings.processing_days) || 10,
      fees: { transcript: feePerCopy(settings, 'transcript'), certificate_of_graduation: feePerCopy(settings, 'certificate_of_graduation') },
      closures: result.rows.map((row) => { const { id, details, ...view } = closureView(row); return view; })
    });
  } catch (error) { next(error); }
});

// Users: current and upcoming published closures, plus office hours.
app.get('/api/closure-days', requireDb, requireAuth, async (_req, res, next) => {
  try {
    const settings = await getSettings();
    const today = officeToday(settings);
    const result = await pool.query("select * from public.office_closure_days where status = 'published' and end_date >= $1 order by start_date limit 100", [today]);
    res.json({ today, timeZone: settings.time_zone, officeHours: settings.office_hours, closures: result.rows.map((row) => closureView(row)) });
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
  // kind: full_day (closed), open_only (open only between the times), closed_between (unavailable between the times).
  const kind = ['full_day', 'open_only', 'closed_between'].includes(body.kind) ? body.kind : body.fullDay === false ? 'open_only' : 'full_day';
  const fullDay = kind === 'full_day';
  const openTime = fullDay ? null : String(body.openTime || '');
  const closeTime = fullDay ? null : String(body.closeTime || '');
  const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  if (!title) throw new HttpError(400, 'Enter a title or reason, such as a holiday or office maintenance.');
  if (!isDate(startDate) || !isDate(endDate)) throw new HttpError(400, 'Choose valid dates.');
  if (endDate < startDate) throw new HttpError(400, 'The end date cannot be before the start date.');
  if (Date.parse(endDate) - Date.parse(startDate) > 60 * 24 * 60 * 60 * 1000) throw new HttpError(400, 'A closure can cover at most 60 days. Split longer periods.');
  if (!fullDay) {
    const isTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    if (!isTime(openTime) || !isTime(closeTime)) throw new HttpError(400, kind === 'closed_between' ? 'Enter when the office is unavailable, from and until.' : 'Enter the opening and closing times, or mark it as a full-day closure.');
    if (closeTime <= openTime) throw new HttpError(400, kind === 'closed_between' ? 'The "until" time must be after the "from" time.' : 'The closing time must be after the opening time.');
  }
  return { title, details, startDate, endDate, kind, fullDay, openTime, closeTime, today: officeToday(settings) };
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
      const created = (await client.query(`insert into public.office_closure_days (title, details, start_date, end_date, full_day, open_time, close_time, status, created_by, updated_by, published_at, kind)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11) returning *`, [input.title, input.details, input.startDate, input.endDate, input.fullDay, input.openTime, input.closeTime, publish ? 'published' : 'draft', req.user.id, publish ? new Date() : null, input.kind])).rows[0];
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
      const updated = (await client.query(`update public.office_closure_days set title=$2, details=$3, start_date=$4, end_date=$5, full_day=$6, open_time=$7, close_time=$8, updated_by=$9, kind=$10, updated_at=now() where id=$1 returning *`,
        [row.id, input.title, input.details, input.startDate, input.endDate, input.fullDay, input.openTime, input.closeTime, req.user.id, input.kind])).rows[0];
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

/* ------------------------------------------------------------------ Phase 5: data rights and account maintenance */

// Staff-controlled fields a user can ask to correct (Final Draft, Section 9.2). Name and date-of-birth changes need a document.
const CORRECTION_FIELDS = {
  firstName: { label: 'First name', column: 'first_name', document: true },
  middleName: { label: 'Middle name', column: 'middle_name', document: true },
  lastName: { label: 'Last name', column: 'last_name', document: true },
  nameSuffix: { label: 'Suffix', column: 'name_suffix', document: true },
  formerOrMaidenName: { label: 'Former or maiden name', column: 'former_or_maiden_name', document: true },
  dateOfBirth: { label: 'Date of birth', column: 'date_of_birth', document: true },
  studentAlumniId: { label: 'Student / alumni ID', column: 'student_alumni_id', document: false },
  academicStatus: { label: 'Status (graduating student or alumnus)', column: 'academic_status', document: false },
  collegeDepartmentProgram: { label: 'College / department and program', column: 'college_department_program', document: false },
  yearAdmitted: { label: 'Year admitted', column: 'year_admitted', document: false },
  graduationYear: { label: 'Graduation year', column: 'graduation_year', document: false }
};

async function nextAccountReference(client) {
  const sequence = (await client.query("select nextval('public.account_request_reference_seq') as value")).rows[0].value;
  return `AR-${new Date().getUTCFullYear()}-${String(sequence).padStart(6, '0')}`;
}

async function createAccountRequest(client, userId, type, userMessage = null) {
  const reference = await nextAccountReference(client);
  const request = (await client.query('insert into public.account_requests (reference_number, user_id, request_type, status, user_message) values ($1,$2,$3,$4,$5) returning *', [reference, userId, type, 'pending', userMessage])).rows[0];
  await requestEvent(client, request.id, userId, null, 'pending');
  return request;
}

async function hasOpenRequest(client, userId, type) {
  return (await client.query('select 1 from public.account_requests where user_id = $1 and request_type = $2 and status = any($3) limit 1', [userId, type, OPEN_REVIEW_STATUSES])).rowCount > 0;
}

/* ---- account settings: overview, password, email change (Final Draft, Sections 5.9 and 12 B) */

app.get('/api/account', requireDb, requireAuth, async (req, res, next) => {
  try {
    const row = (await pool.query('select email, pending_email, created_at from public.users where id = $1', [req.user.id])).rows[0];
    res.json({
      email: row.email, pendingEmail: row.pending_email, createdAt: row.created_at,
      deletionBlockers: await deletionBlockers(pool, req.user.id),
      openDeletion: await hasOpenRequest(pool, req.user.id, 'deletion'),
      openDataCopy: await hasOpenRequest(pool, req.user.id, 'data_copy')
    });
  } catch (error) { next(error); }
});

app.post('/api/account/password', requireDb, requireAuth, async (req, res, next) => {
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 12) return res.status(400).json({ error: 'The new password must be at least 12 characters.' });
  try {
    await withTransaction(async (client) => {
      await confirmOwnPassword(client, req.user.id, req.body?.currentPassword);
      await client.query('update public.users set password_hash = $2, updated_at = now() where id = $1', [req.user.id, hashPassword(newPassword)]);
      // Other devices are logged out; this session stays (Final Draft, Section 5.8).
      await client.query('delete from public.auth_sessions where user_id = $1 and token_hash <> $2', [req.user.id, hashToken(parseCookies(req).sr_session)]);
      await audit(client, { actorUserId: req.user.id, action: 'password_changed', targetType: 'user', targetId: req.user.id });
    });
    res.json({ message: 'Password changed. Other devices were logged out.' });
  } catch (error) { next(error); }
});

app.post('/api/account/email', requireDb, requireAuth, async (req, res, next) => {
  if (emailOff) return res.status(503).json({ error: 'Changing your email needs a confirmation email, which is not available yet. Contact the Registrar / Alumni Office.', code: 'EMAIL_UNAVAILABLE' });
  const newEmail = normalizeEmail(req.body?.newEmail);
  if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail) || newEmail.length > 254) return res.status(400).json({ error: 'Enter a valid email address.' });
  try {
    const token = makeToken();
    await withTransaction(async (client) => {
      await confirmOwnPassword(client, req.user.id, req.body?.currentPassword);
      const current = (await client.query('select email from public.users where id = $1 for update', [req.user.id])).rows[0];
      if (newEmail === current.email) throw new HttpError(400, 'That is already your email address.');
      if ((await client.query('select 1 from public.users where email = $1', [newEmail])).rowCount) throw new HttpError(409, 'That email address is already used by another account.');
      // The old address stays the login until the new one is verified; an earlier unused link stops working.
      await client.query('update public.users set pending_email = $2, updated_at = now() where id = $1', [req.user.id, newEmail]);
      await client.query("update public.email_action_tokens set consumed_at = now() where user_id = $1 and action = 'email_change' and consumed_at is null", [req.user.id]);
      await client.query("insert into public.email_action_tokens (user_id, token_hash, action, expires_at) values ($1, $2, 'email_change', now() + interval '24 hours')", [req.user.id, hashToken(token)]);
      await audit(client, { actorUserId: req.user.id, action: 'email_change_requested', targetType: 'user', targetId: req.user.id, personal: { oldEmail: current.email, newEmail }, subjectUserId: req.user.id });
    });
    await sendEmail({ to: newEmail, type: 'email_change_verification', link: `${clientOrigin}/confirm-email?token=${token}` });
    res.json({ message: `Verification link sent to ${newEmail}. Your current email stays in use until you open it.`, pendingEmail: newEmail });
  } catch (error) { next(error); }
});

app.delete('/api/account/email/pending', requireDb, requireAuth, async (req, res, next) => {
  try {
    await withTransaction(async (client) => {
      const found = await client.query('update public.users set pending_email = null, updated_at = now() where id = $1 and pending_email is not null returning id', [req.user.id]);
      if (!found.rowCount) throw new HttpError(404, 'There is no pending email change.');
      await client.query("update public.email_action_tokens set consumed_at = now() where user_id = $1 and action = 'email_change' and consumed_at is null", [req.user.id]);
      await audit(client, { actorUserId: req.user.id, action: 'email_change_cancelled', targetType: 'user', targetId: req.user.id });
    });
    res.json({ message: 'Pending email change cancelled.' });
  } catch (error) { next(error); }
});

app.post('/api/auth/confirm-email-change', requireDb, async (req, res, next) => {
  const tokenHash = hashToken(req.body?.token);
  try {
    const { oldEmail, newEmail } = await withTransaction(async (client) => {
      const found = await client.query("select id, user_id from public.email_action_tokens where token_hash = $1 and action = 'email_change' and consumed_at is null and expires_at > now() for update", [tokenHash]);
      if (!found.rowCount) throw new HttpError(400, 'This email change link is invalid or expired.');
      const { id: tokenId, user_id: userId } = found.rows[0];
      const user = (await client.query('select email, pending_email, account_status from public.users where id = $1 for update', [userId])).rows[0];
      if (user.account_status !== 'active') throw new HttpError(403, 'This account is not active.');
      if (!user.pending_email) throw new HttpError(400, 'This email change was cancelled.');
      if ((await client.query('select 1 from public.users where email = $1 and id <> $2', [user.pending_email, userId])).rowCount) throw new HttpError(409, 'That email address is now used by another account.');
      await client.query('update public.users set email = pending_email, pending_email = null, updated_at = now() where id = $1', [userId]);
      await client.query('update public.email_action_tokens set consumed_at = now() where id = $1', [tokenId]);
      await audit(client, { actorUserId: userId, action: 'email_changed', targetType: 'user', targetId: userId, personal: { oldEmail: user.email, newEmail: user.pending_email }, subjectUserId: userId });
      return { oldEmail: user.email, newEmail: user.pending_email };
    });
    // The owner of the old address is told the change happened (Final Draft, Section 5.9).
    await sendEmail({ to: oldEmail, type: 'email_changed_notice', link: `${clientOrigin}/` });
    res.json({ message: `Your email is now ${newEmail}. Use it the next time you log in.` });
  } catch (error) { next(error); }
});

/* ---- correction requests (Final Draft, Section 9.2) */

app.post('/api/corrections', requireDb, requireAuth, async (req, res, next) => {
  const field = String(req.body?.field || '');
  const spec = CORRECTION_FIELDS[field];
  const reason = cleanText(req.body?.reason, 1000);
  const documentId = req.body?.documentId || null;
  if (!spec) return res.status(400).json({ error: 'Choose the field to correct.' });
  if (!reason) return res.status(400).json({ error: 'Give a reason for the correction.' });
  try {
    const request = await withTransaction(async (client) => {
      const status = (await client.query('select record_status from public.users where id = $1 for update', [req.user.id])).rows[0].record_status;
      if (status !== 'approved') throw new HttpError(409, 'Correction requests are for approved records. Before approval, edit your record directly.');
      const current = recordView((await client.query('select * from public.user_records where user_id = $1', [req.user.id])).rows[0]);
      const merged = recordPayload({ ...current, [field]: req.body?.requestedValue });
      const formatError = recordFormatError(merged);
      if (formatError) throw new HttpError(400, formatError);
      const requested = merged[field];
      if ((requested === null || requested === '') && REQUIRED_RECORD_FIELDS.includes(field)) throw new HttpError(400, 'This field cannot be left empty.');
      if (String(requested ?? '') === String(current[field] ?? '')) throw new HttpError(400, 'The new value is the same as the current one.');
      const pending = await client.query('select 1 from public.account_requests ar join public.correction_details cd on cd.request_id = ar.id where ar.user_id = $1 and cd.field = $2 and ar.status = any($3)', [req.user.id, field, OPEN_REVIEW_STATUSES]);
      if (pending.rowCount) throw new HttpError(409, `You already have a pending correction for ${spec.label.toLowerCase()}.`);
      if (spec.document && !documentId) throw new HttpError(400, 'A supporting document is required for a name or date-of-birth change.');
      if (documentId) {
        const doc = await client.query("select 1 from public.supporting_documents where id = $1 and user_id = $2 and purpose = 'correction' and request_id is null and deleted_at is null for update", [documentId, req.user.id]);
        if (!doc.rowCount) throw new HttpError(400, 'The supporting document was not found. Upload it again.');
      }
      const created = await createAccountRequest(client, req.user.id, 'correction');
      await client.query('insert into public.correction_details (request_id, field, old_value, requested_value, reason, document_id) values ($1,$2,$3,$4,$5,$6)', [created.id, field, current[field] === null ? null : String(current[field]), requested === null ? null : String(requested), reason, documentId]);
      if (documentId) await client.query('update public.supporting_documents set request_id = $2 where id = $1', [documentId, created.id]);
      await audit(client, { actorUserId: req.user.id, action: 'correction_requested', targetType: 'account_request', targetId: created.id, metadata: { reference: created.reference_number, field, withDocument: Boolean(documentId) } });
      return created;
    });
    res.status(201).json({ message: `Correction request ${request.reference_number} sent to Staff.`, referenceNumber: request.reference_number });
  } catch (error) { next(error); }
});

app.post('/api/staff/account-requests/:id/correction', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const decision = String(req.body?.decision || '');
  const reason = cleanText(req.body?.reason, 1000);
  if (!['applied', 'declined'].includes(decision)) return res.status(400).json({ error: 'Decision must be applied or declined.' });
  if (decision === 'declined' && !reason) return res.status(400).json({ error: 'A reason is required to decline a correction.' });
  try {
    await withTransaction(async (client) => {
      const request = await loadAccountRequest(client, req.params.id, req.user.id, { lock: true, type: 'correction' });
      requireOpen(request);
      const details = (await client.query('select * from public.correction_details where request_id = $1 for update', [request.id])).rows[0];
      if (decision === 'applied') {
        const status = (await client.query('select record_status from public.users where id = $1 for update', [request.user_id])).rows[0].record_status;
        if (status !== 'approved') throw new HttpError(409, 'The record is no longer approved, so the correction cannot be applied now.');
        const current = recordView((await client.query('select * from public.user_records where user_id = $1 for update', [request.user_id])).rows[0]);
        const merged = recordPayload({ ...current, [details.field]: details.requested_value });
        const formatError = recordFormatError(merged);
        if (formatError) throw new HttpError(409, formatError);
        const { column } = CORRECTION_FIELDS[details.field];
        await client.query(`update public.user_records set ${column} = $2, updated_at = now() where user_id = $1`, [request.user_id, merged[details.field]]);
        if (['firstName', 'lastName'].includes(details.field)) await syncProfileName(client, request.user_id, merged);
        const oldValue = current[details.field] === null ? null : String(current[details.field]);
        await client.query('update public.correction_details set old_value = $2 where request_id = $1', [request.id, oldValue]);
        await decideRequest(client, request, req.user.id, 'applied', reason);
        // Old value, new value, Staff member, and reason are logged (Final Draft, Section 9.2); the values sit in the erasable side table.
        await audit(client, { actorUserId: req.user.id, action: 'correction_applied', targetType: 'account_request', targetId: request.id, metadata: { reference: request.reference_number, field: details.field, subjectUserId: request.user_id }, personal: { field: details.field, oldValue, newValue: details.requested_value, userReason: details.reason }, subjectUserId: request.user_id });
      } else {
        await decideRequest(client, request, req.user.id, 'declined', reason);
        await audit(client, { actorUserId: req.user.id, action: 'correction_declined', targetType: 'account_request', targetId: request.id, metadata: { reference: request.reference_number, field: details.field, reason, subjectUserId: request.user_id } });
      }
    });
    res.json({ message: decision === 'applied' ? 'Correction applied to the record.' : 'Correction declined. The user can see your reason.' });
  } catch (error) { next(error); }
});

/* ---- copy of my data (Final Draft, Section 9.4) */

async function buildDataExport(client, userId) {
  const account = (await client.query('select u.email, u.pending_email, u.role, u.account_status, u.record_status, u.email_verified_at, u.created_at, p.first_name, p.last_name from public.users u left join public.user_profiles p on p.user_id = u.id where u.id = $1', [userId])).rows[0];
  const record = recordView((await client.query('select * from public.user_records where user_id = $1', [userId])).rows[0]);
  const consents = await client.query('select notice_version, consented_at from public.consent_records where user_id = $1 order by consented_at', [userId]);
  const requests = await client.query(`${ACCOUNT_REQUEST_SELECT} where ar.user_id = $1 order by ar.created_at`, [userId]);
  const requestEvents = await client.query('select e.* from public.account_request_events e join public.account_requests r on r.id = e.request_id where r.user_id = $1 order by e.created_at, e.id', [userId]);
  const files = await client.query('select * from public.file_requests where user_id = $1 order by created_at', [userId]);
  const fileEvents = await client.query('select e.* from public.file_request_events e join public.file_requests r on r.id = e.request_id where r.user_id = $1 order by e.created_at, e.id', [userId]);
  const documents = await client.query('select document_type, original_filename, uploaded_at, purpose, deleted_at from public.supporting_documents where user_id = $1 order by uploaded_at', [userId]);
  if (record) { delete record.id; delete record.userId; }
  return {
    generatedAt: new Date().toISOString(),
    about: 'A copy of the personal data Scholars Records (Registrar / Alumni Office) holds about you. Staff names and internal notes are not included. Supporting document files are listed but not included.',
    account: { email: account.email, pendingEmail: account.pending_email, firstName: account.first_name, lastName: account.last_name, role: account.role, accountStatus: account.account_status, recordStatus: account.record_status, emailVerifiedAt: account.email_verified_at, createdAt: account.created_at },
    record,
    consents: consents.rows.map((row) => ({ noticeVersion: row.notice_version, consentedAt: row.consented_at })),
    accountRequests: requests.rows.map((row) => { const view = userRequestView(row, requestEvents.rows.filter((event) => event.request_id === row.id)); delete view.id; delete view.dataExport; return view; }),
    fileRequests: files.rows.map((row) => { const view = userFileRequestView(row, fileEvents.rows.filter((event) => event.request_id === row.id)); delete view.id; return view; }),
    supportingDocuments: documents.rows.map((row) => ({ documentType: DOCUMENT_TYPES[row.document_type] || row.document_type, filename: row.original_filename, purpose: row.purpose, uploadedAt: row.uploaded_at, deletedAt: row.deleted_at }))
  };
}

app.post('/api/account-requests/data-copy', requireDb, requireAuth, async (req, res, next) => {
  try {
    const request = await withTransaction(async (client) => {
      await client.query('select 1 from public.users where id = $1 for update', [req.user.id]);
      if (await hasOpenRequest(client, req.user.id, 'data_copy')) throw new HttpError(409, 'You already have a pending copy-of-my-data request.');
      const created = await createAccountRequest(client, req.user.id, 'data_copy');
      await audit(client, { actorUserId: req.user.id, action: 'data_copy_requested', targetType: 'account_request', targetId: created.id, metadata: { reference: created.reference_number } });
      return created;
    });
    res.status(201).json({ message: `Request ${request.reference_number} sent. Your copy will appear in My Requests once Staff complete it.` });
  } catch (error) { next(error); }
});

app.post('/api/staff/account-requests/:id/data-copy', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  try {
    const days = await withTransaction(async (client) => {
      const request = await loadAccountRequest(client, req.params.id, req.user.id, { lock: true, type: 'data_copy' });
      requireOpen(request);
      const user = (await client.query('select account_status from public.users where id = $1', [request.user_id])).rows[0];
      if (user.account_status === 'deactivated') throw new HttpError(409, 'This account was deleted.');
      const settings = await getSettings(client);
      const copyDays = Number(settings.data_copy_days);
      const content = await buildDataExport(client, request.user_id);
      await client.query('insert into public.data_exports (request_id, user_id, content, expires_at) values ($1, $2, $3, now() + make_interval(days => $4::int))', [request.id, request.user_id, JSON.stringify(content), copyDays]);
      await decideRequest(client, request, req.user.id, 'completed');
      await audit(client, { actorUserId: req.user.id, action: 'data_copy_completed', targetType: 'account_request', targetId: request.id, metadata: { reference: request.reference_number, availableDays: copyDays, subjectUserId: request.user_id } });
      return copyDays;
    });
    res.json({ message: `Copy prepared. The user can download it from My Requests for ${days} days.` });
  } catch (error) { next(error); }
});

app.get('/api/data-exports/:requestId', requireDb, requireAuth, async (req, res, next) => {
  try {
    const found = await withTransaction(async (client) => {
      const row = (await client.query('select de.*, ar.reference_number from public.data_exports de join public.account_requests ar on ar.id = de.request_id where de.request_id = $1 and de.user_id = $2', [req.params.requestId, req.user.id])).rows[0];
      if (!row) throw new HttpError(404, 'This copy is not available.');
      if (new Date(row.expires_at) <= new Date()) throw new HttpError(410, 'This copy has expired. You can request a new one.');
      await client.query('update public.data_exports set downloaded_at = now() where id = $1', [row.id]);
      await audit(client, { actorUserId: req.user.id, action: 'data_copy_downloaded', targetType: 'account_request', targetId: row.request_id });
      return row;
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="scholars-records-${found.reference_number}.json"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(found.content, null, 2));
  } catch (error) { next(error); }
});

/* ---- account deletion as anonymization (Final Draft, Section 9.3) */

app.post('/api/account-requests/deletion', requireDb, requireAuth, async (req, res, next) => {
  const message = cleanText(req.body?.message, 1000);
  try {
    const request = await withTransaction(async (client) => {
      await confirmOwnPassword(client, req.user.id, req.body?.currentPassword);
      await client.query('select 1 from public.users where id = $1 for update', [req.user.id]);
      const blockers = await deletionBlockers(client, req.user.id);
      if (blockers.length) throw new HttpError(409, blockers[0], { blockers });
      if (await hasOpenRequest(client, req.user.id, 'deletion')) throw new HttpError(409, 'You already have a pending deletion request.');
      const created = await createAccountRequest(client, req.user.id, 'deletion', message);
      await audit(client, { actorUserId: req.user.id, action: 'deletion_requested', targetType: 'account_request', targetId: created.id, metadata: { reference: created.reference_number } });
      return created;
    });
    res.status(201).json({ message: `Deletion request ${request.reference_number} sent to Staff. You can keep using your account until it is completed.` });
  } catch (error) { next(error); }
});

/**
 * Erases a person's data and keeps the account row and history (Final Draft, Section 9.3).
 * Runs inside the caller's transaction; supporting document files are deleted from storage before it commits,
 * so a storage failure rolls everything back and the deletion can simply be retried.
 */
async function anonymizeUser(client, userId, { keepRequestId, actorUserId }) {
  const before = (await client.query('select email, pending_email from public.users where id = $1 for update', [userId])).rows[0];
  const docs = await client.query('select storage_path from public.supporting_documents where user_id = $1', [userId]);
  await client.query(`update public.users set email = 'deleted-' || id || '@deleted.invalid', pending_email = null, password_hash = '!deleted',
    account_status = 'deactivated', role = 'user', resubmission_blocked = false, resubmission_block_reason = null,
    suspension_reason = null, suspended_at = null, suspended_by = null, updated_at = now() where id = $1`, [userId]);
  await client.query("update public.user_profiles set first_name = 'Deleted', last_name = 'user', updated_at = now() where user_id = $1", [userId]);
  await client.query('delete from public.user_records where user_id = $1', [userId]);
  await client.query("update public.supporting_documents set original_filename = 'deleted', deleted_at = coalesce(deleted_at, now()) where user_id = $1", [userId]);
  await client.query('update public.account_requests set user_message = null where user_id = $1', [userId]);
  await client.query('update public.correction_details set old_value = null, requested_value = null, reason = null where request_id in (select id from public.account_requests where user_id = $1)', [userId]);
  // Other open account requests close; reference numbers and history stay.
  const open = await client.query('select id, status from public.account_requests where user_id = $1 and status = any($2) and id <> $3 for update', [userId, [...OPEN_REVIEW_STATUSES, 'needs_correction'], keepRequestId]);
  for (const row of open.rows) {
    await client.query("update public.account_requests set status = 'cancelled', staff_reason = 'Account deleted', decided_at = now(), updated_at = now() where id = $1", [row.id]);
    await requestEvent(client, row.id, actorUserId, row.status, 'cancelled', 'Account deleted');
  }
  await client.query("update public.file_requests set purpose = null, description = case when description is null then null else '[deleted]' end, payment_reference = case when payment_reference is null then null else '[deleted]' end, updated_at = now() where user_id = $1", [userId]);
  await client.query('delete from public.data_exports where user_id = $1', [userId]);
  await client.query('delete from public.auth_sessions where user_id = $1', [userId]);
  await client.query('delete from public.email_action_tokens where user_id = $1', [userId]);
  await client.query('update public.staff_assignments set position_title = null where user_id = $1', [userId]);
  await client.query('delete from public.audit_personal_details where subject_user_id = $1', [userId]);
  // Staff notes about the person can hold personal details, so they go too.
  await client.query('delete from public.account_request_notes where request_id in (select id from public.account_requests where user_id = $1)', [userId]);
  const paths = docs.rows.map((row) => row.storage_path);
  if (paths.length) {
    if (!storageConfigured) throw new HttpError(503, 'Document storage is not configured, so the documents cannot be deleted. Nothing was changed.');
    await storageRequest('DELETE', `object/${documentsBucket}`, { body: JSON.stringify({ prefixes: paths }), headers: { 'Content-Type': 'application/json' } });
  }
  return { emails: [before.email, before.pending_email].filter(Boolean), documentsDeleted: paths.length, requestsClosed: open.rowCount };
}

/** Simulated mail only: the Dev Outbox stands in for a mailbox, so the person's messages go too. */
async function scrubOutbox(emails) {
  if (emailMode !== 'simulated' || !emails.length) return;
  const outbox = await readOutbox();
  await writeOutbox(outbox.filter((entry) => !emails.includes(entry.to)));
}

app.post('/api/staff/account-requests/:id/deletion', requireDb, requireAuth, requirePermission('account_requests'), async (req, res, next) => {
  const decision = String(req.body?.decision || '');
  const reason = cleanText(req.body?.reason, 1000);
  if (!['completed', 'declined'].includes(decision)) return res.status(400).json({ error: 'Decision must be completed or declined.' });
  if (decision === 'declined' && !reason) return res.status(400).json({ error: 'A reason is required to decline a deletion.' });
  try {
    const result = await withTransaction(async (client) => {
      if (decision === 'completed') await confirmOwnPassword(client, req.user.id, req.body?.currentPassword);
      const request = await loadAccountRequest(client, req.params.id, req.user.id, { lock: true, type: 'deletion' });
      requireOpen(request);
      if (decision === 'declined') {
        await decideRequest(client, request, req.user.id, 'declined', reason);
        await audit(client, { actorUserId: req.user.id, action: 'deletion_declined', targetType: 'account_request', targetId: request.id, metadata: { reference: request.reference_number, reason, subjectUserId: request.user_id } });
        return null;
      }
      await client.query('select 1 from public.users where id = $1 for update', [request.user_id]);
      const blockers = await deletionBlockers(client, request.user_id);
      if (blockers.length) throw new HttpError(409, blockers[0], { blockers });
      await decideRequest(client, request, req.user.id, 'completed');
      const erased = await anonymizeUser(client, request.user_id, { keepRequestId: request.id, actorUserId: req.user.id });
      // The deletion is logged without the erased details.
      await audit(client, { actorUserId: req.user.id, action: 'account_deleted', targetType: 'user', targetId: request.user_id, metadata: { reference: request.reference_number, documentsDeleted: erased.documentsDeleted, requestsClosed: erased.requestsClosed } });
      return erased;
    });
    if (result) await scrubOutbox(result.emails).catch((error) => console.error('[outbox] scrub failed', error.message));
    res.json({ message: result ? `Account deleted. ${result.documentsDeleted} document${result.documentsDeleted === 1 ? '' : 's'} removed from storage; history now shows "Deleted user".` : 'Deletion declined. The user can see your reason.' });
  } catch (error) { next(error); }
});

/* ---- audit history (Final Draft, Section 4.1: audit_view; system-wide log for Super Admins) */

const AUDIT_SELECT = `
  select a.id, a.actor_user_id, a.action, a.target_type, a.target_id, a.metadata, a.created_at, d.details,
         case when a.actor_user_id is null then null else ${STAFF_NAME_SQL('')} end as actor_name
  from public.audit_logs a
  left join public.users u on u.id = a.actor_user_id
  left join public.user_profiles p on p.user_id = a.actor_user_id
  left join public.audit_personal_details d on d.audit_log_id = a.id`;

function auditView(row) {
  return { id: Number(row.id), action: row.action, targetType: row.target_type, targetId: row.target_id, metadata: row.metadata, personal: row.details || null, createdAt: row.created_at, actor: row.actor_name || (row.actor_user_id ? 'Unknown account' : 'System') };
}

app.get('/api/staff/audit/users/:userId', requireDb, requireAuth, requirePermission('audit_view'), async (req, res, next) => {
  if (req.params.userId === req.user.id) return res.status(403).json({ error: 'You cannot view the audit history of your own account.' });
  try {
    const entries = await withTransaction(async (client) => {
      const id = req.params.userId;
      const result = await client.query(`${AUDIT_SELECT}
        where (a.target_type = 'user' and a.target_id = $1::text)
           or a.metadata->>'subjectUserId' = $1::text
           or a.actor_user_id = $1::uuid
           or (a.target_type = 'account_request' and a.target_id in (select id::text from public.account_requests where user_id = $1::uuid))
           or (a.target_type = 'file_request' and a.target_id in (select id::text from public.file_requests where user_id = $1::uuid))
           or (a.target_type = 'supporting_document' and a.target_id in (select id::text from public.supporting_documents where user_id = $1::uuid))
        order by a.created_at desc, a.id desc limit 200`, [id]);
      await audit(client, { actorUserId: req.user.id, action: 'audit_history_viewed', targetType: 'user', targetId: id, metadata: { subjectUserId: id } });
      return result.rows.map(auditView);
    });
    res.json({ entries });
  } catch (error) { next(error); }
});

app.get('/api/staff/audit/requests/:type/:id', requireDb, requireAuth, requirePermission('audit_view'), async (req, res, next) => {
  const table = { account_request: 'account_requests', file_request: 'file_requests' }[req.params.type];
  if (!table) return res.status(400).json({ error: 'Unknown request type.' });
  try {
    const entries = await withTransaction(async (client) => {
      const owner = (await client.query(`select user_id from public.${table} where id = $1`, [req.params.id])).rows[0];
      if (!owner) throw new HttpError(404, 'Request not found.');
      if (owner.user_id === req.user.id) throw new HttpError(403, 'You cannot view the audit history of your own request.');
      const result = await client.query(`${AUDIT_SELECT} where a.target_type = $1 and a.target_id = $2 order by a.created_at desc, a.id desc limit 200`, [req.params.type, req.params.id]);
      await audit(client, { actorUserId: req.user.id, action: 'audit_history_viewed', targetType: req.params.type, targetId: req.params.id, metadata: { subjectUserId: owner.user_id } });
      return result.rows.map(auditView);
    });
    res.json({ entries });
  } catch (error) { next(error); }
});

const AUDIT_PAGE_SIZE = 50;

app.get('/api/admin/audit', requireDb, requireAuth, requireRole('super_admin'), async (req, res, next) => {
  const conditions = [];
  const params = [];
  const add = (sql, value) => { params.push(value); conditions.push(sql.replace('$?', `$${params.length}`)); };
  const action = cleanText(req.query.action, 80);
  const targetType = cleanText(req.query.targetType, 40);
  const from = cleanText(req.query.from, 10);
  const to = cleanText(req.query.to, 10);
  const before = Number(req.query.before);
  if ([from, to].some((value) => value && !/^\d{4}-\d{2}-\d{2}$/.test(value))) return res.status(400).json({ error: 'Dates must be YYYY-MM-DD.' });
  if (action) add('a.action = $?', action);
  if (targetType) add('a.target_type = $?', targetType);
  if (from) add("a.created_at >= ($?::date::timestamp at time zone 'Asia/Manila')", from);
  if (to) add("a.created_at < (($?::date + 1)::timestamp at time zone 'Asia/Manila')", to);
  if (Number.isInteger(before) && before > 0) add('a.id < $?', before);
  try {
    const result = await pool.query(`${AUDIT_SELECT} ${conditions.length ? `where ${conditions.join(' and ')}` : ''} order by a.id desc limit ${AUDIT_PAGE_SIZE + 1}`, params);
    const actions = await pool.query('select distinct action from public.audit_logs order by action');
    const rows = result.rows.slice(0, AUDIT_PAGE_SIZE).map(auditView);
    res.json({ entries: rows, nextBefore: result.rowCount > AUDIT_PAGE_SIZE ? rows[rows.length - 1].id : null, actions: actions.rows.map((row) => row.action) });
  } catch (error) { next(error); }
});

/* ---- system settings (Super Admin; Final Draft, Section 17) */

const SETTING_RULES = {
  pickup_window_days: { label: 'Pickup window', min: 1, max: 365 },
  archive_after_days: { label: 'Archive after', min: 0, max: 90 },
  document_retention_days: { label: 'Document retention', min: 1, max: 3650 },
  data_copy_days: { label: 'Data copy availability', min: 1, max: 90 },
  processing_days: { label: 'Processing time', min: 1, max: 60 }
};

function settingsView(settings) {
  return {
    officeHours: settings.office_hours, pickupWindowDays: Number(settings.pickup_window_days), archiveAfterDays: Number(settings.archive_after_days), documentRetentionDays: Number(settings.document_retention_days), dataCopyDays: Number(settings.data_copy_days), timeZone: settings.time_zone,
    processingDays: Number(settings.processing_days), fileRequestFees: { transcript: feePerCopy(settings, 'transcript'), certificate_of_graduation: feePerCopy(settings, 'certificate_of_graduation') },
    paymentInstructions: settings.payment_instructions || '', paymentUrl: settings.payment_url || ''
  };
}

app.get('/api/admin/settings', requireDb, requireAuth, requireRole('super_admin'), async (_req, res, next) => {
  try { res.json({ settings: settingsView(await getSettings()), rules: SETTING_RULES }); } catch (error) { next(error); }
});

app.put('/api/admin/settings', requireDb, requireAuth, requireRole('super_admin'), async (req, res, next) => {
  const body = req.body || {};
  const proposed = {};
  const keyFor = { pickupWindowDays: 'pickup_window_days', archiveAfterDays: 'archive_after_days', documentRetentionDays: 'document_retention_days', dataCopyDays: 'data_copy_days', processingDays: 'processing_days' };
  for (const [field, key] of Object.entries(keyFor)) {
    if (body[field] === undefined) continue;
    const value = Number(body[field]);
    const rule = SETTING_RULES[key];
    if (!Number.isInteger(value) || value < rule.min || value > rule.max) return res.status(400).json({ error: `${rule.label} must be a whole number of days from ${rule.min} to ${rule.max}.` });
    proposed[key] = value;
  }
  if (body.officeHours !== undefined) {
    const input = body.officeHours?.schedule;
    if (!input || typeof input !== 'object') return res.status(400).json({ error: 'Set the office hours for each day.' });
    const schedule = {};
    for (const [day, sessions] of Object.entries(input)) {
      if (!/^[0-6]$/.test(day)) return res.status(400).json({ error: 'Unknown weekday in office hours.' });
      if (!Array.isArray(sessions) || !sessions.length) continue;
      if (sessions.length > 2) return res.status(400).json({ error: 'Each day can have at most two sessions (one break).' });
      for (const [index, session] of sessions.entries()) {
        const [open, close] = Array.isArray(session) ? session : [];
        if (!TIME_PATTERN.test(String(open)) || !TIME_PATTERN.test(String(close)) || close <= open) return res.status(400).json({ error: `Office hours on ${WEEKDAY_NAMES_SERVER[day]} must close after they open.` });
        if (index === 1 && open <= sessions[0][1]) return res.status(400).json({ error: `On ${WEEKDAY_NAMES_SERVER[day]}, the second session must start after the first one ends.` });
      }
      schedule[day] = sessions.map(([open, close]) => [open, close]);
    }
    if (!Object.keys(schedule).length) return res.status(400).json({ error: 'Choose at least one office day.' });
    proposed.office_hours = { schedule };
  }
  if (body.fileRequestFees !== undefined) {
    const fees = {};
    for (const type of ['transcript', 'certificate_of_graduation']) {
      const raw = body.fileRequestFees?.[type];
      if (raw === null || raw === undefined || raw === '') { fees[type] = null; continue; }
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0 || value > 100000 || Math.round(value * 100) !== value * 100) return res.status(400).json({ error: `The ${FILE_REQUEST_TYPES[type]} fee must be an amount in pesos, or left empty for Staff to assess.` });
      fees[type] = value;
    }
    proposed.file_request_fees = fees;
  }
  if (body.paymentInstructions !== undefined) proposed.payment_instructions = cleanText(body.paymentInstructions, 1000) || '';
  if (body.paymentUrl !== undefined) {
    const url = String(body.paymentUrl || '').trim();
    if (url && !/^https:\/\/[^\s]+$/i.test(url)) return res.status(400).json({ error: 'The payment link must start with https://.' });
    proposed.payment_url = url;
  }
  if (!Object.keys(proposed).length) return res.status(400).json({ error: 'Nothing to change.' });
  try {
    const result = await withTransaction(async (client) => {
      await confirmOwnPassword(client, req.user.id, body.currentPassword);
      const current = await getSettings(client);
      current.office_hours = { schedule: current.office_hours.schedule };
      const changes = {};
      for (const [key, value] of Object.entries(proposed)) {
        if (JSON.stringify(current[key]) === JSON.stringify(value)) continue;
        changes[key] = { from: current[key], to: value };
        await client.query('insert into public.app_settings (key, value, updated_at, updated_by) values ($1, $2, now(), $3) on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by', [key, JSON.stringify(value), req.user.id]);
      }
      if (!Object.keys(changes).length) throw new HttpError(400, 'Nothing was changed.');
      await audit(client, { actorUserId: req.user.id, action: 'settings_changed', targetType: 'settings', metadata: { changes } });
      return { settings: settingsView(await getSettings(client)), changed: Object.keys(changes) };
    });
    res.json({ message: `Settings saved (${result.changed.length} changed). They apply immediately.`, ...result });
  } catch (error) { next(error); }
});

/* ---- daily job: document retention and expired data copies (Final Draft, Sections 16 and 17) */

const UNSENT_CORRECTION_UPLOAD_HOURS = 24;

async function runRetentionMaintenance({ retentionDays, actorUserId = null } = {}) {
  return withTransaction(async (client) => {
    await client.query("select pg_advisory_xact_lock(hashtext('scholars-records-retention'))");
    const settings = await getSettings(client);
    const days = Number.isInteger(retentionDays) ? retentionDays : Number(settings.document_retention_days);
    const source = actorUserId ? 'manual_run' : 'daily_job';
    // Documents whose request reached a final decision more than the retention period ago,
    // plus correction uploads that were never sent with a request.
    const due = await client.query(`
      select d.id, d.user_id, d.storage_path, 'retention' as why
      from public.supporting_documents d join public.account_requests ar on ar.id = d.request_id
      where d.deleted_at is null and ar.status = any($1::public.account_request_status[]) and ar.decided_at <= now() - make_interval(days => $2::int)
      union all
      select d.id, d.user_id, d.storage_path, 'unsent_correction_upload'
      from public.supporting_documents d
      where d.deleted_at is null and d.purpose = 'correction' and d.request_id is null and d.uploaded_at <= now() - make_interval(hours => $3::int)`,
      [FINAL_REQUEST_STATUSES, days, UNSENT_CORRECTION_UPLOAD_HOURS]);
    let documentsDeleted = 0;
    if (due.rowCount && storageConfigured) {
      await storageRequest('DELETE', `object/${documentsBucket}`, { body: JSON.stringify({ prefixes: due.rows.map((row) => row.storage_path) }), headers: { 'Content-Type': 'application/json' } });
      await client.query('update public.supporting_documents set deleted_at = now() where id = any($1::uuid[])', [due.rows.map((row) => row.id)]);
      for (const row of due.rows) {
        await audit(client, { actorUserId, action: 'document_retention_deleted', targetType: 'supporting_document', targetId: row.id, metadata: { subjectUserId: row.user_id, reason: row.why, retentionDays: days, source } });
      }
      documentsDeleted = due.rowCount;
    } else if (due.rowCount) {
      console.error(`[retention] ${due.rowCount} documents are due but storage is not configured; skipped.`);
    }
    const expired = await client.query('delete from public.data_exports where expires_at <= now() returning request_id, user_id');
    for (const row of expired.rows) {
      await audit(client, { actorUserId, action: 'data_copy_expired', targetType: 'account_request', targetId: row.request_id, metadata: { subjectUserId: row.user_id, source } });
    }
    const skipped = storageConfigured ? 0 : due.rowCount;
    if (documentsDeleted || expired.rowCount || actorUserId) {
      await audit(client, { actorUserId, action: 'retention_job_run', metadata: { documentsDeleted, dataCopiesExpired: expired.rowCount, retentionDays: days, documentsSkipped: skipped, source } });
    }
    return { documentsDeleted, dataCopiesExpired: expired.rowCount, retentionDays: days, documentsSkipped: skipped };
  });
}

app.post('/api/admin/jobs/retention', requireDb, requireAuth, requireRole('super_admin'), async (req, res, next) => {
  const raw = req.body?.retentionDays;
  const retentionDays = raw === undefined || raw === null || raw === '' ? undefined : Number(raw);
  if (retentionDays !== undefined && nodeEnv === 'production') return res.status(403).json({ error: 'Test windows cannot be used in production.' });
  if (retentionDays !== undefined && (!Number.isInteger(retentionDays) || retentionDays < 0 || retentionDays > 3650)) return res.status(400).json({ error: 'Retention must be whole days between 0 and 3650.' });
  try {
    const result = await runRetentionMaintenance({ retentionDays, actorUserId: req.user.id });
    res.json({ message: `Job ran: ${result.documentsDeleted} document${result.documentsDeleted === 1 ? '' : 's'} deleted, ${result.dataCopiesExpired} expired data cop${result.dataCopiesExpired === 1 ? 'y' : 'ies'} removed.`, ...result });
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

// On Vercel, api/index.js imports the app and Vercel runs it as a function; locally it listens on a port.
export default app;
if (!onVercel) app.listen(port, '127.0.0.1', () => {
  console.log(`Scholars Records API listening on http://127.0.0.1:${port}`);
  console.log(`Email mode: ${emailMode}`);
  if (!pool) console.log('Database: not configured yet; add DATABASE_URL to .env after creating Supabase project.');
  if (!superAdminEmail) console.log('Warning: SUPER_ADMIN_EMAIL is empty, so no Super Admin can be bootstrapped.');
  console.log(storageConfigured ? `Document storage: Supabase bucket "${documentsBucket}"` : 'Document storage: not configured (add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to .env).');
});
