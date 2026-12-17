#!/usr/bin/env node
// catalog-media.mjs — media to searchable library in one command. Idempotent: duplicates are skipped
// with their reason. A Drive folder is tracked in drive-sources.json, so re-runs download only new
// files. Each record's source: generated (--generated), the link it was pulled from, or an upload.
// --swipe marks the new files as swipe: ads to replicate, shown on Studio's Swipe page, not in footage searches.
// A brand with Playbook (lib/playbook.mjs) keeps the new files' originals there, with their descriptions and tags.
// In local analysis (the default) a run stops after writing the briefs; once the agent has described them, the next
// run (no --source) saves the descriptions and finishes: vectors, index, previews, push.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { catalogPaths, mergeRecord, parseArgs, inferWorkspace, loadEnv, readRecord, readUploads, typeOf, usage } from './lib/catalog.mjs';
import { planAndProbe } from './lib/media-probe.mjs';
import { analyzeMany } from './analyze-media.mjs';
import { embedAll } from './embed-media.mjs';
import { buildIndex } from './record-media.mjs';
import { r2FromEnv } from './lib/r2.mjs';
import { requireKeys, spendText, analysisMode } from './lib/analyze.mjs';
import { readDriveSources, writeDriveSources } from './lib/drive.mjs';
import { playbookFor, syncStoreFor, syncToPlaybook } from './lib/playbook.mjs';

const TOOLS = fileURLToPath(new URL('.', import.meta.url));
const node = (script, args) => spawnSync(process.execPath, [join(TOOLS, script), ...args], { stdio: 'inherit' });

const HELP = `catalog-media.mjs — media to searchable library: pull → probe → analyze → embed → index → previews → push

  node tools/catalog-media.mjs --brand workspaces/<WS>/<Brand> [--source "<folder|Drive link|URL>"]
       [--generated | --swipe] [--tags "unaware,ugc"] [--board "Folder / Sub"] [--max-gb <n>] [--jobs 2] [--no-push] [--dry-run]
    --source     what to add; without it, finishes what is pending and pushes
    --generated  the files were made by ADPK (else: the link each was pulled from, or an upload)
    --swipe      the files are ads or content to replicate (Studio's Swipe page; search-media --swipe)
    --tags       comma-separated tags for the new files (Studio's search finds them)
    --board      a brand with Playbook: the board, under its root ("/…": from the top level), the new files' originals go to (default:
                 with --generated, uploads.json playbook.generated.<image|video|audio>, else ADPK); each
                 asset gets the file's description and tags. Files pulled from playbook:<board> stay where they are
    --max-gb     a Drive folder: pull about this many GB per run (run again for the rest; disk stays light)
    --jobs       videos probed at once (default 2, 1 on a light computer)
    --no-push    keep the library local (default: push inputs/media to R2 when the workspace has keys)
    --dry-run    list what a Drive folder pull would download, then stop
Analysis: local by default; with <WS>_ANALYSIS=gemini, Gemini on sunra.ai (<WS>_SUNRA_API_KEY). Search vectors are made locally (no key).`;

const a = parseArgs(process.argv.slice(2), { flags: ['no-push', 'dry-run', 'generated', 'swipe'], help: HELP });
if (!a.brand) usage(HELP);
if (a.jobs) process.env.MEDIA_JOBS = String(a.jobs);
const brand = resolve(a.brand);
const paths = catalogPaths(brand);
const media = paths.media;
const local = analysisMode(media) === 'local';
const pb = playbookFor(brand);
if (!a['dry-run'] && !local) requireKeys(media); // fail before any work

// Each step's time, so a slow one shows.
let t0 = Date.now();
const took = (step) => { console.log(`time: ${step} ${((Date.now() - t0) / 1000).toFixed(1)} s`); t0 = Date.now(); };

// 1. Pull — local folders are probed in place; links go through pull-media into a temp cache.
let dir = null, cache = null, drive = null;
if (a.source && !existsSync(a.source)) {
  cache = mkdtempSync(join(tmpdir(), 'catalog-'));
  const ok = node('pull-media.mjs', ['--source', a.source, '--out', cache, '--workspace', inferWorkspace(brand), '--brand', brand, ...(a['max-gb'] ? ['--max-gb', a['max-gb']] : []), ...(a['dry-run'] ? ['--dry-run'] : [])]).status === 0;
  if (!ok || a['dry-run']) { rmSync(cache, { recursive: true, force: true }); process.exit(ok ? 0 : 1); }
  try { drive = JSON.parse(readFileSync(join(cache, '.drive-pull.json'), 'utf8')); } catch {}
  dir = cache;
  took('pull');
} else if (a['dry-run']) { console.error('--dry-run needs a Drive folder --source.'); process.exit(1); }
else if (a.source) {
  if (statSync(a.source).isFile()) { console.error('Pass a folder (put single files in a folder).'); process.exit(1); }
  dir = a.source;
}

