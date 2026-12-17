#!/usr/bin/env node
// edit-video.mjs — an ad's edit.json: check it, export it, grab stills, and build its captions, color match, tracking,
// ducking and review comments. Export and stills run Studio's own engine (studio/engine) in a headless browser,
// so they match Studio's preview frame for frame.

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, writeSync, closeSync, watch } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { brandDirFrom, cachedFile, catalogPaths, die, ffprobeJson, isCached, loudness, machine, markEditing, mimeOf, parseArgs, PREVIEW_PX, readEditing, readRecords, round, run, runAsync, sessionId, typeOf, usage, videoPreviewCmd, videoPreviewOpts, warmPreviews } from './lib/catalog.mjs';
import { MOVES, compose, cutDoc, endOf, isVoice, keyed, moveStretch, r3, rearrange, reframe, unstack, val } from '../studio/engine/doc.js';
import { atempo, soundRate, stretched, tempoOpts } from './lib/stretch.mjs';
import { sdrSource, tagBt709 } from './lib/hdr.mjs';
import { fetchMissing } from './lib/r2.mjs';
import { pullShared, pushShared, refreshShare } from './lib/share.mjs';
import { AD_HEAD } from '../studio/lib/client/format.js';
import { parseDoc, sectionTable } from '../studio/lib/markdown.js';
import { hear, vocabulary } from './lib/transcribe.mjs';
import { EQ_BANDS as BANDS, EQ_Q } from '../studio/engine/audio.js';

const HELP = `edit-video.mjs — an ad's edit document (outputs/<ad>/edit.json)

  check    <edit.json>                            summary + problems (missing files, black: no picture on any track,
                                                  a cut into someone's sound, an overlay ending 1–4 frames before a cut
                                                  below it or starting 1–4 after one, a sound effect left marking no move or text,
                                                  text or a box outside the 4:5 safe zone, a caption over other text,
                                                  clips overlapping on one track);
                                                  export refuses black unless --allow-black
  previews <edit.json|file|folder…>              make what Studio's preview plays ahead of time: each video's light copy and
                                                  each clip's sound at its rate, so playback never waits on them (pull-media
                                                  and check start it in the background). The export reads the originals
  place    <edit.json> --shots <shots.json> [--track Video] [--scene 0.25] [--max-rate 1] [--sfx <wav>]
                                                  shots on their lines: shots.json = {"clips":[{"file",
                                                  "starts":[timeline s of each shot], "end"}]}; finds each
                                                  clip's cuts and fits every shot to its slot (slowed, or sped
                                                  up to --max-rate and trimmed). --sfx also writes the
                                                  shots' own sound, cut the same way, as one WAV
  cut      <edit.json> --from s --to s            remove that stretch of time from every track: a video or sound
                                                  spanning it split (silent B-roll and a music bed play on through,
                                                  losing their tail), other clips trimmed, everything after it
                                                  (clips, captions, keyframes) moves up. Studio's Close gap runs it
  move     <edit.json> --from s --to s --at s     move that stretch, every track's layers over it, to the cut at
                                                  --at (outside it); what lay between closes up, a sound bed stays.
                                                  Studio: drag a talking clip along its track
  unstack  <edit.json>                            clips that overlap another on their track move to a copy of it just
                                                  above ("Text 2"): a track plays one clip at a time
  recut    <edit.json> --lines a-b,a-b,… --out <edit.json> [--hook "TEXT\\n{ACCENT}"] [--force: replace an existing --out]
                                                  a new edit from stretches of this one (source timeline s), in that
                                                  order: clips, captions, overlays and keyframes carry over as the
                                                  source showed them, a music bed runs
                                                  under the whole; --hook: text over the first stretch, styled like
                                                  the source's hook text, its captions off
  tighten  <edit.json> [--track Voice] [--detect <dir>] [--gap 0.15] [--keep 0.08]
                                                  cut the speaker's dead air: lead-ins, tails, pauses over --gap (to
                                                  --keep; a soft ending, an s or n, stays until it fades to room tone),
                                                  by waveform, guarded by each clip's word timings (its media
                                                  library record's, else made into .tighten/); --track: the speaker's track(s), comma-separated (default: a track named
                                                  voice/dialog/vo); --detect: noise-free copies (fix-voice isolate's
                                                  isolated/) to find speech on, named like the source or the clip
  track    <edit.json> --clip <name> --at s --box x,y,w,h [--follow <clip,…>] [--zoom 3 [--from s] [--ramp 0.25]
           [--to x,y]] [--radius 80]   follow an object (a label, a jar, a hand) through a video clip, frame by
                                                  frame: --box is it at --at, in frame px; --follow clips keep their offset
                                                  from it; --zoom keyframes the clip onto it (ease out over --ramp from
                                                  --from, default the clip's start), sliding it to --to (default center)
  stabilize <edit.json> --clip <name> --box x,y,w,h[;x,y,w,h…] [--at s] [--smooth 1 | --lock] [--radius 40]
                                                  take hand-held shake out of a video clip: --box patches of still
                                                  background (never the person or what they hold) at --at (default the
                                                  clip's start); the clip's x/y keyframes move against their motion,
                                                  keeping drift slower than --smooth s (--lock: none); warns when an edge shows
  reframe <edit.json> --size 1080x1350 --out <edit-v2.json>   the edit in another frame size (positions and
                                                  sizes scaled; media still fills the frame)
  export   <edit.json…> [--out <mp4>] [--scale 0.5] [--from s] [--to s] [--timeout 1800] [--allow-black]
                                                  several edits export at once (one by one on a light computer;
                                                  --out takes one)
                                                  HDR sources (iPhone HLG/Dolby Vision, PQ, BT.2020) are tone-mapped
                                                  to SDR BT.709 first (a cached copy, made once per file; SDR files
                                                  untouched); the MP4 is tagged BT.709
                                                  H.264 + AAC; default out: the doc's "output", else
                                                  final/<id>_<initials>_V<n>_<rest of folder>.mp4 (n from edit-v<n>.json)
  audio    <edit.json> [--from s] [--to s] [--out <wav>] [--transcribe]   the mix alone, no picture: check a change
                                                  by ear; --transcribe prints its words on the timeline clock (local Whisper)
  frames   <edit.json> --at 1,4.5,9 [--out <png>] [--scale 0.5]   a contact sheet of those moments
  voice-match <edit.json> --clip <name> --ref <name> [--tolerance 2] [--decay s] [--wet -17]
                                                  match a patched or cloned voice clip to the speaker's own take (--ref):
                                                  eq bands toward its spectrum (100 Hz–8 kHz, until each is within
                                                  --tolerance dB), light compression, its room's echo (decay measured
                                                  from how its words die away), and its loudness; measured on the
                                                  engine's own renders, so the preview and the export play the result
  captions <edit.json> --words <transcript.json|timing.json> [--max 3] [--track Captions] [--from s] [--to s]
                                                  word-timed caption lines into the track's captions clip
                                                  (breaks at punctuation, pauses and a song's lyric lines)
  match    <edit.json> [--track Video] [--ref <clip src>] [--strength 0.75]   per-clip color match
                                                  (grade.match) toward the reference clip (default: the median look)
  moves    <edit.json> [--from s] [--to s] [--track Video]   timeline times where the picture moves most
                                                  (to place sound effects on actions)
  duck     <edit.json> --track Music --words <transcript.json> [--speaker S1] [--db -10]
                                                  volume keyframes: the track dips while they speak
  approve  <ad>/clips/<take>.mp4 [--comment <id>]   a clip take the user approved (Studio's Approve runs it):
                                                  a 480p take whose plan (clips/plans/<take>.json) has "place" is first remade
                                                  at 720p from it (<take>-720, generate-video --plan), then clips.json takes it and
                                                  edit.json's Video track plays it at its clip's slot (the brief's CLIPS
                                                  table: Starts, Length), in 0.3, cover, plus the plan's "place" ({ mute,
                                                  grade }); --comment: the approval's comment, closed with what was done
  comments <ad folder> [--wait] [--take] [--done <id> --reply "…" --span 12.4-15 --quote "…"]   review comments left in Studio
                                                  or on a review link (share-ads.mjs: checked every 20 s, with by,
                                                  the reviewer's name; --done sends the reply back to it):
                                                  open ones print as JSON with what was on screen and a contact
                                                  sheet of their moments (marked spots outlined; one on a stretch has
                                                  to, with what's on screen across it and its first and last frame), and turn "seen"
                                                  (a comment on a .md brief or footage.json has file and quote instead, plus check on a footage comment;
                                                  one on an image file and box; one the user's
                                                  own edit made in Studio also has edit: { where, from, to }, and
                                                  deleted: true when it deleted rows, a column or blocks);
                                                  a comment the user replied to keeps its earlier rounds in history;
                                                  --wait blocks until there is one. They go only to the session
                                                  editing the ad (lib/catalog.mjs markEditing); any command that changes
                                                  an ad another session holds stops: --take takes it, on the user's yes.
                                                  A .md comment's quote follows its text as you rewrite it (Studio lights it
                                                  up from the thread); --quote sets it when the new text is elsewhere.
                                                  --done marks one done with the changed stretch, which Studio's
                                                  Watch change button plays; an edit comment done with no --reply (nothing
                                                  else changed) goes straight to the history

Document (times are seconds on the timeline clock; any number marked * also takes keyframes
[[t, value, easing?], …], easing: linear | in | out | ease (default) | back | bounce | elastic | hold):
  { size: [1080, 1920], fps: 30, background, loudness: -14 (LUFS; null = untouched), fonts: { family: file },
    fx: "fx.js" (the ad's own layers / transitions / animations, see studio/engine/draw.js), output,
    sounds: { name: path | { src, volume (dB), dur } } (what beats play),
    tracks: [ { name, group (a folder of tracks, kept together in Studio), hidden, mute, volume* (dB), opacity*, grade,
                transform: { scale*, x*, y*, rotate*, origin: [x, y] }, clips: [...] } ] }
  The first track draws on top. A track plays one clip at a time: clips that overlap in time go on separate
  tracks (unstack splits them). Paths are relative to the document.
  A version that only changes the hook: { base: "edit.json", from: "Body1", tracks: [its hook's clips] } plays them,
  then the base from its first clip named "from" (compose in studio/engine/doc.js). Commands that change a document
  refuse it: body changes go in the base, hook changes in the version's own clips.
  Every clip: type (else from src), at, end (or dur; media default to the source's end), name,
    flip (true: mirrored left to right, e.g. so a speaker points at what's beside them; Studio: Media → Flip).
    video  src, in (source s), rate, mute, volume* (dB), fit (cover | contain | fill), grade,
           matte (remove-background's matte of src: only the person draws, over the tracks below),
           feather (px, or { top, bottom, left, right }: soft edges that fade it into the tracks below),
           transition: { type, dur (0.4), dir, ease, color } into it from the clip before it on its track,
           centered on the cut: cut | fade | dip | slide | push | wipe (dir left|right|up|down) | zoom | blur | flip
    audio  src, in, rate, volume* (dB), fadeIn, fadeOut, loop
  Clips that sound (audio, video): eq [[Hz, dB, Q (1.4)], …] (peaking bands), compress (true | { threshold (-24),
    ratio (3), knee (6), attack (0.005), release (0.15) }), room { decay (s, the room's RT60), wet (dB) } (a
    synthetic room's echo after the volume); \`voice-match\` writes them
    image  src, fit, grade
    text   text ("line\\nwith {accent} words and {any color|#FF3B30}"), style,
           reveal: true | { each (0.07), dur (0.35), delay (0.1) } (the words pop in one by one),
           or { letters: true, each (0.04), delay (0) } (typed a letter at a time, its background growing with it)
    captions  lines: [{ text, at, end, words: [[word, start, end, color?], …] }], style,
           active: { color, scale, ease, dur } (the spoken word), upcoming: { color, opacity } (0 = reveal word by word)
    rect   color*, radius*
    hide   x*, y*, w*, h*, style (pixelate | blur), cell* (pixelate px, 16), amount* (blur px, 30): hides what the
           tracks below drew in that box (a competitor's label); follow a moving one with \`track --follow\`
    custom draw (a layer in fx), any params; beats: { name: [t (s into the clip), sound, dB?] } play doc.sounds[sound]
           from its onset at that moment, and the layer reads the same times (env.mg.beat)
  Visual clips: x*, y* (center), w*, h* (box; media default the frame), scale*, rotate*, opacity*, blur*,
    origin: [x, y] (scale/rotate pivot), radius*, enter / exit: type or { type, dur }; video, image and rect also
    border { color, width (px, just outside the box), opacity } and shadow { color, opacity, blur, x, y } (a frame or
    drop shadow, no extra rect; Studio saves looks of these in the brand's inputs/clip-styles.json);
    fade | pop | bounce | zoom | blur | slide-up | slide-down | slide-left | slide-right
  style: font (Google Fonts family or doc.fonts), size, weight, italic, color, accent, stroke, strokeWidth,
    shadow { color, blur, x, y, opacity }, background { color, padX, padY, radius, opacity }, maxWidth,
    lineHeight, letterSpacing, case (upper | lower), anchor (top: the block hangs from y, so captions
    of different line counts keep their first line in place; default centered on y)
  grade: exposure* (stops), contrast*, saturation*, gamma* (1 = as shot), temperature*, tint* (-1..1),
    vignette*, grain* (0..1), match ([gL, ga, gb, oL, oa, ob]: Lab × g + o, from \`match\`)`;

