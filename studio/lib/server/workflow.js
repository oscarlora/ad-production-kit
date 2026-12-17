// Workflow data: each ad's progress through its format's steps, inferred from its outputs/ folder and record.
// Returned paths are brand-relative (POSIX), for the /file route.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { mediaType } from '../client/api.js';
import { adRest } from '../client/format.js';
import { blockKind, inSections, isSeparator, parseDoc, sectionTable, tableCells } from '../markdown.js';
import { adFolders } from './ads.js';
import { cloudFiles, readJson } from './brands.js';
import { adDir, docComments, editInfo, SHEET_TAKE } from './edit.js';
import { repoRoot } from './root.js';

const typeOf = (rel) => mediaType(rel) || /\.(md|txt|pdf)$/i.exec(rel)?.[1].toLowerCase() || 'other';

// Records may hold objects or arrays where strings are expected; flatten them for React.
function displayText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(displayText).join(' · ');
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}: ${displayText(x)}`).join(' · ');
  return String(v);
}

// `<id>_<initials>_<Concept>_<Format>_…` (naming: write-prompt).
function parseFolder(folder) {
  const [concept = '', format = ''] = (adRest(folder) || '').split('_');
  return { folder, id: parseInt(folder, 10), concept, format };
}

// Every file under the ad folder (dot-entries skipped), here or freed to the bucket (cloudFiles; v 0), as { rel, p, v, type }.
function inventory(brandDirAbs, folder) {
  const base = join(brandDirAbs, 'outputs', folder);
  const out = [];
  const walk = (dir, rel, depth) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (depth < 3) walk(join(dir, e.name), r, depth + 1); continue; }
      let v = 0;
      try { v = Math.round(statSync(join(dir, e.name)).mtimeMs); } catch { continue; }
      out.push({ rel: r, p: `outputs/${folder}/${r}`, v, type: typeOf(r) });
    }
  };
  walk(base, '', 0);
  const have = new Set(out.map((f) => f.rel)), top = `outputs/${folder}`;
  for (const [d, names] of cloudFiles(brandDirAbs)) {
    if (d !== top && !d.startsWith(`${top}/`)) continue;
    const sub = d.slice(top.length + 1);
    if (sub.split('/').length > 3 || sub.split('/').some((x) => x.startsWith('.'))) continue;
    for (const n of names) {
      const r = sub ? `${sub}/${n}` : n;
      if (!n.startsWith('.') && !have.has(r)) out.push({ rel: r, p: `${top}/${r}`, v: 0, type: typeOf(r) });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
}

const readRecord = (brandDirAbs, id) => readJson(join(brandDirAbs, 'outputs', 'json', `${id}.json`), null);

const readText = (brandDirAbs, p) => { try { return readFileSync(join(brandDirAbs, p), 'utf8'); } catch { return ''; } };

// Strip a file entry to what the client renders; a same-stem .txt beside an image is its prompt, and with brandDirAbs an
// image or video also gets its sidecar (readGen; the viewer's side panel).
// A plan is made when a take beside its out was made from it (same prompt and refs), so one edited for a re-take shows again.
const sigOf = (g) => JSON.stringify([String(g?.prompt || '').trim(), (g?.refs || []).map((r) => r.path).sort()]);
const sigs = new Map(); // a sidecar's p@v → its sigOf
function made(brandDirAbs, all, out, g) {
  const dir = sideRel(out).replace(/[^/]+$/, ''), want = sigOf(g);
  return all.some((s) => {
    if (!s.rel.startsWith(dir) || !s.rel.endsWith('.gen.json')) return false;
    const k = `${s.p}@${s.v}`;
    if (!sigs.has(k)) sigs.set(k, sigOf(readJson(join(brandDirAbs, s.p), null)));
    return sigs.get(k) === want;
  });
}

function present(files, all, brandDirAbs) {
  const byRel = new Map(all.map((f) => [f.rel, f]));
  const prompts = new Set();
  const list = files.map((f) => {
    if (PLAN.test(f.rel)) {
      const g = readJson(join(brandDirAbs, f.p), null);
      const out = String(g?.out || ''), run = out && runOf(brandDirAbs, f.p.slice(0, -f.rel.length) + out);
      return byRel.has(out) && (!byRel.has(sideRel(out)) || made(brandDirAbs, all, out, g)) ? null : { name: f.rel, p: f.p, v: f.v, type: 'plan', gen: genOf(brandDirAbs, g), ...(run && { run }) };
    }
    const txt = f.type === 'image' && byRel.get(f.rel.replace(/\.[^.]+$/, '.txt'));
    if (txt) prompts.add(txt.rel);
    const gen = brandDirAbs && (f.type === 'image' || f.type === 'video') && readGen(brandDirAbs, byRel, f);
    return { name: f.rel, p: f.p, v: f.v, type: f.type, ...(txt ? { prompt: { p: txt.p, v: txt.v } } : {}), ...(gen ? { gen } : {}) };
  });
  return list.filter((f) => f && !prompts.has(f.name));
}

// ---- storyboard.md ----
// A header, an optional **Blocking** section, then one table (columns in COLS) with bold scene-divider rows ("| **Scene 1** |||||").
const COLS = { '#': 'n', setting: 'setting', 'on screen': 'onScreen', 'what we see': 'see', 'line(s)': 'lines', lines: 'lines', line: 'lines', s: 'secs', sec: 'secs', seconds: 'secs', start: 'from', end: 'to', 'what moves': 'moves', 'what we hear': 'hear', transition: 'transition', camera: 'camera' };

// "ALEX: Stop. / SAM: I swear." → [{ who, text }]; "—" → [].
function splitLines(cell) {
  if (!cell || /^[—–-]$/.test(cell)) return [];
  return cell.split(/\s+\/\s+/).map((part) => {
    const m = /^([A-Z][A-Z0-9 .'’-]*(?:\s*\([^)]*\))?):\s*(.*)$/.exec(part);
    return m ? { who: m[1], text: m[2] } : { who: '', text: part };
  });
}

const blank = (v) => (!v || v === '—' || v === '-' ? '' : v); // "—" marks a deliberately empty cell
function parseStoryboard(md) {
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s*\|/.test(l));
  const pre = (start < 0 ? lines : lines.slice(0, start)).filter((l, i) => !(i === 0 && /^#\s/.test(l))); // the title repeats the page head
  let end = start;
  while (end >= 0 && end < lines.length && /^\s*\|/.test(lines[end])) end++;
  const b = pre.findIndex((l) => /^\*\*Blocking\*\*/.test(l));
  const header = (b < 0 ? pre : pre.slice(0, b)).join('\n').trim();
  const blocking = [...(b < 0 ? [] : pre.slice(b)), ...(start < 0 ? [] : lines.slice(end))].join('\n').trim();

  const rows = [];
  if (start >= 0) {
    const keys = tableCells(lines[start]).map((h) => COLS[h.toLowerCase()] || null);
    let scene = '';
    for (const l of lines.slice(start + 1, end)) {
      const c = tableCells(l);
      if (isSeparator(c)) continue;
      if (/^\*\*/.test(c[0]) && c.slice(1).every((x) => !x)) { scene = c[0].replace(/\*\*/g, '').trim(); continue; }
      const r = {};
      keys.forEach((k, i) => { if (k) r[k] = c[i] || ''; });
      const n = /^\d+$/.test(r.n || '') ? Number(r.n) : null;
      rows.push({ n, scene, setting: r.setting || '', onScreen: r.onScreen || '', see: r.see || '', lines: splitLines(r.lines), secs: r.secs || '', from: r.from || '', to: r.to || '', moves: blank(r.moves), hear: blank(r.hear), transition: blank(r.transition), camera: blank(r.camera) });
    }
  }
  return { header, blocking, rows };
}

// A generated file's sidecar (model, provider, params, prompt, refs), or null: gen/<stem>.gen.json in its folder, else
// an older one beside it (sidecarOf in tools/lib/providers.mjs).
const sideRel = (rel) => { const stem = rel.replace(/\.[^./]+$/, ''), cut = stem.lastIndexOf('/') + 1; return `${stem.slice(0, cut)}gen/${stem.slice(cut)}.gen.json`; };
function readGen(brandDirAbs, byRel, f) {
  const side = byRel.get(sideRel(f.rel)) || byRel.get(f.rel.replace(/\.[^./]+$/, '.gen.json'));
  return side ? genOf(brandDirAbs, readJson(join(brandDirAbs, side.p), null)) : null;
}

// A file's render under way, or failed, from the marker its tool keeps at its sidecar while it runs (markGenerating
// in tools/lib/providers.mjs); a marker whose process is gone was stopped.
const alive = (pid) => { try { return process.kill(pid, 0); } catch (e) { return e.code === 'EPERM'; } };
function runOf(brandDirAbs, p) { // p: the out file, brand-relative
  const m = readJson(join(brandDirAbs, sideRel(p)), null);
  if (m?.status === 'generating') return alive(m.pid) ? { state: 'generating', at: m.at }
    : { state: 'failed', error: `The render stopped before it finished.${m.task ? ` Its take may still land: generate-video --task ${m.task} fetches it.` : ''}` };
  return m?.status === 'failed' ? { state: 'failed', error: m.error || 'The render failed.' } : null;
}

// A sidecar, or a generation plan in the same shape, as the client shows it.
function genOf(brandDirAbs, g) {
  if (!g) return null;
  const refs = (Array.isArray(g.refs) ? g.refs : []).map(({ role = 'ref', path = '' }) => {
    const p = String(path), name = p.split('?')[0].split('/').pop();
    if (/^https?:\/\//i.test(p)) return { role, name, url: p, type: typeOf(name) };
    try { return { role, name, p, v: Math.round(statSync(join(brandDirAbs, p)).mtimeMs), type: typeOf(p) }; }
    catch { const run = runOf(brandDirAbs, p); return run ? { role, name, rel: p, type: typeOf(p), run } : { role, name }; } // one being made: its run
  });
  return { model: g.model, provider: g.provider, ...(typeof g.cost === 'number' && { cost: g.cost }), at: g.at, params: g.params || {}, refs, prompt: g.prompt || '' };
}

// A voiceover ad's Voice step, one card per script sent to generate-voice (voice/<name>.txt): its speakers as
// voice/voices.txt describes them, its lines, and its takes (voice/<name>[-<letter>].<audio>) with their sidecars.
const VOICE_TAKE = /^voice\/([^/]+?)(?:-([a-z]))?\.(mp3|wav|m4a|aac|ogg)$/i;
function voiceCards(brandDirAbs, folder, files) {
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const voices = {};
  let cur = null;
  for (const l of readText(brandDirAbs, `outputs/${folder}/voice/voices.txt`).split(/\r?\n/)) {
    const head = /^\s*\[(.+)\]\s*$/.exec(l), kv = /^\s*(description|voice_name):\s*(.*)$/i.exec(l);
    if (head) voices[cur = head[1].trim()] = { name: cur, description: '', voice: '' };
    else if (kv && cur) voices[cur][/voice/i.test(kv[1]) ? 'voice' : 'description'] = kv[2].trim();
  }
  const { take, picks = {} } = readJson(join(brandDirAbs, 'outputs', folder, 'voice.json'), {}) || {};
  return files.filter((f) => /^voice\/[^/]+\.txt$/.test(f.rel) && f.rel !== 'voice/voices.txt').map((f) => {
    const name = f.rel.slice(6, -4);
    const lines = readText(brandDirAbs, f.p).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => {
      const m = /^([^:]{1,40}):\s*(.*)$/.exec(l);
      return m ? { who: m[1].trim(), text: m[2] } : { who: '', text: l.trim() };
    });
    const speakers = [...new Set(lines.map((l) => l.who).filter(Boolean))].map((w) => voices[w] || { name: w });
    const takes = files.filter((t) => t.type === 'audio' && VOICE_TAKE.exec(t.rel)?.[1] === name)
      .map((t) => ({ name: t.rel, p: t.p, v: t.v, picked: t.rel === (picks[name] || take), gen: readGen(brandDirAbs, byRel, t) }));
    return { name, speakers, lines, takes };
  });
}

// Shots matched to frames/frame-NN.* (else the 4:5 draft frame-NN-4x5.*) and clips/{clip,chunk}-NN[-<take>].* (b, c… or preview).
// A clip whose sidecar sent frame refs covers each of those shots; otherwise it belongs to shot NN.
const FRAME = /^frames\/frame-0*(\d+)\.(png|jpe?g|webp)$/i;
const FRAME_4X5 = /^frames\/frame-0*(\d+)-4x5\.(png|jpe?g|webp)$/i;
function shotsWithMedia(brandDirAbs, folder, sb, files) {
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const own = `outputs/${folder}/`;
  const frames = new Map(), drafts = new Map(), clips = new Map();
  const picks = readJson(join(brandDirAbs, 'outputs', folder, 'clips.json'), {}) || {}; // the take picked per clip (pickClip)
  for (const f of files) {
    let m;
    if ((m = FRAME.exec(f.rel)) || (m = FRAME_4X5.exec(f.rel))) {
      (FRAME.test(f.rel) ? frames : drafts).set(+m[1], { p: f.p, v: f.v, gen: readGen(brandDirAbs, byRel, f) });
    } else if ((m = /^clips\/((?:clip|chunk)-0*(\d+))(?:-(.+))?\.(mp4|mov|m4v|webm)$/i.exec(f.rel))) {
      const gen = readGen(brandDirAbs, byRel, f);
      const sent = (gen?.refs || []).map((r) => r.p?.startsWith(own) && FRAME.exec(r.p.slice(own.length))).filter(Boolean);
      const shots = sent.length ? [...new Set(sent.map((x) => +x[1]))] : [+m[2]];
      const take = { model: m[3] || 'orig', name: f.rel, p: f.p, v: f.v, gen, shots, ...(picks[m[1]] === f.rel && { picked: true }) };
      for (const n of shots) clips.set(n, [...(clips.get(n) || []), take]);
    }
  }
  return sb.rows.map((r) => {
    if (r.n == null) return r;
    // A 9:16 frame extended from its 4:5 draft shows the draft's generation: the art's prompt and refs.
    const final = frames.get(r.n), draft = drafts.get(r.n);
    const frame = final ? { ...final, gen: draft?.gen || final.gen } : draft || {};
    return {
      ...r,
      frame: frame.p ? frame : null,
      clips: (clips.get(r.n) || []).sort((a, b) => b.v - a.v), // newest first
    };
  });
}

// ---- footage.json (review-ugc-footage) ----
// { clips: { "<scene>": { file, id? (its media library record), checks?: { line|action|framing|audio: { ok, note?, reshoot? } },
// ticks?: { <check>: bool }, decision? } } }, paths relative to the ad folder. checks are the AI's verdicts (the file
// name's is worked out here); ticks are the user's (set in Studio, or by the agent on their comment), and a check
// without one follows the AI's verdict. A scene with every check ticked is approved, unless the user called a reshoot (decision: 'reshoot').
// Rows follow the brief's scene tables (LINES TO CAMERA or VOICE OVER, B-ROLL, any "… SCENES"); a scene the brief lacks comes last, marked extra.
const SCENE_TABLES = /^(lines to camera|voice ?over|hooks|script|b-?roll)|scenes$/i;
const baseName = (rel) => rel.split('/').pop();
const sceneKey = (s) => String(s).replace(/\*\*/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
const nameKey = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const aiCheck = (c) => (c && typeof c === 'object' ? { ok: !!c.ok, note: String(c.note || ''), reshoot: !!c.reshoot } : null);
function footageView(brandDirAbs, brief, files) {
  const f = files.find((x) => x.rel === 'footage.json');
  if (!f) return null;
  const doc = readJson(join(brandDirAbs, f.p), {});
  const clips = new Map(Object.entries(doc.clips || {}).map(([k, v]) => [sceneKey(k), v || {}]));
  const blocks = brief ? parseDoc(readText(brandDirAbs, brief.p)).blocks : [];
  const scenes = [];
  inSections(blocks, SCENE_TABLES).forEach((on, i) => {
    if (!on || blockKind(blocks[i].src) !== 'table') return;
    const [head, ...rows] = blocks[i].src.split('\n').map(tableCells);
    const col = (re) => head.findIndex((h) => re.test(h));
    const s = col(/^scene$/i), l = col(/^(lines?|what we hear)$/i), a = col(/^(action|direction|what we see)$/i);
    if (s < 0) return;
    // A scene is optional when its row says so anywhere ("(Optional)", "Only if you have them" in its notes).
    for (const r of rows) if (!isSeparator(r) && r[s]) scenes.push({ scene: r[s].replace(/\*\*/g, '').trim(), line: r[l] === '-' ? '' : r[l] || '', action: r[a] || '', optional: /\boptional\b|\bonly if\b/i.test(r.join(' ')) });
  });
  const known = new Set(scenes.map((x) => sceneKey(x.scene)));
  for (const k of Object.keys(doc.clips || {})) if (!known.has(sceneKey(k))) scenes.push({ scene: k, line: '', action: '', extra: true });
  const byRel = new Map(files.map((x) => [x.rel, x]));
  const rows = scenes.map((sc) => {
    const c = clips.get(sceneKey(sc.scene)) || {};
    const clip = c.file && byRel.get(String(c.file));
    const checks = {
      line: sc.line ? aiCheck(c.checks?.line) : null,
      action: sc.action ? aiCheck(c.checks?.action) : null,
      framing: aiCheck(c.checks?.framing),
      audio: aiCheck(c.checks?.audio),
      file: clip ? (nameKey(baseName(clip.rel).replace(/\.[^.]+$/, '')) === nameKey(sc.scene.replace(/\(.*?\)/g, '')) // "B-roll 1 (Body 6)" ↔ Broll1
        ? { ok: true }
        : { ok: false, note: `Named "${baseName(clip.rel)}". Rename it before the edit.` }) : null,
    };
    const keys = clip ? Object.keys(checks).filter((k) => checks[k]) : [];
    const ticks = c.ticks && typeof c.ticks === 'object' ? c.ticks : {};
    const checked = keys.filter((k) => (k in ticks ? !!ticks[k] : checks[k].ok));
    return {
      ...sc,
      clip: clip ? { name: baseName(clip.rel), p: clip.p, v: clip.v } : null,
      checks,
      checked,
      decision: c.decision === 'reshoot' ? 'reshoot' : keys.length && checked.length === keys.length ? 'approved' : '',
    };
  });
  return { rows };
}

// ---- steps per format ----
// A step: { key, label, done, count?, panel } where panel holds any of
// { note, md (inline text), fields: [[label, text]], files: [...], view ({ only, pick?, cols? } regex sources: the .md sections to show, the blocks among them, a table's columns by header), storyboard: true, footage: true, editor: true }.
const ROOT_VIDEO = (f) => !f.rel.includes('/') && f.type === 'video' && !/^reference/i.test(f.rel);
const ROOT_EXPORT = (f) => ROOT_VIDEO(f) || (!f.rel.includes('/') && f.type === 'audio');
const ROOT_MD = (f) => !f.rel.includes('/') && f.type === 'md' && !/^(analysis|meta)\.md$/i.test(f.rel);
const under = (dir, ...types) => (f) => f.rel.startsWith(`${dir}/`) && (!types.length || types.includes(f.type));
const any = (...preds) => (f) => preds.some((p) => p(f));
// A generation waiting for the user's go: clips/plans/<name>.json, a sidecar's shape plus out (its file in the ad
// folder), shown as a card until out exists.
const PLAN = /^clips\/plans\/[^/]+\.json$/;
const EXPORTED = any(ROOT_VIDEO, under('final', 'video')); // edit-video exports to final/
// Each step lists the files that evidence it (and optionally record fields); optional steps show only when they have files.
// A step with a section shows those sections of the newest root .md (the brief); pick narrows them to matching blocks, cols to matching table columns;
// whole shows a brief with neither that section nor a concept section in full (older ads).
// Every ad's brief opens with its concept section (block format: open-studio).
const CONCEPT = { key: 'concept', label: 'Concept', section: /^concept/i, pick: /^(\*\*(Product|Persona|Angle|Message|For|Format|Style|Cast|Concept Overview|Reference|Why this \w+)(:|\*\*$))/ };
const SCRIPT_TABLE = { section: /^(lines to camera|voice ?over|hooks|script)/i, pick: /^\|/ };
// Whether a brief has a step's section (with a block it picks), and the view that shows it.
const hasSection = (blocks, def) => !!def.section && inSections(blocks, def.section).some((on, i) => on && (!def.pick || def.pick.test(blocks[i].src)));
const viewOf = (def) => ({ only: def.section.source, pick: def.pick?.source, cols: def.cols?.source });
// An older image ad's Plan step (no PLAN section): the record's prompt, its settings and its references as brand-relative
// files (record paths are repo-relative or absolute). With `versions` ({ V1: prompt, … }), one tab per version.
function promptPanel(g, brandDirAbs) {
  const file = (path) => {
    const abs = isAbsolute(path) ? path : resolve(repoRoot(), path);
    try { return { p: relative(brandDirAbs, abs).split('\\').join('/'), v: Math.round(statSync(abs).mtimeMs), name: basename(abs) }; } catch { return null; }
  };
  const versions = g.versions && Object.entries(g.versions).map(([name, text]) => ({ name, text: displayText(text) }));
  return {
    text: displayText(g.prompt),
    settings: [['Model', g.model], ['Aspect', g.aspect], ['Resolution', g.resolution]].filter(([, v]) => v),
    refs: (g.refs || []).map(file).filter(Boolean),
    ...(versions?.length ? { versions } : {}),
  };
}

// A song ad's Storyboard (make-ai-song): a card per line of the brief's STORYBOARD table with its takes, newest first:
// those made for the line (clips/clip-NN-sLL[-x].*, LL its #), its clip's whole takes (clips/clip-NN[-x].*) and the file
// the edit plays at the line's middle (used), the one picked for its clip (pick); its newest plan (clips/plans/<same name>.json) not made yet; and its stills,
// the images such plans made (their out).
const CLIP_FILE = /^clips\/(plans\/)?clip-0*(\d+)(?:-s0*(\d+))?(?:-[^/.]+)?\.(json|mp4|mov|m4v|webm)$/i;
// byClip (make-narrated-drama): one card per clip, its lines together (ns, shots), its start and length (from, secs) the
// CLIPS table's Starts and Length, else the span of its lines' times. section: the table's section (a voiceover ad's
// script, whose rows have no Clip column: each line is its own clip, numbered by its #).
function lineCards(brandDirAbs, files, blocks, { byClip, section = /^storyboard$/i } = {}) {
  const { head, rows: body } = sectionTable(blocks, section);
  const col = (h) => head.findIndex((x) => x.toLowerCase() === h);
  const [clipCol, n, time, line, feeling, setting, who, see] = ['clip', '#', 'time', 'line', 'feeling', 'setting', 'who', 'what we see'].map(col);
  const clip = clipCol < 0 ? n : clipCol;
  const edit = files.find((f) => f.rel === 'edit.json'), video = edit && readJson(join(brandDirAbs, edit.p), null)?.tracks?.find((t) => t.name === 'Video')?.clips || [];
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const ad = files[0] ? files[0].p.slice(0, -files[0].rel.length) : ''; // the ad's folder, brand-relative
  const picks = Object.entries(readJson(join(brandDirAbs, ad, 'clips.json'), {}) || {}); // clips.json: the take picked per clip (pickClip)
  const cards = [];
  for (const r of body.filter((r) => Number(r[clip]))) {
    const [from, to] = String(r[time] || '').split(/[–-]/).map((t) => t.split(':').reduce((a, x) => a * 60 + Number(x), 0)), mid = (from + to) / 2; // s or m:ss
    const used = video.find((c) => c.at <= mid && c.end > mid)?.src || null;
    const shot = { n: r[n] || '', time: r[time] || '', line: r[line] || '', feeling: r[feeling] || '', setting: r[setting] || '', who: r[who] || '', see: r[see] || '' };
    const same = byClip && cards.find((c) => c.clip === Number(r[clip]));
    if (same) { same.ns.push(shot.n); same.shots.push(shot); same.to = to; same.used ||= used; continue; }
    const pick = picks.find(([k]) => +k.replace(/^clip-/, '') === Number(r[clip]))?.[1] || null;
    cards.push({ ns: [shot.n], clip: Number(r[clip]), from, to, pick, plan: null, takes: [], stills: [], used, shots: [shot] });
  }
  if (!cards.length) return null;
  const clipsTable = byClip ? sectionTable(blocks, /^clips$/i) : { head: [], rows: [] };
  const [cc, cs, cl] = ['clip', 'starts', 'length'].map((h) => clipsTable.head.findIndex((x) => x.toLowerCase() === h));
  for (const r of clipsTable.rows) {
    const c = cards.find((c) => c.clip === Number(r[cc])), from = Number(r[cs]), len = Number(r[cl]);
    if (c && r[cs] && r[cl] && Number.isFinite(from) && Number.isFinite(len)) Object.assign(c, { from, to: from + len });
  }
  for (const f of files) {
    const m = CLIP_FILE.exec(f.rel);
    if (!m || !!m[1] !== (m[4] === 'json')) continue;
    const [shown] = present([f], files, brandDirAbs); // a plan whose clip exists drops out, but an image it made is a still
    const out = !shown && byRel.get(String(readJson(join(brandDirAbs, f.p), null)?.out || '')), still = out?.type === 'image' && present([out], files, brandDirAbs)[0];
    for (const c of cards) if (c.clip === +m[2] && (!m[3] || c.ns.includes(m[3]))) {
      if (still) c.stills.push(still);
      else if (shown) m[1] ? (c.plan = !c.plan || shown.v > c.plan.v ? shown : c.plan) : c.takes.push(shown);
      if (shown?.run?.state === 'generating') c.working = true; // any of its plans rendering (a 720p remake too): the video card's
    }
  }
  // A file the edit plays from outside the ad's folder (the brand's media library: ../../inputs/media/…) shows too.
  const lib = (u) => {
    const p = join(ad, u).split('\\').join('/');
    if (!u.startsWith('../') || p.startsWith('..')) return null;
    try { return { rel: u, p, v: Math.round(statSync(join(brandDirAbs, p)).mtimeMs), type: mediaType(p) }; } catch { return null; }
  };
  for (const c of cards) for (const u of [c.used, c.pick]) {
    const f = u && !c.takes.some((t) => t.name === u) && (byRel.get(u) || lib(u));
    if (f) c.takes.push(...present([f], files, brandDirAbs));
  }
  // An image generated for a card's plan or takes (a reference in the ad's folder with a sidecar, not a sheet) is one of its
  // stills too, on the first card that uses it, shown with its run while it is being made.
  const owned = new Set(cards.flatMap((c) => c.stills.map((x) => x.name)));
  for (const c of cards) for (const r of [c.plan, ...c.takes].flatMap((t) => t?.gen?.refs || [])) {
    const at = r.p || r.rel || '', rel = at.startsWith(ad) && at.slice(ad.length);
    if (!rel || r.type !== 'image' || rel.startsWith('sheets/') || owned.has(rel)) continue;
    owned.add(rel);
    if (r.run) c.stills.push({ name: rel, v: Date.now(), type: 'image', run: r.run });
    else { const [still] = byRel.has(rel) ? present([byRel.get(rel)], files, brandDirAbs) : []; if (still?.gen) c.stills.push(still); }
  }
  const newest = (l) => l.sort((a, b) => b.v - a.v);
  return { lineCards: cards.map((c) => ({ ...c, secs: c.to > c.from ? +(c.to - c.from).toFixed(1) : null, takes: newest(c.takes), stills: newest(c.stills) })) };
}

const FAMILIES = {
  image: [ // make-image-ad
    // The brief's PLAN section (make-image-ad); an older ad without one shows its record's prompt instead.
    { key: 'plan', label: 'Plan', section: /^plan/i,
      fallback: (rec, dir) => (rec?.generation?.prompt || rec?.generation?.versions) && { prompt: promptPanel(rec.generation, dir) } },
    { key: 'drafts', label: 'Drafts', files: any(under('drafts', 'image'), (f) => !f.rel.includes('/') && f.type === 'image') },
    { key: 'final', label: 'Final', files: under('final', 'image'), done: (rec) => rec?.status === 'approved' },
  ],
  song: [ // make-ai-song
    CONCEPT,
    { key: 'lyrics', label: 'Lyrics', section: /^lyrics/i, pick: /^\|/ },
    { key: 'song', label: 'Song', files: under('music', 'audio') },
    { key: 'sheets', label: 'Sheets' }, // sheetsStep, filled in adWorkflow
    { key: 'storyboard', label: 'Storyboard', panel: (rec, dir, files, blocks) => lineCards(dir, files, blocks) },
    { key: 'edit', label: 'Edit', files: EXPORTED },
  ],
  voice: [ // Voiceovered Mashup and audio-story ads (generate-voice): the script's Line, then its What we see as the storyboard
    { key: 'script', label: 'Script', ...SCRIPT_TABLE, cols: /^(#|line)$/i, whole: true },
    { key: 'voice', label: 'Voice', files: under('voice', 'audio') },
    // a card per script line: its What we see, what the edit plays there, its plans (clips/plans/clip-NN-….json) and takes
    { key: 'storyboard', label: 'Storyboard', panel: (rec, dir, files, blocks) => lineCards(dir, files, blocks, { section: SCRIPT_TABLE.section }) },
    { key: 'edit', label: 'Edit', files: any(EXPORTED, ROOT_EXPORT) },
  ],
  ugc: [ // creator-filmed: write-copy's brief template, built section by section, then the edit
    { key: 'profile', label: 'Profile', optional: true, files: (f) => f.rel === 'references/profile.md' }, // an ad for a known creator: their profile, reels as media blocks
    CONCEPT,
    { key: 'script', label: 'Script', ...SCRIPT_TABLE, cols: /^(scene|lines?|talking points)$/i },
    { key: 'storyboard', label: 'Storyboard', script: true, section: /^(lines to camera|voice ?over|slides|b-?roll|editor clips|visuals)/i, pick: /^\|/, files: under('slides', 'image') },
    { key: 'brief', label: 'Brief', files: any(ROOT_MD, (f) => /^analysis\.md$/i.test(f.rel)) },
    { key: 'footage', label: 'Footage' }, // footage.json, filled in adWorkflow
    { key: 'edit', label: 'Edit', files: ROOT_VIDEO },
  ],
  creator: [ // editor-built formats: a brief, then the delivered video
    { key: 'brief', label: 'Brief', files: any(ROOT_MD, (f) => /^analysis\.md$/i.test(f.rel), under('slides', 'image')) },
    { key: 'video', label: 'Video', files: ROOT_VIDEO },
  ],
  motion: [ // make-motion-graphics: coded, nothing generated but its sounds
    { key: 'script', label: 'Script', section: /^(storyboard|shots)$/i, pick: /^\|/, cols: /^(#|line|what we see)$/i },
    { key: 'sounds', label: 'Sounds', optional: true, files: any(under('sfx', 'audio'), under('music', 'audio')) },
    { key: 'edit', label: 'Edit', files: EXPORTED },
  ],
  overlay: [ // make-text-over-broll: text cards over B-roll, no one speaking
    { key: 'script', label: 'Script', ...SCRIPT_TABLE, whole: true },
    { key: 'broll', label: 'Generations', optional: true, files: any(under('clips', 'video', 'image'), (f) => PLAN.test(f.rel)) },
    { key: 'music', label: 'Music', optional: true, files: under('music', 'audio') },
    { key: 'edit', label: 'Edit', files: EXPORTED },
  ],
  video: [ // other generated video (explainer)
    { key: 'script', label: 'Script', ...SCRIPT_TABLE, whole: true, files: any((f) => f.rel === 'script.md', under('voice', 'txt')) },
    { key: 'voice', label: 'Voice', optional: true, files: under('voice', 'audio') },
    { key: 'look', label: 'Look', optional: true, files: (f) => f.type === 'image' && f.rel.includes('/') && !/^(drafts|final|clips|reference)\//.test(f.rel) },
    { key: 'clips', label: 'Clips', files: under('clips', 'video') },
    { key: 'music', label: 'Music', optional: true, files: under('music', 'audio') },
    { key: 'edit', label: 'Edit', files: EXPORTED },
  ],
};

// make-ai-podcast: the set and characters first, then the script.
const [SCRIPT, , LOOK, ...REST] = FAMILIES.video;
FAMILIES.podcast = [LOOK, SCRIPT, ...REST];

function familyOf(format) {
  const f = format.toLowerCase();
  if (f === 'animation' || f === 'slides' || f === 'narrated-drama') return 'animation'; // make-ai-slides and make-narrated-drama share the storyboard view
  if (f === 'motion') return 'motion';
  if (/song/.test(f)) return 'song';
  if (/podcast/.test(f)) return 'podcast';
  if (/static|image|screenshot|carousel/.test(f)) return 'image';
  if (/text-over|b-roll-text|stare-text|text-mashup|voiceoverless/.test(f)) return 'overlay'; // all but the first: older names for Text-Over-B-Roll
  if (/voiceover|audio/.test(f)) return 'voice';
  if (/ugc|creator|whitelister/.test(f)) return 'ugc';
  if (/text|handwritten/.test(f)) return 'creator';
  return 'video';
}

function genericSteps(brandDirAbs, family, files, rec) {
  const defs = FAMILIES[family].some((d) => d.key === 'concept') ? FAMILIES[family] : [CONCEPT, ...FAMILIES[family]];
  const brief = files.filter(ROOT_MD).pop();
  const blocks = brief ? parseDoc(readText(brandDirAbs, brief.p)).blocks : [];
  const steps = [];
  for (const def of defs) {
    const sec = hasSection(blocks, def);
    const own = [...(sec || (def.whole && brief && !hasSection(blocks, CONCEPT)) ? [brief] : []), ...(def.files ? files.filter(def.files) : [])];
    const fields = own.length ? [] : (def.fields?.(rec) || []).filter(([, v]) => v);
    const extra = def.panel?.(rec, brandDirAbs, files, blocks) || (!sec && def.fallback?.(rec, brandDirAbs, files)) || null;
    if (def.optional && !own.length) continue;
    steps.push({
      key: def.key,
      label: def.label,
      ...(def.script ? { script: true } : {}), // its tables with a Line column show their spoken length and voice
      done: !!(own.length || fields.length || extra || def.done?.(rec)),
      panel: { ...extra, ...(fields.length ? { fields } : {}), ...(own.length ? { files: present(own, files, brandDirAbs) } : {}), ...(sec ? { view: viewOf(def) } : {}) },
    });
  }
  return steps;
}

// The Sheets step, a checklist of the storyboard's SHEETS table (| Sheet | Kind | Lines | Details | Voice |, Kind a
// character, setting or prop, Lines the STORYBOARD rows it is in: "1–9, 12", each shown with its line): each subject with its files (sheets/<stem>.png, sheets/<stem>-….png), Pending (none), To pick
// (takes, sheets/<stem>-<letter>.png, none picked in sheets.json) or Picked; a plain sheets/<stem>.png (the product's
// crop) needs no pick. Without the table, the takes' subjects, ungrouped.
const SHEETS = { section: /^sheets$/i, pick: /^\|/ };
const KINDS = [['character', 'Characters', /char|cast|person/i], ['setting', 'Settings', /set|place|loc/i], ['prop', 'Props', /./]];
function sheetsStep(brandDirAbs, folder, files, blocks = []) {
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const picks = readJson(join(brandDirAbs, 'outputs', folder, 'sheets.json'), {}) || {};
  const sheets = files.filter(under('sheets', 'image')).map((f) => {
    const subject = SHEET_TAKE.exec(f.rel)?.[1];
    return { name: f.rel.slice(7), p: f.p, v: f.v, gen: readGen(brandDirAbs, byRel, f), ...(subject && { subject, picked: picks[subject] === f.rel }) };
  });
  const { head, rows } = sectionTable(blocks, SHEETS.section);
  const at = (re) => head.findIndex((h) => re.test(h.trim()));
  const [cs, ck, cl, cd, cv] = [/^sheet$/i, /^kind$/i, /^lines?$/i, /^details$/i, /^voice$/i].map(at);
  const sb = sectionTable(blocks, /^(storyboard|shots)$/i), sbAt = (re) => sb.head.findIndex((h) => re.test(h.trim()));
  const [sn, sl, sw] = [/^#$/, /^line$/i, /^what we see$/i].map(sbAt);
  const lineText = new Map(sn < 0 ? [] : sb.rows.map((r) => [+r[sn], (r[sl] || r[sw] || '').trim()]));
  const lines = (c) => String(c || '').split(/[,;]/).flatMap((part) => {
    const [a, b = a] = part.split(/[–—-]/).map((x) => parseInt(x, 10));
    return Number.isFinite(a) && Number.isFinite(b) && b >= a && b - a < 500 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [];
  }).map((n) => ({ n, text: lineText.get(n) || '' }));
  const plain = (c) => String(c ?? '').replace(/[`*]/g, '').trim().toLowerCase();
  const subjects = cs < 0 ? [] : rows.map((r) => ({ stem: plain(r[cs]), kind: KINDS.find(([, , re]) => re.test(r[ck] || ''))[0], lines: cl < 0 ? [] : lines(r[cl]), linesText: cl < 0 ? '' : (r[cl] || '').trim(), details: r[cd]?.trim() || '', voice: r[cv]?.trim() || '' })).filter((x) => x.stem);
  if (!subjects.length) {
    const takes = new Set(sheets.map((x) => x.subject).filter(Boolean)), chosen = [...takes].filter((k) => sheets.some((x) => x.subject === k && x.picked));
    return { done: sheets.length > 0 && chosen.length === takes.size,
      count: takes.size > chosen.length ? `${chosen.length}/${takes.size} picked` : sheets.length ? String(sheets.length) : '', panel: sheets.length ? { sheets } : {} };
  }
  // Each file goes to the longest stem it starts with.
  const byLength = [...subjects].sort((a, b) => b.stem.length - a.stem.length);
  for (const x of sheets) {
    const base = x.name.replace(/\.[^.]+$/, '');
    x.of = byLength.find((o) => base === o.stem || base.startsWith(`${o.stem}-`))?.stem;
    if (base === x.of) x.picked = true;
  }
  for (const o of subjects) {
    const own = sheets.filter((x) => x.of === o.stem);
    o.status = own.some((x) => x.picked) ? 'picked' : own.some((x) => x.subject === o.stem) ? 'pick' : 'pending';
  }
  // Each storyboard row's subjects (from Lines), with the picked file, for the storyboard table's pills.
  const rowSheets = {};
  for (const o of subjects) {
    const f = sheets.find((x) => x.of === o.stem && x.picked), pill = { stem: o.stem, ...(f && { name: f.name, p: f.p, v: f.v }) };
    for (const { n } of o.lines) (rowSheets[n] ||= []).push(pill);
  }
  const picked = subjects.filter((o) => o.status === 'picked').length;
  return { rowSheets, done: picked === subjects.length, count: `${picked}/${subjects.length} picked`,
    panel: { sheets, groups: KINDS.map(([k, label]) => ({ label, subjects: subjects.filter((o) => o.kind === k) })).filter((g) => g.subjects.length) } };
}

