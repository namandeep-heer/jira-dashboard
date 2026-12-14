/**
 * Sends the scope-lock notice. SMTP comes from the Scope lock page.
 * A missing host or recipient skips the send and reports why.
 */

'use strict';

async function sendScopeMail(options) {
  const mail = options && options.mail || {};
  const to = String(options && options.to || '').trim();
  if (!to || !to.includes('@')) return { sent: false, reason: 'No email address for the person who added it.' };
  if (!mail.host || !mail.from) return { sent: false, reason: 'Email is not configured.' };
  let nodemailer;
  try {
    nodemailer = require('nodemailer');
  } catch (err) {
    return { sent: false, reason: 'Email support is not installed.' };
  }
  const transport = nodemailer.createTransport({
    host: mail.host,
    port: mail.port || 587,
    secure: !!mail.secure,
    auth: mail.user ? { user: mail.user, pass: options.pass || '' } : undefined,
  });
  await transport.sendMail({
    from: mail.from,
    to,
    subject: options.subject,
    text: options.body,
  });
  return { sent: true, reason: '' };
}

module.exports = { sendScopeMail };
