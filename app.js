import { BANDS, sniff } from './engine.js';
import { GENRES, REGIONS, judge, mmss } from './advice.js';
import { TARGETS } from './targets.js';

const $ = id => document.getElementById(id), MAX = 20 * 60, SURE = ['', 'Use your ears', 'Likely', 'Sure'];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const f1 = v => (Math.abs(v) < .05 ? 0 : v).toFixed(1);
let cur = null, prev = null, worker = null, job = 0;

/* ---------- setup ---------- */
for (const id of ['genre', 'genre2']) for (const k in GENRES) $(id).append(new Option(GENRES[k].name, k));
const type = () => document.querySelector('[name=type]:checked').value;
$('honest').textContent = `The tone targets were measured from ${TARGETS.all.n} reference tracks: ${TARGETS.rap.n} rap (most from one modern artist), ${TARGETS.classic.n} classic rock and pop, and ${TARGETS.house.n} house. That is a small set, so treat tone advice as a second opinion. R&B, modern pop, rock, acoustic and "something else" do not have their own set yet and use the full range of all ${TARGETS.all.n}. Loudness, peak and punch targets are common engineering practice, not our own measurements. The songs themselves are not on this site, only the numbers.`;

const drop = $('drop'), body = document.body; let depth = 0;
addEventListener('dragenter', e => { e.preventDefault(); depth++; body.classList.add('drag'); });
addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; body.classList.remove('drag'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); depth = 0; body.classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f) go(f); });
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) go(f); };
$('genre2').onchange = $('type2').onchange = () => { $('genre').value = $('genre2').value; document.querySelector(`[name=type][value=${$('type2').value}]`).checked = true; if (cur) { cur.type = $('type2').value; cur.genre = $('genre2').value; show(false); } };

const view = v => { for (const s of ['start', 'busy', 'result']) $(s).hidden = s !== v; $('player').hidden = v !== 'result'; $('about').hidden = v === 'busy'; };
const fail = m => { view('start'); $('err').textContent = m; $('err').hidden = false; rainSpeed = 1; };
const step = (p, t) => { $('barFill').style.width = Math.round(p * 100) + '%'; $('busyStep').textContent = t; };

/* ---------- analysis ---------- */
async function go(file) {
  const id = ++job; stop(); $('err').hidden = true;
  if (file.size > 700e6) return fail('That file is over 700 MB. Export just the song and try again.');
  if (cur) prev = { name: cur.name, score: cur.j.score, letter: cur.j.letter, type: cur.type, genre: cur.genre };
  view('busy'); scrollTo(0, 0); rainSpeed = 3; $('busyName').textContent = file.name; step(.02, 'Opening the file');
  const opt = { type: type(), genre: $('genre').value };
  try {
    const r = await analyzeFile(file, id); if (id !== job) return;
    cur = { name: file.name, r, ...opt }; loadAudio(file); rainSpeed = 1; show(true);
  } catch (e) {
    if (id !== job) return; const m = String(e.message || e);
    fail(m === 'long' ? 'That is over 20 minutes long. This works best on one song at a time.' : m === 'silent' ? 'That file is silent, or close to it. Check the export and try again.' : m === 'alac' ? 'That is an Apple Lossless file, and this browser cannot open those. Export a WAV and drop that in.' : m === 'short' ? 'That is under 5 seconds. Drop in the whole song.' : 'That file would not open. Try a WAV or MP3 export of the song.');
  }
}
function analyzeFile(file, id) {
  return new Promise(async (ok, no) => {
    if (worker) worker.terminate(); const w = worker = new Worker('worker.js', { type: 'module' }); let info = null;
    w.onerror = e => no(new Error(e.message || 'worker'));
    w.onmessage = async ({ data: d }) => {
      try {
        if (d.error) return no(new Error(d.error));
        if (d.step) return step(d.p, d.step);
        if (d.needDecode) {
          info = sniff(d.needDecode);
          // Decode at the file's own rate. Resampling would hide clipping and shift peaks.
          const a = await new OfflineAudioContext(2, 1, info.sr).decodeAudioData(d.needDecode).catch(e => { throw info.kind === 'ALAC' ? new Error('alac') : e; }); if (id !== job) return;
          if (a.duration > MAX) throw new Error('long');
          const ch = []; for (let c = 0; c < Math.min(2, a.numberOfChannels); c++) ch.push(new Float32Array(a.getChannelData(c)));
          return w.postMessage({ song: { ...info, sr: a.sampleRate, ch } }, ch.map(c => c.buffer));
        }
        if (d.result) { w.terminate(); const r = d.result; if (r.dur < 5) throw new Error('short'); if (!isFinite(r.lufs) || r.lufs < -65) throw new Error('silent'); ok(r); }
      } catch (e) { no(e); }
    };
    try { const buf = await file.arrayBuffer(); w.postMessage({ buf, max: MAX }, [buf]); } catch (e) { no(e); }
  });
}

