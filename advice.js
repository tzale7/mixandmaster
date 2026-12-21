// Opinions. Turns measurements from engine.js into a grade and plain-English fixes.
import { BANDS } from './engine.js';

// name: [low, high, label]
export const REGIONS = {
  sub: [25, 50, 'sub'], bass: [63, 125, 'bass'], warm: [160, 250, 'low mids'], box: [315, 500, 'boxy zone'], body: [630, 1250, 'mids'],
  pres: [1600, 3150, 'presence'], bite: [4000, 5000, 'bite'], sizz: [6300, 8000, 'sizzle'], air: [10000, 12500, 'air']
};
const RK = Object.keys(REGIONS), idx = RK.map(k => BANDS.map((f, b) => f >= REGIONS[k][0] && f <= REGIONS[k][1] ? b : -1).filter(b => b >= 0));
const db = p => 10 * Math.log10(p + 1e-12), pw = d => 10 ** (d / 10);
const quant = (a, p) => { a = [...a].sort((x, y) => x - y); return a.length ? a[Math.round((a.length - 1) * p)] : 0; };

// ---- 4 second windows, stepped by 1 s, only where the song is actually playing ----
import { normalize } from './engine.js';
export function windows(r) {
  const o = [], W = 4;
  for (let t = 0; t + W <= r.bandSec.length || t === 0; t++) {
    const e = new Float64Array(BANDS.length); let pk = 0;
    for (let s = t; s < Math.min(t + W, r.bandSec.length); s++) { for (let b = 0; b < e.length; b++) e[b] += r.bandSec[s][b]; pk = Math.max(pk, r.tpSec[s] || 0); }
    const c = normalize(e), l = r.st[Math.min(r.st.length - 1, t * 10 + 5)] ?? r.lufs;
    if (l > r.lufs - 8 && l > -70) o.push({ t, reg: idx.map(i => db(i.reduce((a, b) => a + pw(c[b]), 0))), l, punch: 20 * Math.log10(pk + 1e-9) - l });
    if (t + W > r.bandSec.length) break;
  }
  return o;
}
export function features(r) {
  const w = windows(r);
  return {
    curve: r.curve, reg: idx.map(i => db(i.reduce((a, b) => a + pw(r.curve[b]), 0))), win: RK.map((_, k) => quant(w.map(x => x.reg[k]), .9)),
    harsh: r.harshP99, lufs: r.lufs, lra: r.lra, punch: quant(w.map(x => x.punch), .5), side: Math.max(-40, r.sideMid)
  };
}

/* ---------- genres ----------
   tone: which measured set the frequency targets come from.
   loud / punch: [low, high] comfort zones. These are engineering convention, sanity-checked against the measured sets. */
export const GENRES = {
  rap: { name: 'Rap / hip hop', tone: 'rap', loud: [-12.5, -6], punch: 7, quietOk: 0 },
  rnb: { name: 'R&B', tone: 'all', loud: [-13.5, -7], punch: 7.5 },
  pop: { name: 'Pop', tone: 'all', loud: [-12.5, -6.5], punch: 7 },
  dance: { name: 'House / dance', tone: 'house', loud: [-11.5, -6], punch: 7 },
  rock: { name: 'Rock', tone: 'all', loud: [-13, -6.5], punch: 7 },
  classic: { name: 'Classic rock / pop', tone: 'classic', loud: [-17, -8.5], punch: 8.5 },
  acoustic: { name: 'Acoustic / folk', tone: 'all', loud: [-18, -9.5], punch: 9.5 },
  other: { name: 'Something else', tone: 'all', loud: [-16.5, -6.5], punch: 7.5 }
};

export const mmss = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const f1 = v => (Math.abs(v) < .05 ? 0 : v).toFixed(1), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hz = f => f >= 1000 ? `${+(f / 1000).toFixed(1)} kHz` : `${Math.round(f)} Hz`;
const move = d => { const a = clamp(Math.round(d), 1, 6); return a <= 1 ? '1 to 2 dB' : a >= 6 ? '4 to 6 dB' : `${a - 1} to ${a} dB`; };

// Group a list of window start times (4 s windows) into ranges.
function ranges(ts, len = 4, gap = 3) {
  const o = []; for (const t of [...ts].sort((a, b) => a - b)) { const l = o[o.length - 1]; if (l && t <= l[1] + gap) l[1] = Math.max(l[1], t + len); else o.push([t, t + len]); }
  return o;
}
const clipR = (rs, dur) => rs.map(([a, b]) => [a, Math.min(b, dur)]);
const biggest = rs => [...rs].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
const say = rs => { const b = biggest(rs).slice(0, 2).sort((x, y) => x[0] - y[0]).map(r => `${mmss(r[0])} to ${mmss(r[1])}`); return b.join(' and ') + (rs.length > 2 ? `, plus ${rs.length - 2} more spot${rs.length > 3 ? 's' : ''}` : ''); };

