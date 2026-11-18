---
name: write-video-prompt
description: Write a video clip prompt in its model's own syntax (Seedance 2.5, Gemini Omni 1.2 Flash) and run tools/generate-video.mjs. Owns the video models, their sound and each model's prompt layout. Use for every clip, on write-prompt's rules.
---

# Write video prompt

Lay out each clip prompt for its model, on **write-prompt**'s rules, then generate.

## Video models

`tools/generate-video.mjs`; each model's clip lengths and reference limits are in its `--help`.
**Seedance 2.5** is the default: it speaks the dialogue it is given and takes the longest clips.
**Gemini Omni 1.2 Flash** (`--model gemini-omni-1.2-flash`) reworks one video it is given (restyle,
relight, change the time of day). Both add their own sound; only Seedance takes `--no-audio`. Mute
what's left in the edit.

## Writing for each model

Workflows say what a clip prompt carries (task, who is who, timeline, lines, sound); lay it out in its
model's own syntax, never another's. The timeline adds up to `--duration`, and the last beat gets at
least 2 seconds or it is dropped.

**Seedance 2.5** (BytePlus guide: `docs.byteplus.com/en/docs/modelark/seedance-2-5-prompt-guide`),
under 1,000 words:

- **Order:** what each file is (`Image 1 is the first frame.`, or `Image 1 is the host, Image 2 the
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
  what the prompt doesn't mention is kept. It can't change or add speech in the video.
- It cuts between shots by default; for one, open with "In a single continuous shot, no scene cuts."
- References in plain words, in upload order ("the woman from the first image"), never tags like
  `<IMAGE_REF_0>`. A frame: end with "Use this image as the starting frame." Timeline `[0-2s] … [2-5s] …`.
- Dialogue: who, the voice, then the line in quotes: `she says in a warm American alto: "Exact
  words."` On-screen text in quotes too, saying where it is.
- Sound in one closing `Sound design:` sentence, then exclusions said plainly ("Do not add other
  dialogue. No subtitles."). "No music" doesn't hold; take music out in the edit.

Either model:

- An error naming `PrivacyInformation` means it read a reference as a real person's face (it can
  misread a realistic AI-made one). Only then tell the user and offer the same clip on the other model
  or a more stylized face (on their yes). Don't retry the same image.
- `invalid image: heic: decode failed` means a JPG saved in an unusual way: convert it
  (`ffmpeg -i in.jpg -pix_fmt yuvj420p out.jpg`) and rerun with the copy.
