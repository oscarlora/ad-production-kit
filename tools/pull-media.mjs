#!/usr/bin/env node
// pull-media.mjs — fetch media into a local cache for catalog-media. Sources: a local folder/file, a
// Google Drive link or id (workspace creds, else the public link), an Air.inc board or Frame.io share link, a Figma
// node link, a Playbook board, or a URL (yt-dlp if present, else a direct fetch). Any other service gets a pull<Service> on pullAir's pattern
// the first time it's used (skills/pull-media). Writes <out>/.links.json: { <file>: where it came from },
// the file's own link when the service gives one (Drive), else the source link.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, copyFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

import { inferWorkspace, parseArgs, isMedia, findBin, have, catalogPaths, usage, downloadFile, extForMime, warmPreviews, wsKey } from './lib/catalog.mjs';
import { playbookFor } from './lib/playbook.mjs';
import { driveToken, driveApi, hasDriveCreds, listTree, downloadDriveFile, readDriveSources, FOLDER_MIME } from './lib/drive.mjs';

// A Drive file named without its extension ("Copy of ad") gets it from its mime type.
const withExt = (name, mime) => (isMedia(name) || !extForMime(mime) ? name : `${name}.${extForMime(mime)}`);

const links = {};

function uniqueName(dir, name) {
  let n = name, i = 1; while (existsSync(join(dir, n))) { const dot = name.lastIndexOf('.'); n = dot > 0 ? `${name.slice(0, dot)}_${i}${name.slice(dot)}` : `${name}_${i}`; i++; } return n;
}

function pullLocal(src, out) {
  let n = 0;
  const walk = (p) => {
    if (statSync(p).isDirectory()) { for (const e of readdirSync(p)) if (!e.startsWith('.') && e !== '_catalog') walk(join(p, e)); }
    else if (isMedia(p)) { copyFileSync(p, join(out, uniqueName(out, basename(p)))); n++; }
  };
  walk(resolve(src));
  return n;
}

