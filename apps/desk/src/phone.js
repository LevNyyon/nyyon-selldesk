// Phones arrive in every format: show them as +cc with dashes and dial E.164, so a call works from abroad too.
// cc is the country code for numbers written without one (desk.config.json "country_code").
const GROUPS = { 1: () => [3, 3, 4], 972: n => n.length === 9 ? [2, 3, 4] : [1, 3, 4], 44: () => [4, 6], 353: n => n.length === 8 ? [1, 3, 4] : [2, 3, 4] };

export function phone(p, cc = '1') {
  let d = String(p || '').replace(/\D/g, '');
  if (!d) return null;
  if (!String(p).trim().startsWith('+')) {
    if (d.startsWith('00')) d = d.slice(2); // 00 international prefix
    else if (d.startsWith('0')) d = cc + d.slice(1); // national trunk 0
    else if (cc === '1' && d.length === 10) d = '1' + d; // US numbers stored without the 1
  }
  const c = Object.keys(GROUPS).find(k => d.startsWith(k)), n = d.slice(c?.length), sizes = c ? GROUPS[c](n) : [];
  let i = 0;
  const parts = sizes.map(s => n.slice(i, i += s));
  return { tel: `+${d}`, show: c && i === n.length ? `+${c} ${parts.join('-')}` : `+${d}` };
}