/* ---------- results ---------- */
function show(fresh) {
  const { r, name } = cur, j = cur.j = judge(r, cur, TARGETS); view('result');
  $('type2').value = cur.type; $('genre2').value = cur.genre;
  $('grade').replaceChildren(j.letter, el('small', '', `${j.score} out of 100`)); $('grade').classList.toggle('warn', j.score < 70);
  $('fname').textContent = name; $('verdict').textContent = j.verdict;
  const same = prev && prev.type === cur.type && prev.genre === cur.genre, d = same ? j.score - prev.score : 0;
  $('delta').hidden = !same;
  if (same) $('delta').textContent = `Last check, ${prev.name}: ${prev.letter} (${prev.score}). ` + (d > 0 ? `This one is up ${d}.` : d < 0 ? `This one is down ${-d}.` : 'Same score.');
  $('cats').replaceChildren(...j.cats.map(c => { const li = el('li', c.score < 80 ? 'low' : ''), i = el('i'); i.style.setProperty('--v', Math.max(3, c.score)); li.append(el('span', '', c.name), el('span', 'letter', c.letter), i); return li; }));
  const n = [['Loudness', `${f1(r.lufs)} LUFS`], ['True peak', `${f1(r.tp)} dBTP`], ['Loudness range', `${f1(r.lra)} LU`], ['Clipped peaks', r.clip.runs.toLocaleString('en-US')], ['Length', mmss(r.dur)], ['File', `${r.kind}, ${+(r.sr / 1000).toFixed(1)} kHz${r.bits ? `, ${r.bits}-bit` : ''}`]];
  $('nums').replaceChildren(...n.map(([a, b]) => { const w = el('div'); w.append(el('dt', '', a), el('dd', '', b)); return w; }));

  const main = j.issues.filter((x, i) => x.sev >= 8 && i < 5), rest = j.issues.filter(x => !main.includes(x));
  $('fixes').replaceChildren(...main.map(card));
  if (!main.length) { const p = el('p', 'none', rest.length ? 'No big problems. The smaller things below are polish, so trust your ears on them.' : 'Nothing here needs fixing. Trust your ears from here.'); $('fixes').append(p); }
  $('fixH').textContent = main.length ? 'Fix these first' : 'No big problems';
  $('moreBox').hidden = !rest.length; $('moreBox').open = false;
  $('moreSum').textContent = main.length ? `${rest.length} smaller thing${rest.length > 1 ? 's' : ''}` : `${rest.length} optional idea${rest.length > 1 ? 's' : ''}`;
  $('more').replaceChildren(...rest.map(card)); $('more').style.counterReset = `f ${main.length}`;
  $('good').replaceChildren(...j.good.map(g => el('li', '', g)));
  if (!j.good.length) $('good').append(el('li', '', 'It loaded and it plays. Fix the list above and run it again.'));
  tone(j, r); stream(j, r); marks = main.flatMap(x => x.ranges); setSolo(null); drawWave();
  if (fresh) { scrollTo(0, 0); $('verdict').focus({ preventScroll: true }); }
}
function card(x) {
  const li = el('li'), p = el('p', 'do'); li.append(el('h3', '', x.title), el('p', '', x.what));
  p.append(el('b', '', 'Try this: '), x.fix); li.append(p);
  if (playable) {
    const s = el('div', 'spots'), list = x.ranges.length ? [...x.ranges].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0])).slice(0, 4).sort((a, b) => a[0] - b[0]) : x.solo || x.through ? [[loudest(cur.r), null]] : [];
    for (const [a, b] of list) { const c = el('button', 'chip', b == null ? `Hear it at ${mmss(a)}` : `${mmss(a)} to ${mmss(b)}`); c.onclick = () => { setSolo(x.solo || null); seek(a); start(); }; s.append(c); }
    if (list.length) li.append(s);
  }
  const m = el('div', 'meta'); m.append(el('span', 'sure', SURE[x.sure]), el('span', '', x.where), el('span', '', x.num), el('span', '', { measured: 'Target from reference songs', convention: 'Target from common practice', direct: 'Measured in your file' }[x.src])); li.append(m); return li;
}
const loudest = r => { let b = 0; r.st.forEach((v, i) => { if (v > r.st[b]) b = i; }); return b / 10; };