function driveId(source) {
  const m = source.match(/\/folders\/([\w-]+)/) || source.match(/\/file\/d\/([\w-]+)/) || source.match(/[?&]id=([\w-]+)/);
  return m ? m[1] : (/^[\w-]{20,}$/.test(source) ? source : null);
}
// Writes <out>/.drive-pull.json (listed, downloaded, skipped, failed) for catalog-media to record.
async function pullDrive(source, out, W, { brand, dryRun, maxGb } = {}) {
  const id = driveId(source);
  if (!id) { console.error('Could not parse a Drive folder/file id from the source.'); process.exit(1); }
  let token = W && hasDriveCreds(W) ? (await driveToken(W)).token : null;
  const meta = token ? await driveApi(`https://www.googleapis.com/drive/v3/files/${id}?fields=id,name,mimeType&supportsAllDrives=true`, token).catch(() => null) : null;
  if (token && !meta?.mimeType) { console.log(`${W}'s Drive account can't see ${id}; trying the public link.`); token = null; }
  const isFolder = meta ? meta.mimeType === FOLDER_MIME : !/\/file\/d\//.test(source);
  console.log(`Drive ${isFolder ? 'folder' : 'file'} ${id} via ${token ? 'API' : 'public link (no Drive creds)'}`);

  if (!isFolder) {
    if (dryRun) { console.log(`would download ${meta?.name || id}`); return 0; }
    const tmp = join(out, `.dl-${id}`);
    const { filename } = await downloadDriveFile(id, tmp, token);
    const name = withExt(meta?.name || filename || `${id}.bin`, meta?.mimeType);
    if (!isMedia(name)) { rmSync(tmp); console.error(`skip ${name}: not a media file`); return 0; }
    const file = uniqueName(out, name);
    renameSync(tmp, join(out, file));
    links[file] = `https://drive.google.com/file/d/${id}/view`;
    return 1;
  }

  let tree;
  try { tree = await listTree(id, token); } catch (e) { console.error(e.message); process.exit(1); }
  const seen = (brand && readDriveSources(catalogPaths(brand))[id]?.files) || {};
  const media = tree.files.map((f) => ({ ...f, name: withExt(f.name, f.mimeType) })).filter((f) => !f.native && isMedia(f.name));
  const notMedia = tree.files.filter((f) => !media.some((m) => m.id === f.id)).map((f) => f.name);
  const stale = (f) => f.modifiedTime && seen[f.id]?.modifiedTime && f.modifiedTime > seen[f.id].modifiedTime;
  const todo = media.filter((f) => !seen[f.id] || stale(f));
  const mb = (n) => (n == null ? '' : ` (${(n / 1e6).toFixed(1)} MB)`);
  console.log(`"${tree.name}": ${tree.files.length} files · ${todo.length} new · ${media.length - todo.length} already seen · ${notMedia.length} not media`);
  if (dryRun) { for (const f of todo) console.log(`  would download ${f.name}${mb(f.size)}${stale(f) ? ' [changed]' : ''}`); return 0; }

  // A file already in the brand's Playbook (same size) is recorded as that asset, not uploaded again.
  const pb = brand && playbookFor(brand), inPb = new Map(pb ? (await pb.assets()).map((x) => [String(x.size), x.token]) : []);
  const downloaded = [], failed = [];
  let got = 0;
  for (const f of todo) {
    if (maxGb && got >= maxGb * 1e9) { console.log(`  --max-gb ${maxGb} reached: ${todo.length - downloaded.length - failed.length} left for the next run`); break; }
    const file = uniqueName(out, f.name);
    try {
      const { bytes } = await downloadDriveFile(f.id, join(out, file), token);
      downloaded.push({ ...f, size: f.size ?? bytes, file });
      got += bytes;
      const pbToken = inPb.get(String(bytes));
      links[file] = pbToken ? `playbook:${pbToken}` : `https://drive.google.com/file/d/${f.id}/view`;
      console.log(`  ↓ ${f.name}${mb(bytes)}${pbToken ? ' (already in Playbook)' : ''}`);
    } catch (e) { failed.push({ id: f.id, name: f.name, error: e.message }); console.error(`  ✗ ${f.name}: ${e.message}`); }
  }
  writeFileSync(join(out, '.drive-pull.json'), JSON.stringify({ folderId: id, folderName: tree.name, via: token ? 'api' : 'link', listed: media, downloaded, failed, seen: media.length - todo.length, notMedia }, null, 2));
  return downloaded.length;
}

