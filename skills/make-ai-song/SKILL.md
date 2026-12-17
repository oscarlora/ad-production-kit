---
name: make-ai-song
description: Make an AI song video ad — a sung song (Suno) is the whole audio, animated clips act out each line, and word-by-word captions let people sing along. Use whenever someone wants an AI song ad, a singing ad, a jingle-style or music-video ad, or says "make a song ad". Covers concept, lyrics, the song and its word timings, sheets, storyboard, a still and a clip per line, the edit, captions, versions, and delivery.
---

# Make AI song

The song carries the whole pitch; the clips act it out. Nobody lip-syncs the song (step 6). Every cut lands where a
sung line starts. Use the user's swipe file of song ads, if they have one. Every sheet, storyboard
and clip prompt follows **write-prompt**'s "How a model reads a prompt". Work in `outputs/<ad>/`:
`concept.md` (CONCEPT, LYRICS, then STORYBOARD; Studio reads the newest root .md, so keep it the only one), `music/` (takes, the final song and its timings), `sheets/`, `storyboards/`, `prompts/`,
`clips/`, `final/`.

## 1. Concept

Load the brand context (AGENTS.md). Pick the persona and angle first; default to the brand's most
emotional persona (grief, identity loss) unless told otherwise. Each concept steals one move from
the swipe file: a specific age in the first line, a named villain, a story told backwards, small
concrete scenes (a 3am clock). Write it as `concept.md`'s CONCEPT section.

## 2. Lyrics