const args = parseArgs(process.argv.slice(2), { flags: ['wait', 'take', 'transcribe', 'allow-black', 'lock', 'force'], help: HELP });
const [cmd, target] = args._;
if (!cmd) usage(HELP);

const readJson = (p) => {
  if (!p || !existsSync(p)) die(`not found: ${p || '(none given)'}`);
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { die(`${p}: ${e.message}`); }
};
// A hook version reads as the whole edit; one about to be changed (write) must be a full document.
const readDoc = (p, write = false) => {
  const doc = readJson(p);
  if (!doc.base) return doc;
  if (write) die(`${basename(p)} takes everything after its hook from ${doc.base}: run this on ${doc.base}, or change the hook's own clips in ${basename(p)}`);
  try { return compose(doc, readJson(resolve(dirname(p), doc.base))); } catch (e) { die(`${basename(p)}: ${e.message}`); }
};
// Another session's ad is left alone unless the user says to take it over (--take).
const saveDoc = (p, doc) => {
  const holder = markEditing(dirname(p), sessionId(), !!args.take);
  if (holder !== sessionId()) die(`session ${holder} is editing ad ${basename(dirname(p)).split('_')[0]}: ask the user before changing it; on their yes, rerun with --take`);
  writeFileSync(p, JSON.stringify(doc, null, 1) + '\n');
};
const trackNamed = (doc, name) => (doc.tracks || []).find((tr) => tr.name === name) || die(`no track named "${name}" (tracks: ${(doc.tracks || []).map((t) => t.name).join(', ')})`);

// ---------- check ----------
// Stretches where no shown track has a full-frame picture (video, image or custom layer without a box): they export black.
function blackGaps(doc) {
  const pic = (c) => (c.type === 'custom' || (c.src && (c.type || 'video') !== 'audio' && typeOf(c.src) !== 'audio')) && c.w == null && c.h == null;
  const spans = (doc.tracks || []).filter((tr) => !tr.hidden).flatMap((tr) => (tr.clips || []).filter(pic).map((c) => [c.at ?? 0, endOf(c) ?? Infinity]))
    .sort((a, b) => a[0] - b[0]);
  const end = doc.duration ?? Math.max(0, ...(doc.tracks || []).flatMap((tr) => (tr.clips || []).map((c) => endOf(c) ?? Math.max(0, ...(c.lines || []).map((l) => l.end ?? 0))))); // caption lines run the timeline too
  const gaps = [];
  let t = 0;
  for (const [a, b] of spans) { if (a > t + 0.001) gaps.push([t, Math.min(a, end)]); t = Math.max(t, b); }
  if (end > t + 0.001) gaps.push([t, end]);
  return gaps.filter(([a, b]) => b - a > 0.001);
}

// Sound effects (clips under 3 s on a sound-only track other than a speaker's) with no move (a picture keyframe), cut, or text, box or
// image coming in from 0.15 s before to 0.6 s after them: left behind when what they marked moved or went.
function orphanSfx(doc) {
  const marks = [];
  for (const tr of doc.tracks || []) {
    for (const v of [...MOVES.map((k) => tr.transform?.[k]), ...Object.values(tr.grade || {})]) if (keyed(v)) marks.push(...v.map(([t]) => t));
    for (const c of tr.clips || []) {
      if (['text', 'rect', 'image'].includes(c.type) || (c.src && ['image', 'video'].includes(typeOf(c.src)))) marks.push(c.at ?? 0);
      for (const v of [...MOVES.map((k) => c[k]), ...Object.values(c.grade || {})]) if (keyed(v)) marks.push(...v.map(([t]) => t));
    }
  }
  return (doc.tracks || []).filter((tr) => !isVoice(tr) && tr.clips?.length && tr.clips.every((c) => c.src && typeOf(c.src) === 'audio'))
    .flatMap((tr) => tr.clips.filter((c) => (endOf(c) ?? Infinity) - (c.at ?? 0) < 3 && !marks.some((t) => t >= (c.at ?? 0) - 0.15 && t <= (c.at ?? 0) + 0.6)));
}

// On a 9:16 frame, text, boxes and boxed images (centered on x/y) reaching outside the 4:5 crop (y 285–1635 on
// 1920), which 4:5 feeds cut off. Text is checked at its y only. Small print (a disclaimer, size ≤ 30) belongs at
// the bottom edge, so it is exempt here and in captionsUnderText.
const smallPrint = (c) => c.type === 'text' && (c.style?.size ?? 99) <= 30;
function outsideSafe(doc) {
  const [W, H] = doc.size || [1080, 1920];
  if (H / W < 1.7) return [];
  const top = (H - (W * 5) / 4) / 2, bottom = H - top, at = (v) => (keyed(v) ? v.map(([, y]) => y) : [v]);
  return (doc.tracks || []).filter((tr) => !tr.hidden).flatMap((tr) => (tr.clips || [])
    .filter((c) => c.y != null && !smallPrint(c) && (['text', 'captions', 'rect'].includes(c.type) || (c.type === 'image' && c.h != null)))
    .filter((c) => { const h = keyed(c.h) ? Math.max(...c.h.map(([, v]) => v)) : c.h || 0; return at(c.y).some((y) => y - h / 2 < top || y + h / 2 > bottom); })
    .map((c) => `${tr.name}: ${c.name || c.type} at ${round(c.at ?? 0)}s reaches outside the 4:5 safe zone (y ${round(top)}–${round(bottom)})`));
}

// Caption lines on screen while other text is: that text replaces the captions for its whole sentence.
function captionsUnderText(doc) {
  const shown = (doc.tracks || []).filter((tr) => !tr.hidden);
  const texts = shown.flatMap((tr) => (tr.clips || []).filter((c) => c.type === 'text' && !smallPrint(c)).map((c) => [c.at ?? 0, endOf(c) ?? Infinity]));
  return shown.flatMap((tr) => (tr.clips || []).filter((c) => c.lines).flatMap((c) => c.lines
    .filter((l) => texts.some(([a, b]) => l.at < b - 0.01 && l.end > a + 0.01))
    .map((l) => `${tr.name}: caption "${l.text}" (${round(l.at)}–${round(l.end)}s) shows over other text: end it before the text comes in, or drop it`)));
}

// Overlays (a B-roll shot, a photo) that end 1–4 frames before a cut on a track below, or start 1–4 frames after
// one, with nothing on their track or above covering the gap: the shot under them flashes through.
function overlayFlashes(doc) {
  const fps = doc.fps || 30, shown = (doc.tracks || []).filter((tr) => !tr.hidden), out = [];
  const pic = (c) => c.src && ['video', 'image'].includes(typeOf(c.src));
  const off = (d) => { const n = Math.round(d * fps); return n >= 1 && n <= 4 ? n : 0; };
  shown.forEach((tr, i) => {
    const covered = (c, x, y) => shown.slice(0, i + 1).some((t) => (t.clips || []).some((o) => o !== c && pic(o) && (o.at ?? 0) <= x + 1e-3 && (endOf(o) ?? Infinity) >= y - 1e-3));
    for (const low of shown.slice(i + 1)) {
      const cuts = (low.clips || []).filter(pic).flatMap((c) => [c.at ?? 0, endOf(c)]).filter((t) => t > 0);
      for (const c of (tr.clips || []).filter(pic)) {
        const name = c.name || basename(c.src), at = c.at ?? 0, end = endOf(c) ?? Infinity;
        const early = cuts.find((t) => off(t - end) && !covered(c, end, t)), late = cuts.find((t) => off(at - t) && !covered(c, t, at));
        if (early != null) out.push(`${tr.name}: ${name} ends ${off(early - end)} frame(s) before the cut at ${round(early)}s on ${low.name}: the shot under it flashes; end it on the cut`);
        if (late != null) out.push(`${tr.name}: ${name} starts ${off(at - late)} frame(s) after the cut at ${round(late)}s on ${low.name}: the shot under it flashes; start it on the cut`);
      }
    }
  });
  return out;
}

// Cuts that land in someone's speech: a video or voice clip starting or ending inside sound that runs into their
// speech (over gate 24) without a pause (under gate 30): a word cut in two, a soft ending clipped.
function cutsIntoSpeech(doc, dir) {
  const out = [];
  for (const tr of doc.tracks || []) {
    if (tr.mute) continue;
    for (const c of tr.clips || []) {
      if (!c.src || c.mute || (c.rate ?? 1) < 0.1) continue;
      if (!(typeOf(c.src) === 'video' || (typeOf(c.src) === 'audio' && isVoice(tr)))) continue; // not music or effects
      const e = levels(resolve(dir, c.src));
      if (!e.length) continue;
      const sorted = [...e].sort((x, y) => x - y), thr = gate(sorted, 24), soft = gate(sorted, 30), f = (s) => Math.round(s * 100);
      // the cut at s has sound on both sides that runs (dir -1 back, 1 on) into speech without dropping to a pause
      const inWord = (s, dir) => {
        if (!(e[f(s)] > soft && e[f(s) - 1] > soft)) return false;
        for (let i = f(s) + (dir < 0 ? -1 : 0), k = 0; k < 40; k++, i += dir) { if (!(e[i] > soft)) return false; if (e[i] > thr) return true; }
        return false;
      };
      const i0 = c.in ?? 0, i1 = i0 + ((endOf(c) ?? 0) - (c.at ?? 0)) * (c.rate ?? 1);
      for (const [s, t, dir] of [[i0, c.at ?? 0, 1], [i1, endOf(c), -1]]) if (s > 0.05 && inWord(s, dir)) out.push(`${tr.name}: ${c.name || basename(c.src)} cuts into sound at ${round(t)}s (source ${round(s)}s): a word cut short?`);
    }
  }
  return out;
}

