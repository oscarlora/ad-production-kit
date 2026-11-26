#!/usr/bin/env node
// generate-sfx.mjs — isolated sound effects with ElevenLabs on sunra.ai (two takes per run).

import { die, parseArgs, usage } from './lib/catalog.mjs';
import { envHelp, errorText, runHelp, runOpts, runProviders, saveResults, sunraJob, times, workspaceKeys, writeSidecars } from './lib/providers.mjs';

const MAX = 450;
const FLAGS = ['prompt', 'out', 'num', 'timeout', 'provider'];

const HELP = `generate-sfx.mjs — sound effects with ElevenLabs (sunra.ai); each run gives two takes (<out>, <out>_2)

  node tools/generate-sfx.mjs --prompt "<sound>" --out <sfx.mp3>

Required:
  --prompt "<text>"        The literal sound: source, action, texture, space and length (the length
                           comes from it). Max ${MAX} chars
  --out <path>             Output audio path under workspaces/<Workspace>/...

Optional:
${runHelp(600, { num: 'Runs (default 1)', unlisted: false, providers: 'No AI Gateway here: sunra only' })}

${envHelp()}`;

const args = parseArgs(process.argv.slice(2), { help: HELP });
for (const k of Object.keys(args)) if (k !== '_' && !FLAGS.includes(k)) die(`unknown flag --${k} (see --help)`);
if (!args.prompt) usage(HELP);
if (!args.out) die('--out is required');
const text = String(args.prompt).trim();
if (text.length > MAX) die(`prompt is ${text.length} chars; the limit is ${MAX}`);
const { num, timeout } = runOpts(args, 600);
const model = 'elevenlabs-sound-effects';
try {
  const { W } = workspaceKeys(args.out);
  const sunra = () => times(num * 2, async () => [(await sunraJob('elevenlabs/sound-effects/text-to-sound-effects', { text }, timeout)).audio.url]);
  const { results, provider } = await runProviders({ entry: { name: model, sunra: true }, provider: args.provider, ws: W, sunra });
  const saved = await saveResults(results, args.out, { fallbackExt: 'mp3' });
  await writeSidecars(saved, { tool: 'generate-sfx', model, provider, prompt: text });
} catch (e) { die(errorText(e)); }