const HIGH = {
  sub: ['The sub is louder than it should be', 'The very bottom is taking up room the rest of the song needs. On small speakers it turns to mush and it makes the limiter pump.', 'Pull the 808 or sub down {d}, or use a low shelf at {f}. High-pass everything that is not kick or bass at 30 Hz.'],
  bass: ['The bass is too heavy', 'Kick and bass weight is sitting above where songs like this usually land, so everything else sounds smaller next to it.', 'Turn the bass down {d}, or cut {d} with a wide EQ around {f}. If kick and bass fight, duck the bass a little each time the kick hits.'],
  warm: ['Muddy low mids', 'There is a buildup just above the bass. This is what makes a song sound like it is under a blanket.', 'Cut {d} around {f} with a medium-wide EQ. Start with vocals, pads, guitars and keys, not the bass.'],
  box: ['Boxy, small-room sound', 'Extra energy here makes vocals and drums sound like they were recorded in a box or a closet.', 'Cut {d} around {f} on the vocal and any thick synths or guitars. Sweep a narrow boost first to find the ugliest spot, then cut there.'],
  body: ['The mids are crowded', 'Too many parts are stacked in the same middle range, so it can sound honky or like a phone speaker.', 'Pick the one part that matters most here, then cut {d} around {f} on the others.'],
  pres: ['Pushy, shouty upper mids', 'This is where ears are most sensitive. Too much of it gets tiring quickly, especially turned up.', 'Cut {d} around {f} on the lead vocal or lead synth. A dynamic EQ that only grabs the loud moments sounds most natural.'],
  bite: ['Sharp, biting top', 'This area gives consonants and snares their edge. Too much of it stings on earbuds.', 'Cut {d} around {f}. Check the lead vocal first, then snare and claps. A de-esser works well here.'],
  sizz: ['The hi-hats or S sounds are too loud', 'The sizzle zone, where hats, cymbals and S sounds live, is louder than it should be. That is the part that makes people turn a song down.', 'Cut {d} around {f} on the hi-hats and cymbals. If your S sounds sting too, put a de-esser on the vocal at the same spot.'],
  air: ['Too much fizz up top', 'The very top is hyped. It can sound impressive for ten seconds, then thin and hissy.', 'Ease off any high shelf by {d} above {f}. Check for stacked exciters or bright presets on the master.']
};
const LOW = {
  sub: ['The deep low end is missing', 'There is not much happening at the very bottom, so it will feel light in a car or a club.', 'Bring up the 808 or sub {d}, or add a low shelf at {f}. If a high-pass filter is on the master, move it down to 25 Hz.'],
  bass: ['The bass is thin', 'Kick and bass are sitting quieter than in similar songs, so it will not hit.', 'Turn the bass up {d}, or add a wide {d} boost around {f}. Light saturation helps it show up on phones.'],
  warm: ['It sounds thin', 'The low mids are scooped out, so vocals and instruments lose their weight.', 'Add {d} around {f}, or ease back high-pass filters that are set too high on vocals and keys.'],
  box: ['The lower mids are scooped', 'This range has been cut a lot, so the song can sound hollow.', 'Bring back {d} around {f}. Look for EQ cuts that got stacked across several tracks.'],
  body: ['The middle is hollow', 'Vocals and melody live here. On a phone speaker this range is most of what people hear.', 'Raise the lead vocal or main melody {d}, or add a wide {d} boost around {f}.'],
  pres: ['The vocal area is buried', 'Not much is happening where words become clear, so lyrics may be hard to follow.', 'Raise the lead vocal {d}, or add {d} around {f} on it. Then cut the same spot on whatever plays behind it.'],
  bite: ['It lacks edge', 'Snares and consonants are soft, so the song feels a bit far away.', 'Add {d} around {f} on the vocal and snare.'],
  sizz: ['The top end is dull', 'Hats, breath and detail are quieter than in similar songs, so it sounds covered.', 'Add {d} with a high shelf from {f}, or turn up the hats.'],
  air: ['Not much air', 'The very top is rolled off, so the song sounds closed in next to professional releases.', 'Add {d} with a gentle high shelf from {f}. Keep it subtle.']
};
const GOODTONE = 'Tone sits where similar songs sit. No frequency area is sticking out.';

// One smooth scale: the closer to (or past) the ceiling, the more it costs. Loud masters start paying at -2 dB, quieter ones at -1.
// Past 0 dB the slope eases, and overs in an MP3 or M4A count less because the encoder adds some of them.
const tpCost = r => { const k = r.lufs > -14 ? 2 : 1, c = clamp((Math.min(r.tp, 0) + k) * 11, 0, 40) + Math.max(0, r.tp) * 6, safe = (k - 1) * 11; return Math.min(40, r.lossless || c < safe ? c : safe + (c - safe) * .4); };