`concept.md`'s **LYRICS** section: one table, `| # | Part | Who | Line |`, a row per sung or spoken
line (Part is Suno's section, e.g. `Verse 1: bouncy`; Who is the singer or speaker). Studio shows it on
Lyrics. Follow **write-copy** for voice and claims; check every ingredient, number and claim sung against the
product's current label (`products/<product>.md`) before making the song. Song rules:

- **Length:** about 110–130 sung words gives a 2-minute mid-tempo song. Suno ignores "short" or a
  BPM in the prompt: change the word count.
- **One line = one shot**, every line easy to picture.
- **The first line is the hook:** a person, an age, a moment ("I found a photo of me at thirty-nine").
- **The product enters in someone's words** (a friend, a grandma), named once as brand + category.
- Show the full lyrics after every change. Never generate until they're approved.

## 3. Song

    node tools/generate-music.mjs --lyrics <ad>/concept.md --title "<Title>" \
      --prompt "heartfelt mid-tempo pop ballad, 100 BPM, intimate warm female alto vocal, piano and soft drums, strings lift at the final chorus, vocal on the first beat" \
      --out <ad>/music/song-suno.mp3

Cut the chosen take to its sung part and time every lyric word (local Whisper on the take, laid
onto the lyrics' own words, so a misheard word keeps the lyric's spelling):

    python3 tools/edit-song.py timing --take <ad>/music/song-suno.mp3 --lyrics <ad>/music/song-suno.mp3.lyrics.txt --out <ad>/music/song-final.mp3

## 4. Sheets

Sheets and their crops as in **write-image-prompt**'s Sheets, with:

1. **Hero sheet:** the main character, plus any other age the story needs.
   Styles: **make-ai-animation** step 1's list.
2. **After look:** once the product has worked, the hero shows it: a second sheet of the same person
   visibly slimmer, about ten years younger and livelier (a brighter, fitted outfit). No change on screen, no interest.
3. **Cast sheet:** everyone else on one sheet.

## 5. Storyboard

One shot per line, or two short lines together, each clip 5-8 s, cutting only where a line starts (a clip
shorter than the model's minimum is trimmed in the edit). Split any line longer than about 6 s into two shots. The shots go in
`concept.md`'s STORYBOARD table: `| Clip | # | Time | Line | Setting | Who | What we see |`, Line
word for word from LYRICS. Storyboard sheets only if the user asks: one per clip in `storyboards/`, its
shots as 9:16 panels, no text in the pictures.

## 6. Clips

Write each clip's plan, `clips/plans/clip-NN.json`, once its shots are directed (a line without one shows only its scene): a sidecar's shape (`tool`, `model`, `params`, `refs`,
`prompt`) plus `out` (`clips/clip-NN.mp4`). Each clip starts from its line's still (below) on **HeyGen Video 1**
(`heygen-video-1`), or **Muse Video 2** (`muse-video-2`) for a 2D cartoon look; its refs: the still, then the crops of
every character, setting and prop in it, never the still alone. Something that enters or changes mid-clip (a
relative popping up, a new outfit) gets its own still from its sheet, one more ref named for the moment it appears. Its prompt, in the model's layout (**write-video-prompt**), times each beat in its
timeline, filling the frame edge to edge, no voices: a character saying a quoted line mouths it silently, nobody else's lips move. Name
what each reference is, and each character's mood in words. Direct it like a 1940s cartoon:
act out each line literally and over the top (freezing: shivering, icy breath; on fire: sweat, steam;
named details as close-ups: "diamonds and designer shoes" → the rings, then the heels), in period clothes for the scene (a 1940s nightgown in bed),
the camera always moving (whip pans, push-ins, smash cuts), a new beat every 2-3 s.
Studio's Storyboard shows a card per line: its takes (a redo of line LL is `clips/clip-NN-sLL[-x].mp4`, its clip's
whole takes, and the file the edit plays there, ticked), led by a draft: a plan (`clips/plans/<same name>.json`) newer than its
newest take, which the user checks before its Generate leaves you a comment: run that plan, one at a time, with its prompt saved to `prompts/clip-NN.txt`.
A still made for a line (a keyframe) shows at the end of its card with how it was made: plan it under the line's name too
(`clips/plans/clip-NN-sLL-kf.json`, its `out` the image, e.g. `refs/kf-LL.png`). Every clip gets one first, from the crops: make it at 1K and scale it to 70% (504x896), so it is as soft as the clips.
No clip renders until you've checked its still against each sheet (faces, clothes, props); when one is off, remake the
still, never patch the prompt.

    node tools/generate-video.mjs --model heygen-video-1 --prompt-file <ad>/prompts/clip-NN.txt --image <ref> … \
      --aspect 9:16 --duration <plan's> --out <ad>/clips/clip-NN.mp4 --timeout 1500

## 7. Edit

With **edit-video**: one edit document, 9:16, 1080p, 30 fps; the song on its own track. Takes with a character
stay muted (the model adds voices); a shot with no one in it keeps its sound (effects) under the song (`place` mutes it: unmute).

Build it as clips land, but a clip goes in only once the user approves it (they review each, not you), unless
they hand you a stretch to direct and place: then place each as it lands and they review the cut.
Then look at its frame sheets (AGENTS.md) to find its cuts, and place each shot on its line.

1. Place the shots: write a plan (`{"clips":[{"file","starts":[song seconds of each shot],"end"}]}`), then

       node tools/edit-video.mjs place <ad>/edit.json --shots <ad>/shots.json

   Start on the first sung word: cut any near-silent lead-in (`cut --from 0 --to <s>`). `check` the document for
   gaps and look at a `frames` sheet.
2. **End card**, about 4 s after the last line: the real product (`sheets/product.png`) on light grey, the offer
   above it and the guarantee below in the brand's fonts (map their files in the document's `fonts`), over the
   take's outro (the Suno take past the final cut) fading out. Without it the ad stops dead.
3. Captions (rules in **caption-video**), from the song's timing file:

       node tools/edit-video.mjs captions <ad>/edit.json --words <ad>/music/song-final.mp3.timing.json --max 6

   Never across two sung lines. The look: Fredoka 700 (playful, easy to read), white with a black outline,
   centered, the sung word yellow and 5% bigger (`active`: `#FFE100`, scale 1.05: a bigger word grows over the
   spaces beside it), the words to come at half opacity. A captioned cut is its own version (`edit-v2.json`), next to one without.

## 8. Versions and export

With **edit-video** (versions, Export), format `Song`.
