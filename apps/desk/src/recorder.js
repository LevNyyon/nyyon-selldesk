// The call recorder: a small window of its own, because the desk reloads itself to stay in sync and a reload would drop
// the screen audio share (Chrome only grants it on a click). It records the mic plus the computer's own audio (the Zoom
// Phone call, so the lead's side too): the mic on the left channel, the computer audio on the right, so the transcript
// knows who spoke without guessing. Chrome shares system audio with "Entire screen" on Windows,
// and on Mac from Chrome 141 on macOS 14.2+. It waits for this rep's call taps (/call/wait long poll, which is also the
// heartbeat /call reads), records until the lead is marked, the next call starts or Stop is pressed, then uploads to
// /call/<id>/audio for the transcript.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const SCRIPT = `
let MIC = null, SYS = null, CTX = null, DEST = null, MERGE = null, ON = false, REC = null, SHARE = 'not asked';
const $ = id => document.getElementById(id);
const say = t => { $('st').textContent = t; };
const log = t => $('log').insertAdjacentHTML('afterbegin', '<div>' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' · ' + t.replace(/</g, '&lt;') + '</div>');
const mmss = ms => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
// The setup decides whether computer sound can be shared at all: a Mac needs macOS 14.2 and Chrome 141 or newer.
const ENV = { os: /Mac/.test(navigator.platform) ? 'mac' : /Win/.test(navigator.platform) ? 'windows' : navigator.platform, chrome: +((navigator.userAgent.match(/Chrome\\/(\\d+)/) || [])[1] || 0), osv: '' };
navigator.userAgentData?.getHighEntropyValues(['platformVersion']).then(v => { ENV.osv = v.platformVersion || ''; }).catch(() => {});
const oldMac = () => ENV.os === 'mac' && (ENV.chrome < 141 || parseFloat(ENV.osv) < 14.2);
const ZOOM_TAB = 'make the call from Zoom in a Chrome tab instead (app.zoom.us, then Phone), click Share computer audio, pick that tab and turn on "Also share tab audio"';
const fix = () => SHARE === 'window' ? 'You shared one window, and a window carries no sound. Click Share computer audio and pick Entire screen.'
  : SHARE === 'browser' ? 'You shared a tab without its sound. Click Share computer audio, pick the Zoom tab and turn on "Also share tab audio".'
  : /system/i.test(SHARE) ? 'Your Mac blocked Chrome. Open System Settings, Privacy and Security, Screen and System Audio Recording, turn on Google Chrome, restart Chrome, then click Share computer audio.'
  : oldMac() ? 'This Mac cannot share computer sound (it needs macOS 14.2 and Chrome 141 or newer; this one has macOS ' + (ENV.osv || '?') + ' and Chrome ' + ENV.chrome + '). Update Chrome in Settings, About Chrome, or ' + ZOOM_TAB + '.'
  : ENV.os === 'windows' ? (SHARE === 'closed' ? 'The share box was closed. ' : '') + 'Click Share computer audio, open the "Entire screen" tab, click your screen, turn ON "Also share system audio" at the bottom left, then click Share.'
  : SHARE === 'monitor' ? 'Click Share computer audio, pick Entire screen and turn ON the "Share system audio" switch at the bottom of the box before you click Share.' + (ENV.os === 'mac' ? ' No switch? Allow Chrome in System Settings, Privacy and Security, Screen and System Audio Recording, and restart Chrome.' : '')
  : 'Click Share computer audio, pick Entire screen and turn ON the "Share system audio" switch before you click Share.';