const sources = drive ? readDriveSources(paths) : null;
const tracked = drive && (sources[drive.folderId] ||= { folderId: drive.folderId, files: {} });
// pull-media's .links.json (also left in a folder it pulled into earlier) names each file's link.
let links = {};
try { links = JSON.parse(readFileSync(join(dir, '.links.json'), 'utf8')); } catch {}
const sourceOf = (src) => (a.generated ? { kind: 'generated' } : links[basename(src)] ? { kind: 'link', url: links[basename(src)] } : { kind: 'upload' });

let fresh = 0, newIds = [];
try {
  // 2. Probe + place originals.
  if (dir) {
    const manifest = await planAndProbe({ dir, media, sourceOf });
    fresh = manifest.filter((m) => !m.existing).length;
    newIds = manifest.filter((m) => !m.existing).map((m) => m.id);
    const tags = a.tags ? String(a.tags).split(',').map((t) => t.trim()).filter(Boolean) : null;
    for (const id of newIds) {
      const rec = readRecord(paths, id), url = rec?.source?.url || '';
      const board = a.board || (a.generated && readUploads(brand).playbook?.generated?.[rec?.file?.type]) || 'ADPK';
      const playbook = pb && (url.startsWith('playbook:') ? { token: url.slice(9), adopted: true } : { board });
      if (a.swipe || tags || playbook) mergeRecord(paths, { id, ...(a.swipe && { swipe: true }), ...(tags && { tags }), ...(playbook && { playbook }) });
    }
    for (const w of new Set(manifest.flatMap((m) => m.warnings || []))) console.error('WARN: ' + w);
    for (const m of manifest.filter((x) => x.existing && /^same bytes/.test(x.reason))) console.log(`skip ${basename(m.src)} — ${m.reason}`);
    console.log(`${manifest.length} files · ${fresh} new · ${manifest.length - fresh} already cataloged`);
    took('probe');

    // Record Drive files now that they have catalog ids.
    if (drive) {
      const idOf = new Map(manifest.map((m) => [basename(m.src), m.id]));
      for (const f of drive.downloaded) tracked.files[f.id] = { name: f.name, modifiedTime: f.modifiedTime, catalogId: idOf.get(f.file) ?? null };
      for (const f of drive.listed) { const t = tracked.files[f.id]; if (t && !t.modifiedTime && f.modifiedTime) t.modifiedTime = f.modifiedTime; }
      writeDriveSources(paths, sources);
    }
  }

  // 3. Analyze new files plus any left unanalyzed.
  // Local: briefs only for this run's new files (older undescribed ones: analyze-media --all); Gemini: all of them.
  const res = await analyzeMany({ media, all: !local, ids: local ? newIds : null });
  took('analyze');
  if (res.pending?.length) console.log(`\n${res.pending.length} to describe (catalog-media skill, "Describe locally"), then run this again without --source to finish:\n  ${res.pending.join('\n  ')}`);
  else await finish(res);

  if (drive) {
    console.log(`\nDrive "${drive.folderName}" (${drive.folderId}, via ${drive.via}): ${drive.downloaded.length} new · ${drive.seen} already seen · ${drive.notMedia.length} not media · ${drive.failed.length} failed`);
    console.log(`new catalog ids: ${newIds.join(', ') || 'none'}`);
    for (const f of drive.failed) console.log(`failed: ${f.name} (${f.id}): ${f.error} — retried next run`);
  }
} finally {
  if (cache) rmSync(cache, { recursive: true, force: true });
}

async function finish(res) {
  // 4. Vectors + index.
  await embedAll({ media });
  const n = buildIndex(paths);
  took('vectors and index');
  console.log(`catalog: ${n} assets · analysis ${local ? 'local' : spendText()}${res.failed.length ? ` · ${res.failed.length} failed analysis (re-run to retry)` : ''}`);

  // 5. Studio's preview copies of the new videos (after analysis renamed them; they sync to R2; a brand synced through
  // Playbook gets none, Studio makes one when a clip opens), then push the library (only
  // it: the rest of the brand goes up with its own work) to R2 when the workspace has creds, or to the brand's Playbook — originals only when some
  // were added or renamed.
  const newVideos = [...new Set([...newIds, ...res.done.map((d) => d.id)])].map((id) => readRecord(paths, id)?.file?.name).filter((f) => f && typeOf(f) === 'video').map((f) => join(media, f));
  if (newVideos.length && !syncStoreFor(brand)) { node('edit-video.mjs', ['previews', ...newVideos]); took('preview copies'); }
  if (pb) {
    const s = await syncToPlaybook(paths, { ids: [...newIds, ...res.done.map((d) => d.id)] }); // only this run's files: a bulk upload calls syncToPlaybook itself
    console.log(`Playbook: ${s.uploaded} uploaded · ${s.updated} descriptions written${s.failed.length ? ` · ${s.failed.length} failed (re-run to retry):\n  ${s.failed.join('\n  ')}` : ''}`);
    took('playbook');
  }
  if (!a['no-push']) {
    if (r2FromEnv(loadEnv(), inferWorkspace(brand)) || syncStoreFor(brand)) { node('sync-brand.mjs', ['--push', media, ...(fresh || res.done.length ? ['--originals'] : [])]); took('push'); }
    else console.log('No R2 creds or Playbook sync for this brand — library kept local only.');
  }
}
