// Audio measurement engine. Pure math, no DOM, so it runs in a worker and in Node.
// Everything here MEASURES. Opinions live in advice.js.

export const BANDS = [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800,
  1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000];
const db = p => 10 * Math.log10(p + 1e-20);
const dba = a => 20 * Math.log10(a + 1e-10);

/* ---------- decoding: WAV and AIFF are parsed directly so clipping survives untouched ---------- */
export function decodePCM(buf) {
  const v = new DataView(buf), id = o => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (buf.byteLength < 44) return null;
  const riff = id(0) === 'RIFF' && id(8) === 'WAVE', form = id(0) === 'FORM', aifc = form && id(8) === 'AIFC';
  if (!riff && !(form && (aifc || id(8) === 'AIFF'))) return null;
  let o = 12, f = null, data = null;
  while (o + 8 <= buf.byteLength) {
    const k = id(o); let n = v.getUint32(o + 4, riff); const s = o + 8;
    if (riff && k === 'fmt ') {
      let tag = v.getUint16(s, true);
      if (tag === 0xFFFE && n >= 26) tag = v.getUint16(s + 24, true);
      f = { fl: tag === 3, ok: tag === 1 || tag === 3, ch: v.getUint16(s + 2, true), sr: v.getUint32(s + 4, true), bits: v.getUint16(s + 14, true), le: true };
    } else if (riff && k === 'data') { data = [s, Math.min(n, buf.byteLength - s)]; if (f) break; }
    else if (form && k === 'COMM') {
      const e = ((v.getUint8(s + 8) & 127) << 8 | v.getUint8(s + 9)) - 16383, m = v.getUint32(s + 10);
      const c = aifc ? id(s + 18) : 'NONE';
      f = { fl: c === 'fl32' || c === 'FL32', ok: ['NONE', 'twos', 'sowt', 'fl32', 'FL32'].includes(c), ch: v.getUint16(s), sr: Math.round(m * Math.pow(2, e - 31)), bits: v.getUint16(s + 6), le: c === 'sowt' };
    } else if (form && k === 'SSND') data = [s + 8 + v.getUint32(s), Math.min(n - 8, buf.byteLength - s - 8)];
    o = s + n + (n & 1);
  }
  if (!f || !data || !f.ok || !f.ch || !f.sr) return null;
  const B = f.bits >> 3, C = f.ch, use = Math.min(C, 2), N = Math.floor(data[1] / (B * C)), out = [];
  if (![2, 3, 4, 8].includes(B) || (B === 8 && !f.fl) || N < 1) return null;
  for (let c = 0; c < use; c++) {
    const x = new Float32Array(N); let p = data[0] + c * B; const st = B * C;
    if (f.fl && B === 4) for (let i = 0; i < N; i++, p += st) x[i] = v.getFloat32(p, f.le);
    else if (f.fl) for (let i = 0; i < N; i++, p += st) x[i] = v.getFloat64(p, f.le);
    else if (B === 2) for (let i = 0; i < N; i++, p += st) x[i] = v.getInt16(p, f.le) / 32768;
    else if (B === 3) {
      if (f.le) for (let i = 0; i < N; i++, p += st) x[i] = ((v.getInt8(p + 2) << 16) | v.getUint16(p, true)) / 8388608;
      else for (let i = 0; i < N; i++, p += st) x[i] = ((v.getInt8(p) << 16) | v.getUint16(p + 1, false)) / 8388608;
    } else for (let i = 0; i < N; i++, p += st) x[i] = v.getInt32(p, f.le) / 2147483648;
    out.push(x);
  }
  return { sr: f.sr, bits: f.bits, float: f.fl, ch: out, lossless: true, kind: riff ? 'WAV' : 'AIFF', channels: C };
}

