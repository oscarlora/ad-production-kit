#!/usr/bin/env node
// generate-video.mjs — generate video ads on sunra.ai, or fal.ai / the AI Gateway as fallbacks: Seedance 2.5,
// Gemini Omni 1.2 Flash, MiniMax H3 Max, HeyGen Video 1 or Muse Video 2 (tools/lib/providers.mjs MODELS).
// Each saved file gets a gen/<stem>.gen.json sidecar.

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { brandDirFrom, die, ffprobeJson, mimeOf, parseArgs, usage } from './lib/catalog.mjs';
import {
  blocked, brandRel, envHelp, errorText, falUpload, findSidecar, gatewayClient, logGatewayWarnings, markGenerating, pickModel, presignRef,
  queueJob, runHelp, runOpts, runProviders, saveResults, sunraUpload, times, uploadAll, userError, workspaceKeys,
  writeSidecars,
} from './lib/providers.mjs';

const HELP = `generate-video.mjs — video ad generator (sunra.ai)

  node tools/generate-video.mjs --prompt-file <prompt.txt> --first-frame <img> --out <clip.mp4>
  node tools/generate-video.mjs --image <a.png> --image <b.png> --prompt-file <p.txt> --out <clip.mp4>
  node tools/generate-video.mjs --model gemini-omni-1.2-flash --video <shot.mp4> --prompt-file <p.txt> --out <clip.mp4>
  node tools/generate-video.mjs --upgrade <480p-clip.mp4> [--out <clip-1080p.mp4>]
  node tools/generate-video.mjs --plan <ad>/clips/plans/<name>.json [--timeout 1500]

Required:
  --prompt "<text>"        Inline prompt, OR
  --prompt-file <path>     Prompt from a file
  --out <path>             Output video path

Model:
  --model <name>           heygen-video-1 (default; sunra only; prompts cite references as <Picture 1>,
                           <Video 1>, <Audio 1>) | seedance-2.5 | gemini-omni-1.2-flash, which can rework
                           (restyle, relight, edit) one video it is given | minimax-h3-max |
                           muse-video-2 (sunra only; prompts cite references as @Image1, @Audio1).
                           All add their own sound; only seedance-2.5 can turn it off (--no-audio)

Inputs (local files or http(s) URLs). A clip takes frames OR references, never both:
  --first-frame <path|url> Lock the opening frame (seedance-2.5, minimax: it sets the shape, no --aspect)
  --last-frame <path|url>  Lock the closing frame (needs --first-frame)
  --image <path|url>       Reference image (repeatable; prompts cite them in order)
  --video <path|url>       Reference video (repeatable)
  --audio <path|url>       Reference audio (repeatable; needs an --image or --video too)
  seedance-2.5: 30 images (300-6000 px, ratio 0.4-2.5, 30 MB), 10 videos (mp4/mov/mkv, 480p/720p,
                2-30 s, 30 s total, 200 MB; billed per input second too), 10 audios (wav/mp3/aac/ogg,
                2-30 s, 30 s total)
  omni:         6 images (20 MB) and 1 video, 7 slots: an image takes 1, the video 2. A --video is
                edited (mp4, max 10 s; cut the stretch first) and the clip's length follows it.
                No --audio
  minimax:      9 images, 3 videos and 3 audios (2-15 s each, 15 s total per kind)
  heygen:       9 images, 3 videos (only their first 5 s count) and 3 audios; --first-frame, no --last-frame
  muse:         20 images and 5 audios (only their first 30 s count), no videos; --first-frame, no --last-frame

Optional:
  --resolution <res>       seedance-2.5: 480p (default) | 720p | 1080p
                           omni: 720p (default) | 360p | 1080p | 4k
                           minimax: 768p (default) | 480p
                           heygen: 768p (default; same price as 480p) | 480p | 1080p | 2k
                           muse: 720p only
  --duration <seconds>     5 (default). seedance-2.5: 4-30, or auto (the model picks).
                           omni: 3-15 (3-10 with both frames; none with a --video). minimax, heygen: 5-15.
                           muse: 4-30
  --aspect <ratio>         seedance-2.5, minimax, heygen: 1:1 4:3 3:4 16:9 9:16 21:9 adaptive (default)
                           omni: 9:16 (default) | 16:9 · muse: the same as seedance, without adaptive
  --no-audio               seedance-2.5 only: no generated sound
  --upgrade <clip>         seedance-2.5: remake a 480p take at 1080p as the same take (same motion,
                           timing and voice), within 7 days of it, at the 1080p rate, on the provider
                           that made it (sunra or fal). --out defaults to <clip>-1080p.mp4
  --plan <plan.json>       run a generation plan (a sidecar's shape plus out, the file in the ad folder):
                           its model, params, refs (by role) and prompt stand in for those flags
  --task <request_id>      sunra: fetch a take already submitted instead of submitting it again (a run
                           stopped mid-render keeps rendering and bills; its id is the "task" in --out's
                           gen/<name>.gen.json, and Studio shows it). Pass the run's other flags as before,
                           so its sidecar is complete
${runHelp(600, { providers: [
  'fal.ai carries seedance-2.5 (its US-hosted build), omni and minimax. There omni',
  'edits a --video only without --image; seedance takes mp4/mov videos and',
  'mp3/wav audios only. The Gateway carries seedance-2.5 only',
] })}

${envHelp()}`;

