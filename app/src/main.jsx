import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const API = 'http://127.0.0.1:4000/api';

function StatusPill({ ok, children }) {
  return <span className={`pill ${ok ? 'pill-ok' : 'pill-warn'}`}>{children}</span>;
}

function App() {
  const [health, setHealth] = useState(null);
  const [synthetic, setSynthetic] = useState(null);
  const [outbox, setOutbox] = useState([]);
  const [email, setEmail] = useState('phase0-user@example.test');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);
    try {
      const [healthResponse, syntheticResponse, outboxResponse] = await Promise.all([
        fetch(`${API}/health`),
        fetch(`${API}/phase0/synthetic-status`),
        fetch(`${API}/phase0/dev-outbox`)
      ]);
      setHealth(await healthResponse.json());
      setSynthetic(await syntheticResponse.json());
      const outboxData = await outboxResponse.json();
      setOutbox(outboxData.entries || []);
      setMessage('');
    } catch (error) {
      setMessage(`API unavailable: ${error.message}`);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { refresh(); }, []);

  async function createTestEmail(event) {
    event.preventDefault();
    const response = await fetch(`${API}/phase0/test-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: email })
    });
    if (!response.ok) {
      setMessage('Could not create the simulated email.');
      return;
    }
    setMessage('Simulated verification email added to the Dev Outbox.');
    await refresh();
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">PHASE 0 · LOCAL FOUNDATION</p>
          <h1>Scholars Records</h1>
          <p className="subtitle">A privacy-first records and verification portal.</p>
        </div>
        <StatusPill ok={health?.application === 'ok'}>
          {health?.application === 'ok' ? 'API online' : 'Connecting'}
        </StatusPill>
      </header>

      <section className="notice">
        <strong>Simulated email mode</strong>
        <span>No real emails are sent. This local Dev Outbox uses synthetic data only.</span>
      </section>

      {message && <p className="message">{message}</p>}

      <section className="grid">
        <article className="card">
          <div className="card-heading"><h2>System health</h2><button onClick={refresh}>Refresh</button></div>
          {loading && <p className="muted">Checking services…</p>}
          {health && <div className="rows">
            <div><span>Application</span><StatusPill ok={health.application === 'ok'}>{health.application}</StatusPill></div>
            <div><span>Email</span><StatusPill ok={health.email?.simulated}>{health.email?.mode}</StatusPill></div>
            <div><span>Supabase database</span><StatusPill ok={health.database?.connected}>{health.database?.connected ? 'connected' : 'not configured'}</StatusPill></div>
            <div><span>Environment</span><span className="value">{health.nodeEnv}</span></div>
          </div>}
        </article>

        <article className="card">
          <div className="card-heading"><h2>Synthetic data</h2><span className="count">{synthetic?.count ?? '—'} records</span></div>
          <p className="muted">Demo accounts stay fictional until the security baseline and MFA are complete.</p>
          <ul className="record-list">
            {synthetic?.records?.map((record) => <li key={record.email}><span><strong>{record.displayName}</strong><small>{record.email}</small></span><span className="role">{record.role}</span></li>)}
          </ul>
        </article>
      </section>

      <section className="card outbox-card">
        <div className="card-heading"><div><h2>Dev Outbox</h2><p className="muted">Test the email flow without sending anything externally.</p></div><span className="count">{outbox.length} messages</span></div>
        <form className="email-form" onSubmit={createTestEmail}>
          <label htmlFor="email">Recipient</label>
          <input id="email" value={email} onChange={(event) => setEmail(event.target.value)} type="email" required />
          <button type="submit">Create test email</button>
        </form>
        {outbox.length === 0 ? <p className="empty">No simulated emails yet. Create one to verify the outbox flow.</p> : <div className="outbox-list">{outbox.map((entry) => <div className="outbox-entry" key={entry.id}><div><strong>{entry.type}</strong><span>{entry.to}</span></div><a href={entry.link}>Open link</a><time>{new Date(entry.createdAt).toLocaleString()}</time></div>)}</div>}
      </section>

      <footer>Clean local app · React + Express · Supabase SQL foundation · Mockup UI excluded</footer>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