function stream(j, r) {
  const s = j.stream, a = el('p'), b = el('p'), c = el('p'), db = Math.abs(s.d).toFixed(1), B = t => el('b', '', t);
  if (s.d < -.5) {
    a.append('Most big services play everything at about the same volume, near -14 LUFS. Yours is ', B(`${f1(r.lufs)} LUFS`), ', so they will turn it ', B(`down about ${db} dB`), `. A few aim lower, near -16, and will turn it down ${(Math.abs(s.d) + 2).toFixed(1)} dB.`);
    b.textContent = j.type === 'mix' ? 'That does not matter yet. Loudness is a mastering job, so leave it alone in the mix.' : 'Being turned down does not hurt the sound. It only means extra loudness buys you nothing there, so punch and clarity win.';
  } else if (s.d > .5) {
    a.append('Most big services play everything near -14 LUFS. Yours is ', B(`${f1(r.lufs)} LUFS`), `, which is ${db} dB quieter. Some will turn it up, but only until its peaks hit the ceiling, which is about ${f1(s.up)} dB for this file. Others will leave it quiet.`);
    b.textContent = j.type === 'mix' ? 'That is normal for a mix. Mastering brings it up.' : 'Get it louder in mastering so you control how it sounds, not the app.';
  } else { a.append('Yours is ', B(`${f1(r.lufs)} LUFS`), ', right at the level most big services play at. They will barely touch it.'); b.textContent = 'Clubs, DJs and downloads do not level songs, so louder masters will still jump out next to it there.'; }
  c.textContent = 'Loud rap masters are normal. Plenty of released songs sit between -10 and -7 LUFS because the squash is part of the sound, and because it still hits harder in cars, clubs and DJ sets where nothing gets turned down. You do not need to master to -14.';
  $('stream').replaceChildren(a, b, c);
}

/* ---------- tone chart ---------- */
function tone(j, r) {
  const T = j.T.curve, y = r.curve, n = BANDS.length, small = innerWidth < 720, W = small ? 400 : 900, H = small ? 270 : 330, L = 34, R = 8, top = 10, bot = 28;
  const lo = -36, hi = Math.max(2, ...y.map(v => v + 2), ...T.map(t => t[2] + 1)), X = i => L + (W - L - R) * i / (n - 1), Y = v => top + (H - top - bot) * (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo);
  const NS = 'http://www.w3.org/2000/svg', S = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt) e.textContent = txt; return e; };
  const svg = S('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Your song level in each frequency band compared with the target range' });
  const pos = f => { let i = 0; while (i < n - 1 && BANDS[i + 1] < f) i++; return i + Math.max(0, Math.min(1, Math.log(f / BANDS[i]) / Math.log(BANDS[Math.min(n - 1, i + 1)] / BANDS[i]) || 0)); };
  const bad = j.issues.filter(x => /^(hi|lo)-/.test(x.id));
  for (const x of bad) { const g = REGIONS[x.id.slice(3)], a = X(Math.max(0, pos(g[0]) - .5)), b = X(Math.min(n - 1, pos(g[1]) + .5)); svg.append(S('rect', { x: a, y: top, width: b - a, height: H - top - bot, fill: '#FFB020', 'fill-opacity': .13 }), S('rect', { x: a, y: top, width: b - a, height: 2, fill: '#FFB020' })); }
  for (let v = 0; v >= lo; v -= 12) svg.append(S('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: '#12351b' }), S('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end' }, String(v)));
  svg.append(S('path', { d: 'M' + T.map((t, i) => `${X(i)},${Y(t[2])}`).join('L') + 'L' + T.map((t, i) => `${X(i)},${Y(t[0])}`).reverse().join('L') + 'Z', fill: '#17502a' }));
  svg.append(S('path', { d: 'M' + y.map((v, i) => `${X(i)},${Y(v)}`).join('L'), fill: 'none', stroke: '#00FF41', 'stroke-width': 2.2, 'stroke-linejoin': 'round' }));
  for (const [f, t] of small ? [[31.5, '30'], [100, '100'], [315, '300'], [1000, '1k'], [3150, '3k'], [10000, '10k']] : [[31.5, '30 Hz'], [63, '60'], [125, '125'], [250, '250'], [500, '500'], [1000, '1 kHz'], [2000, '2k'], [4000, '4k'], [8000, '8k'], [16000, '16k']]) svg.append(S('text', { x: Math.min(X(BANDS.indexOf(f)), W - 18), y: H - 8, 'text-anchor': 'middle' }, t));
  const cross = S('line', { y1: top, y2: H - bot, stroke: '#E6F5E9', 'stroke-opacity': .6, visibility: 'hidden' }), dot = S('circle', { r: 5, fill: '#00FF41', stroke: '#050d07', 'stroke-width': 2, visibility: 'hidden' }); svg.append(cross, dot);
  const tip = el('div', 'tip'); tip.hidden = true; const box = $('tone'); box.replaceChildren(svg, tip);
  const hzT = f => f >= 1000 ? `${+(f / 1000).toFixed(2)} kHz` : `${f} Hz`;
  svg.onpointermove = svg.onpointerdown = e => {
    const q = svg.getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - q.left) / q.width * W - L) / (W - L - R) * (n - 1))));
    for (const [k, v] of [['x1', X(i)], ['x2', X(i)], ['visibility', 'visible']]) cross.setAttribute(k, v); dot.setAttribute('cx', X(i)); dot.setAttribute('cy', Y(y[i])); dot.setAttribute('visibility', 'visible');
    tip.hidden = false; tip.replaceChildren(el('b', '', `${f1(y[i])} dB`), el('div', '', hzT(BANDS[i])), el('div', '', `Target ${f1(T[i][0])} to ${f1(T[i][2])}`));
    const x = X(i) / W * q.width; tip.style.left = (x > q.width / 2 ? x - tip.offsetWidth - 12 : x + 12) + 'px';
  };
  svg.onpointerleave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); };
  $('toneNote').textContent = `Bass is on the left, treble on the right. Your song is matched in volume first, so this is only about balance. The shaded target is the middle of ${j.T.n} ${j.measuredGenre ? j.G.name.toLowerCase() + ' references' : 'references in mixed styles, since this genre has no set of its own yet'}.`;
  $('toneKey').replaceChildren(el('span', '', 'Your song'), el('span', 'zone', 'Target range'), ...(bad.length ? [el('span', 'bad', 'Worth fixing')] : []));
  const tr = (c, t) => { const e = el('tr'); c.forEach(v => e.append(el(t, '', v))); return e; };
  $('toneTbl').replaceChildren(tr(['Band', 'Your song (dB)', 'Target from', 'Target to'], 'th'), ...BANDS.map((f, i) => tr([hzT(f), f1(y[i]), f1(T[i][0]), f1(T[i][2])], 'td')));
}

