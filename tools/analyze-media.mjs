#!/usr/bin/env node
// analyze-media.mjs — describe each cataloged file (the analysis, products, people, transcript), fill its record, and
// rename the original to <id>_<descriptor>.<ext>. Local mode (the default, analysisMode): each file gets a brief in
// _catalog/.local/<id>.json (its sheets, keyframes, sound labels, loudness and Whisper speech, plus the prompt and
// schema); the agent writes <id>.out.json beside it, and the next run saves it. Gemini mode (<WS>_ANALYSIS=gemini):
// One call per file: an image; a video's proxy with its sound (its track gets its own sound call past
// LONG s, or when the speech looped); an audio file, whole (past LONG s its speech is transcribed apart). Local Whisper then replaces the transcript's words and timings (lib/transcribe.mjs, alignWords).
// Reads inputs/products.json and _catalog/people.json.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { catalogPaths, readRecords, readRecord, mergeRecord, readRoster, parseArgs, mediaDirFrom, inferBrand, slugify, ffprobeJson, round, run, have, usage, relinkEdits, loudness } from './lib/catalog.mjs';
import { videoPass, videoMeta, workDir, heavy, remakeSheets } from './lib/media-probe.mjs';
import { requireKeys, filePart, generateJSON, spendText, analysisMode, ANALYSIS_MODEL, INLINE_MAX } from './lib/analyze.mjs';
import { buildPrompt, buildSchema, buildLocalPrompt, buildLocalSchema } from './lib/analysis-prompt.mjs';
import { fetchMissing } from './lib/r2.mjs';
import { audioTrack, describeAudio, transcribeAudio, toTranscript, vocabulary, alignWords, loops, LONG, hear, soundTags } from './lib/transcribe.mjs';

const HELP = `analyze-media.mjs — describe cataloged media and fill their records. Local by default: saves the descriptions
the agent wrote, then lists the briefs still to describe (_catalog/.local/<id>.json; catalog-media skill). With
<WS>_ANALYSIS=gemini: ${ANALYSIS_MODEL} on sunra.ai (<WS>_SUNRA_API_KEY; fallback <WS>_AI_GATEWAY_API_KEY)

  node tools/analyze-media.mjs --media <media dir> [--ids 00001,00002 | --all] [--force] [--concurrency 4]
    --all    every record not analyzed yet (and Whisper again where it failed; lost ones — no original
             here or in the cloud — only by --ids)
    --force  redo analyzed ones too`;

// The proxy the probe left in the work dir (else a fresh pass), with the sound track muxed in.
async function videoProxy(src, work, track) {
  let proxy = join(work, 'picture.mp4');
  if (!existsSync(proxy)) ({ proxy } = await heavy(() => videoPass(src, videoMeta(src), { work })));
  if (!proxy) throw new Error('could not make a proxy under the inline limit (trim the clip into parts)');
  if (!track || track.silent) return proxy;
  const out = join(work, 'proxy.mp4');
  run('ffmpeg', ['-y', '-v', 'error', '-i', proxy, '-i', track.path, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '32k', out]);
  if (statSync(out).size > INLINE_MAX) throw new Error('proxy with sound is over the inline limit (trim the clip into parts)');
  return out;
}

const joinSections = (sections) => sections.map((s) => `${s.label}: ${s.text}`).join('\n\n');

// The probe's cuts take the model's descriptions by index; without cuts, the model's own scenes.
function cleanScenes(scenes, duration) {
  const cl = (x) => round(Math.min(duration || Infinity, Math.max(0, +x || 0)), 1);
  return (scenes || []).map((s) => ({ ...s, start: cl(s.start), end: cl(s.end) })).filter((s) => s.end > s.start);
}
function mergeScenes(detected, got, duration) {
  if (detected.length) return detected.map((s, i) => ({ ...s, description: (got.find((g) => g.index === i) || got[i] || {}).description || s.description || '' }));
  return cleanScenes(got.map((g) => ({ start: g.start, end: g.end, description: g.description })), duration).sort((a, b) => a.start - b.start);
}