// Air's public share API (no key): fetch each clip's original, not the transcode, from the board
// and every sub-board (a sub-board's clips list only as descendantBoardId of the shared board).
async function pullAir(source, out, { dryRun } = {}) {
  const m = source.match(/air\.inc\/a\/([\w-]+)(?:\/b\/([\w-]+))?/);
  if (!m) { console.error('Air: pass a board share link (app.air.inc/a/<id>[/b/<board id>]).'); process.exit(1); }
  const short = m[1];
  const api = `https://api.air.inc/shorturl/${short}`;
  // A link without /b/ is the shared board itself.
  const boardId = m[2] || (await fetch(api).then(r => r.json()).catch(() => ({}))).data?.id;
  if (!boardId) { console.error('Air: no board behind that link (is it shared by link?)'); process.exit(1); }
  const clips = [];
  for (const board of [boardId, ...(await airSubBoards(api, boardId))]) {
    const scope = board === boardId ? { boardId } : { boardId, descendantBoardId: board };
    for (let cursor = null; ;) {
      const r = await fetch(`${api}/clips/search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ limit: 100, ...scope, ...(cursor && { cursor }) }) });
      if (!r.ok) { console.error(`Air: board listing -> HTTP ${r.status} (is the board shared by link?)`); process.exit(1); }
      const j = await r.json();
      clips.push(...j.data.clips);
      if (!j.pagination?.hasMore) break;
      cursor = j.pagination.cursor;
    }
  }
  console.log(`Air board ${boardId}: ${clips.length} assets`);
  let n = 0;
  for (const c of clips) {
    const name = `${(c.importedName || c.title || c.id).trim()}.${(c.ext || 'bin').toLowerCase()}`;
    if (!isMedia(name) || !c.assets?.original) { console.error(`  skip ${name}: not media`); continue; }
    if (existsSync(join(out, name)) && statSync(join(out, name)).size === c.size) continue; // a re-run fetches only what's missing
    if (dryRun) { console.log(`  would download ${name} (${(c.size / 1e6).toFixed(1)} MB)`); continue; }
    const file = uniqueName(out, name);
    let bytes = 0, err = '';
    try { ({ bytes } = await downloadFile(c.assets.original, join(out, file))); } catch (e) { err = e.message; }
    // A failed upload leaves Air holding part of the original, or none (HTTP 424); its 1080p stream (HLS) is whole.
    if (bytes < c.size) {
      if (!c.assets.video) { console.error(`  ✗ ${name}: ${err || 'original cut off'}`); continue; }
      const r = spawnSync(findBin('ffmpeg'), ['-v', 'error', '-y', '-i', c.assets.video, '-c', 'copy', '-f', 'mp4', join(out, file)], { encoding: 'utf8' });
      if (r.status) { rmSync(join(out, file), { force: true }); console.error(`  ✗ ${name}: original ${err || 'cut off'}, stream failed: ${r.stderr.trim()}`); continue; }
      console.error(`  ! ${name}: Air's original ${err ? `won't download (${err})` : 'is cut off'}; took its 1080p stream. Ask for a re-upload for 4K.`);
    }
    console.log(`  ↓ ${file}`); n++;
  }
  return n;
}

// A Frame.io share link (f.io/<code> or next.frame.io/share/<id>…), no key: the share's own GraphQL API (the web
// viewer's) lists its files and folders and gives each original. Files in folders are named by their folder path
// ("AG028 - V2 - AG028-1.mp4"); a version stack brings every version.
async function pullFrameio(source, out, { dryRun } = {}) {
  const url = (await fetch(source, { method: 'HEAD', redirect: 'follow' }).catch(() => null))?.url || source;
  const share = url.match(/\/share\/([0-9a-f-]{36})/)?.[1];
  if (!share) { console.error('Frame.io: pass a share link (f.io/<code> or next.frame.io/share/<id>).'); process.exit(1); }
  const headers = { 'content-type': 'application/json', 'apollographql-client-name': 'web-app', 'x-frameio-share-authentication': Buffer.from(share).toString('base64') };
  const post = async (query, variables) => {
    const j = await (await fetch('https://api.frame.io/graphql', { method: 'POST', headers, body: JSON.stringify({ query, variables: { s: share, ...variables } }) })).json();
    if (j.errors) { console.error(`Frame.io: ${j.errors[0].message} (is the share link public, with downloads on?)`); process.exit(1); }
    return j.data.share;
  };
  const MEDIA = 'id name ... on VideoAsset { media { filesize original { downloadUrl } } } ... on ImageAsset { media { filesize original { downloadUrl } } } ... on AudioAsset { media { filesize original { downloadUrl } } }';
  const files = [];
  const walk = async (folderId, path) => {
    for (let after = null; ;) {
      const { assets } = await post(`query($s: ID!, $f: ID, $a: String) { share(by: {shareId: $s}) { ... on AssetAggregate { assets(folderId: $f, page: {first: 100, after: $a}) {
        nodes { __typename ${MEDIA} ... on VersionStackAsset { versions { id } } } pageInfo { hasNextPage endCursor } } } } }`, { f: folderId, a: after });
      for (const a of assets.nodes) {
        if (a.__typename === 'FolderAsset') await walk(a.id, [...path, a.name]);
        else if (a.__typename === 'VersionStackAsset') {
          const ids = a.versions.map((v) => v.id);
          const { assets: v } = await post(`query($s: ID!, $ids: [ID!]!, $n: NonNegativeInt!) { share(by: {shareId: $s}) { assets(filter: {assetIds: $ids}, page: {first: $n}) { nodes { ${MEDIA} } } } }`, { ids, n: ids.length });
          v.nodes.forEach((x, i) => files.push({ ...x, path, version: i + 1 }));
        } else files.push({ ...a, path });
      }
      if (!assets.pageInfo.hasNextPage) break;
      after = assets.pageInfo.endCursor;
    }
  };
  await walk(null, []);
  console.log(`Frame.io share ${share}: ${files.length} files`);
  let n = 0;
  for (const f of files) {
    const dot = f.name.lastIndexOf('.'), stem = dot > 0 ? f.name.slice(0, dot) : f.name, ext = dot > 0 ? f.name.slice(dot) : '';
    const name = [...f.path, f.version ? `${stem} v${f.version}${ext}` : f.name].join(' - ').replace(/[/:\\]/g, '_');
    const src = f.media?.original?.downloadUrl;
    if (!isMedia(name) || !src) { console.error(`  skip ${name}: not media`); continue; }
    if (existsSync(join(out, name)) && statSync(join(out, name)).size === f.media.filesize) continue; // a re-run fetches only what's missing
    if (dryRun) { console.log(`  would download ${name} (${(f.media.filesize / 1e6).toFixed(1)} MB)`); continue; }
    const file = uniqueName(out, name);
    try { await downloadFile(src, join(out, file)); } catch (e) { console.error(`  ✗ ${name}: ${e.message}`); continue; }
    console.log(`  ↓ ${file}`); n++;
  }
  return n;
}

