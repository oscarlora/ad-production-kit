#!/usr/bin/env node
// generate-video.mjs — generate video ads on kie.ai: Seedance 2.5, or Gemini Omni 1.2 Flash (tools/lib/providers.mjs MODELS).
// Each saved file gets a gen/<stem>.gen.json sidecar.

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { die, ffprobeJson, mimeOf, parseArgs, usage } from './lib/catalog.mjs';
import {
  blocked, brandRel, envHelp, errorText, findSidecar, gatewayClient, kieJob, kieUpload, kieUrls, logGatewayWarnings, pickModel, presignRef, runHelp, runOpts,
  runProviders, saveResults, sunraJob, sunraUpload, times, uploadAll, userError, workspaceKeys, writeSidecars,
} from './lib/providers.mjs';

const HELP = `generate-video.mjs — video ad generator (kie.ai)

  node tools/generate-video.mjs --prompt-file <prompt.txt> --first-frame <img> --out <clip.mp4>
  node tools/generate-video.mjs --image <a.png> --image <b.png> --prompt-file <p.txt> --out <clip.mp4>
  node tools/generate-video.mjs --model gemini-omni-1.2-flash --video <shot.mp4> --prompt-file <p.txt> --out <clip.mp4>
  node tools/generate-video.mjs --upgrade <480p-clip.mp4> [--out <clip-1080p.mp4>]

Required:
  --prompt "<text>"        Inline prompt, OR
  --prompt-file <path>     Prompt from a file
  --out <path>             Output video path

Model:
  --model <name>           seedance-2.5 (default) | gemini-omni-1.2-flash, which can rework (restyle,
                           relight, edit) one video it is given. Both add their own sound; only
                           seedance-2.5 can turn it off (--no-audio)

Inputs (local files or http(s) URLs). A clip takes frames OR references, never both:
  --first-frame <path|url> Lock the opening frame
  --last-frame <path|url>  Lock the closing frame (needs --first-frame)
  --image <path|url>       Reference image (repeatable; prompts cite them in order)
  --video <path|url>       Reference video (repeatable)
  --audio <path|url>       Reference audio (repeatable; needs an --image or --video too)
  seedance-2.5: 30 images (300-6000 px, ratio 0.4-2.5, 30 MB), 10 videos (mp4/mov/mkv, 480p/720p,
                2-30 s, 30 s total, 200 MB; billed per input second too), 10 audios (wav/mp3/aac/ogg,
                2-30 s, 30 s total)
  omni:         6 images (20 MB) and 1 video, 7 slots: an image takes 1, the video 2. A --video is
                edited (mp4, max 15 s; 10 s on sunra; cut the stretch first) and the clip's length
                follows it. No --audio

Optional:
  --resolution <res>       seedance-2.5: 480p (default) | 720p | 1080p
                           omni: 720p (default) | 360p | 1080p | 4k
  --duration <seconds>     5 (default). seedance-2.5: 4-30, or auto (the model picks).
                           omni: 3-15 (3-10 with both frames; none with a --video)
  --aspect <ratio>         seedance-2.5: 1:1 4:3 3:4 16:9 9:16 21:9 adaptive (default)
                           omni: 9:16 (default) | 16:9
  --no-audio               seedance-2.5 only: no generated sound
  --upgrade <clip>         seedance-2.5: remake a 480p take at 1080p as the same take (same motion,
                           timing and voice), within 7 days of it, at the 1080p rate. --out defaults
                           to <clip>-1080p.mp4
${runHelp(600, { providers: 'sunra: both models. Gateway: seedance-2.5' })}

${envHelp()}`;

// kie's limits per model, from the docs linked in MODELS. res = our name -> kie's value.
const OMNI = 'gemini-omni-1.2-flash';
const LIMITS = {
  'seedance-2.5': {
    res: { '480p': '480p', '720p': '720p', '1080p': '1080p' }, durations: [4, 30], aspects: ['1:1', '4:3', '3:4', '16:9', '9:16', '21:9', 'adaptive'],
    images: 30, videos: 10, audios: 10, auto: true, audioSwitch: true,
  },
  [OMNI]: { res: { '720p': '720p', '360p': '360p', '1080p': '1080p', '4k': '4k' }, durations: [3, 15], aspects: ['9:16', '16:9'], images: 6, videos: 1, audios: 0 },
};

