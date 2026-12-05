// Outgoing email for Scholars Records. EMAIL_MODE=smtp sends real messages through an SMTP account
// (Gmail with an app password by default); the server's simulated and off modes never reach this file.
import nodemailer from 'nodemailer';

const MESSAGES = {
  email_verification: {
    subject: 'Confirm your email for Scholars Records',
    intro: 'Welcome to Scholars Records. Confirm your email address to activate your account.',
    action: 'Confirm my email',
    note: 'This link works for 24 hours. If you did not create an account, you can ignore this email.'
  },
  password_reset: {
    subject: 'Reset your Scholars Records password',
    intro: 'Someone asked to reset the password for your Scholars Records account.',
    action: 'Choose a new password',
    note: 'This link works for 1 hour. If you did not ask for this, ignore this email; your password stays the same.'
  },
  email_change_verification: {
    subject: 'Confirm your new email for Scholars Records',
    intro: 'Confirm this address to make it the email you log in with.',
    action: 'Confirm this email',
    note: 'This link works for 24 hours. Until you confirm, your old email stays in use.'
  },
  mfa_code: {
    subject: 'Your Scholars Records sign-in code',
    intro: 'Use this code to finish signing in to Scholars Records. Staff and Super Admin accounts need it each time they log in.',
    note: 'The code works for 10 minutes and only for the login where you asked for it. If you did not just log in, someone may know your password: change it and tell the Super Admin.'
  },
  email_changed_notice: {
    subject: 'Your Scholars Records email was changed',
    intro: 'The email address for your Scholars Records account was just changed. You will no longer log in with this address.',
    action: 'Open Scholars Records',
    note: 'If you did not make this change, contact the Registrar / Alumni Office right away.'
  }
};

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Builds the subject, plain text and HTML for one message type. */
export function buildMessage(type, link, code) {
  const m = MESSAGES[type];
  if (!m) throw new Error(`Unknown email type: ${type}`);
  if (type === 'mfa_code') return buildCodeMessage(m, code);
  const text = `${m.intro}\n\n${m.action}: ${link}\n\n${m.note}\n\nScholars Records`;
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#102a43">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:8px;padding:28px">
<tr><td><p style="margin:0 0 4px;font-size:12px;letter-spacing:1px;color:#627d98">SCHOLARS RECORDS</p>
<p style="font-size:16px;line-height:1.5">${escapeHtml(m.intro)}</p>
<p style="margin:24px 0"><a href="${escapeHtml(link)}" style="background:#102a43;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">${escapeHtml(m.action)}</a></p>
<p style="font-size:13px;color:#486581;line-height:1.5">${escapeHtml(m.note)}</p>
<p style="font-size:12px;color:#829ab1;word-break:break-all">If the button does not work, open this link: ${escapeHtml(link)}</p>
</td></tr></table></body></html>`;
  return { subject: m.subject, text, html };
}

/** A message that carries a one-time code instead of a link. */
function buildCodeMessage(m, code) {
  if (!/^\d{6}$/.test(String(code || ''))) throw new Error('A sign-in code email needs a 6-digit code.');
  const text = `${m.intro}

Your code: ${code}

${m.note}

Scholars Records`;
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#102a43">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:8px;padding:28px">
<tr><td><p style="margin:0 0 4px;font-size:12px;letter-spacing:1px;color:#627d98">SCHOLARS RECORDS</p>
<p style="font-size:16px;line-height:1.5">${escapeHtml(m.intro)}</p>
<p style="margin:24px 0;font-size:32px;font-weight:bold;letter-spacing:8px;font-family:'Courier New',monospace">${escapeHtml(code)}</p>
<p style="font-size:13px;color:#486581;line-height:1.5">${escapeHtml(m.note)}</p>
</td></tr></table></body></html>`;
  return { subject: m.subject, text, html };
}

/** Creates a sender from SMTP_* settings. Port 465 uses TLS from the start; 587 upgrades with STARTTLS. */
export function createSmtpSender(env = process.env) {
  const user = env.SMTP_USER;
  const pass = env.SMTP_PASSWORD;
  if (!user || !pass) throw new Error('EMAIL_MODE=smtp needs SMTP_USER and SMTP_PASSWORD.');
  const port = Number(env.SMTP_PORT || 465);
  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: { user, pass },
    ...(env.SMTP_INSECURE_LOCAL_TEST === 'true' ? { secure: false, ignoreTLS: true } : {})
  });
  const from = { name: env.SMTP_FROM_NAME || 'Scholars Records', address: user };
  return async ({ to, type, link, code }) => {
    const message = buildMessage(type, link, code);
    const info = await transporter.sendMail({ from, to, ...message });
    return { id: info.messageId };
  };
}
