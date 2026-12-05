// Removes synthetic test accounts from the development database (Phases.md, Phase 6).
//
//   cd app
//   node scripts/cleanup-test-data.mjs            report the automated-test accounts (@example.test), delete nothing
//   node scripts/cleanup-test-data.mjs --demo     report the demo accounts instead (@scholars-demo.test, and the
//                                                 demo Staff aliases such as you+demo-rhea@gmail.com)
//   add --live when DATABASE_URL is not a local database
//   node scripts/cleanup-test-data.mjs --apply    actually delete them (add --demo for the demo accounts)
//
// Deleting a user removes their own rows through the database's ON DELETE CASCADE rules (profile, record,
// requests, sessions, documents, exports) and clears their name from rows they touched as Staff (SET NULL).
// Their supporting-document files are removed from Storage first. Audit log entries stay, as they must.
// The Super Admin account and any account outside the chosen test domain are never touched.
import 'dotenv/config';
import fs from 'node:fs/promises';
import pg from 'pg';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const domain = args.has('--demo') ? 'scholars-demo.test' : 'example.test';
if (process.env.NODE_ENV === 'production') { console.error('This clean-up is for development only.'); process.exit(1); }
const isLocalDb = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL || '');
if (!isLocalDb && !args.has('--live')) { console.error('DATABASE_URL is not a local database. Add --live if you really mean to clean it.'); process.exit(1); }

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const superAdmin = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
const users = (await pool.query(
  "select id, email, role from public.users where (email like $1 or ($3 and email like '%+demo-%@%')) and role <> 'super_admin' and email <> $2 order by created_at",
  [`%@${domain}`, superAdmin, args.has('--demo')]
)).rows;
const ids = users.map((user) => user.id);
const docs = ids.length ? (await pool.query('select storage_path from public.supporting_documents where user_id = any($1)', [ids])).rows.map((row) => row.storage_path) : [];
const byRole = users.reduce((counts, user) => ({ ...counts, [user.role]: (counts[user.role] || 0) + 1 }), {});

console.log(`${users.length} account(s) at @${domain}${args.has('--demo') ? ' or demo Staff aliases' : ''}: ${Object.entries(byRole).map(([role, n]) => `${n} ${role}`).join(', ') || 'none'}; ${docs.length} stored document file(s).`);
if (!apply) {
  if (users.length) console.log('Nothing was deleted. Run again with --apply to delete them.');
  await pool.end();
  process.exit(0);
}

if (docs.length) {
  const bucket = process.env.SUPABASE_DOCUMENTS_BUCKET || 'supporting-documents';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  for (let i = 0; i < docs.length; i += 500) {
    const res = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/${bucket}`, {
      method: 'DELETE',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: docs.slice(i, i + 500) })
    });
    if (!res.ok) { console.error(`Storage clean-up failed (${res.status}); no accounts were deleted.`); await pool.end(); process.exit(1); }
  }
}

const staffIds = users.filter((user) => user.role === 'staff').map((user) => user.id);
const client = await pool.connect();
let ok = false;
try {
  await client.query('begin');
  // Users first: their own requests go with them. Then any request a test Staff member still has claimed
  // (made by someone who stays) goes back to Pending, so deleting the Staff account leaves no Ongoing request unclaimed.
  const plain = await client.query('delete from public.users where id = any($1) and role <> $2', [ids, 'staff']);
  const released = staffIds.length ? await client.query("update public.file_requests set status = 'pending', claimed_by = null, claimed_at = null, updated_at = now() where status = 'ongoing' and claimed_by = any($1)", [staffIds]) : { rowCount: 0 };
  // Demo announcements and closure days were written by the demo Staff, so they go too.
  const notices = staffIds.length ? await client.query('delete from public.announcements where created_by = any($1)', [staffIds]) : { rowCount: 0 };
  const closures = staffIds.length ? await client.query('delete from public.office_closure_days where created_by = any($1)', [staffIds]) : { rowCount: 0 };
  const staff = await client.query('delete from public.users where id = any($1)', [staffIds]);
  await client.query('commit');
  ok = true;
  console.log(`Deleted ${plain.rowCount + staff.rowCount} account(s), ${docs.length} document file(s), ${notices.rowCount} announcement(s) and ${closures.rowCount} closure day(s).${released.rowCount ? ` ${released.rowCount} claimed request(s) went back to Pending.` : ''}`);
} catch (error) {
  await client.query('rollback');
  console.error('Clean-up failed, nothing was deleted from the database:', error.message);
  process.exitCode = 1;
} finally {
  client.release();
}

// The Dev Outbox is a local development file; drop the simulated emails sent to these accounts.
if (ok) try {
  const file = 'data/dev-outbox.json';
  const outbox = JSON.parse(await fs.readFile(file, 'utf8'));
  const emails = new Set(users.map((user) => user.email));
  const kept = outbox.filter((entry) => !emails.has(entry.to));
  await fs.writeFile(file, JSON.stringify(kept, null, 2));
  console.log(`Removed ${outbox.length - kept.length} Dev Outbox email(s).`);
} catch { /* no outbox yet */ }
await pool.end();