// Read the real sample rate from compressed files, so the browser decodes without resampling.
export function sniff(buf) {
  const b = new Uint8Array(buf, 0, Math.min(buf.byteLength, 1 << 20)), v = new DataView(buf);
  const at = (o, s) => [...s].every((c, i) => b[o + i] === c.charCodeAt(0));
  let o = 0;
  if (at(0, 'ID3')) o = 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | (b[9] & 127));
  const flac = at(0, 'fLaC') ? 0 : (o + 4 < b.length && at(o, 'fLaC') ? o : -1);
  if (flac >= 0) return { kind: 'FLAC', lossless: true, sr: b[flac + 18] << 12 | b[flac + 19] << 4 | b[flac + 20] >> 4, bits: ((b[flac + 20] & 1) << 4 | b[flac + 21] >> 4) + 1 };
  if (at(4, 'ftyp')) {
    const all = new Uint8Array(buf);
    for (const [t, l] of [['mp4a', false], ['alac', true]]) {
      const c = [...t].map(x => x.charCodeAt(0));
      for (let i = 0; i < all.length - 40; i++) if (all[i] === c[0] && all[i + 1] === c[1] && all[i + 2] === c[2] && all[i + 3] === c[3]) {
        const sr = v.getUint32(i + 28) >>> 16; // SampleEntry rate, 16.16 fixed
        if (sr >= 8000 && sr <= 48000) return { kind: l ? 'ALAC' : 'M4A', lossless: l, sr };
      }
    }
    return { kind: 'M4A', lossless: false, sr: 44100 };
  }
  // The ID3 tag can hold big cover art, so look past it using the whole buffer.
  const w = new Uint8Array(buf, Math.min(o, buf.byteLength)), R = [44100, 48000, 32000];
  for (let i = 0; i < Math.min(w.length - 4, 65536); i++) if (w[i] === 255 && (w[i + 1] & 0xE0) === 0xE0) {
    const ver = w[i + 1] >> 3 & 3, lay = w[i + 1] >> 1 & 3, r = w[i + 2] >> 2 & 3, br = w[i + 2] >> 4;
    if (ver !== 1 && lay === 1 && r < 3 && br > 0 && br < 15) return { kind: 'MP3', lossless: false, sr: R[r] >> (ver === 3 ? 0 : ver === 2 ? 1 : 2) };
  }
  return { kind: 'audio', lossless: false, sr: 44100 };
}

/* ---------- DSP pieces ---------- */
function makeFFT(n) {
  const lg = Math.log2(n), rev = new Uint32Array(n), cs = new Float64Array(n / 2), sn = new Float64Array(n / 2);
  for (let i = 0; i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (lg - 1));
  for (let i = 0; i < n / 2; i++) { cs[i] = Math.cos(2 * Math.PI * i / n); sn[i] = -Math.sin(2 * Math.PI * i / n); }
  return (re, im) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let s = 1, h = n >> 1; s < n; s <<= 1, h >>= 1)
      for (let i = 0; i < n; i += s << 1)
        for (let j = 0, k = 0; j < s; j++, k += h) {
          const a = i + j, b = a + s, r = re[b] * cs[k] - im[b] * sn[k], q = re[b] * sn[k] + im[b] * cs[k];
          re[b] = re[a] - r; im[b] = im[a] - q; re[a] += r; im[a] += q;
        }
  };
}
const hann = n => Float64Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n));

function kWeight(sr) { // BS.1770 filters for any sample rate
  let f = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196, K = Math.tan(Math.PI * f / sr);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416); let a = 1 + K / Q + K * K;
  const s1 = [(Vh + Vb * K / Q + K * K) / a, 2 * (K * K - Vh) / a, (Vh - Vb * K / Q + K * K) / a, 2 * (K * K - 1) / a, (1 - K / Q + K * K) / a];
  f = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan(Math.PI * f / sr); a = 1 + K / Q + K * K;
  return [s1, [1, -2, 1, 2 * (K * K - 1) / a, (1 - K / Q + K * K) / a]];
}

