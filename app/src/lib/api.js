import { useEffect, useState } from 'react';

// Locally the API runs on its own port; in production (Vercel) the site and the API share one address.
export const API = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://127.0.0.1:4000/api' : '/api');

/** Email mode from the server: 'simulated' (Dev Outbox), or 'off' until an email provider is added. */
export let emailModePromise = null;

export function useEmailMode() {
  const [mode, setMode] = useState(null);
  useEffect(() => {
    emailModePromise ||= fetch(`${API}/health`).then((r) => r.json()).then((d) => d.email?.mode || 'simulated').catch(() => 'simulated');
    let live = true;
    emailModePromise.then((m) => { if (live) setMode(m); });
    return () => { live = false; };
  }, []);
  return mode;
}

export async function api(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    credentials: 'include',
    ...options,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ScholarsRecords', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed.');
    error.code = data.code;
    error.status = response.status;
    throw error;
  }
  return data;
}

export const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) });

/** Sends the file straight to private storage with a short-lived link, then asks the server to check and save it. */
export async function sendDocument(file, documentType, purpose = 'verification') {
  const { uploadUrl, ticket } = await post('/records/me/documents/upload-url', { contentType: file.type, documentType, purpose, byteSize: file.size, filename: encodeURIComponent(file.name) });
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type, 'x-upsert': 'false' }, body: file });
  if (!put.ok) throw new Error('The file could not be uploaded. Try again.');
  return post('/records/me/documents/complete', { ticket });
}

export async function uploadDocument(file, documentType, purpose) {
  return (await sendDocument(file, documentType, purpose)).document;
}

export async function downloadDataCopy(request, setMessage) {
  try {
    const response = await fetch(`${API}/data-exports/${request.id}`, { credentials: 'include' });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Download failed.');
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `scholars-records-${request.referenceNumber}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { setMessage(error.message); }
}
