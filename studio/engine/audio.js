// Sound: one mixing graph for preview (AudioContext) and export (OfflineAudioContext), so both hear the same mix.
// Per clip: volume (dB, keyframable), fadeIn/fadeOut (s), loop, and a voice's processing: eq [[Hz, dB, Q (1.4)], …]
// (peaking bands), compress (true | { threshold, ratio, knee, attack, release }), room { decay (s, RT60), wet (dB) }
// (an echo of a synthetic room, after the volume) · per track: volume (dB, keyframable), mute · master: loudness target
// (LUFS, default -14) and a limiter.
import { hasSound, keyed, val } from './doc.js';

const db = (x) => 10 ** (x / 20);
const STEP = 1 / 50; // automation resolution, s
const EDGE = 0.01; // a cut's fade, s (one automation step in practice)

// Drive param from fn(t) over timeline [a, b), starting at context time `when` (timeline a).
function automate(param, fn, a, b, when, keyedValue) {
  if (!keyedValue) { param.value = fn(a); return; }
  const n = Math.max(2, Math.ceil((b - a) / STEP) + 1);
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) curve[i] = fn(a + ((b - a) * i) / (n - 1));
  param.setValueCurveAtTime(curve, when, Math.max(STEP, b - a));
}

export const EQ_Q = 1.4;
export const EQ_BANDS = Array.from({ length: 10 }, (_, i) => Math.round(100 * 80 ** (i / 9))); // 100 Hz – 8 kHz
export const COMPRESS = { threshold: -24, ratio: 3, knee: 6, attack: 0.005, release: 0.15 };

// A room's impulse response: noise falling 60 dB over `decay` s, the same every time (seeded), energy 1.
const rooms = new Map();
function roomIR(rate, decay) {
  const key = `${rate}:${decay}`;
  if (!rooms.has(key)) {
    const n = Math.max(1, Math.round(decay * 1.2 * rate)), ir = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: rate });
    let seed = 7, sum = 0;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let ch = 0; ch < 2; ch++) {
      const x = ir.getChannelData(ch);
      for (let i = 0; i < n; i++) { x[i] = rnd() * 10 ** ((-3 * i) / (rate * decay)); sum += x[i] * x[i]; }
    }
    const k = 1 / Math.sqrt(sum / 2);
    for (let ch = 0; ch < 2; ch++) { const x = ir.getChannelData(ch); for (let i = 0; i < n; i++) x[i] *= k; }
    rooms.set(key, ir);
  }
  return rooms.get(key);
}

// A clip's eq and compression, from src; returns the last node.
function voice(ctx, c, src) {
  let head = src;
  for (const [f, gain, q = EQ_Q] of c.eq || []) {
    const b = ctx.createBiquadFilter();
    b.type = 'peaking';
    b.frequency.value = f; b.gain.value = gain; b.Q.value = q;
    head = head.connect(b);
  }
  if (c.compress) {
    const k = ctx.createDynamicsCompressor(), o = { ...COMPRESS, ...(c.compress === true ? {} : c.compress) };
    for (const x of Object.keys(COMPRESS)) k[x].value = o[x];
    head = head.connect(k);
  }
  return head;
}

// A clip's beats, { name: [t (s into the clip), sound, dB?] }, play doc.sounds[sound] (a path, or { src, volume, dur })
// on its track from where the sound first gets loud, so the hit lands on the beat; fx layers read the same times.
const beatClips = (doc, tr) => tr.clips.flatMap((c) => Object.entries(c.beats || {}).flatMap(([name, [t, s, volume = 0]]) => {
  const def = s && doc.sounds?.[s], snd = typeof def === 'string' ? { src: def } : def;
  if (!snd?.src) return [];
  const at = c.at + t;
  return [{ id: `${c.id}~${name}`, type: 'audio', src: snd.src, at, end: at + (snd.dur ?? 30), in: 0, rate: 1, volume: (snd.volume ?? 0) + volume, fadeOut: snd.dur ? 0.1 : 0, track: tr, onset: true }];
}));
const onsets = new WeakMap();
function onsetOf(buf) {
  if (!onsets.has(buf)) {
    const x = buf.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    const i = x.findIndex((v) => Math.abs(v) > peak * 0.1);
    onsets.set(buf, Math.max(0, i - buf.sampleRate * 0.005) / buf.sampleRate); // 5 ms before, to keep the attack
  }
  return onsets.get(buf);
}

// Clips that sound, with their decoded buffers; `incomplete` when a file failed to load (worth another try).
export async function soundClips(doc, media, ctx) {
  const clips = doc.tracks.filter((tr) => !tr.mute).flatMap((tr) => [...tr.clips.filter(hasSound), ...beatClips(doc, tr)]);
  const bufs = await Promise.all(clips.map((c) => media.sound(c.src, ctx, c.rate)));
  clips.forEach((c, i) => { if (c.onset && bufs[i]) c.in = onsetOf(bufs[i]); });
  const out = clips.map((c, i) => ({ c, buf: bufs[i] })).filter((x) => x.buf);
  out.incomplete = bufs.includes(undefined);
  return out;
}

