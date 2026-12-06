#!/usr/bin/env node
// check-keys.mjs — do a workspace's sunra and fal keys work? Also lists its other keys, by name only.

import { die, loadEnv, parseArgs, usage } from './lib/catalog.mjs';
import { sunra } from './lib/providers.mjs';

const HELP = `check-keys.mjs — check a workspace's keys (from .env)

  node tools/check-keys.mjs <WS>

Checks <WS>_SUNRA_API_KEY with sunra.ai (free; sunra shows no balance) and, when set, <WS>_FAL_KEY
with fal.ai (free; shows its balance), then lists which other <WS>_* keys are set, by name only. Exits 1
when the sunra key is missing or either key doesn't work.`;

const args = parseArgs(process.argv.slice(2), { help: HELP });
const ws = String(args._[0] || '');
if (!ws) usage(HELP);
const W = ws.toUpperCase();
const env = loadEnv();
const name = `${W}_SUNRA_API_KEY`;
if (!env[name]) {
  const named = Object.keys(env).filter((k) => k.endsWith('_SUNRA_API_KEY') && env[k]);
  die(`${name} isn't set in .env. ` + (named.length
    ? `Found ${named.join(', ')}: the name must start with the workspace folder's name in capitals, ${name}.`
    : 'Get a key at https://sunra.ai/dashboard/api-tokens and paste it after the =.'));
}

process.env.SUNRA_API_KEY = env[name];
// Asking for a request that doesn't exist: 404 with a good key, 401 with a bad one.
const status = await sunra('/queue/requests/pd_adpk_key_check/status').then(() => 200, (e) => e.status || e.message);
if (status !== 404) die(`sunra.ai didn't accept ${name} (${status === 401 ? 'invalid key' : status}): check it's pasted whole, from https://sunra.ai/dashboard/api-tokens.`);
console.log('sunra.ai key works (its balance shows at https://sunra.ai/dashboard).');

// fal's balance: 401 with a bad key, 403 with a good one that may not read billing.
const fal = `${W}_FAL_KEY`;
if (env[fal]) {
  const res = await fetch('https://api.fal.ai/v1/account/billing?expand=credits', { headers: { Authorization: `Key ${env[fal]}` } });
  const credits = res.ok && (await res.json().catch(() => ({}))).credits;
  if (res.status === 401) { console.error(`fal.ai didn't accept ${fal}: check it's pasted whole, from https://fal.ai/dashboard/keys.`); process.exitCode = 1; }
  else if (res.ok || res.status === 403) console.log(`fal.ai key works${credits ? ` (balance ${credits.current_balance} ${credits.currency})` : ' (its balance shows at https://fal.ai/dashboard/billing)'}.`);
  else { console.error(`fal.ai key check failed: HTTP ${res.status}.`); process.exitCode = 1; }
}
const others = Object.keys(env).filter((k) => k.startsWith(`${W}_`) && ![name, fal].includes(k) && env[k]);
console.log(others.length ? `Also set: ${others.join(', ')}` : 'No other keys yet (each step that needs one says so).');