/* ---------- the judge ---------- */
export function judge(r, { type = 'master', genre = 'rap' } = {}, TARGETS) {
  const G = GENRES[genre], T = TARGETS[G.tone], isMix = type === 'mix', w = windows(r), F = features(r), out = [], good = [], dur = r.dur;
  const cats = { loud: 100, peaks: 100, dyn: 100, tone: 100, harsh: 100, low: 100, stereo: 100, edges: 100 };
  const add = o => { out.push(o); };
  const hit = (c, p) => { cats[c] = clamp(cats[c] - p, 0, 100); };
  const wide = isMix ? 1 : 0; // an unfinished mix gets more slack
  const measuredGenre = G.tone !== 'all', refText = measuredGenre ? `all ${T.n} reference songs` : `all ${T.n} reference songs (mixed styles)`;
  if (r.lufs < -65 || !isFinite(r.lufs)) return { silent: true };

  /* tone, region by region */
  const lossyTop = r.cutoff < 17000; let toneHits = 0;
  RK.forEach((k, i) => {
    const [mn, p15, md, p85, mx] = T.reg[i], v = F.reg[i], low = i < 2, slack = wide + (k === 'sub' ? 2 : low ? 1 : 0);
    // Comfort zone: middle of the reference pack, but never tighter than 2.5 dB either side.
    const hi = Math.max(p85, md + 2.5) + slack, lo = Math.min(p15, md - 2.5) - slack - (k === 'air' ? 3 : k === 'sub' ? 4 : 0);
    if (v > md + 2 && v > mx + .15 + slack) hit(k === 'bite' || k === 'sizz' ? 'harsh' : low ? 'low' : 'tone', 6);
    if (v < md - 2 && v < mn - .15 - slack) hit(low ? 'low' : 'tone', 8);
    const cat = low ? 'low' : (k === 'bite' || k === 'sizz') && v > md ? 'harsh' : 'tone';
    if (v > hi || v < lo) hit(cat, clamp(Math.abs(v > hi ? v - hi : lo - v) * (cat === 'harsh' ? 9 : 7) + 4, 0, 24));
    const over = v - hi, under = lo - v;
    // Flag it when it is clearly outside the zone, or past every single reference.
    const up = over > .75 || (v > md + 2 && v > mx + .15 + slack), dn = under > .75 || (v < md - 2 && v < mn - .15 - slack);
    if (!(up || dn) || (!up && k === 'air' && lossyTop) || (!up && k === 'bite')) return;
    toneHits++;
    const beyond = up ? v - mx : mn - v, d = Math.abs(v - md);
    // The exact spot: whichever band inside the region strays furthest from the typical curve.
    let bi = idx[i][0], best = -99, all = idx[i].map(b => up ? r.curve[b] - T.curve[b][1] : T.curve[b][1] - r.curve[b]);
    idx[i].forEach((b, j) => { if (all[j] > best) { best = all[j]; bi = b; } });
    let f = BANDS[bi]; if (all.every(x => Math.abs(x - best) < 1.2)) f = Math.sqrt(BANDS[idx[i][0]] * BANDS[idx[i][idx[i].length - 1]]);
    f = f >= 1000 ? Math.round(f / 500) * 500 : f >= 100 ? Math.round(f / 10) * 10 : Math.round(f / 5) * 5;
    const bad = w.filter(x => up ? x.reg[i] > Math.min(hi, v - .5) - .5 : x.reg[i] < Math.max(lo, v + .5) + .5), share = w.length ? bad.length / w.length : 1, rs = clipR(ranges(bad.map(x => x.t)), dur), through = share > .7;
    let where = through ? 'All the way through' : rs.length ? say(rs) : 'Overall balance';
    let why = '';
    if (up && (k === 'sizz' || k === 'bite' || k === 'air')) why = through ? ' It is there from start to finish, so it is probably the beat (hats, cymbals, claps) and not one vocal line.' : ' It comes and goes, so solo the vocal and the hats in those spots to see which one it is.';
    const D = (up ? HIGH : LOW)[k], fill = s => s.replaceAll('{d}', move(d)).replaceAll('{f}', hz(f));
    add({
      id: (up ? 'hi-' : 'lo-') + k, cat, title: up && over <= .75 ? D[0].replace('too loud', 'a little loud').replace('too heavy', 'a little heavy') : D[0], what: D[1] + why, fix: fill(D[2]), where, ranges: through ? [] : rs, through,
      num: `${f1(d)} dB ${up ? 'above' : 'below'} the typical level${beyond > .1 ? `, ${up ? 'louder' : 'quieter'} than ${refText}` : ''}`,
      sure: beyond > .1 && T.n >= 5 && cat === 'harsh' ? 2 : 1, src: 'measured', solo: [REGIONS[k][0] * .85, REGIONS[k][1] * 1.2],
      sev: clamp(Math.max(0, up ? over : under) * 8 + (beyond > 0 ? 14 : 4) + (k === 'sizz' && up ? 4 : 0), 5, 38)
    });
  });
  // Neighbouring areas with the same problem are one problem. Keep the bigger one.
  for (const [a, b] of [['lo-sizz', 'lo-air'], ['hi-warm', 'hi-box'], ['lo-warm', 'lo-box'], ['hi-sizz', 'hi-bite'], ['hi-sizz', 'hi-air'], ['lo-sub', 'lo-bass']]) {
    const x = out.find(o => o.id === a), y = out.find(o => o.id === b); if (x && y) out.splice(out.indexOf(x.sev >= y.sev ? y : x), 1);
  }


  /* closeness: full marks only when the whole balance sits near the middle of the references */
  { const z = RK.map((k, i) => { const [, a, m, b] = T.reg[i]; return (F.reg[i] - m) / Math.max(2.5, F.reg[i] > m ? b - m : m - a); }).slice(2);
    hit('tone', clamp((Math.sqrt(z.reduce((a, x) => a + x * x, 0) / z.length) - .5) * 14, 0, 14)); }

  /* short harsh spikes */
  const hmx = T.harsh[4], hd = r.harshP99 - T.harsh[2]; // keep a smooth slope so small improvements show in the score
  hit('harsh', clamp((hd - .5) * 5, 0, 40));
  { const i = RK.indexOf('sizz'); hit('harsh', clamp((F.reg[i] - T.reg[i][2]) * 4, 0, 16)); } // brighter than typical costs a little even before it is a problem
  if (r.harshP99 > hmx + .75 && !out.some(o => o.id === 'hi-sizz' || o.id === 'hi-bite')) {
    const rs = clipR(ranges(r.harshTimes.map(t => Math.floor(t)), 1, 1), dur);
    add({ id: 'spikes', cat: 'harsh', title: 'Quick harsh spikes', what: 'The overall brightness is fine, but certain hits jump out for a split second. Usually it is an S sound, a clap or a crash.', fix: 'Put a de-esser or dynamic EQ on 5 to 8 kHz so it only grabs those hits. Start with 3 dB of reduction.', where: say(rs), ranges: biggest(rs).slice(0, 6), num: `Sharpest hits are ${f1(r.harshP99 - hmx)} dB above the sharpest reference`, sure: 2, src: 'measured', solo: [4000, 9000], sev: 16 });
  }

  // Style varies and the reference packs are small, so tone can only cost a song so much. The label says how sure it is.
  cats.tone = Math.max(cats.tone, 74);

  /* a section that sticks out even though the average is fine */
  for (const k of ['warm', 'box', 'pres', 'bite', 'sizz']) {
    const i = RK.indexOf(k); if (out.some(o => o.id === 'hi-' + k)) continue;
    const lim = Math.max(T.win[i], F.reg[i] + 2.5) + .75 + wide, rs = clipR(ranges(w.filter(x => x.reg[i] > lim && x.l > r.lufs - 4).map(x => x.t), 4, 1), dur).filter(x => x[1] - x[0] >= 7);
    if (!rs.length || rs.reduce((a, x) => a + x[1] - x[0], 0) > dur * .4) continue;
    hit(k === 'bite' || k === 'sizz' ? 'harsh' : 'tone', 5);
    add({ id: 'sec-' + k, cat: k === 'bite' || k === 'sizz' ? 'harsh' : 'tone', title: `One section gets heavy in the ${REGIONS[k][2]}`, what: `The song is balanced overall, but this part pushes ${hz(REGIONS[k][0])} to ${hz(REGIONS[k][1])} much harder than the rest.`, fix: `Automate a 2 to 3 dB cut in that range for just this section. If it is a breakdown or an effect you like, leave it.`, where: say(rs), ranges: rs, num: 'Compared with the rest of your own song', sure: 1, src: 'measured', solo: [REGIONS[k][0] * .85, REGIONS[k][1] * 1.2], sev: 9 });
  }

  /* clipping and peaks */
  const rate = r.clip.runs / dur, cs = [...r.clip.perSec].map((n, t) => [n, t]).filter(x => x[0] > Math.max(2, rate * .5)), crs = clipR(ranges(cs.map(x => x[1]), 1, 2), dur), cthru = cs.length > dur * .6;
  if (rate > .05 || r.clip.runs > 12) {
    hit('peaks', clamp(24 * Math.log10(1 + rate / 2.5) + 3, 3, 75));
    const big = rate > 25;
    add({
      id: 'clip', cat: 'peaks', title: big ? 'It is clipping hard' : rate > 2 ? 'Clipping you may be able to hear' : 'A few clipped peaks',
      what: big ? 'The tops of the waveform are sliced off flat. That is distortion baked into the file, and mastering cannot take it back out.' : 'Some peaks are cut off flat at the ceiling. Short ones on drums often pass unnoticed. On vocals they crackle.',
      fix: isMix ? 'Pull every track down by the same amount until the mix peaks around -6 dB, then export again as 24-bit.' : `Turn the level going into your limiter down ${big ? '3 to 6 dB' : '1 to 2 dB'} and export again. If the clipping is on purpose for loudness, use a soft clipper with oversampling on the drums only.`,
      where: cthru ? 'All the way through' : crs.length ? say(crs) : 'Scattered', ranges: cthru ? [] : biggest(crs).slice(0, 12), through: cthru, num: `${r.clip.runs.toLocaleString('en-US')} flat-topped peaks, longest ${r.clip.longest} samples`, sure: 3, src: 'direct', sev: clamp(12 + 20 * Math.log10(1 + rate), 8, 85)
    });
  } else good.push('No clipping. The waveform peaks are clean.');
  const lossyNote = r.lossless ? '' : ' MP3 and M4A files usually peak a bit higher than the original, so check your WAV before changing anything.';
  if (isMix) {
    if (r.tp > -1 && rate <= 25) { hit('peaks', 14); add({ id: 'headroom', cat: 'peaks', title: 'Leave more room for mastering', what: 'The mix is already touching the ceiling, so a mastering engineer has nowhere to go.', fix: `Turn the whole mix down about ${Math.ceil(r.tp + 6)} dB so it peaks near -6 dB. Move the master fader, not the individual tracks.`, where: 'Whole file', ranges: [], num: `Peaks at ${f1(r.tp)} dBTP`, sure: 3, src: 'convention', sev: 24 }); }
    else if (r.tp <= -1) good.push(`Peaks at ${f1(r.tp)} dB, so there is room left for mastering.`);
  } else if (r.tp > .05) {
    const dbl = out.some(o => o.id === 'clip') ? .5 : 1; // same cause as the clipping, so do not punish twice
    hit('peaks', tpCost(r) * dbl);
    const ts = [...r.tpSec].map((v, t) => [v, t]).filter(x => x[0] > 1), rs = clipR(ranges(ts.map(x => x[1]), 1, 2), dur), thr = ts.length > dur * .6;
    add({ id: 'tp', cat: 'peaks', title: 'Peaks go over the limit', what: 'Between the samples, the real wave goes past 0 dB. It can crackle on some speakers, and more so after streaming services compress it.' + lossyNote, fix: 'Set your limiter ceiling to -1.0 dB, turn on true peak mode, and export again.', where: thr ? 'All the way through' : say(rs), ranges: thr ? [] : biggest(rs).slice(0, 12), through: thr, num: `True peak ${f1(r.tp)} dBTP. The usual safe limit is -1.0. Plenty of loud releases go over it.`, sure: 3, src: 'convention', sev: clamp(16 + r.tp * 7, 16, 45) * (r.lossless ? 1 : .6) * dbl });
  } else if (r.lufs > -14 && r.tp > -1.5) {
    // Loud masters overshoot more when they are turned into streaming files, so they need more headroom.
    hit('peaks', tpCost(r)); add({ id: 'tp', cat: 'peaks', title: 'Peaks sit close to the limit for a song this loud', what: 'Streaming services shrink your file, and loud songs can jump 1 to 3 dB past the ceiling when that happens. You may never hear it, but it can add a little crackle.' + lossyNote, fix: 'Lower your limiter ceiling to between -1.5 and -2 dB with true peak mode on. The song will only be about 1 dB quieter.', where: 'Whole file', ranges: [], num: `True peak ${f1(r.tp)} dBTP at ${f1(r.lufs)} LUFS. Common advice is -2 when a master is louder than -14.`, sure: 2, src: 'convention', sev: 9 });
  } else if (r.tp > -.6) {
    hit('peaks', tpCost(r)); add({ id: 'tp', cat: 'peaks', title: 'Peaks sit very close to the limit', what: 'It is legal, but streaming services shrink your file and that can nudge peaks over.' + lossyNote, fix: 'Lower your limiter ceiling to -1.0 dB with true peak mode on. You will not hear the difference.', where: 'Whole file', ranges: [], num: `True peak ${f1(r.tp)} dBTP`, sure: 2, src: 'convention', sev: 6 });
  } else good.push(`Peaks are under control at ${f1(r.tp)} dBTP, safe for streaming.`);

  /* loudness (masters only) */
  const [lq, ll] = G.loud, conv = -14 - r.lufs;
  if (!isMix) {
    if (r.lufs < lq) {
      const d = lq - r.lufs, room = -1 - r.tp; hit('loud', clamp(d * 6 + 4, 0, 90));
      if (d > .5) add({ id: 'quiet', cat: 'loud', title: d > 6 ? 'Way too quiet for a finished master' : 'Quieter than similar songs', what: 'Next to other songs in a playlist or a DJ set, this one will feel small.', fix: room >= d ? `There is unused space above your peaks. Turn the whole file up ${Math.floor(room)} dB. No limiter needed.` : `Add a limiter with a -1.0 dB ceiling and bring the input up about ${Math.max(1, Math.round(d))} to ${Math.max(1, Math.round(d)) + 2} dB. Stop when the drums start to lose their snap.`, where: 'Whole song', ranges: [], num: `${f1(r.lufs)} LUFS. ${G.name} masters usually land between ${lq} and ${ll}.`, sure: d > 3 ? 3 : 2, src: 'convention', sev: clamp(10 + d * 4, 10, 80) });
    } else if (r.lufs > ll) {
      const d = r.lufs - ll; hit('loud', clamp(d * 10 + 5, 0, 60));
      add({ id: 'loud', cat: 'loud', title: 'Pushed past the point of paying off', what: `Streaming services will turn this down about ${Math.round(-conv)} dB, so the extra loudness is lost and only the squash stays.`, fix: `Back the limiter off ${Math.max(1, Math.round(d))} to ${Math.max(1, Math.round(d)) + 1} dB. It will play at the same volume on streaming, with more punch.`, where: 'Whole song', ranges: [], num: `${f1(r.lufs)} LUFS. ${G.name} masters usually land between ${lq} and ${ll}.`, sure: 2, src: 'convention', sev: clamp(10 + d * 7, 10, 40) });
    } else good.push(`Loudness is right for ${genre === 'other' ? 'a finished song' : G.name.toLowerCase().replace('r&b', 'R&B')} at ${f1(r.lufs)} LUFS.`);
  }

  /* dynamics */
  const pl = G.punch + (isMix ? 2.5 : 0);
  hit('dyn', clamp((pl + 3 - F.punch) * 4, 0, 12) + (dur > 60 ? clamp((4 - r.lra) * 3, 0, 8) : 0)); // full marks need real punch and some movement between sections
  if (F.punch < pl) {
    const d = pl - F.punch; hit('dyn', clamp(d * 11 + 4, 0, 75));
    if (d > .4) add(isMix ? { id: 'squash', cat: 'dyn', title: 'Something is already squashing the mix', what: 'The peaks and the average level are very close together. That usually means a limiter or heavy compressor is still on the mix bus.', fix: 'Bypass the limiter on the master channel before you export. Keep light glue compression if it is part of the sound.', where: 'Whole song', ranges: [], num: `Peaks sit only ${f1(F.punch)} dB above the average`, sure: 2, src: 'convention', sev: clamp(12 + d * 5, 12, 40) }
      : { id: 'squash', cat: 'dyn', title: 'The drums are losing their punch', what: 'The peaks are pressed down so close to the average that kicks and snares stop jumping out.', fix: `Ease the limiter back ${Math.max(1, Math.round(d))} to ${Math.max(1, Math.round(d)) + 1} dB, or clip only the drums a little before the limiter so it works less.`, where: 'Whole song', ranges: [], num: `Peaks sit ${f1(F.punch)} dB above the average. Under ${pl} usually sounds flat.`, sure: 2, src: 'convention', sev: clamp(10 + d * 6, 10, 45) });
  } else good.push(isMix ? 'The mix still has its punch. Nothing is over-compressed.' : 'The drums still have punch. It is not over-limited.');
  if (dur > 60 && r.lra < Math.min(2.2, T.lra[0])) { add({ id: 'flat', cat: 'dyn', title: 'Every section is the same volume', what: 'Verse, hook and bridge all hit equally hard, so the hook does not feel like a lift. That can be a choice, and it is common in loud rap.', fix: 'Try pulling the verses down 1 dB, or drop the kick or bass for one bar before each hook.', where: 'Whole song', ranges: [], num: `Loudness range ${f1(r.lra)} LU`, sure: 1, src: 'measured', sev: 5 }); }

  /* low end phase and stereo */
  const pwr = r.curve.map(pw), lowShare = 100 * pwr.reduce((a, v, b) => a + (BANDS[b] <= 100 ? v : BANDS[b] === 125 ? v * .4 : 0), 0) / pwr.reduce((a, v) => a + v, 0);
  const lowFlag = out.some(o => o.id === 'hi-sub' || o.id === 'hi-bass'); // already charged for, so do not charge twice
  if (!lowFlag) hit('low', clamp((lowShare - 68) * 1.5, 0, 18));
  if (lowShare > 74 && !lowFlag) add({ id: 'lowshare', cat: 'low', title: 'The low end takes up most of the song', what: 'Most of the energy is in the 808 and kick. That is normal for bass-heavy rap, but it eats headroom and small speakers will not play it.', fix: 'Check it on a phone and in a car. If the hook feels small, turn the 808 down 1 dB, or add light saturation so it can be heard on small speakers.', where: 'Whole song', ranges: [], num: `${Math.round(lowShare)}% of the energy is below 120 Hz. Over about 74% is heavy for most released music.`, sure: 1, src: 'convention', solo: [25, 120], sev: 7 });
  const bassy = F.reg[1] > -20 || F.reg[0] > -20;
  if (r.mono) { hit('stereo', 35); add({ id: 'mono', cat: 'stereo', title: 'This file is mono', what: 'Both speakers play exactly the same thing. If your song has any stereo width, it got lost in the export.', fix: 'Check that your export is set to stereo. If you mixed in mono, pan doubles, hats and pads left and right, and keep the kick, bass and lead vocal in the center.', where: 'Whole file', ranges: [], num: '1 channel', sure: 3, src: 'direct', sev: 34 }); }
  else {
    if (r.bassCorr < .6 && bassy) {
      const vint = genre === 'classic'; hit('low', vint ? 4 : clamp((.75 - r.bassCorr) * 40, 6, 40));
      add({ id: 'bassphase', cat: 'low', title: r.bassCorr < 0 ? 'The low end cancels itself out' : 'The low end is too wide', what: 'Left and right disagree in the bass. On a phone, a club system or anything mono, part of the low end disappears.', fix: 'Make everything below 120 Hz mono with a utility or stereo tool. If the bass has a widener or chorus on it, take it off.', where: 'Below 125 Hz', ranges: [], num: `Left and right match ${Math.round(Math.max(0, r.bassCorr) * 100)}% in the bass. ${f1(Math.abs(r.bassMonoLoss))} dB is lost in mono.`, sure: r.bassMonoLoss < -1.5 ? 3 : 2, src: 'convention', solo: [30, 125], sev: vint ? 6 : clamp((.75 - r.bassCorr) * 40, 10, 45) });
    } else if (bassy && r.bassCorr > .85) good.push('The low end is centered and solid. It will hold up in a club or a car.');
    const neg = clipR(ranges(r.corrSec.map((c, t) => [c, t]).filter(x => x[0] < -.25).map(x => x[1]), 1, 1), dur).filter(x => x[1] - x[0] >= 3);
    if (r.monoLoss < -3.2) { hit('stereo', clamp((-3 - r.monoLoss) * 14 + 10, 10, 60)); add({ id: 'phase', cat: 'stereo', title: 'Parts vanish in mono', what: 'A lot of the sound cancels out when left and right are combined, which is what phones and many speakers in public places do.', fix: 'Flip on mono while you listen. Whatever disappears has a stereo widener or an out of phase double. Turn the widener down, or nudge the double by 10 to 20 ms.', where: neg.length ? say(neg) : 'Whole song', ranges: neg, num: `${f1(-r.monoLoss)} dB lost in mono`, sure: 3, src: 'direct', sev: clamp(20 + (-3 - r.monoLoss) * 6, 20, 50) }); }
    else {
      if (neg.length) { hit('stereo', 8); add({ id: 'phase', cat: 'stereo', title: 'One part is out of phase', what: 'In this spot left and right work against each other, so part of the sound drops out in mono.', fix: 'Check the wide sounds that play here in mono. Turn down the widener or narrow that track.', where: say(neg), ranges: neg, num: 'Left and right are opposite here', sure: 1, src: 'direct', sev: 9 }); }
      else good.push('It holds together in mono, so phones and small speakers will play everything.');
    }
    hit('stereo', clamp((-15 - r.sideMid) * 2.6, 0, genre === 'classic' ? 8 : 26));
    if (r.sideMid < -19 && genre !== 'classic') { const vn = r.sideMid < -27; add({ id: 'narrow', cat: 'stereo', title: vn ? 'Very narrow stereo' : 'The stereo image is narrow', what: 'Almost everything sits in the middle, so it can feel small on headphones. Plenty of rap is mixed this way on purpose.', fix: 'Pan doubles, ad-libs, hats or pads left and right. Keep the lead vocal, kick and bass in the center.', where: 'Whole song', ranges: [], num: `About ${(100 / (1 + 10 ** (-r.sideMid / 10))).toFixed(1)}% of the energy is in the sides`, sure: 1, src: 'direct', sev: vn ? 12 : 7 }); }
    if (Math.abs(r.balance) > 1.2) { const s = r.balance > 0 ? 'left' : 'right'; hit('stereo', clamp(Math.abs(r.balance) * 6, 6, 40)); add({ id: 'balance', cat: 'stereo', title: `It leans to the ${s}`, what: `The ${s} side is louder, so the song feels off center on headphones.`, fix: `Find what is panned ${s} and move something of equal weight to the other side, or turn it down 1 to 2 dB.`, where: 'Whole song', ranges: [], num: `${f1(Math.abs(r.balance))} dB louder on the ${s}`, sure: Math.abs(r.balance) > 2.5 ? 3 : 1, src: 'direct', sev: clamp(Math.abs(r.balance) * 7, 6, 40) }); }
  }

  /* edges and file health */
  if (r.endSil > 3) { hit('edges', clamp(8 + r.endSil * 2, 10, 40)); add({ id: 'tail', cat: 'edges', title: 'Dead air at the end', what: 'In a playlist, listeners sit through this before the next song starts.', fix: 'Trim the end so about half a second to one second is left after the last sound fades.', where: `${mmss(dur - r.endSil)} to ${mmss(dur)}`, ranges: [[dur - r.endSil, dur]], num: `${f1(r.endSil)} seconds of silence`, sure: 3, src: 'direct', sev: 8 }); }
  if (r.startSil > 1) { hit('edges', 15); add({ id: 'head', cat: 'edges', title: 'Slow start', what: 'The song starts with silence, which feels like a loading problem.', fix: 'Trim the start so the first sound comes in within a tenth of a second or so.', where: `0:00 to ${mmss(Math.max(1, r.startSil))}`, ranges: [[0, r.startSil]], num: `${f1(r.startSil)} seconds of silence`, sure: 3, src: 'direct', sev: 9 }); }
  if (!isMix && r.endEdge > -36) { hit('edges', 20); add({ id: 'cut', cat: 'edges', title: 'It ends mid-sound', what: 'The file stops while sound is still playing, which can click.', fix: 'Extend the export a few seconds and add a short fade on the last note.', where: `${mmss(Math.max(0, dur - 2))} to ${mmss(dur)}`, ranges: [[Math.max(0, dur - 3), dur]], num: `Still at ${Math.round(r.endEdge)} dB when it stops`, sure: r.endEdge > -20 ? 3 : 2, src: 'direct', sev: 13 }); }
  if (r.endSil <= 3 && r.startSil <= 1 && (isMix || r.endEdge <= -36)) good.push('Clean start and finish.');
  if (r.holes.length && r.holes.length < 4) { add({ id: 'hole', cat: 'edges', title: 'Total silence in the middle', what: 'If this is a planned stop, ignore it. If not, a track may have been muted or a file went missing in the export.', fix: 'Listen to this spot and check the session.', where: say(r.holes), ranges: r.holes, num: `${f1(r.holes[0][1] - r.holes[0][0])} seconds with no sound`, sure: 1, src: 'direct', sev: 7 }); }
  if (r.dc > .01) { hit('edges', 12); add({ id: 'dc', cat: 'edges', title: 'The waveform is off center', what: 'A constant offset wastes headroom and can click at edits. You cannot hear it directly.', fix: 'Run a DC offset fix, or put a 20 Hz high-pass filter on the master.', where: 'Whole file', ranges: [], num: `Offset ${(r.dc * 100).toFixed(1)}%`, sure: 3, src: 'direct', sev: 9 }); }
  if (lossyTop && r.lossless) { hit('edges', 18); add({ id: 'lossy', cat: 'edges', title: 'This may have come from a low quality file', what: `Everything above ${hz(r.cutoff)} is gone in one hard drop. That usually means an MP3 or an online rip was turned back into a ${r.kind}.`, fix: 'Export straight from your session. If you used a downloaded beat, ask the producer for the WAV.', where: 'Whole song', ranges: [], num: `Highs stop at ${hz(r.cutoff)}`, sure: 2, src: 'direct', sev: 18 }); }
  else if (!r.lossless) add({ id: 'format', cat: 'edges', title: `You uploaded ${r.kind === 'audio' ? 'a compressed file' : 'an ' + r.kind}`, what: 'It is fine for a check, but do not send this file to a distributor or a mastering engineer.', fix: 'Use a 24-bit WAV from your session for the real thing.', where: 'File', ranges: [], num: `${r.kind}, ${+(r.sr / 1000).toFixed(1)} kHz`, sure: 3, src: 'direct', sev: 3 });
  if (isMix && r.lossless && r.bits === 16) add({ id: 'bits', cat: 'edges', title: 'Export the mix in 24-bit', what: '16-bit works for a finished master, but a mix heading to mastering should keep more detail.', fix: 'Pick 24-bit WAV in your export settings, at the same sample rate as your session.', where: 'File', ranges: [], num: '16-bit file', sure: 3, src: 'convention', sev: 5 });

  if (!toneHits) good.push(GOODTONE);
  else if (!out.some(o => o.cat === 'harsh')) good.push('The top end is smooth. No harshness.');
  if (!out.some(o => o.cat === 'low') && toneHits) good.push('Low end level is in a good place.');

  /* grade */
  const W = isMix ? { peaks: 20, dyn: 14, tone: 26, harsh: 14, low: 14, stereo: 9, edges: 3 } : { loud: 12, peaks: 18, dyn: 13, tone: 21, harsh: 13, low: 11, stereo: 8, edges: 4 };
  let s = 0, ws = 0; for (const k in W) { s += W[k] * cats[k]; ws += W[k]; } let score = s / ws;
  // The weakest areas count twice: once in the average, once here. A top grade needs every area to be strong.
  const weak = Object.keys(W).filter(k => k !== 'edges').map(k => cats[k]).sort((a, b) => a - b), worst = weak[0];
  score = .6 * score + .4 * (weak[0] + weak[1] + weak[2]) / 3;
  score -= 4 * (1 - Math.exp((score - 100) / 6)); // the last few points are the hardest to earn
  if (worst < 60) score -= (60 - worst) * .15;
  if (cats.peaks < 40) score -= (40 - cats.peaks) * .4; // hard clipping cannot be undone later
  score -= .06 * out.filter(o => o.sev >= 10 && !['clip', 'tp', 'quiet'].includes(o.id)).reduce((a, o) => a + o.sev * (o.src === 'measured' ? .6 : 1), 0);
  if (worst < 90 || out.some(o => o.sev >= 8)) score = Math.min(score, 96);
  score = clamp(Math.round(score), 0, 100);
  out.sort((a, b) => b.sev - a.sev);
  const NAMES = { loud: 'Loudness', peaks: isMix ? 'Headroom' : 'Peaks', dyn: 'Punch', tone: 'Tone', harsh: 'Smoothness', low: 'Low end', stereo: 'Stereo', edges: 'File' };
  return { score, letter: letter(score), cats: Object.keys(W).map(k => ({ k, name: NAMES[k], score: Math.round(cats[k]), letter: letter(cats[k]) })), issues: out, good, F, T, G, measuredGenre, verdict: verdict(score, out, isMix), stream: stream(r, isMix), type, genre };
}
export const letter = s => s >= 97 ? 'A+' : s >= 93 ? 'A' : s >= 89.5 ? 'A-' : s >= 86.5 ? 'B+' : s >= 82.5 ? 'B' : s >= 79.5 ? 'B-' : s >= 76.5 ? 'C+' : s >= 72.5 ? 'C' : s >= 69.5 ? 'C-' : s >= 60 ? 'D' : 'F';
function verdict(s, o, mix) {
  const real = Math.min(5, o.filter(x => x.sev >= 8).length), n = real === 1 ? 'one thing' : `${real} things`;
  if (!real && s < 90) return mix ? 'Solid mix. The smaller things below are what is left.' : 'Solid, and good enough to release. The smaller things below are what is left.';
  if (!real) return mix ? 'This is ready to send to mastering.' : 'This is ready to release. Anything below is polish.';
  if (s >= 90) return `Sounds professional. Fix ${n} and it is done.`;
  if (s >= 86) return `Strong. Tighten up ${n} and it is there.`;
  if (s >= 80) return `Close. ${real === 1 ? 'One thing stands' : `${real} things stand`} between this and a pro release.`;
  if (s >= 70) return `Good bones, but ${n} will give it away as unfinished.`;
  return `Not ready yet. Start with the first fix below. It matters most.`;
}
function stream(r, mix) {
  const d = -14 - r.lufs, room = -1 - r.tp;
  return { d, mix, up: Math.max(0, Math.min(d, room)), pct: Math.pow(10, Math.min(0, d) / 20) };
}
