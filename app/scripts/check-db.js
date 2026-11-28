import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not configured. Add the Supabase Postgres connection string to .env.');
  process.exit(1);
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
try {
  const result = await pool.query('select current_database() as database, now() as server_time');
  console.log('Supabase PostgreSQL connection OK:', result.rows[0]);
} finally {
  await pool.end();
}