// Schedule the mix of timeline [from, to) on ctx, starting at ctx time `when`. Returns the source nodes (to stop).
export function schedule(ctx, doc, sounds, { from = 0, to = doc.duration, when = ctx.currentTime, gain = 1 } = {}) {
  const master = ctx.createGain();
  master.gain.value = gain;
  const limiter = ctx.createDynamicsCompressor();
  for (const [k, v] of [['threshold', -1.5], ['knee', 0], ['ratio', 20], ['attack', 0.002], ['release', 0.1]]) limiter[k].value = v;
  master.connect(limiter).connect(ctx.destination);
  const buses = new Map();
  const bus = (tr) => {
    if (!buses.has(tr)) {
      const g = ctx.createGain();
      automate(g.gain, (t) => db(val(tr.volume, t, 0)), from, to, when, keyed(tr.volume));
      g.connect(master);
      buses.set(tr, g);
    }
    return buses.get(tr);
  };
  const nodes = [];
  // y carries on x's sound unbroken (a split left in place): no edge fade between them.
  const seamless = (x, y) => x.track === y.track && x.src === y.src && x.rate === y.rate && Math.abs(y.at - x.end) < 1e-3
    && Math.abs(y.in - (x.in + (x.end - x.at) * x.rate)) < 1e-3;
  for (const { c, buf } of sounds) {
    const a = Math.max(c.at, from), b = Math.min(c.end, to);
    if (b <= a) continue;
    // buf is the source already at the clip's speed (media.sound), so source time t sits at t / rate.
    const in0 = c.in / c.rate;
    let offset = in0 + (a - c.at);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (c.loop) { // repeats its source from `in` to the end until the clip ends
      src.loop = true;
      src.loopStart = in0;
      src.loopEnd = buf.duration;
      offset = in0 + ((offset - in0) % (buf.duration - in0));
    } else if (offset >= buf.duration) continue;
    const g = ctx.createGain();
    // A sound cut mid-wave clicks: a cut edge fades over EDGE unless the clip sets its own fade.
    const fi = c.fadeIn ?? (c.in > 0 && !sounds.some((s) => seamless(s.c, c)) ? EDGE : 0);
    const fo = c.fadeOut ?? (sounds.some((s) => seamless(c, s.c)) ? 0 : EDGE);
    const env = (t) => db(val(c.volume, t, 0)) * (fi ? Math.min(1, (t - c.at) / fi) : 1) * (fo ? Math.min(1, (c.end - t) / fo) : 1);
    automate(g.gain, env, a, b, when + (a - from), keyed(c.volume) || fi > 0 || fo > 0);
    voice(ctx, c, src).connect(g).connect(bus(c.track));
    if (c.room?.decay > 0 && c.room.wet != null) {
      const cv = ctx.createConvolver(), w = ctx.createGain();
      cv.normalize = false;
      cv.buffer = roomIR(ctx.sampleRate, c.room.decay);
      w.gain.value = db(c.room.wet);
      g.connect(cv).connect(w).connect(bus(c.track));
    }
    src.start(when + (a - from), offset, b - a);
    nodes.push(src);
  }
  return nodes;
}

// The full mix, rendered offline.
export async function mixdown(doc, sounds, gain = 1, sampleRate = 48000) {
  const len = Math.max(1, Math.round(doc.duration * sampleRate));
  const ctx = new OfflineAudioContext(2, len, sampleRate);
  schedule(ctx, doc, sounds, { when: 0, gain });
  return ctx.startRendering();
}

// ITU-R BS.1770 integrated loudness (LUFS) of a 48 kHz buffer: K-weighting, 400 ms blocks, gating.
function loudness(buf) {
  const k = [[1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    [1, -2, 1, -1.99004745483398, 0.99007225036621]];
  const chans = [];
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    let x = buf.getChannelData(ch);
    for (const [b0, b1, b2, a1, a2] of k) {
      const y = new Float32Array(x.length);
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < x.length; i++) {
        const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
      }
      x = y;
    }
    chans.push(x);
  }
  const size = Math.round(0.4 * buf.sampleRate), hop = Math.round(0.1 * buf.sampleRate);
  const blocks = [];
  for (let s = 0; s + size <= buf.length; s += hop) {
    let z = 0;
    for (const x of chans) { let m = 0; for (let i = s; i < s + size; i++) m += x[i] * x[i]; z += m / size; }
    blocks.push(z);
  }
  const L = (z) => -0.691 + 10 * Math.log10(z);
  const abs = blocks.filter((z) => L(z) > -70);
  if (!abs.length) return -Infinity;
  const rel = L(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const gated = abs.filter((z) => L(z) > rel);
  return L(gated.reduce((a, b) => a + b, 0) / gated.length);
}

// Brickwall limiter with 5 ms lookahead and 80 ms release: no sample above the ceiling (dBFS).
export function limit(buf, ceiling = -1.6) {
  const c = db(ceiling), n = buf.length, look = Math.round(0.005 * buf.sampleRate), rel = Math.exp(-1 / (0.08 * buf.sampleRate));
  const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const need = new Float32Array(n).fill(1);
  for (let i = 0; i < n; i++) { let m = 0; for (const x of chans) m = Math.max(m, Math.abs(x[i])); if (m > c) need[i] = c / m; }
  const env = new Float32Array(n);
  const q = []; // sliding minimum of need[j .. j + look]
  let g = 1, head = 0;
  for (let i = 0; i < n + look; i++) {
    if (i < n) { while (q.length > head && need[q[q.length - 1]] >= need[i]) q.pop(); q.push(i); }
    const j = i - look;
    if (j < 0) continue;
    while (q[head] < j) head++;
    env[j] = need[q[head]];
  }
  const att = Math.exp(-5 / look); // reaches the target within the lookahead, before the peak
  for (let i = 0; i < n; i++) { g = env[i] + (g - env[i]) * (env[i] < g ? att : rel); for (const x of chans) x[i] *= g; }
  return buf;
}

// Gain that brings the mix to the doc's loudness target (doc.loudness, default -14 LUFS; null = leave as is).
export async function normalizeGain(doc, sounds) {
  const target = doc.loudness === undefined ? -14 : doc.loudness;
  if (target == null || !sounds.length) return 1;
  const lufs = loudness(await mixdown(doc, sounds, 1));
  return Number.isFinite(lufs) ? db(target - lufs) : 1;
}