// A drama's Clips step: a card per line, as a song's; done once every clip has a picked take (clips.json).
function dramaClips(cards) {
  const clips = [...new Set((cards?.lineCards || []).map((c) => c.clip))], picked = clips.filter((n) => cards.lineCards.some((c) => c.clip === n && c.pick));
  return { key: 'clips', label: 'Clips', done: clips.length > 0 && picked.length === clips.length, count: clips.length ? `${picked.length}/${clips.length} picked` : '', panel: cards || {} };
}

// make-ai-animation: Concept · Script · Voice · Sheets · Frames · Clips · Edit. storyboard.md holds the concept, the
// notes and the shot table (its STORYBOARD section; Script shows its #, Line and What we see); voice.json the picked take.
// make-ai-slides: Concept · Script · Voices · Storyboard · Sheets · Frames · Clips · Edit, the script in script.md.
// make-narrated-drama: Concept · Script (script.md) · Voice · Storyboard (storyboard.md's table) · Sheets · Clips · Edit.
const SHOTS = { section: /^(storyboard|shots)$/i, pick: /^\|/, cols: /^(#|line|what we see)$/i };
const DRAMA_SHOTS = { ...SHOTS, cols: /^(#|time|clip|line|what we see)$/i }; // the storyboard step also shows each line's timestamp and clip
function animationSteps(brandDirAbs, folder, files, kind) {
  const slides = kind === 'slides', drama = kind === 'drama';
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const doc = (rel) => { const f = byRel.get(rel); return f ? { f, blocks: parseDoc(readText(brandDirAbs, f.p)).blocks } : null; };
  const sbDoc = doc('storyboard.md'), scriptDoc = doc('script.md');
  const sb = sbDoc ? parseStoryboard(readText(brandDirAbs, sbDoc.f.p)) : { header: '', blocking: '', rows: [] };
  const rows = shotsWithMedia(brandDirAbs, folder, sb, files);
  const shots = rows.filter((r) => r.n != null);
  const framed = shots.filter((s) => s.frame).length;
  const clipped = shots.filter((s) => s.clips.length).length;
  const { rowSheets, ...sheetStep } = sheetsStep(brandDirAbs, folder, files, [sbDoc, scriptDoc].find((d) => d && hasSection(d.blocks, SHEETS))?.blocks);
  // A doc's sections for a step (else the whole doc); the shot table's rows get their sheets as pills.
  const docPanel = (d, def) => ({ files: present([d.f], files),
    ...(hasSection(d.blocks, def) ? { view: { ...viewOf(def), ...(rowSheets && (def === SHOTS || def === DRAMA_SHOTS) && { sheets: rowSheets }) } } : {}) });
  const conceptDoc = [sbDoc, scriptDoc].find((d) => d && hasSection(d.blocks, CONCEPT));
  const takes = files.filter(any(under('audio', 'audio'), under('voice', 'audio')));
  const picked = readJson(join(brandDirAbs, 'outputs', folder, 'voice.json'), {})?.take;
  const voicesMd = files.filter((f) => f.rel === 'voices.md');
  const edit = files.filter(EXPORTED);
  const progress = (n) => (shots.length ? `${n}/${shots.length}` : '');
  const shotCount = shots.length ? `${shots.length} shot${shots.length === 1 ? '' : 's'}` : '';
  const steps = [
    { key: 'concept', label: 'Concept', done: !!(conceptDoc || sb.header || scriptDoc), panel: conceptDoc ? docPanel(conceptDoc, CONCEPT) : sb.header ? { md: sb.header } : {} },
    ...(slides ? [
      { key: 'script', label: 'Script', done: !!(scriptDoc || shots.some((s) => s.lines.length)), panel: scriptDoc ? docPanel(scriptDoc, SCRIPT_TABLE) : {} },
      { key: 'voices', label: 'Voices', done: takes.length > 0, panel: takes.length ? { files: present(takes, files) } : {} },
      { key: 'storyboard', label: 'Storyboard', done: shots.length > 0, count: shotCount, panel: shots.length ? { storyboard: true } : {} },
    ] : drama ? [
      { key: 'script', label: 'Script', done: !!scriptDoc, panel: scriptDoc ? docPanel(scriptDoc, SCRIPT_TABLE) : {} },
      { key: 'voices', label: 'Voice', done: !!picked, count: takes.length && !picked ? `${takes.length} to pick from` : '',
        panel: takes.length ? { voices: takes.map((f) => ({ name: f.rel, p: f.p, v: f.v, picked: f.rel === picked })) } : {} },
      { key: 'storyboard', label: 'Storyboard', done: shots.some((s) => s.see), count: shotCount, panel: sbDoc && shots.length ? docPanel(sbDoc, DRAMA_SHOTS) : {} },
    ] : [
      { key: 'script', label: 'Script', done: shots.length > 0, count: shotCount, panel: sbDoc && shots.length ? docPanel(sbDoc, SHOTS) : {} },
      // Narrated: done once a take is picked; dialogue: once the voice blocks are written (the clips make the voices).
      { key: 'voices', label: 'Voice', done: !!picked || (voicesMd.length > 0 && !takes.length), count: takes.length && !picked ? `${takes.length} to pick from` : '',
        panel: { ...(voicesMd.length ? { files: present(voicesMd, files) } : {}), ...(takes.length ? { voices: takes.map((f) => ({ name: f.rel, p: f.p, v: f.v, picked: f.rel === picked })) } : {}) } },
    ]),
    { key: 'sheets', label: 'Sheets', ...sheetStep },
    ...(drama ? [] : [{ key: 'frames', label: 'Frames', done: shots.length > 0 && framed === shots.length, count: progress(framed), panel: shots.length ? { storyboard: true } : {} }]),
    drama ? dramaClips(sbDoc && lineCards(brandDirAbs, files, sbDoc.blocks, { byClip: true }))
      : { key: 'clips', label: 'Clips', done: shots.length > 0 && clipped === shots.length, count: progress(clipped), panel: shots.length ? { storyboard: true } : {} },
    { key: 'edit', label: 'Edit', done: edit.length > 0, panel: edit.length ? { files: present(edit, files) } : {} },
  ];
  return { steps, storyboard: shots.length ? { blocking: sb.blocking, rows } : null };
}

// Every ad's last step: its Meta copy (meta.md, else the record's meta).
function metaStep(brandDirAbs, files, rec) {
  const own = files.filter((f) => f.rel === 'meta.md');
  const fields = own.length ? [] : Object.entries(rec?.meta || {}).map(([k, v]) => [k, displayText(v)]).filter(([, v]) => v);
  return { key: 'meta', label: 'Meta copy', script: true, done: !!(own.length || fields.length), // its primary text's length and voice (MdEditor's Spoken)
    panel: { ...(fields.length ? { fields } : {}), ...(own.length ? { files: present(own, files, brandDirAbs) } : {}) } };
}

// What a step's generations billed so far: the sidecar costs of what it shows (Frames and Clips: the storyboard's).
function stepCost(step, storyboard) {
  const seen = new Set();
  let usd = 0, any = false;
  const walk = (x) => {
    if (!x || typeof x !== 'object' || seen.has(x)) return;
    seen.add(x);
    if ('model' in x && typeof x.cost === 'number') { usd += x.cost; any = true; return; }
    for (const v of Array.isArray(x) ? x : Object.values(x)) walk(v);
  };
  walk(step.panel);
  if (step.panel?.storyboard && storyboard && (step.key === 'frames' || step.key === 'clips')) walk(storyboard.rows.map((r) => (step.key === 'frames' ? r.frame : r.clips)));
  return any ? +usd.toFixed(4) : null;
}

// Done / current / todo: the step after the furthest done step is current; gaps stay todo.
function withStates(steps) {
  let last = -1;
  steps.forEach((s, i) => { if (s.done) last = i; });
  return steps.map((s, i) => ({ ...s, state: s.done ? 'done' : i === last + 1 ? 'current' : 'todo' }));
}

function adWorkflow(brandDirAbs, folder) {
  const head = parseFolder(folder);
  const files = inventory(brandDirAbs, folder);
  const rec = readRecord(brandDirAbs, head.id);
  const family = familyOf(head.format);
  const { steps, storyboard = null } = family === 'animation'
    ? animationSteps(brandDirAbs, folder, files, /slides/i.test(head.format) ? 'slides' : /drama/i.test(head.format) ? 'drama' : 'animation')
    : { steps: genericSteps(brandDirAbs, family, files, rec) };
  const sheets = family === 'song' && steps.find((s) => s.key === 'sheets');
  if (sheets) { const brief = files.filter(ROOT_MD).pop(); const { rowSheets, ...step } = sheetsStep(brandDirAbs, folder, files, brief && parseDoc(readText(brandDirAbs, brief.p)).blocks); Object.assign(sheets, step); }
  const footage = steps.some((s) => s.key === 'footage') ? footageView(brandDirAbs, files.filter(ROOT_MD).pop(), files) : null;
  if (footage) {
    const asked = footage.rows.filter((r) => !r.extra), n = asked.length, clipped = asked.filter((r) => r.clip).length;
    Object.assign(steps.find((s) => s.key === 'footage'), { done: true, count: n ? `${clipped}/${n}` : '', panel: { footage: true } });
  }
  const voice = family === 'voice' && steps.find((s) => s.key === 'voice');
  const cards = voice ? voiceCards(brandDirAbs, folder, files) : [];
  if (cards.length) Object.assign(voice, { done: cards.every((c) => c.takes.length), panel: { voiceCards: cards } });
  // An edit document turns the last video step into the editor.
  const dir = join(brandDirAbs, 'outputs', folder);
  const edit = family === 'image' ? null : editInfo(dir);
  if (edit) {
    const last = steps[steps.length - 1];
    const open = edit.comments.filter((n) => n.status === 'open' || n.status === 'seen').length;
    const review = edit.comments.filter((n) => n.status === 'done').length;
    const count = open ? `${open} comment${open === 1 ? '' : 's'}` : review ? `${review} to review` : last.count;
    // Done once its clips are (an edit started early still opens here).
    Object.assign(last, { done: !steps.some((s) => s.key === 'clips' && !s.done), count, panel: { editor: true } });
  }
  steps.push(metaStep(brandDirAbs, files, rec));
  for (const s of steps) { const usd = stepCost(s, storyboard); if (usd != null) s.cost = usd; }
  return { ...head, status: rec?.status || '', steps: withStates(steps), storyboard, footage, edit, comments: docComments(dir) };
}

// The ad list: newest (highest id) first, each with its current step.
export function workflowList(brandDirAbs) {
  const ads = adFolders(join(brandDirAbs, 'outputs')).map((folder) => {
    const { steps, storyboard, footage, edit, comments, ...head } = adWorkflow(brandDirAbs, folder);
    const cur = steps.find((s) => s.state === 'current');
    return { ...head, step: cur ? { label: cur.label, count: cur.count } : null, states: steps.map((s) => s.state) };
  });
  return { ads: ads.sort((a, b) => b.id - a.id || a.folder.localeCompare(b.folder)) };
}

export function workflowDetail(brandDirAbs, ad) {
  const dir = adDir(brandDirAbs, ad);
  return dir ? adWorkflow(brandDirAbs, basename(dir)) : null;
}