function check(p) {
  const doc = readDoc(p), dir = dirname(p), problems = [];
  const lines = [];
  let end = 0;
  for (const tr of doc.tracks || []) {
    const clips = [...(tr.clips || [])].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    lines.push(`${tr.name}${tr.mute ? ' (muted)' : ''}${tr.hidden ? ' (hidden)' : ''}: ${clips.length} clip(s)`);
    clips.forEach((c) => {
      for (const f of [c.src, c.matte]) if (f && !existsSync(resolve(dir, f))) problems.push(`${tr.name}: missing ${f}`);
      for (const [name, [, snd]] of Object.entries(c.beats || {})) if (snd && !doc.sounds?.[snd]) problems.push(`${tr.name}: beat "${name}" plays "${snd}", not in sounds`);
      const stop = endOf(c);
      if (stop != null) end = Math.max(end, stop);
    });
  }
  for (const [name, v] of Object.entries(doc.sounds || {})) { const src = typeof v === 'string' ? v : v?.src; if (!src || !existsSync(resolve(dir, src))) problems.push(`sounds: missing ${src || name}`); }
  const filled = structuredClone(doc);
  fillEnds(filled, dir);
  const stacked = unstack(filled);
  if (stacked) problems.push(`${stacked} clip(s) overlap another on their track (a track plays one clip at a time): run unstack`);
  for (const [a, b] of blackGaps(doc)) problems.push(`${round(b - a)}s of black at ${round(a)}s`);
  problems.push(...cutsIntoSpeech(doc, dir), ...overlayFlashes(doc), ...outsideSafe(doc), ...captionsUnderText(doc));
  for (const c of orphanSfx(doc)) problems.push(`sound effect "${c.name || c.src}" at ${round(c.at ?? 0)}s marks no move or text: move it with what it marked, or remove it`);
  console.log(`${(doc.size || [1080, 1920]).join('x')} @ ${doc.fps || 30} fps · ${round(doc.duration ?? end)}s`);
  for (const l of lines) console.log('  ' + l);
  for (const pr of problems) console.log('PROBLEM: ' + pr);
  const cold = previewJobs(p).filter((j) => !j.ready()).length;
  if (cold) { warmPreviews([p]); console.log(`previews: making ${cold} preview file(s) in the background; Studio plays smoothly once they're done`); }
  if (!problems.length) console.log('ok');
}

// ---------- previews ----------
// What Studio's preview plays (studio/app/api/[ws]/[brand]/file/route.js): a video's light copy, and a clip's sound
// at its rate. → [{ label, ready(), make() }]
function previewJobs(target) {
  const clips = target.endsWith('.json')
    ? (readDoc(target).tracks || []).flatMap((tr) => (tr.clips || []).flatMap((c) => [[c.src, c.rate ?? 1], [c.matte, 1]].filter(([f]) => f).map(([f, rate]) => ({ abs: resolve(dirname(target), f), rate }))))
    : (statSync(target).isDirectory() ? readdirSync(target).filter((f) => !f.startsWith('.')).map((f) => join(target, f)) : [target]).map((abs) => ({ abs, rate: 1 }));
  const jobs = new Map();
  for (const { abs, rate } of clips) {
    const type = existsSync(abs) && typeOf(abs);
    if (type === 'video') jobs.set(`${abs}|copy`, { label: `${basename(abs)} copy`, ready: () => isCached(abs, videoPreviewOpts()), make: () => cachedFile(abs, videoPreviewOpts(), async (tmp) => runAsync(...videoPreviewCmd(await sdrSource(abs), PREVIEW_PX, tmp), { low: true })) });
    if (type === 'video' || type === 'audio') jobs.set(`${abs}|${rate}`, { label: `${basename(abs)} sound ×${rate}`, ready: () => isCached(abs, tempoOpts(rate)), make: () => stretched(abs, rate) });
  }
  return [...jobs.values()];
}
async function previewsCmd() {
  const todo = args._.slice(1).flatMap((t) => previewJobs(resolve(t))).filter((j) => !j.ready());
  for (const j of todo) { const t0 = Date.now(); await j.make(); console.log(`${j.label} (${round((Date.now() - t0) / 1000)}s)`); }
  if (!todo.length) console.log('previews: all ready');
}

// ---------- place ----------
const probeDur = (f) => +ffprobeJson(f).format.duration;
const cutsIn = (f, thr) => [...(run('ffmpeg', ['-hide_banner', '-i', f, '-vf', `select='gt(scene,${thr})',showinfo`, '-an', '-f', 'null', '-'], { allowFail: true }).stderr || '')
  .matchAll(/pts_time:([0-9.]+)/g)].map((m) => +m[1]);