function loudness(ch, sr, dual) {
  const hop = Math.round(sr / 10), nb = Math.floor(ch[0].length / hop), e = new Float64Array(nb), [p, q] = kWeight(sr);
  for (const x of ch) {
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0, i = 0;
    for (let b = 0; b < nb; b++) {
      let s = 0;
      for (let j = 0; j < hop; j++, i++) {
        const y = p[0] * x[i] + a1; a1 = p[1] * x[i] - p[3] * y + a2; a2 = p[2] * x[i] - p[4] * y;
        const z = q[0] * y + b1; b1 = q[1] * y - q[3] * z + b2; b2 = q[2] * y - q[4] * z;
        s += z * z;
      }
      e[b] += s / hop * (dual ? 2 : 1);
    }
  }
  const win = w => { const o = []; let s = 0; for (let i = 0; i < nb; i++) { s += e[i]; if (i >= w) s -= e[i - w]; if (i >= w - 1) o.push(Math.max(0, s / w)); } return o; };
  const L = v => -0.691 + db(v), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const m4 = win(4), st = win(30), g1 = m4.filter(v => L(v) > -70);
  let I = -Infinity;
  if (g1.length) { const r = L(mean(g1)) - 10, g2 = g1.filter(v => L(v) > r); I = L(mean(g2)); }
  let LRA = 0; const s1 = st.filter(v => L(v) > -70);
  if (s1.length > 10) {
    const r = L(mean(s1)) - 20, s2 = s1.map(L).filter(v => v > r).sort((a, b) => a - b);
    LRA = s2[Math.round((s2.length - 1) * .95)] - s2[Math.round((s2.length - 1) * .10)];
  }
  return { I, LRA, st: st.map(L), maxST: st.length ? L(Math.max(...downs(st))) : I };
}
const downs = a => a.length < 5e4 ? a : a.filter((_, i) => i % 2 === 0);

function bessel(x) { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / 2 / k) ** 2; s += t; } return s; }
function truePeak(ch, sr) {
  const L = sr < 50000 ? 8 : sr < 100000 ? 4 : 2, H = 16, T = 2 * H, ph = [];
  for (let p = 1; p < L; p++) {
    const h = new Float64Array(T); let g = 0;
    for (let k = 0; k < T; k++) { const t = k - (H - 1) - p / L, u = t / H, x = Math.PI * t * .97; h[k] = Math.abs(u) < 1 ? Math.sin(x) / x * bessel(8 * Math.sqrt(1 - u * u)) : 0; g += h[k]; }
    for (let k = 0; k < T; k++) h[k] /= g; ph.push(h);
  }
  const N = ch[0].length, secs = Math.ceil(N / sr), per = new Float32Array(secs); let sp = 0;
  for (const x of ch) for (let i = 0; i < N; i++) { const a = Math.abs(x[i]); if (a > sp) sp = a; const s = (i / sr) | 0; if (a > per[s]) per[s] = a; }
  let tp = sp;
  for (const x of ch) for (let i = H; i < N - H - 1; i++) {
    // Peaks between samples only matter next to samples that are already high.
    const th = sp * .66; if (Math.abs(x[i]) < th && Math.abs(x[i + 1]) < th) continue;
    const s = (i / sr) | 0;
    for (let p = 0; p < L - 1; p++) { const h = ph[p]; let y = 0; for (let k = 0, j = i - H + 1; k < T; k++, j++) y += h[k] * x[j]; if (y < 0) y = -y; if (y > tp) tp = y; if (y > per[s]) per[s] = y; }
  }
  return { tp: dba(tp), sp: dba(sp), perSec: per };
}

