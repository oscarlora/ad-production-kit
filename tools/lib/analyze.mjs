// analyze.mjs — the media catalog's JSON calls: Gemini 3.6 Flash on sunra.ai (<WS>_SUNRA_API_KEY), media
// sent inline. When sunra still fails after its retries, that one call goes to Gemini Flash Lite on the
// Vercel AI Gateway (<WS>_AI_GATEWAY_API_KEY).
import { readFileSync } from 'node:fs';
import { inferWorkspace, sleep, wsKey } from './catalog.mjs';
import { PUBLIC_BUCKETS } from './r2.mjs';
import { gatewayClient } from './providers.mjs';

export const ANALYSIS_MODEL = 'gemini-3-6-flash';
const SUNRA_MODEL = 'google/gemini-3.6-flash';
const FALLBACK_MODEL = 'google/gemini-3.1-flash-lite';
// Media travels inline (base64, +33%); sunra rejects bodies over 64 MB.
export const INLINE_MAX = 14 * 1024 * 1024;

// This process's spend: sunra calls (billed per token, shown in its dashboard) and Gateway fallback USD.
export const spend = { sunra: 0, usd: 0 };
export const spendText = () => `${spend.sunra} sunra calls${spend.usd ? ` + $${spend.usd.toFixed(4)} AI Gateway` : ''}`;

// A public workspace (the shared library) has no keys of its own: it pays with ADPK_KEYS_FROM's, set on the user's yes.
const payerOf = (anyPath) => { const ws = inferWorkspace(anyPath); return PUBLIC_BUCKETS[ws] ? process.env.ADPK_KEYS_FROM : ws; };
const keyFor = (payer, suffix) => (payer && wsKey(payer, suffix)) || '';
export function analysisKeys(anyPath) {
  const p = payerOf(anyPath);
  return { sunra: keyFor(p, 'SUNRA_API_KEY'), gateway: keyFor(p, 'AI_GATEWAY_API_KEY') };
}
export function requireKeys(anyPath) {
  const keys = analysisKeys(anyPath);
  if (!keys.sunra) {
    if (PUBLIC_BUCKETS[inferWorkspace(anyPath)]) console.error('The Shared library has no keys: ask the user which workspace pays, then rerun with ADPK_KEYS_FROM=<WS>.');
    else console.error(`No sunra key: add ${inferWorkspace(anyPath).toUpperCase() || '<WS>'}_SUNRA_API_KEY=... to .env (https://sunra.ai/dashboard/api-tokens).`);
    process.exit(2);
  }
  return keys;
}

// How a workspace's media is described: 'local' (default; the agent, from what this computer makes of each file —
// analyze-media) or 'gemini' (<WS>_ANALYSIS=gemini: Gemini, below).
export const analysisMode = (anyPath) => (String(wsKey(inferWorkspace(anyPath) || '_', 'ANALYSIS') || '').toLowerCase() === 'gemini' ? 'gemini' : 'local');

export const filePart = (path, mime) => ({ inline_data: { mime_type: mime, data: readFileSync(path).toString('base64') } });

// Network errors, 429/5xx and malformed JSON are worth a retry; a reply cut off at the output limit is not.
const fail = (msg, retry) => Object.assign(new Error(msg), { retry });