/* ---------- player: hear the spot, solo the problem ---------- */
const audio = new Audio(); audio.preload = 'auto'; let playable = true, url = null, ctx = null, chain = null, soloBand = null, soloOn = false, marks = [];
function loadAudio(f) { if (url) URL.revokeObjectURL(url); playable = !/\.aiff?$/i.test(f.name) || audio.canPlayType('audio/aiff') !== ''; url = URL.createObjectURL(f); audio.src = url; $('play').disabled = !playable; }
audio.onerror = () => { if (cur && playable && audio.src) { playable = false; $('play').disabled = true; document.querySelectorAll('.spots').forEach(s => s.remove()); } };
function graph() {
  if (ctx) return; ctx = new (window.AudioContext || window.webkitAudioContext)();
  const src = ctx.createMediaElementSource(audio), dry = ctx.createGain(), wet = ctx.createGain(), f = ['highpass', 'highpass', 'lowpass', 'lowpass'].map(t => { const b = ctx.createBiquadFilter(); b.type = t; return b; });
  src.connect(dry).connect(ctx.destination); f.reduce((a, b) => a.connect(b), src).connect(wet).connect(ctx.destination); wet.gain.value = 0; chain = { dry, wet, f };
}
function route() { if (!chain) return; const on = soloOn && soloBand, t = ctx.currentTime; chain.dry.gain.setTargetAtTime(on ? 0 : 1, t, .02); chain.wet.gain.setTargetAtTime(on ? 1.6 : 0, t, .02); if (soloBand) chain.f.forEach((b, i) => { b.frequency.value = soloBand[i < 2 ? 0 : 1]; }); }
function setSolo(b) { soloBand = b; if (!b) soloOn = false; $('solo').hidden = !b; $('solo').setAttribute('aria-pressed', soloOn); route(); }
function start() { graph(); ctx.resume(); route(); audio.play().catch(() => { }); }
function stop() { audio.pause(); }
const seek = t => { audio.currentTime = Math.max(0, Math.min(t, (cur ? cur.r.dur : 0) - .1)); drawWave(); };
$('play').onclick = () => audio.paused ? start() : stop();
$('solo').onclick = () => { soloOn = !soloOn; $('solo').setAttribute('aria-pressed', soloOn); $('solo').textContent = soloOn ? 'Full song' : 'Solo problem'; route(); };
audio.onplay = () => { $('play').classList.add('on'); $('play').setAttribute('aria-label', 'Pause'); tick(); };
audio.onpause = () => { $('play').classList.remove('on'); $('play').setAttribute('aria-label', 'Play'); };
const tick = () => { drawWave(); if (!audio.paused) requestAnimationFrame(tick); };
function drawWave() {
  const c = $('wave'), w = c.clientWidth, h = c.clientHeight; if (!cur || !w) return; const k = devicePixelRatio || 1; if (c.width !== Math.round(w * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); }
  const g = c.getContext('2d'), { env, dur } = cur.r, at = audio.currentTime / dur; g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,176,32,.28)'; for (const [a, b] of marks) g.fillRect(a / dur * w, 0, Math.max(2, (b - a) / dur * w), h);
  const mx = Math.max(.05, ...env); for (let x = 0; x < w; x += 3) { const m = env[Math.min(env.length - 1, Math.floor(x / w * env.length))] / mx * (h - 4); g.fillStyle = x / w < at ? '#00FF41' : '#1f7a38'; g.fillRect(x, (h - m) / 2, 2, Math.max(1, m)); }
  g.fillStyle = '#fff'; g.fillRect(at * w - 1, 0, 2, h); $('time').textContent = mmss(audio.currentTime); c.setAttribute('aria-valuemax', Math.round(dur)); c.setAttribute('aria-valuenow', Math.round(audio.currentTime)); c.setAttribute('aria-valuetext', mmss(audio.currentTime));
}
{ const c = $('wave'), to = e => { const q = c.getBoundingClientRect(); seek((e.clientX - q.left) / q.width * cur.r.dur); }; c.onpointerdown = e => { c.setPointerCapture(e.pointerId); to(e); }; c.onpointermove = e => { if (e.buttons) to(e); }; c.onkeydown = e => { const d = { ArrowLeft: -5, ArrowRight: 5 }[e.key]; if (d) { e.preventDefault(); seek(audio.currentTime + d); } }; }
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (cur && !$('result').hidden) { drawWave(); tone(cur.j, cur.r); } }, 150); });