// Flat tops: 3+ samples stuck at the same level right at the ceiling, with a hard corner on the way in.
// The corner test keeps clean sub bass (naturally flat at the crest) from being called clipping.
function clipping(ch, sr, bits) {
  const N = ch[0].length, per = new Uint16Array(Math.ceil(N / sr)); let runs = 0, samples = 0, longest = 0, level = 0;
  for (const x of ch) {
    let pk = 0; for (let i = 0; i < N; i++) { const a = Math.abs(x[i]); if (a > pk) pk = a; }
    if (pk < .003) continue;
    // Tolerance follows the file's own level and bit depth, so quiet files are judged fairly.
    const tol = Math.max(5e-5 * pk, bits && bits <= 16 ? 1.6e-5 : 0), hard = Math.max(8 * tol, .002 * pk);
    // Clipped files often carry a few higher stray peaks, so test against 97% of the top.
    const th = pk * .97;
    for (let i = 1; i < N - 1; i++) {
      if (Math.abs(x[i]) < th) continue;
      let j = i, lo = x[i], hi = x[i];
      while (j + 1 < N) { const n = x[j + 1], l = Math.min(lo, n), h = Math.max(hi, n); if (h - l > tol) break; lo = l; hi = h; j++; }
      const n = j - i + 1, a = Math.abs(x[i]), corner = Math.max(a - Math.abs(x[i - 1]), j + 1 < N ? a - Math.abs(x[j + 1]) : 0);
      if (n >= 3 && corner > hard) { runs++; samples += n; if (n > longest) longest = n; level = Math.max(level, a); per[Math.min(per.length - 1, (i / sr) | 0)]++; }
      i = j;
    }
  }
  return { runs, samples, longest, level: dba(level), perSec: per };
}

