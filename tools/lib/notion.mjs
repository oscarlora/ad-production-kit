// notion.mjs — shared Notion helpers: token, API caller, paging, Ads Board resolution, property values.
// Optional per workspace: <WS>_NOTION_TOKEN in .env.
import { readUploads, wsKey } from './catalog.mjs';

// Exits with setup help when the workspace has no token.
export function notionClient(workspace) {
  const W = (workspace || '').toUpperCase();
  if (!W) { console.error('Could not determine the workspace (need a path under workspaces/<Workspace>/<Brand>/, or pass <Workspace>).'); process.exit(1); }
  const token = wsKey(W, 'NOTION_TOKEN');
  if (!token) { console.error(`Workspace ${W} has no Notion configured (set ${W}_NOTION_TOKEN in .env). Notion is only for workspaces that review on Notion.`); process.exit(1); }
  const headers = { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28' };
  const api = (p, method = 'GET', body) =>
    fetch('https://api.notion.com/v1' + p, { method, headers: { ...headers, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json());
  return { headers, api };
}

// Every result of a paged endpoint: a POST pages through `body`, a GET through the query string.
// Throws on a Notion error (its `code` kept).
export async function allPages(api, path, body) {
  const out = [];
  let cursor;
  do {
    const r = body
      ? await api(path, 'POST', { ...body, page_size: 100, ...(cursor && { start_cursor: cursor }) })
      : await api(`${path}${path.includes('?') ? '&' : '?'}page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`);
    if (r.object === 'error') throw Object.assign(new Error(`${r.code} — ${r.message}`), { code: r.code });
    out.push(...(r.results || []));
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out;
}

export const plain = (rt) => (rt || []).map((t) => t.plain_text).join('');
export const titleOf = (d) => plain(d.title);

// A board's properties ({ <name>: { type, … } }), and the first one with this lower-case name and/or type.
export const getSchema = async (api, dbId) => (await api(`/databases/${dbId}`)).properties || {};
export const findProp = (schema, name, type) => Object.entries(schema).find(([n, d]) => (!name || n.toLowerCase() === name) && (!type || d.type === type))?.[0];

// The board lookup for a brand: the spec's board/boardId, else the one pinned in the brand's
// inputs/uploads.json, else a search on spec.brand. `brandPath` is any path inside the brand, or null.
export const boardQuery = (spec, brandPath) => (spec.board || spec.boardId || !brandPath ? spec : { ...spec, ...readUploads(brandPath).notion });

// boardId wins; else a database titled with `board` or `brand`, preferring an exact title, then a
// single "Ads Board". id is null when no single board matched.
export async function resolveBoard(api, { boardId, board, brand }) {
  if (boardId) { const db = await api(`/databases/${boardId}`); return { id: boardId, title: titleOf(db), candidates: [db] }; }
  const term = (board || brand || '').toLowerCase();
  if (!term) throw new Error('need boardId, board, or brand');
  const s = await api('/search', 'POST', { filter: { property: 'object', value: 'database' }, page_size: 100 });
  const all = (s.results || []).filter((d) => titleOf(d).toLowerCase().includes(term));
  let cands = all;
  const exact = cands.filter((d) => titleOf(d).toLowerCase() === term);
  if (exact.length === 1) cands = exact;
  if (cands.length > 1) { const ads = cands.filter((d) => /ads board/i.test(titleOf(d))); if (ads.length === 1) cands = ads; }
  return cands.length === 1 ? { id: cands[0].id, title: titleOf(cands[0]), candidates: all } : { id: null, title: null, candidates: all };
}

// Notion caps one text object at 2000 characters, so longer text goes in pieces.
export const rt = (s) => (String(s).match(/[\s\S]{1,2000}/g) || ['']).map((content) => ({ type: 'text', text: { content } }));
const many = (v) => (Array.isArray(v) ? v : [v]);
const dashless = (id) => String(id || '').replace(/-/g, '');
// A page id from a Notion page URL or an id, else null.
export const notionId = (s) => (String(s).match(/^https?:\/\/\S*?([0-9a-f]{32})(?:[?#/]|$)/i)
  || String(s).match(/^([0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12})$/i))?.[1].replace(/-/g, '') || null;
const pageTitle = (p) => plain(Object.values(p.properties || {}).find((x) => x.type === 'title')?.title);

// A person by id, name or email: the workspace's members, then (guests aren't listed) the people on the board's latest
// 500 cards, newest first, stopping at the first match.
const people = new Map();
let seenBoard;
async function personId(api, who, boardId) {
  const w = String(who).toLowerCase().replace(/^@/, '');
  if (/^[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}$/.test(w)) return w;
  const add = (list) => list.forEach((u) => u.type === 'person' && people.set(u.id, u));
  const find = () => [...people.values()].filter((u) => u.name?.toLowerCase() === w || u.person?.email?.toLowerCase() === w);
  if (!people.size) add(await allPages(api, '/users'));
  if (!find().length && boardId && seenBoard !== boardId) {
    seenBoard = boardId;
    let cursor;
    for (let i = 0; i < 5 && !find().length; i++) {
      const q = await api(`/databases/${boardId}/query`, 'POST', { sorts: [{ timestamp: 'created_time', direction: 'descending' }], page_size: 100, ...(cursor && { start_cursor: cursor }) });
      add((q.results || []).flatMap((pg) => Object.values(pg.properties).flatMap((x) => (x.type === 'people' ? x.people : []))));
      if (!q.has_more) break;
      cursor = q.next_cursor;
    }
  }
  const hits = find();
  if (hits.length !== 1) throw new Error(hits.length ? `"${who}" matches ${hits.length} people; use their email` : `no workspace member named "${who}"`);
  return hits[0].id;
}

// The page `v` (a URL, an id, or its exact title) in database `dbId`.
const dbs = {};
async function relatedPage(api, dbId, v) {
  const db = (dbs[dbId] ||= await api(`/databases/${dbId}`));
  if (db.object === 'error') throw new Error(`can't read the related database (${db.message}); share it with the integration`);
  const id = notionId(v);
  if (id) {
    const p = await api(`/pages/${id}`);
    if (p.object === 'error') throw new Error(`no page ${v}`);
    if (dashless(p.parent?.database_id) !== dashless(dbId)) throw new Error(`"${pageTitle(p)}" is not in ${titleOf(db)}`);
    return p.id;
  }
  const tp = findProp(db.properties, null, 'title');
  const q = async (f) => (await api(`/databases/${dbId}/query`, 'POST', { filter: { property: tp, title: f }, page_size: 100 })).results || [];
  let hits = await q({ equals: String(v) });
  const near = hits.length ? [] : await q({ contains: String(v) });
  if (!hits.length) hits = near.filter((p) => pageTitle(p).toLowerCase() === String(v).toLowerCase());
  if (hits.length === 1) return hits[0].id;
  if (hits.length) throw new Error(`${hits.length} pages in ${titleOf(db)} are titled "${v}"; use the page URL`);
  throw new Error(`no page titled "${v}" in ${titleOf(db)}${near.length ? ` (close: ${near.slice(0, 5).map(pageTitle).join(' | ')})` : ''}`);
}

// A board property's write value for `value`, checked against the board's schema (def); throws on a bad value.
// title/rich_text: text · select/status: an option · multi_select: options · date: "today" or ISO · url · checkbox ·
// number · people: names or emails (guests: as seen on board boardId's cards) · relation: page URLs, ids or titles in the related database.
export async function propValue(api, def, value, boardId) {
  const opts = (def[def.type]?.options || []).map((o) => o.name);
  const pick = (v) => { if (!opts.includes(String(v))) throw new Error(`"${v}" is not an option (${opts.join(', ')})`); return { name: String(v) }; };
  switch (def.type) {
    case 'title': case 'rich_text': return { [def.type]: rt(value) };
    case 'select': case 'status': return { [def.type]: pick(value) };
    case 'multi_select': return { multi_select: many(value).map(pick) };
    case 'url': return { url: String(value) };
    case 'checkbox': if (typeof value !== 'boolean') throw new Error('needs true or false'); return { checkbox: value };
    case 'number': if (value === '' || Number.isNaN(Number(value))) throw new Error(`"${value}" is not a number`); return { number: Number(value) };
    case 'date': {
      const d = value === 'today' ? new Date().toLocaleDateString('en-CA') : String(value);
      if (!/^\d{4}-\d{2}-\d{2}/.test(d) || Number.isNaN(Date.parse(d))) throw new Error(`"${value}" is not "today" or an ISO date`);
      return { date: { start: d } };
    }
    case 'people': return { people: await Promise.all(many(value).map(async (v) => ({ id: await personId(api, v, boardId) }))) };
    case 'relation': return { relation: await Promise.all(many(value).map(async (v) => ({ id: await relatedPage(api, def.relation.database_id, v) }))) };
    default: throw new Error(`a ${def.type} property can't be set`);
  }
}

// A page property's value as text: formula results, rollups, and related pages by title included.
export async function propText(api, p) {
  const v = p?.[p?.type];
  if (v == null) return '';
  switch (p.type) {
    case 'title': case 'rich_text': return plain(v);
    case 'select': case 'status': return v.name;
    case 'multi_select': return v.map((o) => o.name).join(', ');
    case 'date': return [v.start, v.end].filter(Boolean).join(' → ');
    case 'people': case 'created_by': case 'last_edited_by': return many(v).map((u) => u.name || u.id).join(', ');
    case 'relation': return (await Promise.all(v.map(async (r) => pageTitle(await api(`/pages/${r.id}`))))).join(', ');
    case 'files': return v.map((f) => f.name).join(', ');
    case 'unique_id': return v.number == null ? '' : `${v.prefix ? `${v.prefix}-` : ''}${v.number}`;
    case 'formula': case 'rollup': {
      const x = v[v.type];
      if (v.type === 'array') return (await Promise.all(x.map((i) => propText(api, i)))).join(', ');
      return x && typeof x === 'object' ? [x.start, x.end].filter(Boolean).join(' → ') : String(x ?? '');
    }
    default: return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}
