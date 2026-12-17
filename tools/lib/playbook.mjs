// playbook.mjs — Playbook (playbook.com) as a brand's store for media originals. The brand's inputs/uploads.json pins
// it: { playbook: { org: "<workspace slug>", board: "<root board token>" } }; the key is <WS>_PLAYBOOK_API_KEY.
// Each catalog record that lives there carries playbook: { token, board }. Nothing here ever deletes.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, closeSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { brandDirFrom, catalogPaths, downloadFile, hashFile, inferBrand, inferWorkspace, mergeRecord, mimeOf, readRecord, readRecords, readUploads, run, sha256, sleep, wsKey } from './catalog.mjs';

const API = 'https://api.playbook.com/v1';

// The brand's Playbook client, or null when the brand or its workspace has none. `p`: any path inside the brand.
export function playbookFor(p) {
  const cfg = readUploads(p).playbook, ws = inferWorkspace(p);
  const key = ws && wsKey(ws, 'PLAYBOOK_API_KEY');
  return cfg?.org && cfg?.board && key ? createPlaybook({ key, org: cfg.org, root: cfg.board }) : null;
}

function createPlaybook({ key, org, root }) {
  // One API call: JSON in and out; waits out the rate limit (120/min) and retries server and network errors.
  async function api(method, path, body) {
    for (let i = 1; ; i++) {
      const r = await fetch(`${API}/${org}/${path}`, { method, headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) })
        .catch((e) => { if (i < 8) return null; throw e; });
      if (!r) { await sleep(Math.min(5000 * 2 ** i, 180e3)); continue; }
      if (r.ok) return r.status === 204 ? null : r.json();
      if (r.status === 402) throw new Error('Playbook: the monthly API quota is used up (resets with the billing month)');
      if ((r.status === 429 || r.status >= 500) && i < 5) { await sleep(1000 * (Number(r.headers.get('retry-after')) || 2 ** i)); continue; }
      throw new Error(`Playbook ${method} ${path} -> HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
    }
  }
  // Every page of a listing.
  async function all(path) {
    const out = [];
    for (let page = 1; ; page++) {
      const j = await api('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      out.push(...j.data);
      if (!j.pagy || page >= j.pagy.total_pages) return out;
    }
  }
  const boardIds = new Map(); // "A / B" → token, per run

  return {
    api,
    // The board at a " / "-separated path under the root (from the workspace's top level when it starts with "/"),
    // made when missing → its token.
    async board(path = '') {
      const top = String(path).trim().startsWith('/');
      let token = top ? null : root;
      const parts = String(path).split('/').map((s) => s.trim()).filter(Boolean);
      for (let i = 0; i < parts.length; i++) {
        const k = `${top ? '/' : ''}${parts.slice(0, i + 1).join(' / ')}`;
        if (!boardIds.has(k)) {
          const kids = await all(token ? `boards/${token}/children` : 'boards');
          const hit = kids.find((b) => b.title.trim().toLowerCase() === parts[i].toLowerCase());
          boardIds.set(k, hit ? hit.token : (await api('POST', 'boards', { title: parts[i], ...(token && { parent_collection_token: token }) })).data.token);
        }
        token = boardIds.get(k);
      }
      return token;
    },
    // Uploads a file into a board → the new asset; with `version` (an asset token), as that asset's new version
    // instead (same token, board and links; the old file stays in its history).
    async upload(file, { board, title = basename(file), description, version } = {}) {
      const size = statSync(file).size, media_type = mimeOf(file);
      // Playbook takes the file's extension from the prepared title, so that one is the file name.
      const prep = (await api('POST', 'assets/upload_prepare', { asset: { title: basename(file), media_type, size } })).data;
      const meta = (pre) => ({ [`${pre}-meta-extension`]: prep.file_extension, ...(prep.encrypted_organization_metadata && { [`${pre}-meta-encrypted-organization-metadata`]: prep.encrypted_organization_metadata }) });
      const put = async (url, start, end, headers = {}) => {
        const r = await fetch(url, { method: 'PUT', headers, body: readRange(file, start, end) });
        if (!r.ok && r.status !== 308) throw new Error(`Playbook upload of ${basename(file)} -> HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
        return r;
      };
      // A piece that fails (a dropped connection, a server error) is sent again, waiting longer each time (~10 min in all).
      const retried = async (send) => { for (let i = 1; ; i++) { try { return await send(); } catch (e) { if (i === 8 || / HTTP 4/.test(e.message)) throw e; await sleep(Math.min(5000 * 2 ** i, 180e3)); } } };
      if (prep.multipart_upload_id) {
        for (const part of [...prep.parts].sort((x, y) => x.part_number - y.part_number)) {
          await retried(() => put(part.url, (part.part_number - 1) * prep.part_size, Math.min(size, part.part_number * prep.part_size)));
        }
      } else if (prep.storage_provider === 'gcs') {
        const open = await fetch(prep.upload_url, { method: 'POST', headers: { 'x-goog-resumable': 'start', 'content-type': media_type, ...meta('x-goog') } });
        if (!open.ok) throw new Error(`Playbook upload of ${basename(file)}: session -> HTTP ${open.status}`);
        // In 16 MiB pieces (a multiple of 256 KiB, as GCS asks); each but the last answers 308 with what it holds so far,
        // where a retry picks up.
        const session = open.headers.get('location'), CHUNK = 16 * 2 ** 20;
        if (!size) await put(session, 0, 0, { 'content-type': 'text/plain', 'content-range': 'bytes */0' });
        for (let at = 0; at < size;) {
          at = await retried(async () => {
            const q = await fetch(session, { method: 'PUT', headers: { 'content-range': `bytes */${size}` } });
            if (q.ok) return size; // all there already
            const held = /bytes=0-(\d+)/.exec(q.headers.get('range') || ''), from = held ? +held[1] + 1 : 0, end = Math.min(size, from + CHUNK);
            if (from >= size) return size;
            await put(session, from, end, { 'content-type': 'text/plain', 'content-range': `bytes ${from}-${end - 1}/${size}` });
            return end;
          });
        }
      } else await retried(() => put(prep.upload_url, 0, size, { 'content-type': media_type, ...meta('x-amz') }));
      if (version) return (await api('PATCH', `assets/${version}`, { asset: { create_version: true, signed_gcs_id: prep.signed_gcs_id, multipart_upload_id: prep.multipart_upload_id || undefined, media_type } })).data;
      return (await api('POST', 'assets/upload_complete', { asset: { signed_gcs_id: prep.signed_gcs_id, multipart_upload_id: prep.multipart_upload_id || undefined, title, description, media_type, size, collection_token: board } })).data;
    },
    // Sets an asset's title, description and own tags (tags replace the asset's own).
    update: (token, asset) => api('PATCH', `assets/${token}`, { asset }),
    // Downloads an asset's original, byte for byte.
    async download(token, dest) {
      const { data } = await api('GET', `assets/${token}/download`);
      return downloadFile(data.raw_url || data.url, dest);
    },
    // Every asset in a board and its sub-boards.
    // A board's assets, its sub-boards' too; with no board, the whole workspace's.
    assets: (board) => all(board ? `assets?collection_token=${board}&nested_assets=true` : 'assets'),
  };
}

