// GATEWAY mailer: Cloudflare Email Sending (the send_email binding). Only for mail to ourselves: login links and
// dev desk notices. It never writes to a lead. Every email is the same plain card: label, heading, a few lines, one button.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

export default {
  slug: 'mailer',
  service: 'Cloudflare Email Sending',
  description: 'Sends one branded email from FROM_EMAIL.',
  modes: ['live'],
  input: { to: 'email', subject: 'string', label: 'string', heading: 'string', paras: ['string'], button: { label: 'string', url: 'string' }, fine: 'string' },
  output: { ok: 'bool' },
  configFields: [],

  async call(env, { to, subject, label, heading, paras = [], button, fine } = {}) {
    if (!env.EMAIL) return { error: 'no send_email binding' };
    const html = `<div style="background:#FAFAF9;padding:32px 16px"><div style="max-width:520px;margin:0 auto">
<div style="font:600 14px/1.1 ${FONT};letter-spacing:.06em;color:#0A0A0A;margin:0 4px 16px">NYYON <span style="font-weight:400;color:#78716C">CRM</span></div>
<div style="background:#FFFFFF;border:1px solid #E7E5E4;border-radius:12px;padding:32px 28px">
${label ? `<div style="font:500 10px/1 ${FONT};letter-spacing:.14em;text-transform:uppercase;color:#78716C;margin:0 0 14px">${esc(label)}</div>` : ''}
<h1 style="margin:0 0 16px;font:600 21px/1.3 ${FONT};color:#0A0A0A">${esc(heading)}</h1>
${paras.map(t => `<p style="margin:0 0 16px;font:15px/1.6 ${FONT};color:#3F3F46">${esc(t).replace(/\n/g, '<br>')}</p>`).join('')}
${button ? `<a href="${esc(button.url)}" style="display:inline-block;background:#0A0A0A;border-radius:8px;padding:13px 24px;font:600 14px/1 ${FONT};color:#FFFFFF;text-decoration:none">${esc(button.label)}</a>` : ''}
</div>${fine ? `<div style="padding:18px 4px 0;font:12px/1.7 ${FONT};color:#78716C">${esc(fine)}</div>` : ''}</div></div>`;
    const text = [heading, '', ...paras.flatMap(t => [t, '']), ...(button ? [`${button.label}: ${button.url}`, ''] : []), ...(fine ? [fine] : [])].join('\n');
    try { await env.EMAIL.send({ from: { email: env.FROM_EMAIL, name: env.FROM_NAME }, to, subject, html, text }); return { ok: true }; }
    catch (e) { return { error: e.message }; }
  },
};
