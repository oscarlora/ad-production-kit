// providers.mjs — the locked model list, sunra.ai (the generation provider) with the optional fal.ai
// and Vercel AI Gateway fallbacks, per-workspace keys, reference hosting and saving results, shared by
// generate-*.mjs.
//
// Submit once: when a provider returns a task id, poll it to the end (a second submission is a second
// charge).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { brandDirFrom, extForMime, failure, inferBrand, inferWorkspace, loadEnv, mimeOf, sleep, wsKey } from './catalog.mjs';
import { fetchMissing, r2FromEnv } from './r2.mjs';

// The only models tools accept by name. sunra = its sunra.ai id (tools add /<operation>; doc = its page,
// with the request shapes and limits each tool follows); fal = its fal.ai endpoint per sunra operation
// (schemas: https://fal.ai/models/<endpoint>/api); gateway = its AI Gateway id. fal and gateway are set
// only where that catalog carries the same model (and only there does it run); fallback = the model to
// switch to when this one can't do the job (only the user switches).
const model = (kind, sunra, more = {}) => ({ kind, sunra, ...more, doc: `https://sunra.ai/models/${sunra}` });
const falAt = (base, ops) => Object.fromEntries(Object.entries(ops).map(([op, path]) => [op, path ? `${base}/${path}` : base]));
const VIDEO_OPS = { 'text-to-video': 'text-to-video', 'image-to-video': 'image-to-video', 'reference-to-video': 'reference-to-video' };
export const MODELS = {
  'gpt-image-2.6': model('image', 'openai/gpt-image-2.6-flare', {
    fal: falAt('openai/gpt-image-2.6/flare', { 'text-to-image': 'text-to-image', 'image-editing': 'edit' }),
    gateway: 'openai/gpt-image-2.6-flare', fallback: 'nano-banana-2.1',
  }),
  'nano-banana-2.1': model('image', 'google/gemini-nano-banana-2.1', {
    fal: falAt('google/nano-banana-2.1', { 'text-to-image': '', 'image-editing': 'edit' }), gateway: 'google/gemini-nano-banana-2.1',
  }),
  'nano-banana-3': model('image', 'google/gemini-nano-banana-3', {
    fal: falAt('google/nano-banana-3', { 'text-to-image': '', 'image-editing': 'edit' }), gateway: 'google/gemini-nano-banana-3',
  }),
  // fal's is the US-hosted build of the same model.
  'seedance-2.5': model('video', 'bytedance/seedance-2.5', {
    fal: falAt('bytedance/seedance-2.5/us', { ...VIDEO_OPS, 'draft-to-video': 'draft/complete' }), gateway: 'bytedance/seedance-2.5',
  }),
  'gemini-omni-1.2-flash': model('video', 'google/gemini-omni-1.2-flash', {
    fal: falAt('google/gemini-omni-flash/v1.2', { ...VIDEO_OPS, 'video-to-video': 'edit' }), fallback: 'seedance-2.5',
  }),
  'minimax-h3-max': model('video', 'minimax/minimax-h3-max', { fal: falAt('minimax/h3-max', VIDEO_OPS), fallback: 'seedance-2.5' }),
  'heygen-video-1': model('video', 'heygen/heygen-video-1', { fallback: 'seedance-2.5' }),
  'muse-video-2': model('video', 'meta/muse-video-2', { fallback: 'seedance-2.5' }),
  'gemini-3.8-flash-tts': model('speech', 'google/gemini-3.8-flash-tts', {
    fal: falAt('google/gemini-3.8-flash-tts', { 'text-to-speech': '', 'text-to-dialogue': '' }), gateway: 'google/gemini-3.8-flash-tts',
  }),
};

const modelNames = (kind) => Object.keys(MODELS).filter((m) => MODELS[m].kind === kind);
const fallbackHint = (name) => (MODELS[name]?.fallback ? ` Fallback: --model ${MODELS[name].fallback} (ask the user first).` : '');