// The catalog record of a media original (inputs/media/<id>_…) that lives in Playbook, else null.
export function inPlaybook(abs) {
  const id = basename(abs).match(/^(\d{5})_/)?.[1];
  if (!id || !/\/inputs\/media\/[^/]+$/.test(abs.replace(/\\/g, '/'))) return null;
  const rec = readRecord(catalogPaths(abs), id);
  return rec?.file?.name === basename(abs) && rec.playbook?.token ? rec : null;
}

// What Playbook shows for a record: its title, its description (the analysis, products, people) and its tags.
function assetText(rec) {
  const descriptor = rec.file.name.replace(/^\d+_/, '').replace(/\.\w+$/, '').replace(/-/g, ' ');
  const lines = [rec.analysis, rec.products?.length && `Products: ${rec.products.join(', ')}`, rec.people?.length && `People: ${rec.people.join(', ')}`];
  return { title: `${rec.id} ${descriptor}`, description: lines.filter(Boolean).join('\n\n'), tags: [...new Set([...(rec.products || []), ...(rec.tags || [])])] };
}

// Uploads every original marked for Playbook and not there yet (playbook.board, no token; only `ids` when given), then
// writes each described record's title, description and tags onto its asset when they changed. → { uploaded, updated, failed }.
export async function syncToPlaybook(paths, { ids } = {}) {
  const pb = playbookFor(paths.media);
  const out = { uploaded: 0, updated: 0, failed: [] };
  if (!pb) return out;
  for (const rec of readRecords(paths).filter((r) => r.playbook && r.status !== 'lost')) {
    try {
      let { token, board, synced } = rec.playbook;
      if (!token) {
        if (ids && !ids.includes(rec.id)) continue;
        const file = join(paths.media, rec.file.name);
        if (!existsSync(file)) continue;
        ({ token } = await pb.upload(file, { board: await pb.board(board), title: assetText(rec).title }));
        mergeRecord(paths, { id: rec.id, playbook: { ...rec.playbook, token } });
        out.uploaded++;
      }
      if (!rec.analysis) continue;
      // An asset someone else put in Playbook (adopted) keeps its own title.
      const { title, ...rest } = assetText(rec), text = rec.playbook.adopted ? rest : { title, ...rest };
      const hash = sha256(JSON.stringify(text)).slice(0, 16);
      if (hash === synced) continue;
      await pb.update(token, text);
      mergeRecord(paths, { id: rec.id, playbook: { ...rec.playbook, token, synced: hash } });
      out.updated++;
    } catch (e) { out.failed.push(`${rec.id}: ${e.message}`); }
  }
  return out;
}