const pc = () => {
  // Windows shares only the default speaker, so a Zoom set to another headset is not heard
  $('pc').textContent = !ON ? '' : SYS ? '✓ Computer audio is shared: both sides of the Zoom call are recorded' + (ENV.os === 'windows' ? '. In Zoom, Settings, Audio, keep Speaker on "Same as System", or the other side is missed.' : '') : '✗ Only your side is recorded, the other person is not.';
  $('fix').textContent = ON && !SYS ? fix() : '';
  $('fix').hidden = !ON || !!SYS;
  $('sys').hidden = !ON || !!SYS;
};
const shareSys = async () => {
  try {
    SYS = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
      systemAudio: 'include', monitorTypeSurfaces: 'include', selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude' });
  } catch (e) { SYS = null; SHARE = e.name === 'NotAllowedError' && /system/i.test(e.message) ? 'blocked by system' : 'closed'; }
  const a = SYS && SYS.getAudioTracks()[0];
  if (SYS) SHARE = a ? 'audio' : (SYS.getVideoTracks()[0]?.getSettings().displaySurface || 'no audio');
  if (a) { CTX.createMediaStreamSource(new MediaStream([a])).connect(MERGE, 0, 1); a.onended = () => { SYS = null; SHARE = 'stopped'; pc(); log('Computer audio sharing stopped'); }; }
  else if (SYS) { SYS.getTracks().forEach(t => t.stop()); SYS = null; log('That share came without sound'); }
  pc();
};
const stopRec = () => { const r = REC; REC = null; $('now').hidden = true; document.title = 'Call recorder'; if (r && r.mr.state !== 'inactive') r.mr.stop(); };
const startRec = c => {
  const mr = new MediaRecorder(DEST.stream), chunks = [], t0 = Date.now(), me = { id: c.id, mr };
  let bytes = 0;
  mr.ondataavailable = e => { if (e.data.size) { chunks.push(e.data); bytes += e.data.size; } };
  mr.onstop = async () => {
    log('Saving the call with ' + c.business + '...');
    try {
      const r = await (await fetch('/call/' + c.id + '/audio', { method: 'POST', body: new Blob(chunks, { type: mr.mimeType }), headers: { 'content-type': mr.mimeType, 'x-split': '1', 'x-seconds': Math.round((Date.now() - t0) / 1000) } })).json();
      log(r.transcript ? 'Saved ' + c.business + ' with the transcript' : 'Saved ' + c.business + ', the transcript failed' + (r.error ? ': ' + r.error : ''));
    } catch { log('Could not upload the call with ' + c.business); }
  };
  mr.start(1000); REC = me; $('now').hidden = false; document.title = '● Recording';
  const tick = () => {
    if (REC !== me) return;
    if (Date.now() - t0 > 45 * 60000) return stopRec();
    const s = (Date.now() - t0) / 1000;
    // ponytail: silence read from the opus byte rate (about 250 B/s silent, several KB/s with a voice), an AnalyserNode if it misfires
    $('nowt').textContent = 'Recording ' + c.business + ' · ' + mmss(Date.now() - t0) + (SYS ? '' : ' · your side only') + (s > 6 && bytes / s < 800 ? ' · nothing heard, check the mic' : '');
    setTimeout(tick, 1000);
  };
  tick();
};
const listen = async () => {
  let id = null;
  while (ON) {
    let c;
    const setup = encodeURIComponent(JSON.stringify({ ...ENV, share: SHARE }));
    try { c = await (await fetch('/call/wait?id=' + (id ?? '') + (REC ? '&live' : '') + '&setup=' + setup, { cache: 'no-store' })).json(); }
    catch { await new Promise(r => setTimeout(r, 3000)); continue; }
    if (!ON) break;
    if (id !== null && REC && (c.id !== REC.id || c.ended_at)) stopRec();
    if (c.id && c.id !== id && !c.ended_at && Date.now() - Date.parse(c.started_at) < 120000) startRec(c);
    id = c.id || 0;
  }
};
$('go').onclick = async () => {
  try { MIC = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } }); }
  catch (e) { return say('Microphone blocked: ' + e.message); }
  CTX = new AudioContext(); DEST = CTX.createMediaStreamDestination(); MERGE = CTX.createChannelMerger(2); MERGE.connect(DEST);
  CTX.createMediaStreamSource(MIC).connect(MERGE, 0, 0);
  $('mic').textContent = '✓ Mic: ' + ((MIC.getAudioTracks()[0] || {}).label || 'the default mic');
  ON = true; $('go').hidden = true; $('off').hidden = false;
  await shareSys();
  say('On. Click Zoom call (or tap a number on your phone) in the desk and the call records by itself.');
  listen();
};
$('sys').onclick = shareSys;
$('off').onclick = () => {
  ON = false; stopRec();
  [MIC, SYS].forEach(s => s && s.getTracks().forEach(t => t.stop()));
  if (CTX) CTX.close();
  MIC = SYS = CTX = DEST = MERGE = null;
  $('go').hidden = false; $('off').hidden = true; $('mic').textContent = ''; pc(); say('Off. Calls are not recorded.');
};
$('stopcall').onclick = async () => { const r = REC; stopRec(); if (r) await fetch('/call/' + r.id + '/stop', { method: 'POST' }); };
addEventListener('beforeunload', e => { if (ON) { e.preventDefault(); e.returnValue = ''; } });
`;

export const recorderPage = consent => `<style>#now[hidden], #fix[hidden] { display:none !important }</style><p class="label">Call recorder</p><h1 style="font-size:24px;margin-bottom:14px">Record calls</h1>
  <div class="panel" style="padding:16px 18px">
    <div id="st">Off. Calls are not recorded.</div>
    <div style="margin:12px 0;display:flex;gap:8px;flex-wrap:wrap"><button id="go">Start recording calls</button><button id="off" class="ghost" hidden>Turn off</button><button id="sys" class="ghost" hidden>Share computer audio</button></div>
    <div id="mic" class="meta"></div><div id="pc" class="meta"></div>
    <div id="fix" hidden style="margin-top:10px;padding:10px 12px;border:1px solid var(--bad);border-radius:8px;font-weight:600"></div>
  </div>
  <div class="panel" id="now" style="padding:12px 18px;margin-top:10px;display:flex;gap:12px;align-items:center;justify-content:space-between;border-color:var(--bad)" hidden><b id="nowt"></b><button id="stopcall" class="ghost">Stop this call</button></div>
  <p class="meta" style="margin-top:14px">When Chrome asks what to share, pick <b>Entire screen</b> and turn on <b>Share system audio</b>, so the other side of the Zoom call is recorded too. Keep this window open while you call; it can sit behind the desk. ${esc(consent)}</p>
  <div id="log" class="meta" style="margin-top:10px"></div>
  <script>${SCRIPT}</script>`;
