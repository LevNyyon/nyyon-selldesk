// Small pure helpers shared by every layer. No env, no I/O.
export const now = () => new Date().toISOString();
export const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
export const lower = s => String(s ?? '').trim().toLowerCase() || null;
export const clip = (s, n) => s == null ? null : String(s).slice(0, n);
// the last ten digits of the first phone number in a field, the way desks and site bookings match people
export const phone10 = p => { const d = (String(p ?? '').match(/\+?\d[\d\s().-]{8,}\d/) || [''])[0].replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : null; };
export const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
// how many minutes a timezone's clock is ahead of UTC right now (New York in winter: -300). A name nobody knows = UTC.
export const tzMinutes = tz => { try { const m = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).format(new Date()).match(/GMT([+-])(\d\d):(\d\d)/); return m ? (m[1] === '-' ? -1 : 1) * (m[2] * 60 + +m[3]) : 0; } catch { return 0; } };