// A Figma node link (…/design/<key>/…?node-id=1-2), <WS>_FIGMA_TOKEN: every image placed under the node, as its
// original upload (each once), named after its layer; a node with no images (a logo, a vector) renders as a 4x PNG.
async function pullFigma(source, out, W, { dryRun } = {}) {
  const key = source.match(/figma\.com\/(?:design|file)\/(\w+)/)?.[1], id = new URL(source).searchParams.get('node-id')?.replace('-', ':');
  if (!key || !id) { console.error('Figma: pass a link to a node (right-click it → Copy link to selection).'); process.exit(1); }
  const token = W && wsKey(W, 'FIGMA_TOKEN');
  if (!token) { console.error(`Figma: add ${W || '<WS>'}_FIGMA_TOKEN to .env (Figma → Settings → Security → Personal access tokens, file read).`); process.exit(2); }
  const get = async (path) => {
    let r;
    for (let i = 1; i <= 4; i++) { // waits out Figma's rate limit
      r = await fetch(`https://api.figma.com/v1/${path}`, { headers: { 'X-Figma-Token': token } });
      if (r.status !== 429 || i === 4) break;
      const wait = Math.min(120, Number(r.headers.get('retry-after')) || 30);
      console.error(`Figma rate limit: waiting ${wait} s`);
      await new Promise((res) => setTimeout(res, wait * 1000));
    }
    if (!r.ok) { console.error(`Figma ${path} -> HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`); process.exit(1); }
    return r.json();
  };
  const node = (await get(`files/${key}/nodes?ids=${id}`)).nodes[id]?.document;
  if (!node) { console.error(`Figma: no node ${id} in that file`); process.exit(1); }
  const refs = new Map(); // imageRef → layer name
  const walk = (n) => {
    if (n.visible === false) return;
    for (const f of n.fills || []) if (f.type === 'IMAGE' && f.imageRef && f.visible !== false && !refs.has(f.imageRef)) refs.set(f.imageRef, n.name);
    (n.children || []).forEach(walk);
  };
  walk(node);
  const items = refs.size
    ? Object.entries((await get(`files/${key}/images`)).meta.images).filter(([ref]) => refs.has(ref)).map(([ref, url]) => ({ name: refs.get(ref), url }))
    : [{ name: node.name, url: (await get(`images/${key}?ids=${id}&format=png&scale=4`)).images[id] }];
  console.log(`Figma "${node.name}": ${items.length} ${refs.size ? 'images' : 'render'}`);
  if (dryRun) { for (const it of items) console.log(`  would download ${it.name}`); return 0; }
  let n = 0;
  for (const it of items) {
    const tmp = join(out, `.dl-${n}`);
    try { await downloadFile(it.url, tmp); } catch (e) { console.error(`  ✗ ${it.name}: ${e.message}`); continue; }
    const file = uniqueName(out, `${it.name.replace(/[/:\\]/g, '_').trim()}.${sniffImage(tmp)}`);
    renameSync(tmp, join(out, file));
    links[file] = `https://www.figma.com/design/${key}?node-id=${id.replace(':', '-')}`;
    console.log(`  ↓ ${file}`); n++;
  }
  return n;
}
// An image file's extension from its first bytes (Figma serves originals without one).
function sniffImage(file) {
  const b = readFileSync(file).subarray(0, 12);
  return b[0] === 0x89 ? 'png' : b[0] === 0xff ? 'jpg' : b.toString('latin1', 0, 3) === 'GIF' ? 'gif' : b.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : 'png';
}

