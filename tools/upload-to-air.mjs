// upload-to-air.mjs — upload approved ad files to a sub-board of an Air.inc board and share it by link.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { request } from 'node:https';
import { basename, extname } from 'node:path';
import { inferWorkspace, parseArgs, die, markSent, mimeOf, readUploads, sleep, usage, wsKey } from './lib/catalog.mjs';
import { fetchMissing } from './lib/r2.mjs';

const HELP = `upload-to-air.mjs — upload approved ad files to <parent board> / <board> on Air and share the board by link

  node tools/upload-to-air.mjs [--list [--parent <boardId>]] [--confirm] [--create] [--replace] <spec.json | Workspace>
  node tools/upload-to-air.mjs --rename "<new board title>" [--confirm] <spec.json>
    --list     the parent board's sub-boards (titles, ids); writes nothing
    (plain)    plan: the board, each file (skipped when a same-named one is on the board), the share link; writes nothing
    --confirm  upload the new files and get (or make) the board's share link; re-runs never duplicate
    --create   allow creating a missing board (ask the user first)
    --replace  delete each board file that has a new file's name or "<code> (n)", then upload the new one
               (a re-export after delivery; ask the user first)
    --rename   the board takes the new title and each file its new code and rest ("<code> (1)_ <rest>": what follows
               the board title's code), e.g. once a card's File name gets its last number; plan first, --confirm writes

Spec: skills/upload-ads; the workspace comes from its path. Place = spec.air { parentBoardId, board }
over the brand's inputs/uploads.json "air" entry; board (the sub-board's exact title) defaults to spec.name.
Files = spec.images. Keys: <WS>_AIR_API_KEY, <WS>_AIR_WORKSPACE_ID. Notes sentTo.air (the internal link)
and sentTo.airShare (the share link) on the ad's record.`;
const args = parseArgs(process.argv.slice(2), { flags: ['list', 'confirm', 'create', 'replace'], help: HELP });
const target = args._[0];
if (!target) usage(HELP);

const isSpec = existsSync(target) && target.endsWith('.json');
const spec = isSpec ? JSON.parse(readFileSync(target, 'utf8')) : {};
const W = isSpec ? inferWorkspace(target) : target;
if (!W) die('Could not determine the workspace (the spec must sit under workspaces/<Workspace>/<Brand>/).');
const key = wsKey(W, 'AIR_API_KEY'), wid = wsKey(W, 'AIR_WORKSPACE_ID');
if (!key || !wid) die(`Workspace ${W} has no Air configured (set ${W.toUpperCase()}_AIR_API_KEY and ${W.toUpperCase()}_AIR_WORKSPACE_ID in .env).`);
const place = { ...(isSpec ? readUploads(target).air : {}), ...spec.air };