// sunra's OpenAI-style chat API (https://docs.sunra.ai/llm/chat.md), streamed: its edge drops a request
// that is silent for ~2 minutes. Media goes as data URLs, audio as input_audio.
async function sunraCall(key, { parts, schema, temperature, maxOutputTokens }) {
  const content = parts.map((p) => {
    if (p.text != null) return { type: 'text', text: p.text };
    const { mime_type: mime, data } = p.inline_data;
    if (mime.startsWith('audio/')) return { type: 'input_audio', input_audio: { data, format: mime === 'audio/mpeg' ? 'mp3' : mime.split('/')[1] } };
    const type = mime.startsWith('video/') ? 'video_url' : 'image_url';
    return { type, [type]: { url: `data:${mime};base64,${data}` } };
  });
  let res, raw;
  try {
    res = await fetch('https://api-llm.sunra.ai/v1/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: SUNRA_MODEL, stream: true, temperature, messages: [{ role: 'user', content }],
        response_format: { type: 'json_schema', json_schema: { name: 'reply', schema } },
        ...(maxOutputTokens ? { max_completion_tokens: maxOutputTokens } : {}),
      }),
      signal: AbortSignal.timeout(600_000),
    });
    raw = await res.text();
  } catch (e) { throw fail(`sunra: ${e.cause?.message || e.message}`, true); }
  if (!res.ok) throw fail(`sunra: HTTP ${res.status} ${raw.slice(0, 200)}`, res.status === 429 || res.status >= 500);
  spend.sunra++;
  let text = '', finish = '';
  for (const line of raw.split('\n')) {
    const d = line.startsWith('data:') ? line.slice(5).trim() : '';
    if (!d || d === '[DONE]') continue;
    let j; try { j = JSON.parse(d); } catch { throw fail(`sunra: unreadable stream chunk ${d.slice(0, 120)}`, true); }
    if (j.error) throw fail(`sunra: ${j.error.message || JSON.stringify(j.error)}`, true);
    text += j.choices?.[0]?.delta?.content || '';
    finish = j.choices?.[0]?.finish_reason || finish;
  }
  return { text, cut: finish === 'length' };
}

async function viaGateway(key, { parts, schema, temperature, maxOutputTokens }) {
  const { ai, gw } = await gatewayClient(key);
  const content = parts.map((p) => (p.text != null ? { type: 'text', text: p.text } : { type: 'file', data: p.inline_data.data, mediaType: p.inline_data.mime_type }));
  const { output, providerMetadata } = await ai.generateText({
    model: gw(FALLBACK_MODEL), output: ai.Output.object({ schema: ai.jsonSchema(schema) }),
    messages: [{ role: 'user', content }], temperature, maxOutputTokens, maxRetries: 2,
  });
  spend.usd += +(providerMetadata?.gateway?.cost ?? 0);
  return output;
}

// → { out, model }. Up to TRIES calls on sunra with a backoff, then the Gateway when the workspace has its
// key. An unparseable reply throws "unparseable JSON".
const TRIES = 3;
export async function generateJSON(keys, { parts, schema, temperature = 0, maxOutputTokens }) {
  const req = { parts, schema, temperature, maxOutputTokens };
  let err = new Error('no sunra key for the analysis');
  for (let attempt = 1; keys.sunra && attempt <= TRIES; attempt++) {
    try {
      const { text, cut } = await sunraCall(keys.sunra, req);
      let json; try { json = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw fail(`sunra: unparseable JSON reply${cut ? ' (cut off at the output limit)' : ''}`, !cut); }
      return { out: fit(Array.isArray(json) && schema.type === 'object' ? json[0] : json, schema), model: ANALYSIS_MODEL };
    } catch (e) {
      err = e;
      if (!e.retry || attempt === TRIES) break;
      console.error(`${e.message} — retrying sunra (${attempt}/${TRIES - 1})`);
      await sleep(2000 * 2 ** attempt);
    }
  }
  if (!keys.gateway) throw err;
  console.error(`${err.message} — falling back to the AI Gateway (${FALLBACK_MODEL})`);
  return { out: await viaGateway(keys.gateway, req), model: FALLBACK_MODEL };
}

// Replies don't always keep to the schema: coerce them to it (numbers from
// "20.6s" or "1:05", safe defaults for missing fields, `scene_id` read as `index`).
function fit(v, s) {
  if (s.type === 'object') {
    const o = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    return Object.fromEntries(Object.entries(s.properties).map(([k, p]) => [k, fit(o[k] ?? (k === 'index' ? o.scene_id : undefined), p)]));
  }
  if (s.type === 'array') return Array.isArray(v) ? v.map((x) => fit(x, s.items)) : [];
  if (s.type === 'number' || s.type === 'integer') {
    const n = typeof v === 'string' && v.includes(':') ? v.split(':').reduce((a, x) => a * 60 + parseFloat(x), 0) : parseFloat(v);
    return Number.isFinite(n) ? (s.type === 'integer' ? Math.round(n) : n) : 0;
  }
  if (s.type === 'boolean') return v === true || v === 'true';
  return v == null ? '' : String(v);
}
