#!/usr/bin/env node
// generate-music.mjs — Suno on sunra.ai: an instrumental bed by default, or a song (--vocals, --lyrics).
// Each saved take gets a gen/<stem>.gen.json sidecar. Prompt craft: skills/add-music.

import { readFile, writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { die, ffprobeJson, have, parseArgs, usage } from './lib/catalog.mjs';
import {
  envHelp, errorText, runHelp, runOpts, runProviders, saveResults, sunraJob, times, userError, workspaceKeys, writeSidecars,
} from './lib/providers.mjs';

const MODELS = { V6: 'suno/suno-v6', V6_WILD: 'suno/suno-v6-wild' };
const FLAGS = ['prompt', 'out', 'vocals', 'lyrics', 'model', 'title', 'num', 'timeout', 'provider'];

const HELP = `generate-music.mjs — music on Suno (sunra.ai): an instrumental bed by default, or a song

  node tools/generate-music.mjs --prompt "<style>" --out <bed.mp3>
  node tools/generate-music.mjs --lyrics <ad .md or lyrics.txt> --prompt "<style>" --out <song.mp3>

Each run gives Suno's takes (<out>, <out>_2 …); Suno sets the length.

Required:
  --prompt "<text>"        Style: micro-genre + BPM + production markers (max 1000 chars). With
                           --vocals: the song idea (max 3000)
  --out <path>             Output audio path

Optional:
  --vocals                 A song with vocals, Suno writing the lyrics
  --lyrics <file>          A song sung with these exact lyrics (max 5000 chars; [Section] tags are
                           structure, not sung). An .md: its LYRICS table (Part and Line columns),
                           saved as sent to <out>.lyrics.txt for edit-song.py
  --model <name>           V6 (default) | V6_WILD (bolder); same price
  --title <text>           Track title (default from --out; max 80 chars)
${runHelp(600, { num: 'Runs (default 1)', unlisted: false, providers: 'Suno is on sunra only (not fal.ai or the AI Gateway)' })}

${envHelp()}`;

// An ad .md's LYRICS table as Suno lyrics: a [Part] tag where the Part column changes, then each Line.
function lyricsFromMd(md) {
  const rows = (md.split(/^#+\s*lyrics\b.*$/im)[1] || '').split(/^#/m)[0].split('\n')
    .filter((l) => /^\s*\|/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
  const [head, , ...body] = rows;
  const col = (re) => head?.findIndex((h) => re.test(h)) ?? -1;
  const part = col(/^part$/i), line = col(/^line$/i);
  if (line < 0) die('the .md has no LYRICS table with a Line column');
  let last = null;
  return body.flatMap((r) => {
    const p = part >= 0 ? r[part] : '', out = [];
    if (p && p !== last) { out.push(`${last === null ? '' : '\n'}[${p}]`); last = p; }
    if (r[line]) out.push(r[line]);
    return out;
  }).join('\n');
}

// A sunra Suno clip's audio URL; its schema leaves clips untyped.
const clipUrl = (c) => c?.audio_url || c?.url || c?.audio?.url || c?.stream_audio_url;

async function main() {
  const args = parseArgs(process.argv.slice(2), { flags: ['vocals'], help: HELP });
  for (const k of Object.keys(args)) if (k !== '_' && !FLAGS.includes(k)) die(`unknown flag --${k} (see --help)`);
  if (!args.prompt) usage(HELP);
  if (!args.out) die('--out is required');
  const prompt = String(args.prompt).trim();
  if (!prompt) die('prompt is empty');
  const lyricsMd = /\.md$/i.test(String(args.lyrics || ''));
  const raw = args.lyrics ? await readFile(String(args.lyrics), 'utf8') : undefined;
  const lyrics = raw === undefined ? undefined : (lyricsMd ? lyricsFromMd(raw) : raw).trim();
  if (args.lyrics && !lyrics) die(`--lyrics file is empty: ${args.lyrics}`);
  if (lyrics && args.vocals) die('--lyrics and --vocals are exclusive (--vocals lets Suno write its own lyrics)');
  const model = String(args.model || 'V6').toUpperCase();
  if (!MODELS[model]) die(`--model must be one of ${Object.keys(MODELS).join(', ')}, got: ${args.model}`);
  if (prompt.length > (args.vocals ? 3000 : 1000)) die(`prompt is ${prompt.length} chars; the limit is ${args.vocals ? 3000 : 1000}`);
  if (lyrics?.length > 5000) die(`lyrics are ${lyrics.length} chars; the limit is 5000`);
  const { num, timeout } = runOpts(args, 600);
  const title = String(args.title || basename(args.out, extname(args.out)).replace(/[-_]+/g, ' ')).slice(0, 80);
  const { W } = workspaceKeys(args.out);
  console.error(`music     ${lyrics ? 'song from --lyrics' : args.vocals ? 'song with vocals' : 'instrumental bed'}  "${prompt.slice(0, 80)}${prompt.length > 80 ? '…' : ''}"`);

  const [op, body] = args.vocals ? ['inspire-mode', { prompt, instrumental: false }]
    : ['custom-mode', { title, style: prompt, lyrics: lyrics || '', instrumental: !lyrics }];
  const sunra = () => times(num, async () => (await sunraJob(`${MODELS[model]}/${op}`, body, timeout)).clips.map((c) => {
    if (!clipUrl(c)) throw new Error(`sunra's Suno clip has no audio URL: ${JSON.stringify(c).slice(0, 300)}`);
    return clipUrl(c);
  }));
  const { results, provider } = await runProviders({ entry: { name: `suno-${model}`, sunra: true }, provider: args.provider, ws: W, sunra });
  const saved = await saveResults(results, args.out, { fallbackExt: 'mp3' });
  if (lyricsMd) await writeFile(`${args.out}.lyrics.txt`, `${lyrics}\n`);
  if (have('ffprobe')) for (const file of saved) {
    const meta = ffprobeJson(file);
    if (!(meta.streams || []).some((s) => s.codec_type === 'audio')) throw userError(`${file} has no audio stream`);
    console.error(`audio     ${basename(file)}: ${Number(meta.format?.duration || 0).toFixed(1)}s`);
  }
  await writeSidecars(saved, {
    tool: 'generate-music', model: `suno-${model}`, provider, prompt: lyrics || prompt,
    params: { style: lyrics ? prompt : null, vocals: !!(lyrics || args.vocals) },
  });
}

main().catch((e) => die(errorText(e)));