// Air's API: at most 15 requests a second; on 429, wait and retry.
let last = 0;
async function air(path, method = 'GET', body) {
  for (let i = 0; ; i++) {
    await sleep(Math.max(0, last + 70 - Date.now())); last = Date.now();
    const r = await fetch('https://api.air.inc/v1' + path, {
      method, body: body && JSON.stringify(body),
      headers: { 'x-api-key': key, 'x-air-workspace-id': wid, ...(body && { 'Content-Type': 'application/json' }) },
    });
    if (r.status === 429 && i < 6) { await sleep((Number(r.headers.get('retry-after')) || 2 ** i) * 1000); continue; }
    const text = await r.text();
    let j; try { j = JSON.parse(text); } catch { j = { message: text }; }
    if (!r.ok) throw Object.assign(new Error(`Air ${method} ${path} → ${[r.status, j.code, j.message].filter(Boolean).join(' ')}`), { status: r.status, code: j.code });
    return j;
  }
}
async function allOf(path) {
  const out = [];
  let cursor;
  do {
    const r = await air(`${path}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    out.push(...(r.data || []));
    cursor = r.pagination?.hasMore ? r.pagination.cursor : null;
  } while (cursor);
  return out;
}
const children = (id) => allOf(`/boards?parentBoardId=${id}`);
const shareLink = async (id) => ((await air(`/boards/${id}/share-links`)).data || [])[0];
const boardUrl = (b) => `https://app.air.inc/b/${b.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${b.id}`;
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

const parentId = args.parent || place.parentBoardId;
if (!parentId) die('No parent board: set air.parentBoardId in the spec or the brand\'s inputs/uploads.json, or pass --parent.');
const parent = await air(`/boards/${parentId}`).catch((e) => die(`parent board ${parentId}: ${e.message}`));

if (args.list) {
  console.log(`workspace: ${W} | parent: ${parent.title} (${parent.id})\n`);
  const kids = await children(parent.id);
  if (!kids.length) console.log('  (no sub-boards)');
  for (const k of kids) console.log(`  ${k.title}  (${k.id})`);
  console.log(`\nPin the parent in inputs/uploads.json: { "air": { "parentBoardId": "${parent.id}" } }`);
  process.exit(0);
}

if (!isSpec) usage(HELP);
const title = place.board || spec.name;
if (!title) die('Spec needs air.board (the sub-board title) or name.');

// A title's code ("2611-V100-12" of "2611-V100-12 _ Topic _ …"; ends at "-" until it has its last number) and the rest.
const codeOf = (t) => t.match(/^[^\s_(]+/)?.[0] || '';
const restOf = (t) => t.slice(codeOf(t).length).replace(/^\s*_\s*/, '');
if (args.rename) {
  const to = String(args.rename), board = (await children(parent.id)).find((b) => b.title === title);
  if (!board) die(`No board "${title}" under ${parent.title}.`);
  // Each file keeps what sits between its code and the rest (its " (1)_ "), with the new code and rest around it.
  const retitle = (t) => {
    if (!t.startsWith(codeOf(title))) return null;
    const mid = t.slice(codeOf(title).length), at = mid.indexOf(restOf(title));
    return codeOf(to) + (at >= 0 && restOf(title) ? mid.slice(0, at) + restOf(to) : mid);
  };
  const files = (await allOf(`/assets?parentBoardId=${board.id}`)).map((a) => ({ id: a.id, v: a.coverVersion, to: retitle(a.coverVersion?.title || '') }));
  console.log(`workspace: ${W} | Air: ${parent.title}\n  board  ${title}\n      →  ${to}`);
  for (const f of files) console.log(f.to && f.to !== f.v.title ? `  file   ${f.v.title}\n      →  ${f.to}` : `  keep   ${f.v.title}`);
  if (!args.confirm) { console.log('\nPLAN ONLY — nothing written. Re-run with --confirm to rename.'); process.exit(0); }
  await air(`/boards/${board.id}`, 'PATCH', { title: to });
  for (const f of files) if (f.to && f.to !== f.v.title) await air(`/assets/${f.id}/versions/${f.v.id}`, 'PATCH', { title: f.to });
  markSent(target, spec, 'air', boardUrl({ ...board, title: to }));
  console.log(`done → ${boardUrl({ ...board, title: to })}\nSet the spec's air.board to the new title.`);
  process.exit(0);
}
const files = spec.images || [];
await fetchMissing(files); // freed here (sync-brand --free): back from the bucket
const missing = files.filter((f) => !existsSync(f));
if (missing.length) die(`Missing local file(s): ${missing.join(', ')}`);
const big = files.filter((f) => statSync(f).size >= 5e9);
if (big.length) die(`Air takes files under 5 GB here: ${big.map((f) => basename(f)).join(', ')}`);

let board = (await children(parent.id)).find((b) => b.title === title);
const assets = board ? await allOf(`/assets?parentBoardId=${board.id}`) : [];
const names = (a) => [a.coverVersion?.fileName, a.coverVersion?.title].map((n) => `${n}.${a.coverVersion?.ext}`); // a renamed file keeps its old fileName
const onBoard = new Set(assets.flatMap(names));
// --replace: a board file with a new one's name or "<code> (n)" goes, so the new one takes its place.
const tag = (n) => n.match(/^.*?\(\d+\)/)?.[0];
const old = args.replace ? assets.filter((a) => files.some((f) => names(a).includes(basename(f)) || (tag(basename(f)) && tag(basename(f)) === tag(names(a)[1])))) : [];
const todo = args.replace ? files : files.filter((f) => !onBoard.has(basename(f)));
const link = board && await shareLink(board.id);

console.log(`workspace: ${W} | Air: ${parent.title} / ${title}`);
console.log(board ? `  board exists (${board.id})` : `  create board${args.create ? '' : ' (needs --create)'}`);
for (const a of old) console.log(`  delete ${names(a)[1]}`);
for (const f of files) console.log(`  ${todo.includes(f) ? 'upload' : 'skip (already on the board)'}  ${basename(f)}  ${mb(statSync(f).size)}`);
console.log(`  share link: ${link ? `${link.url}${link.active ? '' : ' (INACTIVE: turn it on in Air)'}` : 'create one'}`);

if (!args.confirm) { console.log('\nPLAN ONLY — nothing written. Re-run with --confirm to upload.'); process.exit(0); }
if (!board && !args.create) die(`Board "${title}" is missing under ${parent.title}. Re-run with --create to create it (ask the user first).`);

// PUT the bytes to the presigned URL, streamed (videos run to hundreds of MB).
const put = (url, file, mime, size) => new Promise((ok, fail) => {
  const req = request(url, { method: 'PUT', headers: { 'Content-Type': mime, 'Content-Length': size } }, (res) => {
    res.resume();
    res.on('end', () => (res.statusCode < 300 ? ok() : fail(new Error(`upload ${basename(file)} → HTTP ${res.statusCode}`))));
  });
  req.on('error', fail);
  createReadStream(file).on('error', fail).pipe(req);
});

board ||= await air('/boards', 'POST', { title, parentBoardId: parent.id });
for (const a of old) { await air(`/assets/${a.id}`, 'DELETE'); console.log(`  deleted ${names(a)[1]}`); }
for (const f of todo) {
  const name = basename(f), size = statSync(f).size, mime = mimeOf(f);
  const up = await air('/uploads', 'POST', { fileName: name.replace(/\.[^.]+$/, ''), ext: extname(name).slice(1), size, mime, parentBoardId: board.id });
  await put(up.uploadUrl, f, mime, size);
  console.log(`  uploaded ${name}`);
}
const share = link || await air(`/boards/${board.id}/share-links`, 'POST', {})
  .catch((e) => (e.status === 409 ? shareLink(board.id) : Promise.reject(e))); // SHARE_LINK_ALREADY_EXISTS
markSent(target, spec, 'air', boardUrl(board));
markSent(target, spec, 'airShare', share.url);
console.log(`done → ${boardUrl(board)}\nshare: ${share.url}`);