// A Playbook board (playbook:<board token>) of the brand's workspace: every asset in it and its sub-boards, as its
// original. Each file's link is playbook:<asset token>, so catalog-media records it there instead of uploading it again.
async function pullPlaybook(source, out, brand, { dryRun } = {}) {
  const pb = brand && playbookFor(brand);
  if (!pb) { console.error('Playbook: pass --brand of a brand with playbook in inputs/uploads.json and <WS>_PLAYBOOK_API_KEY in .env.'); process.exit(2); }
  const assets = (await pb.assets(source.replace(/^playbook:/, ''))).filter((x) => !x.is_group && !x.is_link);
  console.log(`Playbook board: ${assets.length} assets`);
  let n = 0;
  for (const x of assets) {
    const ext = (x.original_extension || '').toLowerCase(), name = `${x.title.replace(/\.\w{2,4}$/, '').replace(/[/:\\]/g, '_')}${ext}`;
    if (!isMedia(name)) { console.error(`  skip ${name}: not media`); continue; }
    if (dryRun) { console.log(`  would download ${name} (${(x.size / 1e6).toFixed(1)} MB)`); continue; }
    const file = uniqueName(out, name);
    try { await pb.download(x.token, join(out, file)); } catch (e) { console.error(`  ✗ ${name}: ${e.message}`); continue; }
    links[file] = `playbook:${x.token}`;
    console.log(`  ↓ ${file}`); n++;
  }
  return n;
}

// Every sub-board id under a shared board, depth first.
async function airSubBoards(api, id) {
  const r = await fetch(`${api}/boards/${id}`);
  if (!r.ok) return [];
  const ids = [];
  for (const b of (await r.json()).data || []) ids.push(b.id, ...(await airSubBoards(api, b.id)));
  return ids;
}

const HELP = `pull-media.mjs — fetch media (folder, Drive, Air board, Frame.io share, Figma node, Playbook board, URL) into a local
cache for catalog-media

  node tools/pull-media.mjs --source "<link|path>" --out <cache dir> [--workspace <WS>] [--brand <dir>] [--max-gb <n>] [--dry-run]
    --source     … | a Figma node link (<WS>_FIGMA_TOKEN): its images' originals, or a 4x PNG of a node without images
                 | playbook:<board token> (needs --brand): the board's originals, recorded as already in Playbook
    --workspace  whose Drive and Figma creds to use (default: from --out or --brand)
    --brand      makes a Drive folder pull incremental (drive-sources.json); the brand whose Playbook to read (a Drive file
                 the same size as one of its assets is recorded as that asset, not uploaded again)
    --max-gb     a Drive folder: stop downloading after about this many GB (the rest come next run)
    --dry-run    list what a Drive, Air, Frame.io, Figma or Playbook pull would download`;