const soundOf = (track, snd) => (!track ? 'No audio track.' : track.silent ? 'Silent — no audible sound.' : joinSections(snd.sections || []));
const timed = (scenes) => scenes.map((s) => `[${s.start}–${s.end}s] ${s.description}`).join('\n\n');

// Whisper's words and timings replace Gemini's, and each video scene's SPEECH quotes them. When Whisper fails, Gemini's
// words stay, marked unaligned: a later run retries Whisper alone (realign), never the paid analysis.
async function withWhisper(patch, original, type) {
  if (!patch.transcript || !have('whisper-cli')) return;
  try { patch.transcript = await alignWords({ file: original, transcript: patch.transcript }); delete patch.transcript.unaligned; }
  catch (e) { console.log(`WARN ${patch.id}: Whisper failed (${e.message.split('\n')[0]}); kept Gemini's words, retried next run`); patch.transcript = { ...patch.transcript, unaligned: true }; return; }
  const words = patch.transcript.words || [];
  if (type !== 'video' || !words.length || !patch.scenes) return;
  for (const s of patch.scenes) {
    const said = words.filter((w) => (w.start + w.end) / 2 >= s.start && (w.start + w.end) / 2 < s.end).map((w) => w.word).join(' ');
    s.description = s.description.replace(/\bSPEECH\s*(?::|[—–]|-\s)[\s\S]*$/, said ? `SPEECH: "${said}"` : 'SPEECH: none.');
  }
  patch.analysis = timed(patch.scenes);
}

async function realign({ media, id }) {
  const paths = catalogPaths(media), rec = readRecord(paths, id), original = join(media, rec.file.name);
  await fetchMissing(original);
  const patch = { id, transcript: rec.transcript, ...(rec.scenes && { scenes: structuredClone(rec.scenes) }) };
  await withWhisper(patch, original, rec.file.type);
  if (patch.transcript.unaligned) throw new Error('Whisper failed again');
  mergeRecord(paths, patch);
  return { id, type: rec.file.type, name: rec.file.name, model: 'whisper' };
}

async function analyzeOne({ media, id, keys, roster, brand, vocab }) {
  const paths = catalogPaths(media);
  const rec = readRecord(paths, id);
  if (!rec) throw new Error(`no record ${id}`);
  const type = rec.file?.type;
  const original = join(media, rec.file.name);
  const temps = [];

  try {
    if (type !== 'image' && !existsSync(original)) {
      // Gone here and in the bucket: marked lost, so later runs skip it.
      if ((await fetchMissing(original)).length) mergeRecord(paths, { id, status: 'lost' });
      if (!existsSync(original)) throw new Error(`original missing: ${rec.file.name}, here and in the cloud (marked lost; put the file back and run --ids ${id} --force)`);
    }
    const duration = rec.file.duration ?? (type === 'image' ? null : +ffprobeJson(original).format?.duration || null);
    const patch = { id, status: 'cataloged' };
    let pic = null, snd = null, track = null, picModel = null;

    const work = workDir(rec.sha256);
    if (type === 'video') temps.push(work);
    if (type !== 'image') { track = audioTrack(original, type === 'video' ? join(work, 'track.mp3') : null); if (track) temps.push(track.dir); }

    if (type === 'image') {
      const proxy = join(paths.proxies, `${id}.jpg`);
      const part = existsSync(proxy) ? filePart(proxy, 'image/jpeg') : filePart(original, rec.file.mime);
      ({ out: pic, model: picModel } = await generateJSON(keys, { parts: [part, { text: buildPrompt('image', { brand, roster, original: rec.file.original }) }], schema: buildSchema('image') }));
    } else if (type === 'video') {
      const detected = cleanScenes(rec.scenes, duration);
      const proxy = await videoProxy(original, work, track);
      const sound = !!track && !track.silent, long = duration > LONG;
      ({ out: pic, model: picModel } = await generateJSON(keys, { parts: [filePart(proxy, 'video/mp4'), { text: buildPrompt('video', { brand, scenes: detected, roster, duration, sound, vocab, transcribe: !long, original: rec.file.original }) }], schema: buildSchema('video') }));
      patch.scenes = mergeScenes(detected, pic.scenes || [], duration);
      if (sound) snd = long || loops(pic.sentences) ? await transcribeAudio(keys, track, { brand, vocab }) : { ...pic, model: picModel };
    } else if (track && !track.silent) {
      snd = await describeAudio(keys, track, { brand, vocab, original: rec.file.original });
    }
    if (pic?.unreadable) throw new Error('Gemini could not decode the file');
    // The model that actually answered (the Gateway fallback when sunra failed).
    patch.analyzed_by = { model: picModel || snd?.model || ANALYSIS_MODEL, at: new Date().toISOString() };
    patch.analysis = type === 'video' ? timed(patch.scenes) : type === 'image' ? joinSections(pic.sections || []) : soundOf(track, snd);
    if (pic) Object.assign(patch, { products: pic.products || [], people: pic.people || [], unknown_people: pic.unknown_people || [] });
    // undefined drops a stale transcript when the file has no speech.
    if (type !== 'image') {
      patch.transcript = (snd && toTranscript(snd, duration)) || undefined;
      await withWhisper(patch, original, type);
    }

    return save(media, rec, patch, type === 'audio' ? snd?.descriptor || 'silent audio' : pic.descriptor);
  } finally {
    for (const d of temps) rmSync(d, { recursive: true, force: true });
  }
}