// Omni's input: no duration with a video (the clip follows it), which it edits.
function omniInput(o) {
  return {
    prompt: o.prompt, resolution: o.res, aspect_ratio: o.aspect, ...(!o.videoUrls.length && { duration: o.duration }),
    first_frame_url: o.firstFrameUrl, last_frame_url: o.lastFrameUrl,
    ...(o.imageUrls.length && { image_urls: o.imageUrls }), ...(o.videoUrls.length && { video_list: o.videoUrls }),
  };
}

// Seedance's input, with hosted URLs in o. A 480p take is a draft: same price and look as a normal 480p one, and it
// keeps --upgrade open.
function input(o) {
  const lists = { reference_image_urls: o.imageUrls, reference_video_urls: o.videoUrls, reference_audio_urls: o.audioUrls };
  return {
    prompt: o.prompt, duration: o.duration, resolution: o.res, generate_audio: o.audio, aspect_ratio: o.aspect,
    first_frame_url: o.firstFrameUrl, last_frame_url: o.lastFrameUrl, ...Object.fromEntries(Object.entries(lists).filter(([, v]) => v.length)),
    ...(o.res === '480p' && { draft: true }),
  };
}

// [operation, input] on sunra (each model's API tab on sunra.ai); omni edits a --video. o as above.
function sunraInput(o, omni) {
  const op = omni && o.videoUrls.length ? 'video-to-video' : o.refs ? 'reference-to-video' : o.firstFrameUrl || o.lastFrameUrl ? 'image-to-video' : 'text-to-video';
  if (omni) {
    const images = o.imageUrls.length ? { image_urls: o.imageUrls } : {};
    if (op === 'video-to-video') return [op, { prompt: o.prompt, video: o.videoUrls[0], ...images }];
    return [op, { prompt: o.prompt, duration: o.duration, resolution: o.res, aspect_ratio: o.aspect, image: o.firstFrameUrl, last_image: o.lastFrameUrl, ...images }];
  }
  const lists = { reference_images: o.imageUrls, reference_videos: o.videoUrls, reference_audios: o.audioUrls };
  return [op, {
    prompt: o.prompt, duration: o.duration, resolution: o.res, start_image: o.firstFrameUrl, end_image: o.lastFrameUrl, generate_audio: o.audio,
    ...Object.fromEntries(Object.entries(lists).filter(([, v]) => v.length)),
    ...(op !== 'image-to-video' && o.aspect && { ratio: o.aspect }), ...(o.res === '480p' && { draft: true }),
  }];
}

// The 1080p version of a Seedance 480p take, from the draft task in its sidecar.
async function upgrade(args) {
  const clip = String(args.upgrade);
  const side = findSidecar(clip);
  const gen = side ? JSON.parse(await readFile(side, 'utf8')) : {};
  if (!gen.draftTask) die(`${clip} has no draft to upgrade (only 480p takes made on kie or sunra have one): make a fresh 1080p take instead.`);
  if (Date.now() - Date.parse(gen.at) > 7 * 864e5) die(`${clip}'s draft is over 7 days old: make a fresh 1080p take instead.`);
  const out = String(args.out || clip.replace(/(\.[^./]+)?$/, '-1080p.mp4'));
  const { W, keys } = workspaceKeys(out);
  const entry = pickModel({ model: gen.model }, 'video', 'seedance-2.5');
  const { timeout } = runOpts(args, 600);
  // A draft upgrades only on the provider that made it.
  if (gen.provider === 'sunra' && !keys.sunra) die(`${clip} was made on sunra: add ${W}_SUNRA_API_KEY to .env to upgrade it.`);
  const results = gen.provider === 'sunra'
    ? [(await sunraJob(`${entry.sunra}/draft-to-video`, { draft_task_id: gen.draftTask, output_format: 'mp4' }, timeout)).video.url]
    : await kieJob(`${entry.kie}-draft`, { draft_task_id: gen.draftTask, resolution: '1080p', output_format: 'mp4' }, timeout);
  const saved = await saveResults(results, out, { fallbackExt: 'mp4' });
  await writeSidecars(saved, { ...gen, params: { ...gen.params, resolution: '1080p' }, each: [{ upgradedFrom: brandRel(clip) }] });
}