// Limits per model, from the docs linked in MODELS. res = our name -> sunra's value.
const OMNI = 'gemini-omni-1.2-flash', MINIMAX = 'minimax-h3-max', HEYGEN = 'heygen-video-1', MUSE = 'muse-video-2';
const LIMITS = {
  'seedance-2.5': {
    res: { '480p': '480p', '720p': '720p', '1080p': '1080p' }, durations: [4, 30], aspects: ['1:1', '4:3', '3:4', '16:9', '9:16', '21:9', 'adaptive'],
    images: 30, videos: 10, audios: 10, auto: true, audioSwitch: true,
  },
  [OMNI]: { res: { '720p': '720p', '360p': '360p', '1080p': '1080p', '4k': '4k' }, durations: [3, 15], aspects: ['9:16', '16:9'], images: 6, videos: 1, audios: 0 },
  [MINIMAX]: { res: { '768p': '768P', '480p': '480P' }, durations: [5, 15], aspects: ['1:1', '4:3', '3:4', '16:9', '9:16', '21:9', 'adaptive'], images: 9, videos: 3, audios: 3 },
  [HEYGEN]: { res: { '768p': '768p', '480p': '480p', '1080p': '1080p', '2k': '2k' }, durations: [5, 15], aspects: ['1:1', '4:3', '3:4', '16:9', '9:16', '21:9', 'adaptive'], images: 9, videos: 3, audios: 3 },
  [MUSE]: { res: { '720p': '720p' }, durations: [4, 30], aspects: ['1:1', '4:3', '3:4', '16:9', '9:16', '21:9'], images: 20, videos: 0, audios: 5 },
};

// The operation (sunra's name; MODELS maps fal's): omni edits a --video.
const opOf = (o, omni) => (omni && o.videoUrls.length ? 'video-to-video' : o.refs ? 'reference-to-video' : o.firstFrameUrl || o.lastFrameUrl ? 'image-to-video' : 'text-to-video');
const listed = (lists) => Object.fromEntries(Object.entries(lists).filter(([, v]) => v.length));

// [operation, input] on sunra (each model's API tab on sunra.ai), with hosted URLs in o.
// A Seedance 480p take is a draft: same price and look as a normal 480p one, and it keeps --upgrade open.
function sunraInput(o, omni, minimax, heygen, muse) {
  const op = opOf(o, omni);
  if (muse) return [op, {
    prompt: o.prompt, duration: o.duration, resolution: o.res, image_url: o.firstFrameUrl, ...(o.aspect && { aspect_ratio: o.aspect }),
    ...listed({ reference_image_urls: o.imageUrls, reference_audio_urls: o.audioUrls }),
  }];
  if (omni) {
    const images = o.imageUrls.length ? { image_urls: o.imageUrls } : {};
    if (op === 'video-to-video') return [op, { prompt: o.prompt, video: o.videoUrls[0], ...images }];
    return [op, { prompt: o.prompt, duration: o.duration, resolution: o.res, aspect_ratio: o.aspect, image: o.firstFrameUrl, last_image: o.lastFrameUrl, ...images }];
  }
  const lists = listed({ reference_images: o.imageUrls, reference_videos: o.videoUrls, reference_audios: o.audioUrls });
  if (heygen) return [op, {
    prompt: o.prompt, duration: o.duration, resolution: o.res, image: o.firstFrameUrl, ...lists, ...(o.aspect && { aspect_ratio: o.aspect }),
  }];
  if (minimax) return [op, {
    prompt: o.prompt, duration: o.duration, resolution: o.res, start_image: o.firstFrameUrl, end_image: o.lastFrameUrl,
    ...lists, ...(o.aspect && { aspect_ratio: o.aspect }),
  }];
  return [op, {
    prompt: o.prompt, duration: o.duration, resolution: o.res, start_image: o.firstFrameUrl, end_image: o.lastFrameUrl, generate_audio: o.audio,
    ...lists, ...(o.aspect && { ratio: o.aspect }), ...(o.res === '480p' && { draft: true }),
  }];
}