// The record filled in, its original renamed to <id>_<descriptor>.
function save(media, rec, patch, descriptor) {
  const original = join(media, rec.file.name), name = `${rec.id}_${slugify(descriptor)}${extname(rec.file.name).toLowerCase()}`;
  if (name !== rec.file.name && existsSync(original) && !existsSync(join(media, name))) {
    renameSync(original, join(media, name)); patch.file = { name };
    relinkEdits(original, join(media, name));
  }
  mergeRecord(catalogPaths(media), patch);
  return { id: rec.id, type: rec.file.type, name: patch.file?.name || rec.file.name, model: patch.analyzed_by.model };
}

// ---------- local mode ----------
const localDir = (media) => join(dirname(catalogPaths(media).json), '.local');
const mmss = (t) => `${round(t, 1)}s`;
// Whisper's words → transcript segments (a new one after a 0.7 s pause or a sentence's end).
function wordsTranscript(words, language) {
  if (!words.length) return undefined;
  const segments = []; let cur = null;
  for (const w of words) {
    if (!cur || w.start - cur.end > 0.7) segments.push((cur = { start: w.start, end: w.end, speaker: 'S1', text: w.word }));
    else Object.assign(cur, { text: `${cur.text} ${w.word}`, end: w.end });
    if (/[.?!]$/.test(w.word)) cur = null;
  }
  return { language, text: words.map((w) => w.word).join(' '), segments, words, words_model: 'whisper-large-v3-turbo', model: 'whisper-large-v3-turbo' };
}