/* ---------- main ---------- */
export function analyze({ sr, ch, ...meta }, progress = () => { }) {
  const N = ch[0].length, dur = N / sr, secs = Math.ceil(dur), mono = ch.length === 1, L = ch[0], R = mono ? L : ch[1];
  progress(.05, 'Measuring loudness');
  const loud = loudness(ch, sr, mono); // mono files play from both speakers, so count both
  progress(.2, 'Hunting for peaks and clipping');
  const tp = truePeak(ch, sr), clip = clipping(ch, sr, meta.float ? 0 : meta.bits);
  progress(.5, 'Splitting the song into 29 frequency bands');

  const n = sr > 100000 ? 32768 : sr > 50000 ? 16384 : 8192, hop = n / 2, fft = makeFFT(n), w = hann(n), re = new Float64Array(n), im = new Float64Array(n), nB = BANDS.length;
  const LL = [], RR = [], LR = []; for (let t = 0; t < secs; t++) { LL.push(new Float64Array(nB)); RR.push(new Float64Array(nB)); LR.push(new Float64Array(nB)); }
  const psd = new Float64Array(n / 2), bf = sr / n, wt = []; // fractional weight of every FFT bin in every band
  for (let b = 0; b < nB; b++) {
    const a = BANDS[b] / 2 ** (1 / 6) / bf, z = Math.min(BANDS[b] * 2 ** (1 / 6) / bf, n / 2 - 1), l = [];
    for (let k = Math.max(1, Math.floor(a + .5)); k <= Math.ceil(z - .5) && k < n / 2; k++) { const f = Math.min(k + .5, z) - Math.max(k - .5, a); if (f > 0) l.push([k, f]); }
    wt.push(l);
  }
  const K = Float64Array.from({ length: n / 2 }), Lk = K.slice(), Rk = K.slice(), Xk = K.slice();
  for (let i = 0; i + n <= N; i += hop) {
    for (let j = 0; j < n; j++) { re[j] = L[i + j] * w[j]; im[j] = R[i + j] * w[j]; }
    fft(re, im); const t = Math.min(secs - 1, ((i + hop) / sr) | 0);
    for (let k = 1; k < n / 2; k++) {
      const a = (re[k] + re[n - k]) / 2, b = (im[k] - im[n - k]) / 2, c = (im[k] + im[n - k]) / 2, d = (re[n - k] - re[k]) / 2;
      Lk[k] = a * a + b * b; Rk[k] = c * c + d * d; Xk[k] = a * c + b * d; psd[k] += Lk[k] + Rk[k];
    }
    for (let b = 0; b < nB; b++) { let l = 0, r = 0, x = 0; for (const [k, f] of wt[b]) { l += Lk[k] * f; r += Rk[k] * f; x += Xk[k] * f; } LL[t][b] += l; RR[t][b] += r; LR[t][b] += x; }
    if ((i / hop) % 400 === 0) progress(.5 + .3 * i / N, 'Splitting the song into 29 frequency bands');
  }

  progress(.82, 'Checking harsh spikes');
  // 4 to 8 kHz energy against everything, every ~23 ms.
  const n2 = sr > 100000 ? 8192 : sr > 50000 ? 4096 : 2048, f2 = makeFFT(n2), w2 = hann(n2), r2 = new Float64Array(n2), i2 = new Float64Array(n2), hs = [], ks = Math.round(4000 / sr * n2), ke = Math.round(8000 / sr * n2);
  for (let i = 0; i + n2 <= N; i += n2 / 2) {
    for (let j = 0; j < n2; j++) { r2[j] = L[i + j] * w2[j]; i2[j] = R[i + j] * w2[j]; }
    f2(r2, i2); let tot = 0, h = 0;
    for (let k = 1; k < n2 / 2; k++) { const p = (r2[k] * r2[k] + i2[k] * i2[k] + r2[n2 - k] * r2[n2 - k] + i2[n2 - k] * i2[n2 - k]); tot += p; if (k >= ks && k < ke) h += p; }
    hs.push([tot, h, i / sr]);
  }
  const med = [...hs.map(x => x[0])].sort((a, b) => a - b)[hs.length >> 1] || 0;
  const act = hs.filter(x => x[0] > med * .25 && x[0] > 0).map(x => [db(x[1] / x[0]), x[2]]).sort((a, b) => a[0] - b[0]);
  const harshP99 = act.length ? act[Math.floor((act.length - 1) * .99)][0] : -60;

  progress(.93, 'Checking stereo and edges');
  const sum = A => { const o = new Float64Array(nB); for (const a of A) for (let b = 0; b < nB; b++) o[b] += a[b]; return o; };
  const sl = sum(LL), sr_ = sum(RR), sx = sum(LR), rng = (A, a, z) => { let s = 0; for (let b = 0; b < nB; b++) if (BANDS[b] >= a && BANDS[b] <= z) s += A[b]; return s; };
  const corr = (a, z) => { const l = rng(sl, a, z), r = rng(sr_, a, z); return l && r ? rng(sx, a, z) / Math.sqrt(l * r) : (l || r ? 0 : 1); };
  const side = (a, z) => { const l = rng(sl, a, z) + rng(sr_, a, z), x = 2 * rng(sx, a, z); return db(Math.max(0, l - x) / Math.max(1e-20, l + x)); };
  const monoLoss = (a, z) => { const l = rng(sl, a, z) + rng(sr_, a, z), x = 2 * rng(sx, a, z); return db(Math.max(0, (l + x) / 2) / Math.max(1e-20, l)); };

  let dc = [0, 0]; for (const c of [0, 1]) { const x = c ? R : L; let s = 0; for (let i = 0; i < N; i++) s += x[i]; dc[c] = s / N; }
  const blk = Math.round(sr * .02), th = 1e-3 * Math.SQRT1_2, quiet = i => { let m = 0; for (let j = i; j < Math.min(N, i + blk); j++) m = Math.max(m, Math.abs(L[j]), Math.abs(R[j])); return m < th; };
  let a0 = 0; while (a0 < N && quiet(a0)) a0 += blk; let z0 = N - blk; while (z0 > a0 && quiet(Math.max(0, z0))) z0 -= blk;
  // Digital start or stop in the middle of loud sound = click.
  const edge = (i, d) => { let m = 0; for (let j = 0; j < sr * .002; j++) { const q = i + d * j; if (q >= 0 && q < N) m = Math.max(m, Math.abs(L[q]), Math.abs(R[q])); } return dba(m); };

  // Holes in the middle: at least 1.5 s of true silence.
  const holes = []; { let s = -1; for (let i = Math.max(0, a0); i < z0; i += blk) { if (quiet(i)) { if (s < 0) s = i; } else { if (s >= 0 && i - s > 1.5 * sr) holes.push([s / sr, i / sr]); s = -1; } } }

  // Where the highs stop. A cliff near 16 kHz means the audio went through a low quality lossy encode.
  let cutoff = sr / 2; { const kh = f => Math.min(n / 2 - 1, Math.round(f / bf)), avg = (a, z) => { let s = 0, c = 0; for (let k = kh(a); k <= kh(z); k++) { s += psd[k]; c++; } return db(s / c); };
    for (let f = 11000; f <= Math.min(19000, sr / 2 - 1500); f += 250) if (avg(f - 750, f - 100) - avg(f + 300, f + 1200) > 25) { cutoff = f; break; } }

  const P = 900, env = []; { const st = N / P; for (let i = 0; i < P; i++) { let m = 0; const a = Math.floor(i * st), z = Math.floor((i + 1) * st); for (let j = a; j < z; j += 3) m = Math.max(m, Math.abs(L[j]), Math.abs(R[j])); env.push(m); } }

  const perBand = LL.map((l, t) => Float32Array.from(l, (v, b) => v + RR[t][b]));
  progress(1, 'Done');
  return {
    ...meta, sr, dur, mono, lufs: loud.I, lra: loud.LRA, st: loud.st, maxST: loud.maxST, tp: tp.tp, sp: tp.sp, tpSec: tp.perSec, clip,
    plr: tp.tp - loud.I, psr: tp.tp - loud.maxST,
    curve: normalize(Float64Array.from(sl, (v, b) => v + sr_[b])), bandSec: perBand, harshP99,
    harshTimes: act.slice(Math.floor(act.length * .99)).map(x => x[1]),
    bassCorr: corr(25, 125), corr: corr(160, 12500), sideMid: side(25, 12500), bassSide: side(25, 125), monoLoss: monoLoss(160, 12500), bassMonoLoss: monoLoss(25, 125),
    corrSec: LL.map((l, t) => { let a = 0, b = 0, x = 0; for (let k = 8; k < nB - 1; k++) { a += l[k]; b += RR[t][k]; x += LR[t][k]; } return a && b ? x / Math.sqrt(a * b) : 1; }),
    balance: db(rng(sl, 25, 16000) / Math.max(1e-20, rng(sr_, 25, 16000))),
    dc: Math.max(Math.abs(dc[0]), Math.abs(dc[1])), startSil: a0 / sr, endSil: Math.max(0, (N - z0 - blk) / sr), startEdge: edge(0, 1), endEdge: edge(N - 1, -1), holes, cutoff, env
  };
}

// Loudness-matched curve: each band in dB against the song's own ear-weighted level.
// This is what lets a quiet mix be compared with a loud master.
const KW = BANDS.map(f => { const [p, q] = kWeight(48000), w = 2 * Math.PI * f / 48000, mag = c => { const r = Math.cos(w), i = -Math.sin(w), r2 = Math.cos(2 * w), i2 = -Math.sin(2 * w); return ((c[0] + c[1] * r + c[2] * r2) ** 2 + (c[1] * i + c[2] * i2) ** 2) / ((1 + c[3] * r + c[4] * r2) ** 2 + (c[3] * i + c[4] * i2) ** 2); }; return mag(p) * mag(q); });
export function normalize(e) { let s = 0; for (let b = 0; b < e.length; b++) s += e[b] * KW[b]; return Array.from(e, v => db(v / (s || 1))).map(v => Math.max(-90, v)); }