// The same on fal (each endpoint's API tab on fal.ai). Seedance there takes duration as a string and
// "auto" for adaptive; MiniMax needs a prompt-expansion mode (fal's default).
function falInput(o, omni, minimax) {
  const op = opOf(o, omni);
  const frames = { image_url: o.firstFrameUrl, end_image_url: o.lastFrameUrl };
  const shape = { duration: o.duration, resolution: o.res, ...(o.aspect && { aspect_ratio: o.aspect }) };
  if (omni) {
    if (op === 'video-to-video') return [op, { prompt: o.prompt, video_url: o.videoUrls[0] }];
    return [op, { prompt: o.prompt, ...shape, ...frames, ...listed({ image_urls: o.imageUrls }) }];
  }
  if (minimax) return [op, {
    prompt: o.prompt, ...shape, ...frames, prompt_expansion_mode: 'balanced',
    ...listed({ reference_image_urls: o.imageUrls, reference_video_urls: o.videoUrls, reference_audio_urls: o.audioUrls }),
  }];
  return [op, {
    prompt: o.prompt, ...shape, ...frames, duration: o.duration === -1 ? 'auto' : String(o.duration), generate_audio: o.audio,
    ...(o.aspect && { aspect_ratio: o.aspect === 'adaptive' ? 'auto' : o.aspect }),
    ...listed({ image_urls: o.imageUrls, video_urls: o.videoUrls, audio_urls: o.audioUrls }), ...(o.res === '480p' && { draft: true }),
  }];
}

// A plan's fields as flags: refs are brand-relative, out ad-relative (<ad>/clips/plans/<name>.json).
async function fromPlan(args) {
  const file = resolve(String(args.plan)), plan = JSON.parse(await readFile(file, 'utf8')), brand = brandDirFrom(file);
  const { aspect, resolution, duration, audio } = plan.params || {};
  Object.assign(args, { model: plan.model, prompt: plan.prompt, out: join(dirname(file), '..', '..', plan.out), aspect, resolution, duration, 'no-audio': audio === false });
  for (const { role, path } of plan.refs || []) {
    const p = /^https?:\/\//.test(path) ? path : join(brand, path);
    if (['image', 'video', 'audio'].includes(role)) args[role].push(p); else args[role] = p; // first-frame, last-frame
  }
}

// The 1080p version of a Seedance 480p take, from the draft task in its sidecar, on the provider that made it.
async function upgrade(args) {
  const clip = String(args.upgrade);
  const side = findSidecar(clip);
  const gen = side ? JSON.parse(await readFile(side, 'utf8')) : {};
  const q = gen.provider;
  if (!gen.draftTask || !['sunra', 'fal'].includes(q)) die(`${clip} has no draft to upgrade (only 480p takes made on sunra or fal have one): make a fresh 1080p take instead.`);
  if (Date.now() - Date.parse(gen.at) > 7 * 864e5) die(`${clip}'s draft is over 7 days old: make a fresh 1080p take instead.`);
  const out = String(args.out || clip.replace(/(\.[^./]+)?$/, '-1080p.mp4'));
  const { W, keys } = workspaceKeys(out);
  const entry = pickModel({ model: gen.model }, 'video', 'seedance-2.5');
  const { timeout } = runOpts(args, 600);
  if (!keys[q]) die(`Add ${W}_${q === 'fal' ? 'FAL_KEY' : 'SUNRA_API_KEY'} to .env to upgrade ${clip}.`);
  markGenerating(out, entry.name);
  const input = q === 'fal' ? { draft_id: gen.draftTask, resolution: '1080p' } : { draft_task_id: gen.draftTask, output_format: 'mp4' };
  const results = [(await queueJob(q, entry, 'draft-to-video', input, timeout)).video.url];
  const saved = await saveResults(results, out, { fallbackExt: 'mp4' });
  await writeSidecars(saved, { ...gen, params: { ...gen.params, resolution: '1080p' }, each: [{ upgradedFrom: brandRel(clip) }] });
}

