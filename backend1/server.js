try { require('dotenv').config(); } catch {} // local dev only; on Render use the dashboard
const express = require('express');
const nodemailer = require('nodemailer');

// ENV VARIABLES (Render → Environment): only these two
const { GMAIL_USER, GMAIL_APP_PASSWORD, PORT = 3000 } = process.env;

const transporter = nodemailer.createTransport({ service: 'gmail', auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 }); // fail fast instead of hanging

const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (s, max = 200) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The page sends its answers as sections: [{ title, rows: [[label, value], ...] }]
// so the email always matches whatever the booking form asks.
function emailHtml(b, ref) {
  const sections = b.sections.map(s => `<tr><td style="padding:26px 40px 0"><div style="font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;margin-bottom:4px;color:#000">${esc(s.title)}</div><table width="100%" cellpadding="0" cellspacing="0">${s.rows.map(([k, v]) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #e5e5e5;color:#737373;font-size:12px;letter-spacing:1px;text-transform:uppercase;width:38%;vertical-align:top">${esc(k)}</td><td style="padding:11px 0;border-bottom:1px solid #e5e5e5;color:#000;font-size:15px;font-weight:600">${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table></td></tr>`).join('');
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f5f5f5;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f5;padding:32px 12px"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;border:1px solid #e5e5e5">
<tr><td style="background:#fff;padding:36px 40px;border-bottom:3px solid #000">
<div style="color:#737373;font-size:11px;letter-spacing:3px;text-transform:uppercase">${esc(b.company)}</div>
<div style="color:#000;font-size:30px;font-weight:800;margin-top:10px;letter-spacing:-0.5px">New booking</div>
<div style="color:#404040;font-size:14px;margin-top:8px;line-height:1.5">${esc(b.headline)}<br>Reply to this email to reach the customer directly.</div></td></tr>
<tr><td style="padding:28px 40px 0"><table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #000"><tr>
<td style="padding:16px 20px"><div style="font-size:11px;letter-spacing:2px;color:#737373;text-transform:uppercase">Reference</div><div style="font-size:20px;font-weight:800;font-family:Menlo,Consolas,monospace;color:#000">${ref}</div></td>
<td align="right" style="padding:16px 20px"><div style="font-size:11px;letter-spacing:2px;color:#737373;text-transform:uppercase">When</div><div style="font-size:16px;font-weight:800;color:#000">${esc(b.when)}</div></td></tr></table></td></tr>
${sections}
<tr><td style="padding:28px 40px 36px;font-size:12px;color:#a3a3a3;text-align:center">Submitted ${new Date().toUTCString()}</td></tr>
</table></td></tr></table></body></html>`;
}

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => { // open CORS so your GitHub Pages site can call this API
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/', (_, res) => res.send('Book Your Cleaning API is running.'));
app.get('/api/health', (_, res) => res.json({ ok: true }));

app.post('/api/book', async (req, res) => {
  const r = req.body || {};
  if (r.website) return res.json({ ok: true, ref: 'CLN-000000' }); // honeypot: silently drop bots

  const b = {
    company: clean(r.company, 80) || 'Cleaning Company',
    receiver: clean(r.receiver, 120),
    headline: clean(r.headline, 160),
    when: clean(r.when, 80),
    name: clean(r.name, 100),
    email: clean(r.email, 120),
    phone: clean(r.phone, 40),
    sections: (Array.isArray(r.sections) ? r.sections : []).slice(0, 12).map(s => ({
      title: clean(s?.title, 60),
      rows: (Array.isArray(s?.rows) ? s.rows : []).slice(0, 40).map(x => [clean(x?.[0], 60), String(x?.[1] ?? '').trim().slice(0, 1500)]).filter(x => x[0] && x[1]),
    })).filter(s => s.title && s.rows.length),
  };

  const errors = [];
  if (!EMAIL.test(b.receiver)) errors.push('Receiver email is not set correctly');
  if (!b.sections.length) errors.push('Missing booking details');
  if (b.name.length < 2) errors.push('Name required');
  if (!EMAIL.test(b.email)) errors.push('Valid email required');
  if (b.phone.replace(/\D/g, '').length < 7) errors.push('Valid phone required');
  if (errors.length) return res.status(400).json({ ok: false, errors });

  const ref = 'CLN-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  try {
    await transporter.sendMail({
      from: `"${b.company.replace(/"/g, '')} Bookings" <${GMAIL_USER}>`,
      to: b.receiver,
      replyTo: `"${b.name.replace(/"/g, '')}" <${b.email}>`,
      subject: `New Booking ${ref} · ${b.headline} · ${b.when}`,
      html: emailHtml(b, ref),
    });
    res.json({ ok: true, ref });
  } catch (err) {
    console.error('Email failed:', err.code, err.message);
    res.status(500).json({ ok: false, errors: ['We could not send your booking. Please try again.'], code: String(err.code || err.responseCode || 'UNKNOWN') });
  }
});

app.listen(PORT, () => {
  const missing = ['GMAIL_USER', 'GMAIL_APP_PASSWORD'].filter(k => !process.env[k]);
  if (missing.length) console.warn(`⚠ Missing env variables: ${missing.join(', ')}`);
  console.log(`Booking API running on port ${PORT}`);
  transporter.verify().then(() => console.log('✓ Gmail SMTP login works')).catch(e => console.error('✗ Gmail SMTP check failed:', e.code, e.message));
});
