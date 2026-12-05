// Runs the API on port 4100 against a throwaway LOCAL Postgres (for example embedded-postgres on port 5433),
// for checking the UI with demo accounts without touching the live database.
//
//   cd app
//   node scripts/local-test-api.mjs            (LOCAL_DATABASE_URL overrides the default below)
//
// Document storage is switched off and email is simulated (Dev Outbox, code 123456).
// Variables set here win over .env, because dotenv never overrides existing values.
const url = process.env.LOCAL_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5433/scholars?sslmode=disable';
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.error('LOCAL_DATABASE_URL must point at 127.0.0.1 or localhost.');
  process.exit(1);
}
Object.assign(process.env, {
  NODE_ENV: 'development',
  PORT: '4100',
  DATABASE_URL: url,
  EMAIL_MODE: 'simulated',
  SUPABASE_URL: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  CLIENT_ORIGIN: 'http://127.0.0.1:5174',
});
// Load app/.env (SUPER_ADMIN_EMAIL) whatever folder this was started from.
process.chdir(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
await import('../server/index.js');