// AI Gateway sizes for Seedance (vercel.com/docs/ai-gateway/modalities/video-generation).
const GATEWAY_RESOLUTION = { '480p': '854x480', '720p': '1280x720', '1080p': '1920x1080' };

async function main() {
  const args = parseArgs(process.argv.slice(2), { repeat: ['video', 'image', 'audio'], flags: ['no-audio'], help: HELP });
  for (const k of ['video', 'image', 'audio']) args[k] ||= [];
  if (args.upgrade) return upgrade(args);
  if (args.plan) await fromPlan(args);
  if (!args.prompt && !args['prompt-file']) usage(HELP);
  if (!args.out) die('--out is required');
  const { W } = workspaceKeys(args.out);

  const prompt = args['prompt-file'] ? (await readFile(resolve(args['prompt-file']), 'utf8')).trim() : String(args.prompt);
  if (!prompt) die('prompt is empty');

  const entry = pickModel(args, 'video', HEYGEN);
  const shape = entry.shape || entry.name, omni = shape === OMNI, minimax = shape === MINIMAX, heygen = shape === HEYGEN, muse = shape === MUSE, L = LIMITS[shape];
  const firstFrame = args['first-frame'] ? String(args['first-frame']) : undefined;
  const lastFrame = args['last-frame'] ? String(args['last-frame']) : undefined;
  const frames = !!(firstFrame || lastFrame);
  const refs = args.image.length + args.video.length + args.audio.length;

  const resolution = String(args.resolution || Object.keys(L.res)[0]).toLowerCase();
  if (!L.res[resolution]) die(`${entry.name} renders at ${Object.keys(L.res).join(' | ')}, not ${resolution}.`);
  const durArg = String(args.duration || 5);
  const duration = durArg === 'auto' && L.auto ? -1 : Number(durArg);
  if (duration !== -1 && !(Number.isInteger(duration) && duration >= L.durations[0] && duration <= L.durations[1])) die(`${entry.name} takes --duration ${L.durations[0]}-${L.durations[1]}${L.auto ? ' or auto' : ''}, not ${durArg}.`);
  const aspect = args.aspect ? String(args.aspect).replace('x', ':') : omni ? '9:16' : undefined; // omni would crop to its 16:9 default
  if (aspect && !L.aspects.includes(aspect)) die(`${entry.name} takes --aspect ${L.aspects.join(' ')}, not ${aspect}.`);
  if (!omni && frames && aspect) die(`${entry.name} takes no --aspect with frames: the frame sets the shape.`);

  if (frames && refs) die('A clip takes --first-frame/--last-frame OR --image/--video/--audio references, not both.');
  if (lastFrame && !firstFrame) die('--last-frame needs --first-frame.');
  if (lastFrame && (heygen || muse)) die(`${entry.name} takes no --last-frame.`);
  for (const k of ['image', 'video', 'audio']) if (args[k].length > L[`${k}s`]) die(`${entry.name} takes ${L[`${k}s`] ? `at most ${L[`${k}s`]}` : 'no'} --${k} references.`);
  if (args.audio.length && !args.image.length && !args.video.length) die('--audio references need an --image or --video reference too.');
  if (args['no-audio'] && !L.audioSwitch) die(`${entry.name} always adds sound: mute it in the edit.`);
  const audio = !args['no-audio'];
  if (omni) {
    if (args.image.length + 2 * args.video.length > 7) die('omni has 7 slots: each --image takes 1, the --video takes 2.');
    if (firstFrame && lastFrame && duration > 10) die('omni takes --duration 3-10 with both frames.');
    if (args.video.length) {
      const videoLen = Number(ffprobeJson(args.video[0]).format?.duration);
      if (!videoLen) die(`Could not read the length of ${args.video[0]}.`);
      if (videoLen > 10.5) die(`omni edits a video of at most 10 s (${args.video[0]} is ${videoLen.toFixed(1)} s): cut the stretch first.`);
    }
  }

  const { num, timeout } = runOpts(args, 600);
  const base = { prompt, aspect, duration, audio, refs, res: L.res[resolution] };
  let each = []; // per saved file: its draft task, for --upgrade

  // On sunra or fal (q): refs hosted there, then one job per take.
  async function runQueue(q) {
    if (args.task && q !== 'sunra') throw userError('--task fetches sunra tasks only.');
    const fal = q === 'fal', upload = args.task ? async (p) => p : fal ? falUpload : sunraUpload; // --task: nothing to send
    if (fal && omni && args.video.length && args.image.length) throw blocked("omni on fal edits a --video with no --image.");
    const ext = (p) => String(p).split('?')[0].split('.').pop().toLowerCase();
    if (fal && !omni && !minimax && [...args.video.filter((p) => !['mp4', 'mov'].includes(ext(p))), ...args.audio.filter((p) => !['mp3', 'wav'].includes(ext(p)))].length)
      throw blocked('seedance-2.5 on fal takes mp4/mov --video and mp3/wav --audio references only.');
    const o = {
      ...base, imageUrls: await uploadAll(args.image, upload), videoUrls: await uploadAll(args.video, upload), audioUrls: await uploadAll(args.audio, upload),
      firstFrameUrl: firstFrame && await upload(firstFrame), lastFrameUrl: lastFrame && await upload(lastFrame),
    };
    const [op, req] = (fal ? falInput : sunraInput)(o, omni, minimax, heygen, muse);
    const takes = await times(args.task ? 1 : num, () => queueJob(q, entry, op, req, timeout, { task: args.task && String(args.task) }));
    if (req.draft) each = takes.map((t) => ({ draftTask: fal ? t.draft_id : t.draft_task_id }));
    return takes.map((t) => t.video.url);
  }

  // Seedance only; the Gateway takes refs as URLs.
  async function runGateway() {
    if (args.audio.length) throw userError('reference audio (--audio) has no documented AI Gateway input.');
    if (duration === -1) throw userError('--duration auto has no AI Gateway equivalent.');
    const { ai, gw } = await gatewayClient(process.env.AI_GATEWAY_API_KEY, timeout + 300);
    const host = (p) => presignRef(p, args.out);
    const typed = async (p, fallback) => {
      const type = mimeOf(String(p).split('?')[0]);
      return { data: await host(p), mediaType: type === 'application/octet-stream' ? fallback : type };
    };
    const frameImages = [];
    if (firstFrame) frameImages.push({ image: await host(firstFrame), frameType: 'first_frame' });
    if (lastFrame) frameImages.push({ image: await host(lastFrame), frameType: 'last_frame' });
    const inputReferences = [];
    for (const im of args.image) inputReferences.push(await typed(im, 'image/png'));
    for (const v of args.video) inputReferences.push(await typed(v, 'video/mp4'));
    console.error(`gateway   ${entry.gateway}  ${resolution} ${aspect || 'adaptive'} ${duration}s  frames=${frameImages.length} refs=${inputReferences.length}`);
    return times(num, async () => {
      const r = await ai.experimental_generateVideo({
        model: gw.videoModel(entry.gateway), prompt, n: 1, duration, aspectRatio: aspect || 'adaptive',
        resolution: GATEWAY_RESOLUTION[resolution], generateAudio: audio,
        ...(frameImages.length ? { frameImages } : {}),
        ...(inputReferences.length ? { inputReferences } : {}),
        providerOptions: { bytedance: { pollTimeoutMs: timeout * 1000 } },
        maxRetries: 0,
      });
      logGatewayWarnings(r.warnings);
      return r.videos.map((v) => ({ bytes: v.uint8Array, mediaType: v.mediaType }));
    });
  }

  const { results, provider } = await runProviders({ entry, provider: args.provider, ws: W, out: args.out, sunra: () => runQueue('sunra'), fal: () => runQueue('fal'), gateway: runGateway });
  const saved = await saveResults(results, args.out, { fallbackExt: 'mp4' });
  const refList = [['first-frame', firstFrame], ['last-frame', lastFrame], ...['image', 'video', 'audio'].flatMap((k) => args[k].map((p) => [k, p]))];
  await writeSidecars(saved, {
    tool: 'generate-video', model: entry.name, provider, prompt,
    params: { aspect, resolution, duration: duration === -1 ? 'auto' : duration, audio },
    refs: refList.filter(([, p]) => p).map(([role, path]) => ({ role, path })),
    each,
  });
}

main().catch((e) => die(errorText(e)));