function placeCmd(p) {
  if (!args.shots) die('--shots <shots.json> is required');
  const doc = readDoc(p, true), dir = dirname(p), fps = doc.fps || 30, maxRate = +(args['max-rate'] || 1);
  const fr = (t) => Math.round(Math.round(t * fps) / fps * 1e4) / 1e4;
  const clips = [];
  for (const c of readJson(resolve(args.shots)).clips) {
    const f = resolve(dir, c.file), dur = probeDur(f);
    const b = [0, ...cutsIn(f, +(args.scene || 0.25)), dur], st = [...c.starts, c.end];
    if (b.length !== st.length) console.error(`WARN: ${c.file}: found ${b.length - 1} shots, planned ${c.starts.length} — check it by eye`);
    for (let k = 0; k < Math.min(b.length, st.length) - 1; k++) {
      const s0 = b[k] + (k ? 1 / fps : 0); // a frame past the cut, so it never shows the shot before
      const seg = b[k + 1] - s0, win = st[k + 1] - st[k];
      const rate = seg >= win ? Math.min(seg / win, maxRate) : (seg - 0.02) / win;
      if (rate < 0.8) console.error(`WARN: ${c.file} shot ${k + 1} slowed to ${rate.toFixed(2)}x`);
      clips.push({ src: c.file, at: fr(st[k]), end: fr(st[k + 1]), in: +s0.toFixed(3), rate: +rate.toFixed(4), mute: true });
    }
  }
  const tr = (doc.tracks ||= []).find((t) => t.name === (args.track || 'Video')) || (doc.tracks.push({ name: args.track || 'Video', clips: [] }), doc.tracks.at(-1));
  tr.clips = clips;
  saveDoc(p, doc);
  console.log(`${clips.length} shots -> ${tr.name}`);
  if (!args.sfx) return;
  // The shots' own sound, cut and tempo-matched like the picture (pitch kept), on a silent bed.
  const files = [...new Set(clips.map((c) => c.src))];
  const end = Math.max(...clips.map((c) => c.end));
  const graph = clips.map((c, k) => {
    const win = c.end - c.at;
    return `[${files.indexOf(c.src)}:a]atrim=${c.in}:${(c.in + win * c.rate).toFixed(3)},asetpts=PTS-STARTPTS,${atempo(c.rate)},atrim=0:${win.toFixed(3)},adelay=${Math.round(c.at * 1000)}:all=1[s${k}]`;
  });
  graph.push(`aevalsrc=0:d=${end.toFixed(3)}:s=48000[bed]`, `[bed]${clips.map((_, k) => `[s${k}]`).join('')}amix=inputs=${clips.length + 1}:normalize=0:duration=first[out]`);
  const out = resolve(dir, args.sfx);
  mkdirSync(dirname(out), { recursive: true });
  run('ffmpeg', ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', resolve(dir, f)]), '-filter_complex', graph.join(';'), '-map', '[out]', '-ar', '48000', '-c:a', 'pcm_s16le', out]);
  console.log(`Saved: ${out}`);
}

// ---------- cut ----------
// A media clip with no end plays to its source's end: write that end in, so a cut can't treat it as endless.
const fillEnds = (doc, dir) => { for (const c of (doc.tracks || []).flatMap((tr) => tr.clips || [])) if (c.src && !c.loop && endOf(c) == null) c.end = r3((c.at ?? 0) + (probeDur(resolve(dir, c.src)) - (c.in ?? 0)) / (c.rate ?? 1)); };

// ---------- tighten ----------
// The loudness (dB) `below` the speech level of sorted 10 ms frames (their 90th percentile), but never within 6 dB of
// the room tone (their 10th): in a quietly recorded take, room tone sits within 24 dB of the speech.
const gate = (sorted, below) => Math.max(sorted[Math.floor(sorted.length * 0.9)] - below, sorted[Math.floor(sorted.length * 0.1)] + 6);

// A file's loudness in 10 ms frames, full band or over highpass Hz, read once; .floor: its room tone, 6 dB over its
// quietest 2% (digital silence aside).
const levelCache = new Map();
function levels(file, highpass = 0) {
  const k = `${highpass}|${file}`;
  if (!levelCache.has(k)) {
    const e = (existsSync(file) && loudness(file, highpass)) || [], q = e.filter((v) => v > -100).sort((x, y) => x - y);
    levelCache.set(k, Object.assign(e, { floor: (q[Math.floor(q.length * 0.02)] ?? -100) + 6 }));
  }
  return levelCache.get(k);
}

// Speech in [a, b] of an audio file: 10 ms frames over gate 24 (breaths and room tone fall below it), dips under
// 0.12 s bridged, clicks under 0.06 s dropped. Each stretch then widens by up to SOFT s while the sound stays over
// gate 34, so a soft start or ending ("-mend", "crash") stays in. .heard(s, t) says whether a stretch has any sound
// that loud (a word placed over silence has none). .settle(t): where the sound from t on falls to room tone (over the
// next 50 ms on average), both full band (an n, an m) and over 3 kHz (an s, a sh), at most 0.4 s on.
const SOFT = 0.3;
function speechIn(file, a, b) {
  const e = levels(file), h = levels(file, 3000), i0 = Math.max(0, Math.round(a * 100)), i1 = Math.min(e.length, Math.round(b * 100));
  if (i1 <= i0) return [];
  const seg = e.slice(i0, i1).sort((p, q) => p - q), thr = gate(seg, 24), out = [];
  for (let i = i0; i < i1; i++) {
    if (e[i] <= thr) continue;
    let j = i; while (j < i1 && e[j] > thr) j++;
    const s = i / 100, t = j / 100;
    if (out.length && s - out.at(-1)[1] < 0.12) out.at(-1)[1] = t; else out.push([s, t]);
    i = j;
  }
  const soft = gate(seg, 34), wide = [];
  for (const [s, t] of out.filter(([s, t]) => t - s >= 0.06)) {
    let x = Math.round(s * 100), y = Math.round(t * 100);
    while (x > i0 && s * 100 - x < SOFT * 100 && e[x - 1] > soft) x--;
    while (y < i1 && y - t * 100 < SOFT * 100 && e[y] > soft) y++;
    if (wide.length && x / 100 <= wide.at(-1)[1]) wide.at(-1)[1] = y / 100; else wide.push([x / 100, y / 100]);
  }
  wide.heard = (s, t) => e.slice(Math.round(s * 100), Math.round(t * 100)).some((v) => v > soft);
  const quiet = (x, i) => x.slice(i, i + 5).reduce((s, v) => s + v, 0) / 5 <= x.floor;
  wide.settle = (t) => {
    let i = Math.round(t * 100);
    for (const stop = Math.min(i1, i + 40); i < stop && !(quiet(e, i) && quiet(h, i)); i++);
    return i / 100;
  };
  return wide;
}

// A file's words with their timings: its media library record's, when it was cataloged (same original name and size),
// else its <stem>.transcript.json beside it (transcribe-media --words), else one made into <edit dir>/.tighten/.
function wordsOf(dir, file) {
  const bytes = statSync(file).size, name = basename(file);
  const rec = readRecords(catalogPaths(brandDirFrom(file))).find((r) => r.file?.original === name && r.file?.bytes === bytes && r.transcript?.words?.length);
  if (rec) return rec.transcript.words;
  const beside = file.replace(/\.[^./]+$/, '.transcript.json');
  const out = existsSync(beside) && /"words"\s*:\s*\[\s*\{/.test(readFileSync(beside, 'utf8')) ? beside : join(dir, '.tighten', `${basename(file).replace(/\.[^.]+$/, '')}.words.json`);
  if (!existsSync(out)) {
    mkdirSync(dirname(out), { recursive: true });
    const r = run(process.execPath, [join(import.meta.dirname, 'transcribe-media.mjs'), '--in', file, '--out', out, '--words'], { allowFail: true });
    if (r.status !== 0) console.error(`WARN: no word timings for ${basename(file)} — cuts are waveform-only`);
  }
  try { return JSON.parse(readFileSync(out, 'utf8')).words || []; } catch { return []; }
}

// Cut the dead air out of the speaker's clips: the lead-in before the first word, the tail after the last, and every
// pause over --gap down to --keep. Speech is found in each clip's waveform (on --detect's noise-free copy of the
// source when there is one) and kept only where the transcript has a word; no cut reaches into a word's start, and the
// first clip (the hook) keeps the transcript's lead so its first sound never clips. Every track slides along.
function tightenCmd(p) {
  const doc = readDoc(p, true), dir = dirname(p), gap = +(args.gap ?? 0.15), keep = +(args.keep ?? 0.08), LEAD = 0.03, TAIL = 0.05;
  const names = String(args.track || '').split(',').filter(Boolean);
  const tracks = (doc.tracks || []).filter((tr) => (names.length ? names.includes(tr.name) : isVoice(tr)));
  if (!tracks.length) die('no speaker track: name it with --track (e.g. --track Voice)');
  const detect = args.detect ? resolve(args.detect) : null;
  const cuts = [];
  for (const tr of tracks) for (const c of tr.clips || []) {
    if (!c.src) continue;
    const src = resolve(dir, c.src), at = c.at ?? 0, end = endOf(c), rate = c.rate ?? 1, i0 = c.in ?? 0;
    if (end == null) continue;
    const i1 = i0 + (end - at) * rate, stem = basename(c.src).replace(/\.[^.]+$/, '');
    const det = [detect && join(detect, `${stem}.wav`), detect && c.name && join(detect, `${c.name}.wav`)].find((f) => f && existsSync(f)) || src;
    const words = wordsOf(dir, src).map((w) => ({ ...w, end: Math.min(w.end, w.start + 0.065 * String(w.word).length + 0.15) }));
    let sp = speechIn(det, i0, i1);
    const { heard, settle } = sp;
    sp = sp.filter(([s, t]) => !words.length || words.some((w) => t > w.start - 0.05 && s < w.end + 0.05));
    // a quiet word the waveform missed still counts as speech, unless it's timed over silence
    for (const w of words) if (w.start >= i0 && w.start < i1 && !sp.some(([s, t]) => t > w.start - 0.05 && s < w.end + 0.05) && heard(w.start, w.end)) sp.push([w.start, w.end]);
    sp.sort((x, y) => x[0] - y[0]);
    if (!sp.length) continue;
    const T = (s) => at + (s - i0) / rate;
    const safe = (a, b) => !words.some((w) => b > w.start - 0.04 && a < w.end); // never into a word (its tail is padded by the waveform)
    let head = sp[0][0] - LEAD;
    if (at < 0.5) { const first = words.find((w) => w.start >= i0 - 0.05); if (first) head = Math.min(head, first.start - 0.06); }
    if (head > i0 + 0.02) cuts.push([at, T(head)]);
    const tail = settle(sp.at(-1)[1]) + TAIL; // a cut keeps each soft ending (settle) whole
    if (tail < i1 - 0.02 && safe(tail, i1)) cuts.push([T(tail), end]);
    for (let k = 1; k < sp.length; k++) {
      const a = settle(sp[k - 1][1]) + keep / 2, b = sp[k][0] - keep / 2;
      if (sp[k][0] - sp[k - 1][1] > gap && b - a > 0.02 && safe(a, b)) cuts.push([T(a), T(b)]);
    }
  }
  cuts.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const [a, b] of cuts) { if (merged.length && a <= merged.at(-1)[1] + 0.1) merged.at(-1)[1] = Math.max(merged.at(-1)[1], b); else merged.push([a, b]); }
  const real = merged.filter(([a, b]) => b - a > 0.02).reverse();
  for (const [a, b] of real) cutDoc(doc, a, b);
  for (const tr of doc.tracks || []) { // where two shots should meet, hold the earlier over a hairline gap
    const cl = [...(tr.clips || [])].sort((x, y) => (x.at ?? 0) - (y.at ?? 0));
    for (let k = 1; k < cl.length; k++) {
      const e = endOf(cl[k - 1]), gapLen = (cl[k].at ?? 0) - e;
      if (e != null && cl[k - 1].src && cl[k].src && gapLen > 0 && gapLen < 0.05) { cl[k - 1].end = cl[k].at; delete cl[k - 1].dur; }
    }
  }
  saveDoc(p, doc);
  console.log(`tightened: ${real.length} cuts, ${round(real.reduce((s, [a, b]) => s + b - a, 0))}s of dead air removed`);
}

function unstackCmd(p) {
  const doc = readDoc(p, true);
  fillEnds(doc, dirname(p));
  const n = unstack(doc);
  if (n) saveDoc(p, doc);
  console.log(n ? `moved ${n} overlapping clip(s) to their own tracks` : 'no clip overlaps another on its track');
}

function cutCmd(p) {
  const a = +args.from, b = +args.to;
  if (!(b > a)) die('--from and --to (seconds, from < to) are required');
  const doc = readDoc(p, true);
  fillEnds(doc, dirname(p));
  cutDoc(doc, a, b);
  saveDoc(p, doc);
  console.log(`cut ${round(a)}–${round(b)}s (${round(b - a)}s) from every track`);
}

// ---------- move ----------
function moveCmd(p) {
  const [a, b, t] = ['from', 'to', 'at'].map((k) => Number(args[k]));
  if (!(b > a) || !Number.isFinite(t) || (t > a && t < b)) die('--from s --to s --at s (a cut outside the stretch) are required');
  const doc = readDoc(p, true);
  fillEnds(doc, dirname(p));
  saveDoc(p, moveStretch(doc, a, b, t));
  console.log(`moved ${round(a)}–${round(b)}s to ${round(t)}s`);
}

// ---------- recut ----------
// A new edit from stretches of a finished one, in any order (rearrange in studio/engine/doc.js).
function recutCmd(p) {
  const spans = String(args.lines || '').split(',').map((s) => s.split('-').map(Number));
  if (!args.out || spans.some(([a, b]) => !(b > a))) die('--lines a-b,a-b,… (seconds on the source timeline) and --out <edit.json> are required');
  const src = readDoc(p), out = resolve(args.out), clipsOf = (d) => d.tracks.flatMap((tr) => tr.clips || []);
  if (existsSync(out) && !args.force) die(`${args.out} exists and may hold the user's Studio edits: change it in place, or pass --force to replace it`);
  fillEnds(src, dirname(p));
  const doc = rearrange(src, spans), first = r3(spans[0][1] - spans[0][0]);
  if (args.hook) {
    for (const c of clipsOf(doc)) if (c.lines) c.lines = c.lines.filter((l) => l.at >= first - 1e-3); // the hook text replaces them
    // The hook text at the start, not a boxed badge over it.
    const text = clipsOf(src).filter((c) => c.type === 'text'), firsts = text.filter((c) => !(c.at > 0));
    const like = firsts.find((c) => !c.style?.background) || firsts[0] || text[0];
    if (!like) die('--hook: the source has no text clip to take the style from');
    const tr = doc.tracks[src.tracks.findIndex((t) => t.clips?.includes(like))];
    tr.clips = [{ ...structuredClone(like), name: 'Hook text', text: args.hook.replace(/\\n/g, '\n'), at: 0, end: first }, ...tr.clips.filter((c) => c.name !== like.name || c.at > 0)];
  }
  // Paths are relative to the document: rebase them onto the new one's folder.
  const rebase = (f) => relative(dirname(out), resolve(dirname(p), f));
  for (const c of clipsOf(doc)) if (c.src) { c.src = rebase(c.src); if (c.matte) c.matte = rebase(c.matte); } else delete c.in; // cutDoc's head trim sets in on any clip
  if (doc.fx) doc.fx = rebase(doc.fx);
  for (const k of Object.keys(doc.fonts || {})) doc.fonts[k] = rebase(doc.fonts[k]);
  mkdirSync(dirname(out), { recursive: true });
  saveDoc(out, doc);
  console.log(`recut: ${spans.length} stretches, ${r3(spans.reduce((n, [a, b]) => n + b - a, 0))}s → ${out}`);
}

// ---------- reframe ----------
function reframeCmd(p) {
  const m = /^(\d+)x(\d+)$/.exec(args.size || '');
  if (!m || !args.out) die('--size <W>x<H> and --out <file> are required');
  const doc = readDoc(p), [W, H] = doc.size || [1080, 1920], nw = +m[1], nh = +m[2];
  reframe(doc, [nw, nh]);
  delete doc.output;
  const out = resolve(args.out);
  saveDoc(out, doc);
  console.log(`${W}x${H} -> ${nw}x${nh}: ${out} (check text positions on a frames sheet)`);
}

// ---------- headless engine ----------
function engineBundle() {
  const out = join(tmpdir(), 'ad-production-kit-edit', 'headless.js');
  mkdirSync(dirname(out), { recursive: true });
  let esbuild;
  try { esbuild = import.meta.resolve('esbuild'); } catch { die('esbuild missing — run: bash tools/setup.sh'); }
  return import(esbuild).then((m) => m.build({
    entryPoints: [join(import.meta.dirname, '..', 'studio', 'engine', 'headless.js')],
    bundle: true, format: 'esm', target: 'es2022', outfile: out, logLevel: 'error',
    nodePaths: [join(import.meta.dirname, '..', 'studio', 'node_modules')],
  })).then(() => readFileSync(out));
}

async function browser() {
  let pw;
  try { pw = await import('playwright-core'); } catch { die('playwright-core missing — run: bash tools/setup.sh'); }
  const opts = { headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--enable-gpu', '--ignore-gpu-blocklist'] };
  // An installed Chrome or Edge first (they carry H.264/AAC), else Playwright's Chromium, downloaded on the first export.
  const launch = async () => {
    for (const channel of ['chrome', 'msedge', 'chromium']) {
      try { return await pw.chromium.launch({ ...opts, channel }); } catch {}
    }
    return null;
  };
  let b = await launch();
  if (!b) {
    console.error('No Chrome or Edge found: downloading Chromium for the export (once)…');
    run(process.execPath, [join(import.meta.dirname, '..', 'node_modules', 'playwright-core', 'cli.js'), 'install', '--no-shell', 'chromium'], { allowFail: true });
    b = await launch();
  }
  return b || die(`no browser for the export: install Google Chrome${process.platform === 'linux' ? ', or run: sudo npx playwright-core install-deps chromium' : ''}`);
}

// Serve the plan's brand folder and the shared library + the engine page; collect the output; resolve when
// the page reports done.
async function runPage(planPath, query, outPath, { timeout = 1800, onProgress } = {}) {
  const brand = resolve(brandDirFrom(planPath));
  const inBrand = brand !== resolve(planPath);
  const root = inBrand ? dirname(dirname(brand)) : resolve(dirname(planPath)); // workspaces/, so ../ reaches the library
  const allowed = inBrand ? [brand, join(root, 'Shared', 'Library')] : [root];
  const app = await engineBundle();
  const fd = openSync(outPath, 'w');
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const body = (req) => new Promise((r) => { const parts = []; req.on('data', (d) => parts.push(d)); req.on('end', () => r(Buffer.concat(parts))); });
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST') {
      const b = await body(req);
      if (u.pathname === '/out') writeSync(fd, b, 0, b.length, +u.searchParams.get('offset'));
      else if (u.pathname === '/progress') onProgress?.(+b.toString());
      else if (u.pathname === '/done') resolveDone(JSON.parse(b.toString()));
      return res.end('ok');
    }
    if (u.pathname === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><script type="module" src="/app.js"></script>');
    if (u.pathname === '/app.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(app);
    let file = resolve(root, decodeURIComponent(u.pathname.replace(/^\/f\//, '')));
    if (!u.pathname.startsWith('/f/') || !allowed.some((d) => file === d || file.startsWith(d + sep))) return res.writeHead(403).end();
    let st;
    try { st = statSync(file); } catch { return res.writeHead(404).end(); }
    const rate = soundRate(u.searchParams); // the sound alone or at another speed: the same file Studio serves
    if (rate) { try { file = await stretched(file, rate); st = statSync(file); } catch (e) { return res.writeHead(500).end(String(e.message)); } }
    else { try { file = await sdrSource(file); st = statSync(file); } catch (e) { return res.writeHead(500).end(String(e.message)); } } // HDR: its SDR copy (tools/lib/hdr.mjs)
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    const head = { 'Content-Type': mimeOf(file), 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
    if (!m) return createReadStream(file).pipe(res.writeHead(200, { ...head, 'Content-Length': st.size }));
    const s = m[1] ? +m[1] : st.size - +m[2], e = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
    createReadStream(file, { start: s, end: e }).pipe(res.writeHead(206, { ...head, 'Content-Range': `bytes ${s}-${e}/${st.size}`, 'Content-Length': e - s + 1 }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const b = await browser();
  const page = await b.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  const plan = relative(root, planPath).split(sep).map(encodeURIComponent).join('/');
  await page.goto(`http://127.0.0.1:${server.address().port}/?plan=${plan}&${new URLSearchParams(query)}`);
  const timer = setTimeout(() => resolveDone({ error: `timed out after ${timeout}s` }), timeout * 1000);
  const result = await done;
  clearTimeout(timer);
  closeSync(fd);
  await b.close();
  server.close();
  if (result.error) die(result.error);
  for (const e of result.errors || []) console.error('WARN: ' + e);
  return result;
}

function defaultOut(planPath, doc) {
  if (doc.output) return resolve(dirname(planPath), doc.output);
  const folder = basename(dirname(planPath));
  const head = AD_HEAD.exec(folder)?.[0] || '';
  const v = /^edit-v(\d+)\.json$/i.exec(basename(planPath))?.[1] || '1';
  return join(dirname(planPath), 'final', `${head}V${v}_${folder.slice(head.length)}.mp4`);
}

// Studio reads this to show the export's state.
const statusFile = (planPath) => join(dirname(planPath), '.export.json');
const setStatus = (planPath, s) => writeFileSync(statusFile(planPath), JSON.stringify({ plan: basename(planPath), pid: process.pid, at: Date.now(), ...s }));

async function exportCmd(p) {
  const plans = args._.slice(1);
  if (plans.length > 1) {
    // Several edits export at once, one process each: one export uses only part of the machine (not a light one).
    if (args.out) die('--out takes one edit');
    const flags = ['scale', 'from', 'to', 'timeout'].flatMap((k) => (args[k] ? [`--${k}`, String(args[k])] : [])).concat(args['allow-black'] ? ['--allow-black'] : []);
    const one = (plan) => runAsync(process.execPath, [process.argv[1], 'export', plan, ...flags], { allowFail: true });
    const runs = [];
    if (machine().light) for (const plan of plans) runs.push(await one(plan));
    else runs.push(...await Promise.all(plans.map(one)));
    runs.forEach((r, i) => console.log(`${basename(plans[i])}: ${r.status === 0 ? r.stdout.trim() : `FAILED ${r.stderr.trim().split('\n').pop()}`}`));
    if (runs.some((r) => r.status !== 0)) process.exit(1);
    return;
  }
  const doc = readDoc(p);
  const black = blackGaps(doc);
  if (black.length && !args['allow-black']) die(`black frames at ${black.map(([a, b]) => `${round(a)}s (${round(b - a)}s)`).join(', ')}: fix the edit, or --allow-black`);
  const out = args.out ? resolve(args.out) : defaultOut(p, doc);
  mkdirSync(dirname(out), { recursive: true });
  const query = { mode: 'export', scale: args.scale || 1, ...(args.from && { from: args.from }), ...(args.to && { to: args.to }) };
  setStatus(p, { state: 'running', progress: 0 });
  const t0 = Date.now();
  let shown = 0;
  try {
    await runPage(p, query, out, {
      timeout: +(args.timeout || 1800),
      onProgress: (x) => { setStatus(p, { state: 'running', progress: x }); if (x - shown >= 0.25) { shown = x; console.error(`${Math.round(x * 100)}%`); } },
    });
    if (!tagBt709(out)) console.error('WARN: could not retag the export as BT.709');
    const meta = ffprobeJson(out);
    const rel = relative(dirname(p), out).split(sep).join('/');
    setStatus(p, { state: 'done', out: rel, seconds: round((Date.now() - t0) / 1000) });
    console.error(`done      ${meta.format ? `${round(+meta.format.duration)}s ` : ''}in ${round((Date.now() - t0) / 1000)}s`);
    console.log('Saved: ' + out);
    // A new final render of an approved ad shows on the brand's review link.
    if (rel.startsWith('final/')) await refreshShare(brandDirFrom(p)).catch((e) => console.error(`WARN: the review link didn't update: ${e.message}`));
  } catch (e) {
    setStatus(p, { state: 'failed', error: String(e.message || e) });
    throw e;
  }
}

async function audioCmd(p) {
  const out = args.out ? resolve(args.out) : join(tmpdir(), 'ad-production-kit-edit', `mix-${Date.now()}.wav`);
  mkdirSync(dirname(out), { recursive: true });
  await runPage(p, { mode: 'audio', from: args.from || 0, ...(args.to && { to: args.to }) }, out);
  console.log('Saved: ' + out);
  if (!args.transcribe) return;
  const from = +(args.from || 0); // local Whisper alone: a check needs the words heard, not a transcript
  console.log((await hear(out)).map((w) => `${round(w.start + from)} ${w.word}`).join('\n'));
}

// ---------- voice-match ----------
// A patched or cloned voice clip matched to the speaker's own recording (another clip), in the document: eq bands toward
// the reference's spectrum, light compression, the reference room's echo and its loudness. Both are measured on the
// engine's own renders of each clip alone, so what it writes is what the preview and the export play.

// A 16-bit PCM WAV (the audio command's) as mono samples.
function readWav(path) {
  const b = readFileSync(path), ch = b.readUInt16LE(22), rate = b.readUInt32LE(24);
  let o = 12;
  while (o < b.length && b.toString('ascii', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4);
  const n = Math.floor(b.readUInt32LE(o + 4) / (2 * ch)), x = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = 0; for (let c = 0; c < ch; c++) v += b.readInt16LE(o + 8 + (i * ch + c) * 2); x[i] = v / ch / 32768; }
  return { x, rate };
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(a * k), wi = Math.sin(a * k), p = i + k, q = p + len / 2;
      const tr = re[q] * wr - im[q] * wi, ti = re[q] * wi + im[q] * wr;
      re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
    }
  }
}

const dB = (pow) => 10 * Math.log10(pow + 1e-12);
const pct = (xs, q) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))];

// Band levels (dB) and the overall level over the speech: frames within 20 dB of the loudest.
function spectrum({ x, rate }) {
  const N = 4096, half = Math.sqrt(BANDS[1] / BANDS[0]), frames = [];
  for (let s = 0; s + N <= x.length; s += N / 2) { let e = 0; for (let i = s; i < s + N; i++) e += x[i] * x[i]; frames.push([s, e / N]); }
  if (!frames.length) die('the clip is too short to measure');
  const floor = dB(pct(frames.map((f) => f[1]), 0.95)) - 20, speech = frames.filter((f) => dB(f[1]) > floor);
  const pow = BANDS.map(() => 0);
  for (const [s] of speech) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    fft(re, im);
    BANDS.forEach((f, b) => { for (let k = Math.ceil((f / half) * N / rate); k <= Math.floor((f * half) * N / rate); k++) pow[b] += re[k] ** 2 + im[k] ** 2; });
  }
  return { bands: pow.map((v) => dB(v / speech.length)), level: dB(speech.reduce((a, f) => a + f[1], 0) / speech.length) };
}

// The room's decay (RT60, s): how fast the speaker's words die away, the median slope of the envelope's falls.
function roomDecay({ x, rate }) {
  const hop = Math.round(rate / 100), env = [];
  for (let s = 0; s + hop <= x.length; s += hop) { let e = 0; for (let i = s; i < s + hop; i++) e += x[i] * x[i]; env.push(dB(e / hop)); }
  const top = pct(env, 0.95), slopes = [];
  for (let i = 1; i < env.length; i++) {
    if (env[i - 1] < top - 12 || env[i] >= env[i - 1]) continue;
    let j = i;
    while (j + 1 < env.length && env[j + 1] < env[j] + 1 && env[i - 1] - env[j + 1] < 30) j++;
    if (j - i >= 5 && env[i - 1] - env[j] > 10) slopes.push((env[j] - env[i - 1]) / ((j - i + 1) / 100));
    i = j;
  }
  if (!slopes.length) return 0.3;
  return Math.min(1, Math.max(0.15, -60 / pct(slopes, 0.5)));
}

// A peaking band's gain (dB) at f: the RBJ biquad Web Audio runs.
function bandAt(f, [f0, g, q = EQ_Q], rate) {
  const A = 10 ** (g / 40), w0 = (2 * Math.PI * f0) / rate, al = Math.sin(w0) / (2 * q), cw = Math.cos(w0), w = (2 * Math.PI * f) / rate;
  const h = (c0, c1, c2) => { const re = c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w), im = -(c1 * Math.sin(w) + c2 * Math.sin(2 * w)); return re * re + im * im; };
  return 10 * Math.log10(h(1 + al * A, -2 * cw, 1 - al * A) / h(1 + al / A, -2 * cw, 1 - al / A));
}

// The gains whose stacked response meets `want` at the band centers, solved in damped steps: overlapping bands add up,
// and correcting each by its full error overshoots and oscillates. Cuts go deeper than boosts, which bring up noise.
function solveEq(want, rate) {
  const g = BANDS.map(() => 0), resp = () => BANDS.map((f) => BANDS.reduce((a, f0, j) => a + bandAt(f, [f0, g[j]], rate), 0));
  for (let k = 0; k < 60; k++) { const r = resp(); BANDS.forEach((_, i) => { g[i] = Math.max(-24, Math.min(12, g[i] + 0.4 * (want[i] - r[i]))); }); }
  return g;
}

// A clip alone, at 0, through the engine (its track's volume, no loudness target).
async function renderAlone(p, c, tr, out) {
  const doc = readDoc(p), tmp = join(dirname(p), `.voice-match-${process.pid}.json`);
  const clip = { ...c, at: 0, end: r3(endOf(c) - (c.at ?? 0)), ...(keyed(c.volume) && { volume: val(c.volume, c.at ?? 0, 0) }) };
  writeFileSync(tmp, JSON.stringify({ size: doc.size, fps: doc.fps, loudness: null, tracks: [{ name: 'alone', volume: typeof tr.volume === 'number' ? tr.volume : 0, clips: [clip] }] }));
  try { await runPage(tmp, { mode: 'audio' }, out); } finally { rmSync(tmp, { force: true }); }
  return readWav(out);
}

async function voiceMatchCmd(p) {
  if (!args.clip || !args.ref) die('--clip <name> --ref <name> are required');
  const doc = readDoc(p, true), tol = +(args.tolerance || 2);
  const find = (nm) => { for (const tr of doc.tracks || []) for (const c of tr.clips || []) if (c.name === nm) return { c, tr }; return die(`no clip named "${nm}"`); };
  const { c, tr } = find(String(args.clip)), ref = find(String(args.ref));
  const dir = join(tmpdir(), 'ad-production-kit-edit');
  mkdirSync(dir, { recursive: true });
  const R = await renderAlone(p, ref.c, ref.tr, join(dir, 'match-ref.wav')), want = spectrum(R);
  const decay = args.decay ? +args.decay : roomDecay(R);
  console.error(`reference "${ref.c.name}": room decay ${round(decay, 2)} s`);
  delete c.eq;
  Object.assign(c, { compress: true, room: { decay: round(decay, 2), wet: args.wet != null ? +args.wet : -17 }, volume: typeof c.volume === 'number' ? c.volume : 0 });
  let target = BANDS.map(() => 0), off = [], loud = 0;
  for (let pass = 1; pass <= 6; pass++) {
    const got = spectrum(await renderAlone(p, c, tr, join(dir, 'match-clip.wav')));
    off = BANDS.map((_, i) => (want.bands[i] - want.level) - (got.bands[i] - got.level));
    loud = want.level - got.level;
    console.error(`pass ${pass}: level ${loud >= 0 ? '+' : ''}${round(loud, 1)} dB · bands off by up to ${round(Math.max(...off.map(Math.abs)), 1)} dB`);
    if ((Math.max(...off.map(Math.abs)) <= tol && Math.abs(loud) <= 0.5) || pass === 6) break;
    c.volume = round(c.volume + loud, 1);
    target = target.map((t, i) => t + 0.7 * off[i]); // damped across passes too
    const g = solveEq(target, R.rate);
    c.eq = BANDS.map((f, i) => [f, round(g[i], 1)]);
  }
  saveDoc(p, doc);
  console.log(`"${c.name}": volume ${c.volume} dB · eq ${(c.eq || []).map(([f, g]) => `${f} Hz ${g > 0 ? '+' : ''}${g}`).join(', ') || 'flat'} · compress · room ${c.room.decay} s at ${c.room.wet} dB`);
  console.log(`bands off by ${off.map((o) => round(o, 1)).join(' ')} dB (${BANDS.join(' ')} Hz)`);
}

async function framesCmd(p) {
  if (!args.at) die('--at <seconds,seconds,…> is required');
  const out = args.out ? resolve(args.out) : join(tmpdir(), 'ad-production-kit-edit', `frames-${Date.now()}.png`);
  mkdirSync(dirname(out), { recursive: true });
  await runPage(p, { mode: 'frames', at: args.at, scale: args.scale || 0.5 }, out);
  console.log('Saved: ' + out);
}

// ---------- captions ----------
// Words from an ADPK transcript ({words:[{word,start,end}]}) or a song timing file ({lines:[{words}]}).
function readWords(file) {
  const d = readJson(file);
  // A song's lyric lines end a caption line too.
  const ws = d.words || (d.lines || []).flatMap((l) => (l.words || []).map((w, i, a) => ({ ...w, brk: i === a.length - 1 })));
  if (!ws.length) die(`${file}: no word timings (transcribe with --words, or a song .timing.json)`);
  return ws.map((w) => ({ word: String(w.word).trim(), start: +w.start, end: +w.end, speaker: w.speaker, brk: w.brk })).filter((w) => w.word);
}

function captionsCmd(p) {
  if (!args.words) die('--words <transcript.json> is required');
  const doc = readDoc(p, true), max = +(args.max || 3), from = +(args.from || 0), to = args.to ? +args.to : Infinity;
  const ws = readWords(resolve(args.words)).filter((w) => w.start >= from && w.start < to);
  // brand and product names spelled as the brand writes them ("acme bowl" → "Acme Bowl")
  const bare = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  for (const name of vocabulary(join(brandDirFrom(p), 'inputs', 'media')).map((v) => v.replace(/\s*\(.*\)$/, '').split(/[\s_-]+/).filter(Boolean))) {
    for (let i = 0; i + name.length <= ws.length; i++) {
      if (name.every((n, k) => bare(ws[i + k].word) === bare(n))) name.forEach((n, k) => { ws[i + k].word = ws[i + k].word.replace(/[\p{L}\p{N}][\p{L}\p{N}'’]*/u, n); });
    }
  }
  // Phrases end at a line break, punctuation or a pause; a phrase over --max splits into even lines,
  // so none is left with a lone word ("…sleep through the" | "night").
  const groups = [];
  let g = [];
  ws.forEach((w, i) => {
    g.push(w);
    const next = ws[i + 1];
    if (!next || w.brk || /[,.!?;:]$/.test(w.word) || next.start - w.end > 0.5) {
      const k = Math.ceil(g.length / max);
      for (let j = 0; j < k; j++) groups.push(g.slice(Math.round((j * g.length) / k), Math.round(((j + 1) * g.length) / k)));
      g = [];
    }
  });
  const clean = (s) => s.replace(/[,.;:]+$/, '');
  const lines = groups.map((grp, i) => {
    const next = groups[i + 1];
    const last = grp[grp.length - 1].end;
    const end = next && next[0].start - last < 1.2 ? next[0].start : last + 0.4;
    return { text: grp.map((w) => clean(w.word)).join(' '), at: round(grp[0].start), end: round(end), words: grp.map((w) => [clean(w.word), round(w.start), round(w.end)]) };
  });
  const tr = (doc.tracks ||= []).find((t) => t.name === (args.track || 'Captions')) || (doc.tracks.unshift({ name: args.track || 'Captions', clips: [] }), doc.tracks[0]);
  let clip = tr.clips.find((c) => c.type === 'captions' || c.lines);
  if (!clip) tr.clips.push(clip = { type: 'captions', style: { font: 'Inter', weight: 700, size: 72, color: '#FFFFFF', stroke: '#000000', strokeWidth: 6 }, y: Math.round((doc.size?.[1] || 1920) * 0.65) });
  if (args.from || args.to) clip.lines = [...(clip.lines || []).filter((l) => l.at < from || l.at >= to), ...lines].sort((a, b) => a.at - b.at);
  else clip.lines = lines;
  saveDoc(p, doc);
  console.log(`${lines.length} caption lines (≤${max} words) -> ${tr.name}`);
}

// ---------- color match ----------
// Reinhard transfer in CIELAB: each clip's Lab mean and spread moved to the reference's (the shader applies it).
const lab = (r, g, b) => {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [R, G, B] = [r, g, b].map(lin);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : (903.3 * t + 16) / 116);
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047), y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B), z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
// Lab mean and spread over 8 frames of the part of the source a clip uses (near-black and near-white pixels skipped).
function stats(file, a, b) {
  const acc = [[0, 0], [0, 0], [0, 0]];
  let n = 0;
  for (let i = 0; i < 8; i++) {
    const t = a + ((b - a) * (i + 0.5)) / 8;
    const px = run('ffmpeg', ['-v', 'quiet', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', 'scale=64:-2', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { allowFail: true, binary: true }).stdout;
    for (let j = 0; px && j + 2 < px.length; j += 3) {
      const L = lab(px[j] / 255, px[j + 1] / 255, px[j + 2] / 255);
      if (L[0] < 5 || L[0] > 95) continue;
      for (let c = 0; c < 3; c++) { acc[c][0] += L[c]; acc[c][1] += L[c] * L[c]; }
      n++;
    }
  }
  return n ? acc.map(([s, s2]) => ({ m: s / n, sd: Math.sqrt(Math.max(1e-6, s2 / n - (s / n) ** 2)) })) : null;
}

function matchCmd(p) {
  const doc = readDoc(p, true), dir = dirname(p), tr = trackNamed(doc, args.track || 'Video');
  const vids = tr.clips.filter((c) => c.src && (c.type || 'video') === 'video');
  const st = vids.map((c) => {
    const a = c.in ?? 0, b = a + ((c.end ?? c.at + 2) - (c.at ?? 0)) * (c.rate ?? 1);
    return stats(resolve(dir, c.src), a, Math.max(a + 0.1, b));
  });
  const ok = st.filter(Boolean);
  if (!ok.length) die('could not read any clip');
  const med = (xs) => xs.sort((x, y) => x - y)[Math.floor(xs.length / 2)];
  const ref = args.ref ? st[vids.findIndex((c) => c.src === args.ref)] || die(`--ref ${args.ref} is not a clip on ${tr.name}`)
    : [0, 1, 2].map((ch) => ({ m: med(ok.map((x) => x[ch].m)), sd: med(ok.map((x) => x[ch].sd)) }));
  const k = +(args.strength ?? 0.75); // part of the way: a full transfer can flatten deliberate looks
  vids.forEach((c, i) => {
    if (!st[i]) return;
    const r = st[i].map((s, ch) => Math.min(1.6, Math.max(0.6, ref[ch].sd / s.sd)));
    const g = r.map((x) => 1 + k * (x - 1)), o = st[i].map((s, ch) => k * (ref[ch].m - s.m * r[ch]));
    c.grade = { ...c.grade, match: [...g, ...o].map((x) => +x.toFixed(3)) };
  });
  saveDoc(p, doc);
  console.log(`matched ${vids.length} clips on ${tr.name} to ${args.ref || 'their median look'}`);
}

// ---------- movement ----------
// Frame-difference energy of each shown frame (timeline clock); peaks = actions.
function movesCmd(p) {
  const doc = readDoc(p), dir = dirname(p), tr = trackNamed(doc, args.track || 'Video'), fps = doc.fps || 30;
  const from = +(args.from || 0), to = args.to ? +args.to : Infinity;
  const energy = [];
  for (const c of tr.clips.filter((x) => x.src && x.end > from && x.at < to)) {
    const a = Math.max(c.at, from), b = Math.min(c.end, to), rate = c.rate ?? 1;
    const s0 = (c.in ?? 0) + (a - c.at) * rate, len = (b - a) * rate;
    const raw = run('ffmpeg', ['-v', 'quiet', '-ss', s0.toFixed(3), '-t', len.toFixed(3), '-i', resolve(dir, c.src), '-vf', `fps=${fps / rate},scale=48:84,format=gray`, '-f', 'rawvideo', '-'], { allowFail: true, binary: true }).stdout;
    const n = 48 * 84;
    for (let f = 1; raw && (f + 1) * n <= raw.length; f++) {
      let d = 0;
      for (let i = 0; i < n; i++) d += Math.abs(raw[f * n + i] - raw[(f - 1) * n + i]);
      energy.push({ t: a + f / fps, e: d / n, cut: f === 1 || b - (a + f / fps) < 0.15 });
    }
  }
  const es = energy.filter((x) => !x.cut).map((x) => x.e).sort((x, y) => x - y);
  const floor = es[Math.floor(es.length * 0.6)] || 0;
  const peaks = [];
  energy.forEach((x, i) => {
    const win = energy.slice(Math.max(0, i - 6), i + 7);
    if (x.cut || x.e <= floor * 1.5 || x.e > floor * 10 || x.e < Math.max(...win.map((w) => w.e))) return; // > 10× is a cut inside the clip
    if (peaks.length && x.t - peaks[peaks.length - 1].t < 0.6) { if (x.e > peaks[peaks.length - 1].e) peaks[peaks.length - 1] = x; return; }
    peaks.push(x);
  });
  console.log(JSON.stringify(peaks.map((x) => ({ t: round(x.t), strength: round(x.e / (floor || 1)) }))));
}

// ---------- ducking ----------
function duckCmd(p) {
  if (!args.words || !args.track) die('--track <name> and --words <transcript.json> are required');
  const doc = readDoc(p, true), tr = trackNamed(doc, args.track), dip = +(args.db ?? -10), base = typeof tr.volume === 'number' ? tr.volume : 0;
  const ws = readWords(resolve(args.words)).filter((w) => !args.speaker || w.speaker === args.speaker);
  const spans = [];
  for (const w of ws) { const s = spans[spans.length - 1]; if (s && w.start - s[1] < 0.6) s[1] = Math.max(s[1], w.end); else spans.push([w.start, w.end]); }
  const keys = [[0, base]];
  for (const [a, b] of spans) keys.push([round(Math.max(0, a - 0.25)), base], [round(a), base + dip], [round(b), base + dip], [round(b + 0.4), base]);
  tr.volume = keys.filter((k, i) => !i || k[0] > keys[i - 1][0]);
  saveDoc(p, doc);
  console.log(`${tr.name}: ${dip} dB under ${spans.length} spoken stretch(es)${args.speaker ? ` of ${args.speaker}` : ''}`);
}

// ---------- review comments ----------
// One file per comment in <ad>/comments/ (written by Studio, or lib/share.mjs from a review link): { id, t, to? (a stretch
// from t to to), box?: [x, y, w, h] (fractions), clips?: [the names of the clips it is about], text, plan, status, reply?, history?: [{ text, reply }] (earlier rounds of
// a comment the user replied to) }; one on an image has file (final/<name>) instead of t and plan; a review link's has
// by (who wrote it) and share (its token).

// What shows at time t (or over t–to) in a document: per track, the clips live then (index, what it is, its span).
function onScreen(doc, t, to = t) {
  const live = (a, b) => (to > t ? a < to && b > t : t >= a && t < b);
  const out = {};
  for (const tr of doc.tracks || []) {
    const sorted = [...(tr.clips || [])].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    sorted.forEach((c, i) => {
      const end = endOf(c) ?? Infinity;
      if (!live(c.at ?? 0, end)) return;
      const items = c.lines ? c.lines.filter((l) => live(l.at, l.end)).map((l) => [`caption line "${l.text}"`, l.at, l.end])
        : [[c.text != null ? `text "${c.text}"` : c.src || c.draw || c.type, c.at ?? 0, end]];
      for (const [what, a, b] of items) (out[tr.name] ||= []).push(`#${i} ${what} (${round(a)}–${Number.isFinite(b) ? `${round(b)}s` : 'end'})`);
    });
  }
  return out;
}

// A .md comment's quote follows its text as the file changes: each run compares the file with the copy kept when this
// tool last saw it (comments/.text/), and a quote no longer in it moves to what its line became. Studio finds a thread's
// text by its quote.
const plain = (t) => t.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
const wordSet = (t) => new Set(t.toLowerCase().match(/[\p{L}\p{N}']+/gu) || []);
function lineHunks(a, b) { // the runs of a's lines replaced by runs of b's: [[a0, a1, b0, b1]]
  const L = Array.from({ length: a.length + 1 }, () => new Int32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0, h = null;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { if (h) { out.push(h); h = null; } i++; j++; continue; }
    h ||= [i, i, j, j];
    if (j < b.length && (i >= a.length || L[i][j + 1] >= L[i + 1][j])) h[3] = ++j; else h[1] = ++i;
  }
  if (h) out.push(h);
  return out;
}
function followQuotes(ad, comments, save) {
  const files = [...new Set(comments.filter((c) => c.file?.endsWith('.md') && c.quote && c.status !== 'approved').map((c) => c.file))];
  for (const file of files) {
    const path = join(ad, file), keep = join(ad, 'comments', '.text', file.replace(/[\\/]/g, '__'));
    if (!existsSync(path)) continue;
    const now = readFileSync(path, 'utf8');
    if (existsSync(keep)) {
      const was = readFileSync(keep, 'utf8').split('\n'), is = now.split('\n'), text = plain(now), hunks = lineHunks(was, is);
      for (const c of comments.filter((x) => x.file === file && x.quote && x.status !== 'approved')) {
        const seg = c.quote.split(/\s*\n\s*/).find((x) => x.length > 1) || '';
        if (!seg || text.includes(plain(seg))) continue;
        const i = was.findIndex((l) => plain(l).includes(plain(seg))), h = i >= 0 && hunks.find(([a0, a1]) => i >= a0 && i < a1);
        if (!h || h[2] === h[3]) continue; // not found, or deleted
        // A table cell: the same column of the row in its place; prose: the new line sharing most of its words.
        const cells = (l) => l.split('|').slice(1, -1), col = was[i].trim().startsWith('|') ? cells(was[i]).findIndex((x) => plain(x).includes(plain(seg))) : -1;
        const want = wordSet(c.quote), score = (t) => [...wordSet(t)].filter((w) => want.has(w)).length, lines = is.slice(h[2], h[3]);
        const to = col >= 0 ? plain(cells(lines[Math.min(i - h[0], lines.length - 1)])[col] || '')
          : plain(lines.reduce((x, y) => (score(y) > score(x) ? y : x), lines[Math.min(i - h[0], lines.length - 1)]));
        if (to) save({ ...c, quote: to });
      }
    }
    mkdirSync(dirname(keep), { recursive: true });
    writeFileSync(keep, now);
  }
}

// edit.json is written as Studio writes it (the user's own approval), without the session lock saveDoc takes.
async function approveCmd(take) {
  if (!take || !existsSync(take)) die(`no take at ${take || '(none given)'}`);
  const ad = resolve(take, '..', '..');
  let rel = relative(ad, take).split(sep).join('/');
  const clip = /^clips\/((?:clip|chunk)-\d+)[^/]*\.\w+$/.exec(rel)?.[1] || die(`${take} is not a take in ${basename(ad)}/clips/`);
  const json = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
  const stem = basename(rel).replace(/\.\w+$/, ''), planFile = join(ad, 'clips', 'plans', `${stem}.json`), plan = json(planFile, null);
  const close = (reply, done = true) => {
    const f = args.comment && join(ad, 'comments', `${args.comment}.json`), c = f && json(f, null);
    if (c) writeFileSync(f, JSON.stringify({ ...c, ...(done && { status: 'done' }), reply }, null, 1) + '\n');
  };
  if ((json(join(ad, 'clips', 'gen', `${stem}.gen.json`), null)?.params || plan?.params)?.resolution === '480p' && plan?.place) {
    const hd = `clips/${stem}-720.mp4`;
    if (json(join(ad, 'clips', 'gen', `${stem}-720.gen.json`), null)?.status === 'generating') { close(`${stem} is already being remade at 720p.`); return console.log(`${stem}-720 is already rendering`); }
    if (!existsSync(join(ad, hd))) {
      const f = join(ad, 'clips', 'plans', `${stem}-720.json`);
      writeFileSync(f, JSON.stringify({ ...plan, params: { ...plan.params, resolution: '720p' }, out: hd }, null, 1) + '\n');
      const code = await new Promise((done) => spawn(process.execPath, [join(dirname(process.argv[1]), 'generate-video.mjs'), '--plan', f, '--timeout', String(args.timeout || 1500)], { stdio: 'inherit' })
        .on('close', done).on('error', () => done(-1)));
      if (!existsSync(join(ad, hd))) { close(`The 720p remake failed (exit ${code}): its log is clips/plans/${stem}.approve.log when Studio ran it.`, false); die(`the 720p remake of ${stem} failed`); }
    }
    rel = hd;
  }
  writeFileSync(join(ad, 'clips.json'), JSON.stringify({ ...json(join(ad, 'clips.json'), {}), [clip]: rel }, null, 2) + '\n');
  const brief = ['storyboard.md', ...readdirSync(ad).filter((f) => f.endsWith('.md'))].find((f) => existsSync(join(ad, f)) && /^## CLIPS/m.test(readFileSync(join(ad, f), 'utf8')));
  const { head, rows } = brief ? sectionTable(parseDoc(readFileSync(join(ad, brief), 'utf8')).blocks, /^clips$/i) : { head: [], rows: [] };
  const col = (h) => head.findIndex((x) => x.toLowerCase() === h), row = rows.find((r) => Number(r[col('clip')]) === Number(clip.split('-')[1]));
  const at = Number(row?.[col('starts')]), len = Number(row?.[col('length')]), editFile = join(ad, 'edit.json'), doc = existsSync(editFile) && json(editFile, null);
  const video = doc?.tracks?.find((t) => t.name === 'Video');
  if (!video || !Number.isFinite(at) || !(len > 0)) {
    close(`Approved ${stem === basename(rel, '.mp4') ? stem : `${stem}, remade as ${basename(rel)}`}; not placed: ${!video ? 'edit.json has no Video track' : `the CLIPS table has no Starts and Length for ${clip}`}.`);
    return console.log(`approved ${rel} (not placed)`);
  }
  const mine = new RegExp(`^clips/${clip}(?:[-.])`);
  video.clips = [...(video.clips || []).filter((c) => !mine.test(c.src)), { src: rel, at, end: r3(at + len), in: 0.3, fit: 'cover', ...plan?.place }].sort((a, b) => a.at - b.at);
  writeFileSync(editFile, JSON.stringify(doc, null, 1) + '\n');
  close(`Placed ${basename(rel)} at ${at}–${r3(at + len)} s.`);
  console.log(`approved ${rel}, placed at ${at}–${r3(at + len)} s`);
}

async function commentsCmd(dir) {
  const ad = resolve(dir || '.'), cdir = join(ad, 'comments');
  const read = () => (existsSync(cdir) ? readdirSync(cdir).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(readFileSync(join(cdir, f), 'utf8')); } catch { return null; } }).filter(Boolean) : []);
  // A comment from a review link (share-ads) also updates its copy there, so the page shows its status and reply.
  const synced = [];
  const save = (c) => { writeFileSync(join(cdir, `${c.id}.json`), JSON.stringify(c, null, 1) + '\n'); if (c.share) synced.push(pushShared(ad, c).catch((e) => console.error(`WARN: the review link didn't get ${c.id}: ${e.message}`))); };
  if (args.done) {
    followQuotes(ad, read(), save);
    const c = read().find((x) => x.id === args.done) || die(`no comment ${args.done}`);
    const span = args.span && String(args.span).split('-').map(Number);
    if (span && (span.length !== 2 || !span.every(Number.isFinite))) die('--span is <from>-<to> in seconds');
    save({ ...c, status: c.edit && !args.reply ? 'approved' : 'done', ...(args.reply && { reply: String(args.reply) }), ...(span && { span }), ...(args.quote && { quote: String(args.quote) }) });
    await Promise.all(synced);
    return console.log(`done: ${c.id}`);
  }
  // Comments go only to the session editing the ad.
  const me = sessionId(), holder = markEditing(ad, me, !!args.take);
  // Still ours, or free again (a push releases it): take it back; another session's: stop.
  const taken = (by) => die(`session ${by} is editing this ad and gets its comments: tell the user; take them over (--take) only on their yes`);
  const mine = () => markEditing(ad, me) === me || taken(readEditing(ad)?.session);
  if (holder !== me) taken(holder);
  // Comments on the ad's review links come in every 20 s; each lands in comments/ like Studio's.
  const planOf = (src) => readdirSync(ad).filter((f) => /^edit(-v\d+)?\.json$/i.test(f)).find((f) => defaultOut(join(ad, f), readJson(join(ad, f))) === join(ad, src)) || 'edit.json';
  const pull = () => pullShared(ad, planOf).catch((e) => console.error(`WARN: review link comments: ${e.message}`));
  await pull();
  let open = read().filter((c) => c.status === 'open');
  if (!open.length && args.wait) {
    mkdirSync(cdir, { recursive: true });
    const poll = setInterval(pull, 20000);
    open = await new Promise((res) => {
      const w = watch(cdir, () => { const o = read().filter((c) => c.status === 'open'); if (o.length && mine()) { w.close(); clearInterval(poll); setTimeout(() => res(read().filter((c) => c.status === 'open')), 300); } });
    });
  }
  open.sort((a, b) => a.t - b.t);
  for (const c of open) save({ ...c, status: 'seen' });
  followQuotes(ad, read(), save); // the text as the agent starts on these
  await Promise.all(synced);
  // Each comment with what was on screen, and one sheet of their frames with the marked spots outlined.
  // A comment on a .md (file, quote) or an image (file, box) needs no frame.
  const onVideo = open.filter((c) => !c.file);
  const plans = [...new Set(onVideo.map((c) => c.plan || 'edit.json'))].filter((f) => existsSync(join(ad, f)));
  for (const plan of plans) {
    const doc = readDoc(join(ad, plan)), mine = onVideo.filter((c) => (c.plan || 'edit.json') === plan);
    for (const c of mine) c.showing = onScreen(doc, c.t, c.to);
    const sheet = join(tmpdir(), 'ad-production-kit-edit', `comments-${basename(ad).split('_')[0]}-${plan.replace('.json', '')}.png`);
    mkdirSync(dirname(sheet), { recursive: true });
    const shots = mine.flatMap((c) => (c.to > c.t ? [[c.t, c.box], [c.to, null]] : [[c.t, c.box]])); // a stretch: its first and last frame
    await runPage(join(ad, plan), { mode: 'frames', at: shots.map(([x]) => x).join(','), boxes: JSON.stringify(shots.map(([, b]) => b || null)), scale: 0.4 }, sheet);
    for (const c of mine) c.sheet = sheet;
  }
  console.log(JSON.stringify(open, null, 1));
}

// ---------- track ----------
// The object in --box (frame px at --at) found in every frame of the clip, by normalized template matching
// in a window around where it was the frame before; half resolution, sub-pixel peak, 3-frame smoothing (unsmoothed: none,
// for stabilize, where smoothing would damp the very shake it measures).
function findPath(dir, c, doc, at, [bx, by, bw, bh], radius, unsmoothed = false) {
  const [W, H] = (doc.size || [1080, 1920]).map((v) => Math.round(v / 2)), fps = doc.fps || 30, rate = c.rate ?? 1, c0 = c.at ?? 0;
  const raw = run('ffmpeg', ['-v', 'quiet', '-ss', String(c.in ?? 0), '-t', ((endOf(c) - c0) * rate).toFixed(3), '-i', resolve(dir, c.src), '-vf',
    `fps=${fps / rate},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], { binary: true }).stdout;
  const n = Math.floor(raw.length / (W * H)), px = (f, x, y) => raw[f * W * H + y * W + x];
  const k0 = Math.min(n - 1, Math.max(0, Math.round((at - c0) * fps)));
  const tw = Math.round(bw / 2), th = Math.round(bh / 2), R = Math.round(radius / 2);
  const tx0 = Math.round(bx / 2), ty0 = Math.round(by / 2);
  const T = new Float32Array(tw * th);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) T[y * tw + x] = px(k0, tx0 + x, ty0 + y);
  const tm = T.reduce((a, b) => a + b, 0) / T.length;
  let tv = 0; for (let i = 0; i < T.length; i++) { T[i] -= tm; tv += T[i] * T[i]; }
  const score = (f, x0, y0) => {
    let s = 0, s2 = 0, st = 0;
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) { const v = px(f, x0 + x, y0 + y); s += v; s2 += v * v; st += v * T[y * tw + x]; }
    const v = s2 - (s * s) / T.length;
    return v > 1e-6 ? st / Math.sqrt(v * tv) : 0;
  };
  const pos = [], lost = [];
  pos[k0] = [tx0, ty0];
  for (const dirn of [1, -1]) {
    for (let f = k0 + dirn; f >= 0 && f < n; f += dirn) {
      const [px0, py0] = pos[f - dirn], sc = {};
      let best = -2, bxy = [px0, py0];
      for (let y = Math.max(0, Math.round(py0) - R); y <= Math.min(H - th, Math.round(py0) + R); y++)
        for (let x = Math.max(0, Math.round(px0) - R); x <= Math.min(W - tw, Math.round(px0) + R); x++) {
          const s = (sc[`${x},${y}`] = score(f, x, y));
          if (s > best) { best = s; bxy = [x, y]; }
        }
      if (best < 0.4) { pos[f] = [px0, py0]; lost.push(f); continue; }
      const sub = (a, b, m) => { const d = a - 2 * m + b; return a == null || b == null || d >= 0 ? 0 : (a - b) / (2 * d); };
      const [x, y] = bxy, m = sc[`${x},${y}`];
      pos[f] = [x + sub(sc[`${x - 1},${y}`], sc[`${x + 1},${y}`], m), y + sub(sc[`${x},${y - 1}`], sc[`${x},${y + 1}`], m)];
    }
  }
  const smooth = unsmoothed ? pos : pos.map((_, f) => {
    const w = [pos[f - 1], pos[f], pos[f + 1]].filter(Boolean);
    return [0, 1].map((i) => w.reduce((a, q) => a + q[i], 0) / w.length);
  });
  if (lost.length) console.error(`WARN: lost the object in ${lost.length} of ${n} frames (held in place) — check it on a frames sheet`);
  // Object center in frame px, per timeline frame.
  return smooth.map(([x, y], f) => ({ t: round(c0 + f / fps), x: x * 2 + bw / 2, y: y * 2 + bh / 2 }));
}

function trackCmd(p) {
  if (!args.clip || args.at == null || !args.box) die('--clip <name> --at s --box x,y,w,h are required');
  const doc = readDoc(p, true), dir = dirname(p), [W, H] = doc.size || [1080, 1920], C = [W / 2, H / 2];
  const all = (doc.tracks || []).flatMap((tr) => tr.clips || []), named = (nm) => all.find((x) => x.name === nm) || die(`no clip named "${nm}"`);
  const c = named(args.clip);
  if (!c.src || endOf(c) == null) die(`"${c.name}" needs a src and an end (or dur)`);
  const at = +args.at, path = findPath(dir, c, doc, at, args.box.split(',').map(Number), +(args.radius || 80));
  // Where the object lands on screen: zoomed (scale S over --ramp from --from, sliding to --to) or under the clip's own transform.
  let screen;
  if (args.zoom) {
    const S = +args.zoom, from = args.from != null ? +args.from : (c.at ?? 0), ramp = +(args.ramp || 0.25);
    const [TX, TY] = args.to ? args.to.split(',').map(Number) : C;
    const sAt = (t) => 1 + (S - 1) * (1 - (1 - Math.min(1, Math.max(0, (t - from) / ramp))) ** 3);
    screen = path.map(({ t, x, y }) => { const s = sAt(t), q = (s - 1) / (S - 1 || 1); return { t, s, x: x + (TX - x) * q, y: y + (TY - y) * q, ox: x, oy: y }; });
    // engine: screen = origin + s·(box − origin + object − center), origin = center → box = 2·center − object + (screen − center)/s
    Object.assign(c, { origin: C, ...Object.fromEntries(['x', 'y', 'scale'].map((k) => [k, screen.map((q) => [q.t,
      k === 'scale' ? round(q.s) : round(k === 'x' ? 2 * C[0] - q.ox + (q.x - C[0]) / q.s : 2 * C[1] - q.oy + (q.y - C[1]) / q.s, 1), 'linear'])])) });
  } else {
    screen = path.map(({ t, x, y }) => {
      const s = val(c.scale, t, 1), bx = val(c.x, t, C[0]), by = val(c.y, t, C[1]), [ox, oy] = c.origin || [bx, by];
      return { t, s, x: ox + s * (bx - ox + x - C[0]), y: oy + s * (by - oy + y - C[1]) };
    });
  }
  // Followers keep their offset from the object at --at, scaling with the zoom.
  const ref = screen.reduce((a, q) => (Math.abs(q.t - at) < Math.abs(a.t - at) ? q : a));
  for (const nm of args.follow ? args.follow.split(',') : []) {
    const f = named(nm), dx = val(f.x, at, C[0]) - ref.x, dy = val(f.y, at, C[1]) - ref.y, s0 = typeof f.scale === 'number' ? f.scale : 1;
    f.x = screen.map((q) => [q.t, round(q.x + (dx * q.s) / ref.s, 1), 'linear']);
    f.y = screen.map((q) => [q.t, round(q.y + (dy * q.s) / ref.s, 1), 'linear']);
    if (args.zoom) f.scale = screen.map((q) => [q.t, round((s0 * q.s) / ref.s), 'linear']);
  }
  saveDoc(p, doc);
  console.log(`tracked ${path.length} frames of "${c.name}"${args.zoom ? `, zoomed to ${args.zoom}×` : ''}${args.follow ? `; following: ${args.follow}` : ''}`);
}

// ---------- stabilize ----------
// Hand-held shake out of a clip: patches of still background (--box, frame px at --at) are found in every frame
// (findPath), their shift and roll fitted (least squares), and the clip's box and rotate move against them, so the
// background holds still under any scale. Shake around a --smooth s moving average comes out (a slow pan stays);
// --lock holds the --at frame. Screen = origin + R(rotate)·scale·(box − origin + source − center), so with the
// background at R(φ)·u + τ the box goes to origin + R(φ)(box₀ − origin) − τ and rotate to −φ.
function stabilizeCmd(p) {
  if (!args.clip || !args.box) die('--clip <name> --box x,y,w,h[;x,y,w,h…] (still background, not the person or what they hold) are required');
  const doc = readDoc(p, true), dir = dirname(p), [W, H] = doc.size || [1080, 1920], C = [W / 2, H / 2];
  const c = (doc.tracks || []).flatMap((tr) => tr.clips || []).find((x) => x.name === args.clip) || die(`no clip named "${args.clip}"`);
  if (!c.src || endOf(c) == null) die(`"${c.name}" needs a src and an end (or dur)`);
  if (c.rotate) die(`"${c.name}" already has a rotate; clear it first`);
  const at = args.at != null ? +args.at : (c.at ?? 0), boxes = args.box.split(';');
  const paths = boxes.map((b) => findPath(dir, c, doc, at, b.split(',').map(Number), +(args.radius || 40), true));
  const k0 = paths[0].reduce((best, q, i) => (Math.abs(q.t - at) < Math.abs(paths[0][best].t - at) ? i : best), 0);
  // Per frame: the roll φ and shift τ taking the patches from their --at places to where they are now.
  const mean = (pts) => [0, 1].map((i) => pts.reduce((a, q) => a + q[i], 0) / pts.length);
  const fit = paths[0].map((q, f) => {
    const A = paths.map((pa) => [pa[k0].x - C[0], pa[k0].y - C[1]]), B = paths.map((pa) => [pa[f].x - C[0], pa[f].y - C[1]]);
    const [ax, ay] = mean(A), [bx, by] = mean(B);
    let cr = 0, dt = 0;
    A.forEach(([x, y], i) => { const u = x - ax, v = y - ay, s2 = B[i][0] - bx, t2 = B[i][1] - by; cr += u * t2 - v * s2; dt += u * s2 + v * t2; });
    const phi = boxes.length > 1 ? Math.atan2(cr, dt) : 0, co = Math.cos(phi), si = Math.sin(phi);
    return { t: q.t, phi, tx: bx - (co * ax - si * ay), ty: by - (si * ax + co * ay) };
  });
  const half = Math.round(((+(args.smooth || 1)) * (doc.fps || 30)) / 2);
  const avg = (f, k) => (args.lock ? 0 : fit.slice(Math.max(0, f - half), f + half + 1).reduce((a, q) => a + q[k], 0) / (Math.min(fit.length, f + half + 1) - Math.max(0, f - half)));
  const bare = (v, d) => (Array.isArray(v) ? v : null) || [[c.at ?? 0, v ?? d]];
  const x0 = bare(c.x, C[0]), y0 = bare(c.y, C[1]);
  c.origin ||= [val(x0, at, C[0]), val(y0, at, C[1])]; // the box's own center, pinned, so it can move
  const [ox, oy] = c.origin;
  const keys = fit.map((q, f) => {
    const phi = q.phi - avg(f, 'phi'), tx = q.tx - avg(f, 'tx'), ty = q.ty - avg(f, 'ty'), co = Math.cos(phi), si = Math.sin(phi);
    const dx = val(x0, q.t, C[0]) - ox, dy = val(y0, q.t, C[1]) - oy;
    return { t: q.t, x: ox + co * dx - si * dy - tx, y: oy + si * dx + co * dy - ty, r: (-phi * 180) / Math.PI };
  });
  c.x = keys.map((k) => [k.t, round(k.x, 1), 'linear']);
  c.y = keys.map((k) => [k.t, round(k.y, 1), 'linear']);
  c.rotate = keys.map((k) => [k.t, Math.round(k.r * 1000) / 1000, 'linear']);
  // The picture must still cover the frame: each frame corner, mapped back into the source, lands inside it.
  const bareAt = keys.filter((k) => {
    const s = val(c.scale, k.t, 1), r = (-k.r * Math.PI) / 180, co = Math.cos(r), si = Math.sin(r);
    return [[0, 0], [W, 0], [0, H], [W, H]].some(([X, Y]) => {
      const ux = (co * (X - ox) - si * (Y - oy)) / s - (k.x - ox), uy = (si * (X - ox) + co * (Y - oy)) / s - (k.y - oy);
      return Math.abs(ux) > C[0] + 0.5 || Math.abs(uy) > C[1] + 0.5;
    });
  });
  saveDoc(p, doc);
  const most = Math.max(...fit.map((q) => Math.hypot(q.tx, q.ty))), roll = Math.max(...fit.map((q) => Math.abs(q.phi))) * 180 / Math.PI;
  console.log(`stabilized "${c.name}" over ${fit.length} frames (camera moved up to ${Math.round(most)} px, rolled up to ${roll.toFixed(1)}°)`);
  if (bareAt.length) console.error(`WARN: an edge shows in ${bareAt.length} frames (${bareAt[0].t}s…): zoom the clip in a little (scale) so the picture covers the frame`);
}

const p = target && resolve(target);
const cmds = { check, approve: approveCmd, previews: previewsCmd, place: placeCmd, track: trackCmd, stabilize: stabilizeCmd, cut: cutCmd, move: moveCmd, unstack: unstackCmd, recut: recutCmd, tighten: tightenCmd, reframe: reframeCmd, export: exportCmd, audio: audioCmd, frames: framesCmd, captions: captionsCmd, match: matchCmd, moves: movesCmd, duck: duckCmd, 'voice-match': voiceMatchCmd, comments: commentsCmd };
if (!cmds[cmd]) usage(HELP);
// Library originals left in the cloud (a light pull) download before anything reads them.
if (!['comments', 'approve', 'previews'].includes(cmd) && existsSync(p || '')) await fetchMissing((readDoc(p).tracks || []).flatMap((tr) => (tr.clips || []).map((c) => c.src && resolve(dirname(p), c.src))));
Promise.resolve(cmds[cmd](cmd === 'comments' ? target : p)).catch((e) => die(e?.stack || String(e)));