// AI Gateway sizes for Seedance (vercel.com/docs/ai-gateway/modalities/video-generation).
const GATEWAY_RESOLUTION = { '480p': '854x480', '720p': '1280x720', '1080p': '1920x1080' };

async function main() {
  const args = parseArgs(process.argv.slice(2), { repeat: ['video', 'image', 'audio'], flags: ['no-audio'], help: HELP });
  for (const k of ['video', 'image', 'audio']) args[k] ||= [];
  if (args.upgrade) return upgrade(args);
  if (!args.prompt && !args['prompt-file']) usage(HELP);
  if (!args.out) die('--out is required');
  const { W } = workspaceKeys(args.out);

  const prompt = args['prompt-file'] ? (await readFile(resolve(args['prompt-file']), 'utf8')).trim() : String(args.prompt);
  if (!prompt) die('prompt is empty');

  const entry = pickModel(args, 'video', 'seedance-2.5');
  const omni = (entry.shape || entry.name) === OMNI, L = LIMITS[omni ? OMNI : 'seedance-2.5'];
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

  if (frames && refs) die('A clip takes --first-frame/--last-frame OR --image/--video/--audio references, not both.');
  if (lastFrame && !firstFrame) die('--last-frame needs --first-frame.');
  for (const k of ['image', 'video', 'audio']) if (args[k].length > L[`${k}s`]) die(`${entry.name} takes ${L[`${k}s`] ? `at most ${L[`${k}s`]}` : 'no'} --${k} references.`);
  if (args.audio.length && !args.image.length && !args.video.length) die('--audio references need an --image or --video reference too.');
  if (args['no-audio'] && !L.audioSwitch) die(`${entry.name} always adds sound: mute it in the edit.`);
  const audio = !args['no-audio'];
  let videoLen = 0; // omni edits a video of at most 15 s
  if (omni) {
    if (args.image.length + 2 * args.video.length > 7) die('omni has 7 slots: each --image takes 1, the --video takes 2.');
    if (firstFrame && lastFrame && duration > 10) die('omni takes --duration 3-10 with both frames.');
    if (args.video.length) {
      videoLen = Number(ffprobeJson(args.video[0]).format?.duration);
      if (!videoLen) die(`Could not read the length of ${args.video[0]}.`);
      if (videoLen > 15.5) die(`omni edits a video of at most 15 s (${args.video[0]} is ${videoLen.toFixed(1)} s): cut the stretch first.`);
    }
  }

  const { num, timeout } = runOpts(args, 600);
  const base = { prompt, aspect, duration, audio, refs, res: L.res[resolution] };
  let each = []; // per saved file: its draft task, for --upgrade

  async function runKie() {
    const o = {
      ...base,
      imageUrls: await uploadAll(args.image), videoUrls: await uploadAll(args.video), audioUrls: await uploadAll(args.audio),
      firstFrameUrl: firstFrame && await kieUpload(firstFrame), lastFrameUrl: lastFrame && await kieUpload(lastFrame),
    };
    const req = omni ? omniInput(o) : input(o);
    const takes = await times(num, () => kieJob(entry.kie, req, timeout, {
      pick: (d, taskId) => kieUrls(d)?.map((url) => ({ url, taskId })),
    }));
    if (req.draft) each = takes.map((t) => ({ draftTask: t.taskId }));
    return takes.map((t) => t.url);
  }

  async function runSunra() {
    if (!omni && frames && args.aspect) throw blocked('seedance-2.5 on sunra takes no --aspect with frames: the frame sets the shape.');
    if (videoLen > 10.5) throw blocked('omni on sunra edits a video of at most 10 s.');
    const host = (list) => uploadAll(list, sunraUpload);
    const o = {
      ...base, imageUrls: await host(args.image), videoUrls: await host(args.video), audioUrls: await host(args.audio),
      firstFrameUrl: firstFrame && await sunraUpload(firstFrame), lastFrameUrl: lastFrame && await sunraUpload(lastFrame),
    };
    const [op, req] = sunraInput(o, omni);
    const takes = await times(num, () => sunraJob(`${entry.sunra}/${op}`, req, timeout));
    if (req.draft) each = takes.map((t) => ({ draftTask: t.draft_task_id }));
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

  const { results, provider } = await runProviders({ entry, provider: args.provider, ws: W, kie: runKie, sunra: runSunra, gateway: runGateway });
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
