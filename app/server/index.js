import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

if (emailMode === 'simulated' && nodeEnv === 'production') {
  throw new Error('EMAIL_MODE=simulated is not allowed when NODE_ENV=production.');
}

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  : null;

const app = express();
app.use(cors({ origin: clientOrigin }));
app.use(express.json());

async function readOutbox() {
  try {
    return JSON.parse(await fs.readFile(outboxPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
}

async function writeOutbox(entries) {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(outboxPath, JSON.stringify(entries, null, 2), 'utf8');
}

async function sendEmail({ to, type, link }) {
  if (emailMode !== 'simulated') {
    throw new Error('Only simulated email mode is implemented in Phase 0.');
  }
  const entry = {
    id: crypto.randomUUID(),
    to,
    type,
    link,
    code: '123456',
    createdAt: new Date().toISOString()
  };
  const outbox = await readOutbox();
  outbox.unshift(entry);
  await writeOutbox(outbox);
  console.log(`[simulated-email] ${type} -> ${to}: ${link}`);
  return entry;
}

async function databaseStatus() {
  if (!pool) return { configured: false, connected: false, message: 'DATABASE_URL is not configured.' };
  try {
    await pool.query('select 1 as ok');
    return { configured: true, connected: true, message: 'Supabase PostgreSQL connection is healthy.' };
  } catch (error) {
    return { configured: true, connected: false, message: error.message };
  }
}

app.get('/api/health', async (_req, res) => {
  const database = await databaseStatus();
  res.json({
    application: 'ok',
    phase: 0,
    email: { mode: emailMode, simulated: emailMode === 'simulated' },
    database,
    nodeEnv,
    timestamp: new Date().toISOString()
  });
});

app.get('/api/phase0/dev-outbox', async (_req, res) => {
  if (emailMode !== 'simulated') return res.status(404).json({ error: 'Dev Outbox is disabled.' });
  res.json({ mode: emailMode, entries: await readOutbox() });
});

app.post('/api/phase0/test-email', async (req, res) => {
  if (emailMode !== 'simulated') return res.status(404).json({ error: 'Simulated email mode is disabled.' });
  const to = req.body?.to || 'phase0-user@example.test';
  const entry = await sendEmail({
    to,
    type: 'email_verification',
    link: `http://127.0.0.1:5173/verify-email?token=${entryToken()}`
  });
  res.status(201).json({ entry });
});

app.get('/api/phase0/synthetic-status', async (_req, res) => {
  const file = path.join(dataDir, 'synthetic-records.json');
  const contents = JSON.parse(await fs.readFile(file, 'utf8'));
  res.json({ generatedFor: contents.generatedFor, count: contents.records.length, records: contents.records });
});

app.get('/api/phase0/sql-migration', (_req, res) => {
  res.json({ migration: 'db/migrations/001_phase0_foundation.sql', status: 'present' });
});

function entryToken() {
  return `phase0-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

app.listen(port, '127.0.0.1', () => {
  console.log(`Scholars Records API listening on http://127.0.0.1:${port}`);
  console.log(`Email mode: ${emailMode}`);
  if (!process.env.DATABASE_URL) console.log('Database: not configured yet; add DATABASE_URL to .env after creating Supabase project.');
});