// --model, or --unlisted-model: a raw sunra id sent as-is with --model's request shape, unchecked.
export function pickModel(args, kind, fallbackName) {
  const name = String(args.model || fallbackName);
  if (!MODELS[name] || MODELS[name].kind !== kind) throw userError(`--model must be ${modelNames(kind).join(' | ')} (got "${name}").`);
  const raw = args['unlisted-model'];
  if (!raw) return { name, ...MODELS[name] };
  if (raw === true) throw userError('--unlisted-model needs a sunra model id.');
  console.error(`WARN: unlisted model ${raw} — sent to sunra as-is with ${name}'s request shape; nothing is checked.`);
  return { name: String(raw), kind, sunra: String(raw), shape: name, unlisted: true };
}

// An error whose message is the whole story: errorText prints it without a stack.
export const userError = (message) => Object.assign(new Error(message), { quiet: true });
// Marks a failure before anything was generated, so the next provider may run; blocked(why) is one
// found locally (a request that provider can't take), before anything is uploaded.
const preSubmit = (e) => Object.assign(e instanceof Error ? e : new Error(String(e)), { preSubmit: true });
export const blocked = (why) => preSubmit(userError(why));
const firstLine = (m) => String(m || '').replace(/\x1b\[[0-9;]*m/g, '').split('\n')[0];
// Our own and the Gateway's errors print without a stack.
export const errorText = (e) => (e?.quiet || /^Gateway/.test(e?.name || '') ? `${e.name && e.name !== 'Error' ? e.name + ': ' : ''}${e.message}` : e?.stack || String(e));

// In fallback order.
const PROVIDER_KEY = { sunra: 'SUNRA_API_KEY', fal: 'FAL_KEY', gateway: 'AI_GATEWAY_API_KEY' };
const PROVIDER_NAME = { sunra: 'sunra', fal: 'fal.ai', gateway: 'the AI Gateway' };

// Only the inferred workspace's <WS>_* keys are used (no shared fallback). Sets the unprefixed names
// the clients read; returns { W, keys } (key presence).
export function workspaceKeys(paths, from = '--out') {
  const ws = [paths].flat().filter(Boolean).map((p) => inferWorkspace(String(p))).find(Boolean);
  if (!ws) throw userError(`Could not infer the workspace from ${from} (expected workspaces/<Workspace>/...).`);
  const W = ws.toUpperCase();
  const keys = {};
  for (const [q, name] of Object.entries(PROVIDER_KEY)) keys[q] = !!(process.env[name] = wsKey(W, name) || '');
  return { W, keys };
}

// --num and --timeout, as every generate-*.mjs reads them; runHelp is their --help lines, with
// --unlisted-model (unless unlisted is false) and --provider, plus the lines of the fallbacks' limits
// (providers: a line or a list of them); envHelp the key line.
export const runOpts = (args, timeout) => ({ num: Math.max(1, parseInt(args.num || '1', 10)), timeout: parseInt(args.timeout || String(timeout), 10) });
export const runHelp = (timeout, { num = 'Variations (default 1)', providers = '', unlisted = true } = {}) => [
  `  --num <n>                ${num}`,
  `  --timeout <seconds>      Max wait per task (default ${timeout})`,
  ...(unlisted ? [
    "  --unlisted-model <id>    A sunra model id outside the list, sent as-is with --model's request shape",
    "                           and no checks. Only with the user's yes",
  ] : []),
  '  --provider <p>           sunra | fal | gateway: force one. By default sunra; a request it rejects',
  '                           before generating goes on to fal.ai (<WS>_FAL_KEY), then the AI Gateway',
  '                           (<WS>_AI_GATEWAY_API_KEY), each only where it carries the model',
  ...[providers].flat().filter(Boolean).map((line) => `                           ${line}`),
].join('\n');
export const envHelp = (from = '--out') => `Env: <WORKSPACE>_SUNRA_API_KEY (fallbacks: _FAL_KEY, _AI_GATEWAY_API_KEY); the workspace comes from ${from}.`;

// sunra, then fal, then the AI Gateway, each when it carries the model and the workspace has its key; a
// fallback runs only when the one before it rejects the request before generating. `blocker` = why
// sunra can't take this request (checked locally, so nothing is uploaded); the runners throw
// blocked(why). --provider forces one. Returns { results, provider }.
export async function runProviders({ entry, provider = 'auto', ws, blocker, out, ...run }) {
  const p = String(provider).toLowerCase();
  const names = Object.keys(PROVIDER_KEY);
  if (p !== 'auto' && !names.includes(p)) throw userError(`--provider must be ${names.join(' | ')} (got "${provider}").`);
  const carries = (q) => run[q] && entry[q];
  const keyed = (q) => process.env[PROVIDER_KEY[q]];
  const first = p === 'auto' ? 'sunra' : p;
  if (!carries(first)) throw userError(`${entry.name} isn't on ${PROVIDER_NAME[first]}.`);
  if (!keyed(first)) throw userError(`Workspace ${ws} has no ${first} key. Add ${ws}_${PROVIDER_KEY[first]}=... to .env.`);
  const chain = p !== 'auto' ? [p] : names.filter((q) => carries(q) && keyed(q));
  if (out) markGenerating(out, entry.name);
  for (const [i, q] of chain.entries()) {
    try {
      if (q === 'sunra' && blocker) throw blocked(`${entry.name} on sunra: ${blocker}.`);
      return { results: await run[q](), provider: q };
    } catch (e) {
      if (!e?.preSubmit) throw e;
      const next = chain[i + 1];
      if (!next) throw userError(`${e.message}${entry.unlisted ? '' : fallbackHint(entry.name)}`);
      console.error(`note      ${q} rejected it before generating (${firstLine(e.message).slice(0, 160)}) — using ${PROVIDER_NAME[next]}.`);
    }
  }
}

// Retry a submit that failed before the job was accepted; `fatal` errors throw at once.
// Never wrap a poll in this: that would be a second paid generation.
export async function retryTransient(submit, what = 'submit') {
  for (let attempt = 1; ; attempt++) {
    try { return await submit(); }
    catch (e) {
      if (e?.fatal || attempt >= 3) throw e;
      console.error(`  ${what} failed (attempt ${attempt}/3): ${firstLine(e.message)} — retrying...`);
      await sleep(3000);
    }
  }
}

// ---------- Gateway ----------
// Imported lazily so the sunra path needs no npm install. Node's fetch drops a request after 5 min of
// silence, too short for video renders, hence the undici agent. Call sites pass maxRetries: 0: an SDK
// retry after a timeout is a second paid generation.
export async function gatewayClient(apiKey, timeoutSec = 1800) {
  let ai, createGateway;
  try { ai = await import('ai'); ({ createGateway } = await import('@ai-sdk/gateway')); }
  catch { throw new Error('The Gateway needs the AI SDK — run `npm install` in the repo root.'); }
  let fetchImpl;
  try {
    // undici's own fetch: its Agent can't drive Node's bundled (older) undici.
    const { Agent, fetch: undiciFetch } = await import('undici');
    const dispatcher = new Agent({ headersTimeout: timeoutSec * 1000, bodyTimeout: timeoutSec * 1000 });
    fetchImpl = (url, init) => undiciFetch(url, { ...init, dispatcher });
  } catch { /* undici missing: default fetch timeouts */ }
  return { ai, gw: createGateway({ apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) }) };
}

