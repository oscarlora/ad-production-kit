---
name: write-video-prompt
description: Write a video clip prompt in its model's own syntax (Seedance 2.5, Gemini Omni 1.2 Flash, MiniMax H3 Max) and run tools/generate-video.mjs. Owns the video models, their sound and each model's prompt layout. Use for every clip, on write-prompt's rules.
---

# Write video prompt

Lay out each clip prompt for its model, on **write-prompt**'s rules, then generate.

## Video models

`tools/generate-video.mjs`; each model's clip lengths and reference limits are in its `--help`.
**Seedance 2.5** is the default: it speaks the dialogue it is given and takes the longest clips.
**Gemini Omni 1.2 Flash** (`--model gemini-omni-1.2-flash`) reworks one video it is given (restyle,
relight, change the time of day). **MiniMax H3 Max** (`--model minimax-h3-max`, sunra only) keeps a
flat 2D drawing and its room steadier than Seedance: try it first for drawn dialogue scenes. **HeyGen
Video 1** (`--model heygen-video-1`, sunra only, 5-15 s) takes the Seedance layout with references
cited as `<Picture 1>`, `<Video 1>`, `<Audio 1>`. All add
their own sound; only Seedance takes `--no-audio`. Mute what's left in the edit.

## Writing for each model

Workflows say what a clip prompt carries (task, who is who, timeline, lines, sound); lay it out in its
model's own syntax, never another's. The timeline adds up to `--duration`, and the last beat gets at
least 2 seconds or it is dropped.

**Seedance 2.5** (BytePlus guide: `docs.byteplus.com/en/docs/modelark/seedance-2-5-prompt-guide`),
under 1,000 words:

- **Order:** what each file is (`@image1 is the first frame.`, or `@image1 is the host, @image2 the
  guest.`, uploaded in order of first appearance); the audio policy; one sentence of who, where,
  style and camera; the timeline; what holds throughout (camera, place, sound).
- **Timeline** in whole seconds, no gaps: `0-2s: … 2-5s: …`; `Hard cut.` between shots.
- **Dialogue:** `The host's line (dry, amused): {Exact words.}`; before a non-English line, name the
  language (`says in Spanish {…}`). Direct the whole line: a note on one word, or repeating its words,
  prints subtitles.
- **On-screen text** in `【…】`; spell a word that must be exact letter by letter.
- **Audio policy**, first and again at the end: "Only the spoken lines and the sounds below. No
  music, BGM, score, instrumental, melody, soundtrack, synth, ambient pad, drone, crescendo or
  stinger at any moment. No subtitles." Otherwise write positively.
- **Two known faults:** duplicates ("Do not generate duplicate avatars or a twin effect; keep only a
  single corresponding character in the same frame.") and glowing eyes from strong emotion words
  ("shocked", "fanatical"): use calmer ones.

**Gemini Omni** (Google's guide: `aistudio.google.com/docs/omni`). English only.

- **Editing a video** (`--video`, at most 15 s: cut the stretch first; the clip keeps its length): say
  only what changes (the light, the time of day, the style) and that everything else stays the same;
  what the prompt doesn't mention is kept. What a reference image shows (the person, her skin, clothes, the room) is
  named, not described or cropped ("the woman and the room in @image1"); a skin condition asked for in
  words barely shows, so make it a still first (**write-image-prompt**) and pass it whole. It can't change or add speech in the video, and it refuses a real person's video that has speech in it (even a TV in the background): mute it first (`ffmpeg -i in.mp4 -an -c:v copy out.mp4`). Its edit fades
  after hard cuts (text it removed comes back in later shots), so send one shot per request, and check
  frames across the whole result (`ffmpeg … fps=4,tile=…`) before showing it. It keeps the video's motion
  paths: a hand that drew a pig draws the pig again whatever the prompt says. Cut a stretch whose motion is
  already the one you want (already pouring, not turning the jar, which redraws its label); for a new motion,
  start from a still instead. Put the cut stretch in the ad folder where Studio shows it and get the user's yes on it
  before sending it: the reference decides the motion and what's recognizable (the front label before a turn).
- It cuts between shots by default; for one, open with "One single continuous take from start to end, the
  camera holding the same framing the whole time."
- **A new mark or object** (a line drawn, words written) shows only when the last frame already has it: make
  that still first and pass both `--first-frame` and `--last-frame`.
- References in plain words, in upload order ("the woman from the first image"), never tags like
  `<IMAGE_REF_0>`. A frame: end with "Use this image as the starting frame." Timeline `[0-2s] … [2-5s] …`.
- Dialogue: who, the voice, then the line in quotes: `she says in a warm American alto: "Exact
  words."` On-screen text in quotes too, saying where it is.
- Sound in one closing `Sound design:` sentence, then exclusions said plainly ("Do not add other
  dialogue. No subtitles."). "No music" doesn't hold; take music out in the edit.

**MiniMax H3 Max**, under 2,000 characters: what each reference is (`Image 1 is the opening shot.
Image 2 is the mother.`, in upload order), the style in one line, then the Seedance timeline with each
line in quotes after its speaker (`The mother smiles: "Exact words."`), then the voices and "No
subtitles, no music."

**HeyGen Video 1**, the Seedance layout with `<Picture N>` tags:

- Open with `<Picture 1> is the scene.`: a checked still, or the last frame of the take before. A new camera
  angle gets its own still first; describe the angle in words, never send another clip for it (it copies that shot).
- Name every character's look (face, hair, clothes) and mood in every prompt, and where an off-screen partner
  is ("looks toward the left edge, where Jane sits"): left out, the mood comes out smiling and faces drift.
- Each action is its own timed beat ("1.5-3s: she swings the door open"); one tucked into a sentence gets skipped.
- Parked cars start driving after about 3 s: say "the camera stays still and the parked car does not move", and use
  the first 3 s.
- A hand reaching into a drawn scene can come out photographic: say it is drawn in the scene's style and pass the
  character's sheet.
- It can open on a shot nobody asked for (a close-up before the wide): check the frames for cuts before placing.

Any model:

- An error naming `PrivacyInformation` means it read a reference as a real person's face (it can
  misread a realistic AI-made one). Only then tell the user and offer the same clip on the other model
  or a more stylized face (on their yes). Don't retry the same image.
- `invalid image: heic: decode failed` means a JPG saved in an unusual way: convert it
  (`ffmpeg -i in.jpg -pix_fmt yuvj420p out.jpg`) and rerun with the copy.