// A brand whose uploads.json says playbook.sync syncs through Playbook instead of R2 (sync-brand.mjs uses this as its
// store, with R2's listWithMeta, get, putFile and remove, plus flush to send what put and remove queued). Playbook
// counts every call and never deletes, so light files travel in packages (one .tar.gz per area, a new version each
// push) and each heavy file is one asset (ADPK / files, titled by its path). One manifest asset (<Brand>-sync.json)
// lists every file: { files: { rel: { md5, size, at, pack | token } }, packs: { name: { token, sha256 } } }, its own
// sha256 in its description. Asset tokens are cached in the brand's .playbook-sync.json.
const stores = new Map(); // brand dir → its store, per process
export function syncStoreFor(p) {
  if (!readUploads(p).playbook?.sync) return null;
  const pb = playbookFor(p), dir = brandDirFrom(p);
  if (!pb) throw new Error(`${inferBrand(p)} syncs through Playbook: add ${inferWorkspace(p)}_PLAYBOOK_API_KEY to .env`);
  if (!stores.has(dir)) stores.set(dir, packedStore(pb, dir));
  return stores.get(dir);
}

// The package a light file travels in.
export function packOf(rel) {
  const m = rel.match(/^outputs\/(\d+)_[^/]+\//) || rel.match(/^inputs\/media\/_catalog\/([^/]+)\/(\d{3})\d\d/) || rel.match(/^inputs\/sources\/([^/]+)\//);
  if (!m) return rel.startsWith('inputs/media/_catalog/') ? 'catalog' : rel.split('/')[0];
  return rel.startsWith('outputs/') ? `ad-${m[1]}` : m[2] ? `catalog-${m[1]}-${m[2]}` : `sources-${m[1]}`;
}

function packedStore(pb, brandDir) {
  const brand = basename(brandDir), NAME = `${brand}-sync.json`, cacheFile = join(brandDir, '.playbook-sync.json');
  const cache = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {};
  const remember = (k, v) => { cache[k] = v; writeFileSync(cacheFile, JSON.stringify(cache, null, 1)); };
  const tmp = mkdtempSync(join(tmpdir(), 'pb-sync-'));
  process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
  const board = async (k, path) => cache[k] || (remember(k, await pb.board(path)), cache[k]);
  // An asset's bytes into dest, checked against what they should hash to: a version just uploaded can take a moment to serve.
  async function fetchChecked(token, dest, want, algo = 'sha256') {
    for (let i = 0; ; i++) {
      await pb.download(token, dest);
      if (!want || (await hashFile(dest, algo)) === want) return dest;
      if (i === 11) throw new Error(`Playbook served an older copy of ${basename(dest)}: run again in a minute`);
      await sleep(10000);
    }
  }
  const opened = new Map(); // pack → its unpacked dir, for the manifest loaded
  let man = null, loadedAt = 0;
  async function load(fresh) { // read again after a minute, for a long-running process (Studio)
    if (man && !fresh && Date.now() - loadedAt < 60e3) return man;
    loadedAt = Date.now(); opened.clear();
    let token = cache.manifest, info = token && await pb.api('GET', `assets/${token}`).catch(() => null);
    if (!info) {
      token = (await pb.assets(await board('board', 'ADPK / sync'))).find((x) => x.title === NAME)?.token;
      info = token && await pb.api('GET', `assets/${token}`);
      if (token) remember('manifest', token);
    }
    const want = info?.data.description?.match(/[0-9a-f]{64}/)?.[0];
    man = info ? JSON.parse(readFileSync(await fetchChecked(token, join(tmp, NAME), want), 'utf8')) : { files: {}, packs: {} };
    return man;
  }
  const unpack = (name) => {
    if (!opened.has(name)) opened.set(name, (async () => {
      const p = man.packs[name], dir = join(tmp, name);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      if (p) run('tar', ['-xzf', await fetchChecked(p.token, join(tmp, `${name}.tar.gz`), p.sha256), '-C', dir]);
      return dir;
    })());
    return opened.get(name);
  };
  const relOfKey = (key) => key.slice(key.indexOf('/') + 1);
  const queued = new Map(); // rel → local file to send, or null to drop
  const upload = async (file, title, token, boardKey, boardPath) => (await pb.upload(file, token ? { version: token } : { board: await board(boardKey, boardPath), title })).token;

  return {
    async listWithMeta() {
      const { files } = await load();
      return Object.entries(files).map(([rel, f]) => ({ key: `${brand}/${rel}`, etag: f.md5, size: f.size, lastModified: f.at }));
    },
    async get(key) {
      const rel = relOfKey(key), f = (await load()).files[rel];
      if (!f) return null;
      if (f.token) return readFileSync(await fetchChecked(f.token, join(tmp, `${f.md5}${extname(rel)}`), f.md5, 'md5'));
      const file = join(await unpack(f.pack), rel);
      return existsSync(file) ? readFileSync(file) : null;
    },
    async putFile(key, file) { queued.set(relOfKey(key), file); },
    async remove(key) { queued.set(relOfKey(key), null); },
    // Sends what was queued: heavy files as assets, each touched package rebuilt over its cloud copy, then the manifest,
    // read again just before so a push that finished meanwhile keeps its entries.
    async flush(isHeavy) {
      if (!queued.size) return;
      const m = await load(true), at = new Date().toISOString(), packs = new Set();
      // A heavy file sent by a push that stopped before its manifest went up (same path and size) isn't sent again.
      const sentBefore = [...queued].some(([rel, file]) => file && isHeavy(rel) && !m.files[rel]) &&
        new Map((await pb.assets(await board('files', 'ADPK / files'))).map((x) => [x.title, x]));
      for (const [rel, file] of queued) {
        if (!file) { const f = m.files[rel]; if (f?.pack) packs.add(f.pack); delete m.files[rel]; continue; }
        const md5 = await hashFile(file, 'md5'), size = statSync(file).size;
        if (isHeavy(rel)) {
          const old = !m.files[rel] && sentBefore.get(rel);
          m.files[rel] = { md5, size, at, token: old?.size === size ? old.token : await upload(file, rel, m.files[rel]?.token || old?.token, 'files', 'ADPK / files') };
          continue;
        }
        m.files[rel] = { md5, size, at, pack: packOf(rel) };
        packs.add(packOf(rel));
      }
      // A package sent by a push that stopped before its manifest went up is reused, as a new version.
      const stray = [...packs].some((n) => !m.packs[n]) && new Map((await pb.assets(await board('board', 'ADPK / sync'))).map((x) => [x.title, x.token]));
      for (const name of packs) {
        const dir = await unpack(name);
        m.packs[name] ||= stray.get(`${brand}-${name}.tar.gz`) && { token: stray.get(`${brand}-${name}.tar.gz`) };
        for (const [rel, file] of queued) if (file && m.files[rel]?.pack === name) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); copyFileSync(file, join(dir, rel)); }
        const keep = Object.keys(m.files).filter((r) => m.files[r].pack === name && existsSync(join(dir, r)));
        const tgz = join(tmp, `${brand}-${name}.tar.gz`), list = join(tmp, `${name}.list`);
        writeFileSync(list, keep.map((r) => `${r}\n`).join(''));
        rmSync(tgz, { force: true });
        run('tar', ['-czf', tgz, '-C', dir, '-T', list]);
        m.packs[name] = { token: await upload(tgz, basename(tgz), m.packs[name]?.token, 'board', 'ADPK / sync'), sha256: await hashFile(tgz) };
      }
      const sent = Object.fromEntries([...queued.keys()].map((rel) => [rel, m.files[rel]])), packed = Object.fromEntries([...packs].map((n) => [n, m.packs[n]]));
      const latest = await load(true);
      for (const [rel, f] of Object.entries(sent)) if (f) latest.files[rel] = f; else delete latest.files[rel];
      Object.assign(latest.packs, packed);
      const out = join(tmp, NAME), text = JSON.stringify(latest);
      writeFileSync(out, text);
      const token = await upload(out, NAME, cache.manifest, 'board', 'ADPK / sync');
      remember('manifest', token);
      await pb.update(token, { description: `ADPK sync manifest for ${brand}: what tools/sync-brand.mjs reads. ${sha256(text)}` });
      queued.clear(); opened.clear();
    },
  };
}

// A file's bytes [start, end) as a Buffer (parts are at most a few hundred MB).
function readRange(file, start, end) {
  const buf = Buffer.alloc(end - start), fd = openSync(file, 'r');
  try { readSync(fd, buf, 0, buf.length, start); } finally { closeSync(fd); }
  return buf;
}