// Unsupported settings are warnings on the Gateway, not errors.
export function logGatewayWarnings(warnings) {
  for (const w of warnings || []) console.error(`WARN: gateway ${w.feature || w.setting || w.type}: ${w.details || w.message || ''}`.trim());
}

// A local reference as a public URL for the Gateway: a 1-hour signed R2 URL (uploaded first if R2
// doesn't have it), or, for a workspace without R2, sunra's file hosting.
export async function presignRef(refPath, contextPath) {
  if (/^https?:\/\//i.test(refPath)) return refPath;
  const abs = resolve(refPath);
  if (!existsSync(abs)) throw userError(`reference not found: ${refPath}`);
  const brandDir = brandDirFrom(contextPath);
  const workspace = inferWorkspace(brandDir);
  const brand = inferBrand(brandDir);
  const r2 = workspace && r2FromEnv(loadEnv(), workspace);
  if (!r2) {
    if (process.env.SUNRA_API_KEY) return sunraUpload(abs);
    throw userError(`Local references need a public URL: add R2 or a sunra key for workspace ${workspace || '?'}, or pass an https URL.`);
  }
  const rel = relative(brandDir, abs).replace(/\\/g, '/');
  if (!brand || rel.startsWith('../') || rel === '..')
    throw userError(`Local references must live inside ${brandDir} to get a signed R2 URL; move/catalog the file there or pass an https URL.`);
  const key = `${brand}/${rel}`;
  if (!(await r2.head(key))) {
    console.error(`not yet in R2, uploading ${basename(abs)} (${key})`);
    await r2.putFile(key, abs, mimeOf(abs));
  }
  const url = r2.presignGet(key, 3600);
  console.error(`presigned ${basename(abs)} from R2`);
  return url;
}

// One job on provider q (sunra | fal): <entry.sunra>/<op>, or entry.fal[op].
export const queueJob = (q, entry, op, input, timeoutSec, opts) =>
  (q === 'fal' ? falJob(entry.fal[op], input, timeoutSec, opts) : sunraJob(`${entry.sunra}/${op}`, input, timeoutSec, opts));

// One at a time, so the hosted URLs keep the refs' order.
export async function uploadAll(refs, upload = sunraUpload) {
  const urls = [];
  for (const r of refs) urls.push(await upload(r));
  return urls;
}

// A local file the upload needs (a URL passes through as-is), else null.
async function localRef(refPath) {
  if (/^https?:\/\//i.test(refPath)) return null;
  const abs = resolve(refPath);
  await fetchMissing(abs);
  if (!existsSync(abs)) throw userError(`reference not found: ${refPath}`);
  return abs;
}

// ---------- sunra.ai ----------
// Plain REST (https://docs.sunra.ai/multimodal/queue.md). A submit answered with a 4xx made no
// prediction; a failed prediction is never billed. Uploads are public and never expire.
export async function sunra(path, { body, ...opts } = {}) {
  const res = await fetch(`https://api.sunra.ai/v1${path}`, {
    ...opts, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    headers: { Authorization: `Key ${process.env.SUNRA_API_KEY}`, 'Content-Type': 'application/json', ...opts.headers },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(userError(`sunra ${path} -> HTTP ${res.status} ${json.error?.code || ''}: ${json.error?.message || JSON.stringify(json)}`), { status: res.status });
  return json;
}

// A local file hosted at a public URL: initiate returns where to PUT it, with the same content type
// (sunra: https://docs.sunra.ai/platform/file-upload.md, keeping only the name's extension; fal: as
// @fal-ai/client's storage does it). Each try gets 60 s (more for a big file at 0.5 MB/s); a dropped or stalled one is
// tried again, up to 3 times. Nothing is billed before the job is submitted.
async function hostFile(refPath, initiate) {
  const abs = await localRef(refPath);
  if (!abs) return refPath;
  const type = mimeOf(abs), bytes = await readFile(abs);
  const ms = Math.max(60_000, (bytes.length / 5e5) * 1000);
  const file_url = await retryTransient(async () => {
    const signal = AbortSignal.timeout(ms);
    try {
      const { upload_url, file_url } = await initiate({ file_name: `ref${extname(abs).toLowerCase()}`, content_type: type }, signal);
      const put = await fetch(upload_url, { method: 'PUT', headers: { 'Content-Type': type }, body: bytes, signal });
      if (!put.ok) throw Object.assign(new Error(`upload failed for ${refPath}: HTTP ${put.status}`), { status: put.status });
      return file_url;
    } catch (e) {
      if (e.name === 'TimeoutError') throw new Error(`upload of ${basename(abs)} stalled for ${Math.round(ms / 1000)} s`);
      if (e.status >= 400 && e.status < 500 && e.status !== 429) e.fatal = true;
      throw e;
    }
  }, `upload of ${basename(abs)}`);
  console.error(`uploaded  ${basename(abs)} -> ${file_url}`);
  return file_url;
}
export const sunraUpload = (refPath) => hostFile(refPath, (body, signal) => sunra('/storage/upload/initiate', { body, signal }));
export const falUpload = (refPath) => hostFile(refPath, (body, signal) => fal('https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3', { body, signal }));

// One prediction on <model>/<operation>, polled to the end; returns the model's output object (its
// schema: the model's API tab on sunra.ai). A bad key stops here; another 4xx on submit, or a failed
// schema check, counts as pre-submit.
// A prediction that ran, then failed as invalid_input, is resubmitted once: sunra rejects a valid input that way now and
// then (Seedance 2.5 at 720p with a video reference), and a failed prediction bills nothing.
// task: an already-submitted prediction's request_id, to wait for and fetch instead of submitting (generate-video --task).
export async function sunraJob(path, input, timeoutSec, { pollMs = 5000, retried = false, task } = {}) {
  const id = task || await retryTransient(async () => {
    try { return (await sunra(`/queue/${path}`, { body: input })).request_id; }
    catch (e) {
      if (e.status >= 400 && e.status < 500 && e.status !== 429) Object.assign(e.status === 401 ? e : preSubmit(e), { fatal: true });
      throw e;
    }
  });
  if (!id) throw new Error(`sunra ${path} returned no request_id`);
  console.error(`task      ${path} -> ${id}`);
  noteTask(id);
  const deadline = Date.now() + timeoutSec * 1000;
  let ran = false;
  for (;;) {
    // A status call that fails on the network or the server is retried: the prediction keeps running.
    const s = await sunra(`/queue/requests/${id}/status`).catch((e) => {
      if (e.status && e.status < 500 && e.status !== 429) throw e;
      console.error(`  ${id} status check failed (${firstLine(e.message)}) — retrying`);
      return {};
    });
    if (s.status === 'COMPLETED') {
      if (!s.success) {
        const err = s.error || {};
        const fail = userError(`sunra ${id} failed: ${err.message || 'unknown'} (${[err.code, err.reason].filter(Boolean).join(', ')})`);
        if (ran && !retried && err.code === 'invalid_input' && err.reason !== 'input_validation_failed') {
          console.error(`  ${firstLine(fail.message)} — not billed; resubmitting once`);
          return sunraJob(path, input, timeoutSec, { pollMs, retried: true });
        }
        throw err.reason === 'input_validation_failed' ? preSubmit(fail) : fail;
      }
      const out = await sunra(`/queue/requests/${id}`);
      const usd = parseFloat(s.billing?.amount ?? out?.billing?.amount);
      if (Number.isFinite(usd)) spent.usd += usd, spent.known = true;
      console.error(`done      ${id}${Number.isFinite(usd) ? `  $${usd}` : ''}`);
      return out;
    }
    if (s.status === 'CANCELED') throw userError(`sunra ${id} was canceled`);
    if (s.status === 'IN_PROGRESS') ran = true;
    if (Date.now() > deadline) throw new Error(`sunra ${id} timed out after ${timeoutSec}s (status=${s.status}); it may still finish and bill — check sunra's dashboard before resubmitting`);
    console.error(`  ${id} ${s.status || 'pending'}${s.queue_position ? ` (queue ${s.queue_position})` : ''}`);
    await sleep(pollMs);
  }
}

// ---------- fal.ai ----------
// The queue API (https://fal.ai/docs/documentation/model-apis/inference/queue.md). Only successful
// outputs are billed. Inputs are checked on the runner, so a bad one comes back as the result's 422.
// x-app-fal-disable-fallback keeps fal from swapping in another model.
async function fal(url, { body, ...opts } = {}) {
  const res = await fetch(url, {
    ...opts, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    headers: { Authorization: `Key ${process.env.FAL_KEY}`, 'Content-Type': 'application/json', ...opts.headers },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = json.detail;
    const why = typeof d === 'string' ? d : Array.isArray(d) ? d.map((x) => `${(x.loc || []).slice(1).join('.')}: ${x.msg}`).join('; ') : json.error?.message || JSON.stringify(json);
    throw Object.assign(userError(`fal ${new URL(url).pathname} -> HTTP ${res.status}: ${why}`), { status: res.status, json });
  }
  return json;
}

// One request on a fal endpoint, polled to the end; returns the model's output. A bad key or a locked
// account (403) stops here; another 4xx on submit, or the model's 422 on the input (not a
// content-policy refusal), counts as pre-submit.
export async function falJob(endpoint, input, timeoutSec, { pollMs = 5000 } = {}) {
  const req = await retryTransient(async () => {
    try { return await fal(`https://queue.fal.run/${endpoint}`, { body: input, headers: { 'x-app-fal-disable-fallback': 'true' } }); }
    catch (e) {
      if (e.status >= 400 && e.status < 500 && e.status !== 429) Object.assign(e.status === 401 || e.status === 403 ? e : preSubmit(e), { fatal: true });
      throw e;
    }
  });
  const id = req.request_id;
  if (!id) throw new Error(`fal ${endpoint} returned no request_id`);
  console.error(`task      ${endpoint} -> ${id}`);
  noteTask(id);
  const deadline = Date.now() + timeoutSec * 1000;
  for (;;) {
    // A status or result call that fails on the network (or a status call on the server) is retried: the request keeps running.
    const s = await fal(req.status_url).catch((e) => {
      if (e.status && e.status < 500 && e.status !== 429) throw e;
      console.error(`  ${id} status check failed (${firstLine(e.message)}) — retrying`);
      return {};
    });
    if (s.status === 'COMPLETED') {
      const out = await fal(req.response_url).catch((e) => {
        if (!e.status) { console.error(`  ${id} result fetch failed (${firstLine(e.message)}) — retrying`); return null; }
        throw e.status === 422 && !/content_policy/.test(JSON.stringify(e.json)) ? preSubmit(e) : e;
      });
      if (out) { console.error(`done      ${id}`); return out; }
    }
    if (Date.now() > deadline) throw new Error(`fal ${id} timed out after ${timeoutSec}s (status=${s.status}); it may still finish and bill — check https://fal.ai/dashboard/requests before resubmitting`);
    console.error(`  ${id} ${s.status || 'pending'}${s.queue_position ? ` (queue ${s.queue_position})` : ''}`);
    await sleep(pollMs);
  }
}

// n calls of fn at once (one per variation), flattened: a task may return a list.
export const times = async (n, fn) => (await Promise.all(Array.from({ length: n }, fn))).flat();

// ---------- saving results ----------
// foo.png + index 1 -> foo_2.png
export const suffixed = (p, i) => (i === 0 ? p : join(dirname(p), `${basename(p, extname(p))}_${i + 1}${extname(p)}`));

async function writeAs(outPath, ext, bytes) {
  const finalPath = `${outPath.replace(/\.[^./]+$/, '')}.${ext}`;
  await mkdir(dirname(resolve(finalPath)), { recursive: true });
  await writeFile(resolve(finalPath), bytes);
  return finalPath;
}

// A result's bytes and extension. The extension follows the actual bytes (from the content type, else
// the URL; '' if neither says): providers may return jpg for a png request.
export async function fetchResult(url) {
  const res = await fetch(url);
  if (!res.ok) throw userError(`download ${url} -> HTTP ${res.status}`);
  const ext = extForMime(res.headers.get('content-type')) || extname(new URL(url).pathname).slice(1).toLowerCase();
  return { bytes: Buffer.from(await res.arrayBuffer()), ext };
}
export async function downloadTo(url, outPath, { fallbackExt, transform = (b) => b } = {}) {
  const { bytes, ext } = await fetchResult(url);
  return writeAs(outPath, ext || fallbackExt, transform(bytes));
}

// Results are URLs (sunra, fal) or { bytes, mediaType | ext } (Gateway). Prints "Saved: <path>" per file.
export async function saveResults(results, out, { fallbackExt, transform = (b) => b } = {}) {
  const saved = [];
  for (const [i, r] of results.entries()) {
    const path = typeof r === 'string'
      ? await downloadTo(r, suffixed(out, i), { fallbackExt, transform })
      : await writeAs(suffixed(out, i), r.ext || extForMime(r.mediaType) || fallbackExt, transform(Buffer.from(r.bytes)));
    console.log('Saved: ' + path);
    saved.push(path);
  }
  return saved;
}

// A path relative to its brand folder when it is in one (URLs and other paths as given).
export const brandRel = (p) => (/^https?:\/\//i.test(p) || !inferBrand(p) ? p : relative(brandDirFrom(p), resolve(p)).replace(/\\/g, '/'));

// A file's sidecar: gen/<stem>.gen.json in its folder, so the folder holds only media (older ones sit beside the file).
// studio/lib/server/workflow.js and edit.js follow the same rule.
export const sidecarOf = (p) => join(dirname(p), 'gen', basename(p).replace(/\.[^.]+$/, '') + '.gen.json');
// While a render runs, its out file's sidecar says so ({ status: 'generating', model, at, pid, task }) for Studio.
// writeSidecars replaces it on success; a failed run leaves { status: 'failed', error } (or the sidecar it had).
// studio/lib/server/workflow.js reads it.
let marker = null;
export function markGenerating(out, model) {
  const side = resolve(sidecarOf(out));
  const prev = existsSync(side) ? readFileSync(side, 'utf8') : null;
  marker = { side, data: { status: 'generating', model, at: new Date().toISOString(), pid: process.pid } };
  mkdirSync(dirname(side), { recursive: true });
  writeFileSync(side, JSON.stringify(marker.data, null, 2) + '\n');
  process.on('exit', (code) => {
    try {
      if (!marker || !existsSync(side) || JSON.parse(readFileSync(side, 'utf8')).pid !== process.pid) return;
      if (code === 0) rmSync(side);
      else writeFileSync(side, prev ?? JSON.stringify({ ...marker.data, status: 'failed', error: failure.message || `exited with code ${code}` }, null, 2) + '\n');
    } catch {}
  });
}
const noteTask = (task) => {
  if (!marker) return;
  marker.data.task = task;
  try { writeFileSync(marker.side, JSON.stringify(marker.data, null, 2) + '\n'); } catch {}
};
export const findSidecar = (p) => [sidecarOf(p), p.replace(/\.[^./]+$/, '') + '.gen.json'].find((s) => existsSync(s));

// What this run's sunra jobs billed (USD), until writeSidecars splits it over the files saved.
const spent = { usd: 0, known: false };

// A sidecar for each saved file, read by the Studio. Ref paths are brand-relative when possible.
// each[i] adds fields to saved[i]'s sidecar only; cost: the run's billed USD, split evenly over the files.
export async function writeSidecars(saved, { tool, model, provider, params = {}, refs = [], prompt, each = [] }) {
  const cost = spent.known && saved.length ? +(spent.usd / saved.length).toFixed(4) : undefined;
  Object.assign(spent, { usd: 0, known: false });
  const common = {
    tool, model, provider, at: new Date().toISOString(), ...(cost != null && { cost }),
    params: Object.fromEntries(Object.entries(params).filter(([, v]) => v != null && v !== '')),
    refs: refs.map(({ role, path }) => ({ role, path: brandRel(String(path)) })),
    prompt,
  };
  marker = null;
  for (const [i, p] of saved.entries()) {
    const side = resolve(sidecarOf(p));
    await mkdir(dirname(side), { recursive: true })
      .then(() => writeFile(side, JSON.stringify({ ...common, ...each[i] }, null, 2) + '\n'))
      .catch((e) => console.error(`WARN: no sidecar for ${p}: ${e.message}`)); // never fail a paid generation over it
  }
}
