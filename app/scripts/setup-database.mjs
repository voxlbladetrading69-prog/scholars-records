// Prepares a NEW, empty Supabase project for Scholars Records: runs every migration in order and creates the
// private supporting-documents bucket with its size and file-type limits.
//
//   cd app
//   node --env-file=.env.production scripts/setup-database.mjs
//
// .env.production (never committed) holds the new project's DATABASE_URL, SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY and, optionally, SUPABASE_DOCUMENTS_BUCKET. The script refuses to touch a database
// that already has Scholars Records tables, so it cannot be run twice or against the development project by mistake.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
const bucket = process.env.SUPABASE_DOCUMENTS_BUCKET || 'supporting-documents';
if (!DATABASE_URL || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Missing DATABASE_URL, SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Run with --env-file=.env.production.');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } });
const existing = await pool.query("select to_regclass('public.users') as t");
if (existing.rows[0].t) {
  console.error('This database already has Scholars Records tables. Nothing was changed.');
  await pool.end();
  process.exit(1);
}

const files = (await fs.readdir(path.join(root, 'db', 'migrations'))).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
for (const file of files) {
  const sql = await fs.readFile(path.join(root, 'db', 'migrations', file), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(sql);
    await client.query('commit');
    console.log(`ran ${file}`);
  } catch (error) {
    await client.query('rollback');
    console.error(`${file} failed: ${error.message}`);
    process.exitCode = 1;
    client.release();
    await pool.end();
    process.exit(1);
  }
  client.release();
}
await pool.end();

// Private bucket: no public URLs, 5 MB per file, PDF/JPEG/PNG only (the server checks all of this too).
const key = SUPABASE_SERVICE_ROLE_KEY;
const headers = { apikey: key, 'Content-Type': 'application/json', ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
const settings = { public: false, file_size_limit: 5 * 1024 * 1024, allowed_mime_types: ['application/pdf', 'image/jpeg', 'image/png'] };
const base = `${SUPABASE_URL.replace(/\/+$/, '')}/storage/v1/bucket`;
let res = await fetch(base, { method: 'POST', headers, body: JSON.stringify({ id: bucket, name: bucket, ...settings }) });
if (!res.ok) res = await fetch(`${base}/${bucket}`, { method: 'PUT', headers, body: JSON.stringify(settings) });
console.log(res.ok ? `bucket "${bucket}" is private, 5 MB, PDF/JPEG/PNG` : `bucket setup failed (${res.status}): ${await res.text()}`);
if (!res.ok) process.exitCode = 1;
else console.log('\nDone. The database is ready for the first deployment.');