async function pullUrl(source, out) {
  const social = /(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com|facebook\.com)/i.test(source);
  if (social || !/\.\w{2,4}($|\?)/.test(source)) {
    if (!have('yt-dlp')) { console.error('This looks like a page/social link — install yt-dlp to pull it (macOS: brew install yt-dlp · Windows: winget install yt-dlp.yt-dlp).'); process.exit(3); }
    const r = spawnSync(findBin('yt-dlp'), ['-o', join(out, '%(title).80s.%(ext)s'), source], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' });
    if (r.status !== 0) {
      const err = String(r.stderr || r.error || '').trim();
      console.error(/Unsupported URL/i.test(err) ? `No handler for ${new URL(source).host} yet: wire one (skills/pull-media, New service).` : `yt-dlp failed: ${err || `exit ${r.status}`}`);
      process.exit(3);
    }
    return 1;
  }
  try { await downloadFile(source, join(out, uniqueName(out, basename(new URL(source).pathname) || 'download'))); }
  catch (e) { console.error(`fetch ${source} -> ${e.message}`); process.exit(1); }
  return 1;
}

const a = parseArgs(process.argv.slice(2), { flags: ['dry-run'], help: HELP });
const source = a.source || a._[0];
const out = a.out;
if (!source || !out) usage(HELP);
mkdirSync(resolve(out), { recursive: true });
const before = new Set(readdirSync(resolve(out)));
const W = (a.workspace || inferWorkspace(out) || inferWorkspace(source) || (a.brand && inferWorkspace(a.brand)) || '').toUpperCase();
let n = 0;
if (existsSync(source)) n = pullLocal(source, resolve(out));
else if (/drive\.google\.com/.test(source) || driveId(source)) n = await pullDrive(source, resolve(out), W, { brand: a.brand && resolve(a.brand), dryRun: !!a['dry-run'], maxGb: Number(a['max-gb']) || 0 });
else if (/air\.inc\//i.test(source)) n = await pullAir(source, resolve(out), { dryRun: !!a['dry-run'] });
else if (/(^https?:\/\/)?(f\.io|[\w.]*frame\.io)\//i.test(source)) n = await pullFrameio(source, resolve(out), { dryRun: !!a['dry-run'] });
else if (/figma\.com\//i.test(source)) n = await pullFigma(source, resolve(out), W, { dryRun: !!a['dry-run'] });
else if (/^playbook:/.test(source)) n = await pullPlaybook(source, resolve(out), a.brand && resolve(a.brand), { dryRun: !!a['dry-run'] });
else if (/^https?:\/\//.test(source)) n = await pullUrl(source, resolve(out));
else { console.error('Unrecognized source. Use a local path, a Drive link/id, playbook:<board token>, or a URL.'); process.exit(1); }
if (!a['dry-run']) {
  if (!existsSync(source)) for (const f of readdirSync(resolve(out))) if (!before.has(f) && isMedia(f)) links[f] ||= source;
  const file = join(resolve(out), '.links.json');
  if (Object.keys(links).length) writeFileSync(file, JSON.stringify({ ...(existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))), ...links }, null, 2));
  console.log(`pulled ${n} file${n === 1 ? '' : 's'} → ${resolve(out)}`);
  // Footage for an edit: start Studio's light preview copies now, so playback is smooth when the edit opens.
  if (n && !resolve(out).startsWith(tmpdir())) { warmPreviews([resolve(out)]); console.log('making Studio\'s preview copies in the background'); }
}