// One file's brief: everything the agent needs to describe it, and where to write the answer.
async function prepLocal({ media, rec, roster, brand }) {
  const paths = catalogPaths(media), type = rec.file.type, original = join(media, rec.file.name), dir = localDir(media);
  const proxy = join(paths.proxies, `${rec.id}.jpg`);
  if (!(type === 'image' && existsSync(proxy)) && !existsSync(original)) await fetchMissing(original);
  if (!existsSync(original) && !(type === 'image' && existsSync(proxy))) throw new Error(`original missing: ${rec.file.name}, here and in the cloud`);
  const pack = { id: rec.id, type, duration: rec.file.duration ?? null, out: join(dir, `${rec.id}.out.json`) };
  if (type === 'image') pack.file = existsSync(proxy) ? proxy : original;
  else {
    const track = audioTrack(original);
    const words = track && !track.silent ? await hear(original) : [];
    if (track) rmSync(track.dir, { recursive: true, force: true });
    const db = loudness(original) || [];
    pack.speech = wordsTranscript(words)?.segments.map((s) => `[${mmss(s.start)}–${mmss(s.end)}] ${s.text}`) || [];
    pack.sound = (await soundTags(original)).map((w) => `${w.t}s: ${w.tags.map(([l, p]) => `${l} ${p}`).join(', ') || '—'}`);
    pack.loudness = Array.from({ length: Math.ceil(db.length / 100) }, (_, i) => Math.round(10 * Math.log10(db.slice(i * 100, i * 100 + 100).reduce((s, x) => s + 10 ** (x / 10), 0) / 100)));
    pack.words = words; pack.language = words.language || '';
  }
  if (type === 'video') {
    const sprites = rec.sprites?.sheets ? rec.sprites : await remakeSheets(original, paths, rec.id);
    if (sprites !== rec.sprites) mergeRecord(paths, { id: rec.id, sprites: { ...sprites, sheet: undefined } });
    pack.sheets = (sprites?.sheets || []).map((s) => join(media, s));
    pack.grid = sprites && { cols: sprites.cols, rows: sprites.rows, interval: sprites.interval, everyNth: Math.round(sprites.interval * (videoMeta(original).fps || 30)) };
    const kf = (i) => join(paths.keyframes, `${rec.id}_${String(i + 1).padStart(2, '0')}.jpg`);
    pack.scenes = (rec.scenes?.length ? rec.scenes : [{ start: 0, end: rec.file.duration || 0 }]).map((s, i) => ({ start: s.start, end: s.end, keyframe: existsSync(kf(i)) ? kf(i) : null }));
  }
  pack.prompt = buildLocalPrompt(type, { brand, roster, scenes: pack.scenes, duration: pack.duration, grid: pack.grid, original: rec.file.original });
  pack.schema = buildLocalSchema(type);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${rec.id}.json`), JSON.stringify(pack, null, 1));
  return join(dir, `${rec.id}.json`);
}

// The agent's answer saved like a Gemini analysis: Whisper's words become the transcript and each scene's SPEECH.
function applyLocal({ media, rec, pack, out }) {
  const type = rec.file.type, words = pack.words || [];
  const patch = { id: rec.id, status: 'cataloged', analyzed_by: { model: out.model || 'agent (local)', at: new Date().toISOString() } };
  if (type !== 'audio') Object.assign(patch, { products: out.products || [], people: out.people || [], unknown_people: out.unknown_people || [] });
  if (type === 'video') {
    patch.scenes = pack.scenes.map((s, i) => {
      const said = words.filter((w) => (w.start + w.end) / 2 >= s.start && (w.start + w.end) / 2 < s.end).map((w) => w.word).join(' ');
      const d = String((out.scenes.find((x) => x.index === i) || out.scenes[i] || {}).description || '').replace(/\n*SPEECH\s*:[\s\S]*$/, '');
      return { ...(rec.scenes?.[i] || {}), start: s.start, end: s.end, description: `${d.trim()}\n\nSPEECH: ${said ? `"${said}"` : 'none.'}` };
    });
    patch.analysis = timed(patch.scenes);
  } else patch.analysis = joinSections(out.sections || []);
  if (type !== 'image') patch.transcript = wordsTranscript(words, pack.language);
  return save(media, rec, patch, out.descriptor || type);
}

// Saves every answer waiting in .local, then writes a brief for each picked record still undescribed; pending: every
// brief still unanswered.
async function localMany({ media, ids, all, force }) {
  const paths = catalogPaths(media), dir = localDir(media), done = [], failed = [], pending = [];
  for (const f of existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.out.json')) : []) {
    const id = f.slice(0, -'.out.json'.length), packFile = join(dir, `${id}.json`);
    try {
      const r = applyLocal({ media, rec: readRecord(paths, id), pack: JSON.parse(readFileSync(packFile, 'utf8')), out: JSON.parse(readFileSync(join(dir, f), 'utf8')) });
      for (const x of [f, `${id}.json`]) rmSync(join(dir, x), { force: true });
      done.push(r); console.log(`saved ${id} → ${r.name}`);
    } catch (e) { failed.push({ id, error: e.message }); console.log(`FAILED ${id}: ${e.message}`); }
  }
  const recs = readRecords(paths), roster = readRoster(media), brand = inferBrand(media), saved = new Set(done.map((d) => d.id));
  const briefed = existsSync(dir) ? readdirSync(dir).filter((f) => /^\w+\.json$/.test(f)).map((f) => f.slice(0, -5)) : [];
  if (!force) pending.push(...briefed.map((id) => join(dir, `${id}.json`)));
  const picked = ids?.length ? recs.filter((r) => ids.includes(r.id)) : all ? recs.filter((r) => r.status !== 'lost') : [];
  for (const r of picked.filter((r) => !saved.has(r.id) && (force || !isAnalyzed(r)) && (force || !briefed.includes(r.id)))) {
    try { pending.push(await prepLocal({ media, rec: r, roster, brand })); console.log(`brief ${r.id} (${r.file.type})`); }
    catch (e) { failed.push({ id: r.id, error: e.message }); console.log(`FAILED ${r.id}: ${e.message}`); }
  }
  return { done, failed, pending, queued: done.length + pending.length + failed.length };
}

const isAnalyzed = (r) => r.status === 'cataloged' && typeof r.analysis === 'string' && !!r.analysis;

export async function analyzeMany({ media, ids, all, force, concurrency = 4 }) {
  if (analysisMode(media) === 'local') return localMany({ media, ids, all, force });
  const keys = requireKeys(media);
  const roster = readRoster(media);
  const vocab = vocabulary(media);
  const brand = inferBrand(media);
  const recs = readRecords(catalogPaths(media));
  // Analyzed ones whose Whisper pass failed get it alone; lost ones (no original anywhere) only when named.
  const picked = ids?.length ? recs.filter((r) => ids.includes(r.id)) : all ? recs.filter((r) => r.status !== 'lost') : [];
  const queue = picked.filter((r) => force || !isAnalyzed(r) || r.transcript?.unaligned).map((r) => ({ id: r.id, align: !force && isAnalyzed(r) }));
  const done = [], failed = [];
  let i = 0;
  const worker = async () => {
    while (i < queue.length) {
      const { id, align } = queue[i++];
      try { const r = align ? await realign({ media, id }) : await analyzeOne({ media, id, keys, roster, brand, vocab }); done.push(r); console.log(`${align ? 'realigned' : 'analyzed'} ${id} → ${r.name} (${r.model})`); }
      catch (e) { failed.push({ id, error: e.message }); console.log(`FAILED ${id}: ${e.message}`); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return { done, failed, queued: queue.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = parseArgs(process.argv.slice(2), { flags: ['all', 'force'], help: HELP });
  if (!a.media || (!a.ids && !a.all)) usage(HELP);
  const res = await analyzeMany({ media: mediaDirFrom(a.media), ids: a.ids ? String(a.ids).split(',') : null, all: !!a.all, force: !!a.force, concurrency: a.concurrency ? +a.concurrency : 4 });
  console.log(`${res.done.length}/${res.queued} analyzed${res.failed.length ? `, ${res.failed.length} failed` : ''}${res.pending ? '' : ` · ${spendText()}`}`);
  if (res.pending?.length) console.log(`${res.pending.length} to describe (catalog-media skill, "Describe locally"):\n  ${res.pending.join('\n  ')}`);
  if (res.failed.length) process.exit(1);
}