/* ---------- actions ---------- */
$('again').onclick = () => { stop(); $('file').click(); };
const toast = t => { $('toast').textContent = t; $('toast').classList.add('on'); setTimeout(() => $('toast').classList.remove('on'), 1800); };
$('copy').onclick = async () => {
  const { j, r, name } = cur, L = [`${name}: ${j.letter} (${j.score}/100), graded as a ${j.G.name} ${j.type}`, j.verdict, `${f1(r.lufs)} LUFS, ${f1(r.tp)} dBTP, loudness range ${f1(r.lra)} LU`, ''];
  j.issues.forEach((x, i) => L.push(`${i + 1}. ${x.title} [${SURE[x.sure]}]`, `   Where: ${x.where}`, `   Measured: ${x.num}`, `   Try: ${x.fix}`)); if (j.good.length) L.push('', 'Already good:', ...j.good.map(g => `- ${g}`)); L.push('', 'mixandmaster.anydoma.in');
  const text = L.join('\n'); try { await navigator.clipboard.writeText(text); } catch { const t = el('textarea'); t.value = text; body.append(t); t.select(); document.execCommand('copy'); t.remove(); } toast('Report copied');
};

/* ---------- rain: runs faster while it listens ---------- */
let rainSpeed = 1;
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const c = $('rain'), g = c.getContext('2d'), CH = 'MIX&MASTER0123456789CACHE404@='; let cols = [], last = 0;
  const size = () => { c.width = innerWidth; c.height = 620; cols = Array.from({ length: Math.ceil(innerWidth / 22) }, () => Math.random() * -40); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); }; size(); let w0 = innerWidth; addEventListener('resize', () => { if (innerWidth !== w0) { w0 = innerWidth; size(); } });
  const draw = t => { requestAnimationFrame(draw); if (t - last < 90 / rainSpeed || document.hidden || scrollY > 620) return; last = t; g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(0, 0, c.width, c.height); g.font = '18px Cache, monospace'; cols.forEach((y, i) => { g.fillStyle = Math.random() < .06 ? '#00FF41' : '#00AA28'; g.fillText(CH[Math.random() * CH.length | 0], i * 22, y * 22); cols[i] = y * 22 > c.height && Math.random() > .96 ? 0 : y + 1; }); };
  document.fonts.load('18px Cache').finally(() => requestAnimationFrame(draw));
}
