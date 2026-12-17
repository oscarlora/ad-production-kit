---
name: write-video-prompt
description: Write a video clip prompt in its model's own syntax (HeyGen Video 1, Seedance 2.5, Gemini Omni 1.2 Flash, MiniMax H3 Max) and run tools/generate-video.mjs. Owns the video models, their sound and each model's prompt layout. Use for every clip, on write-prompt's rules.
---

# Write video prompt

Lay out each clip prompt for its model, on **write-prompt**'s rules, then generate.

## Video models

`tools/generate-video.mjs`; each model's clip lengths and reference limits are in its `--help`.
**HeyGen Video 1** is the default (sunra only, 5-15 s): the Seedance layout with references cited as
`<Picture 1>`, `<Video 1>`, `<Audio 1>`. **Seedance 2.5** (`--model seedance-2.5`) speaks the dialogue
it is given and takes the longest clips. **Muse Video 2** (`--model muse-video-2`, sunra only, 720p, 4-30 s, references cited as `@Image1`) keeps 2D cartoon
faces and styles: the default for drawn cartoons. **Gemini Omni 1.2 Flash** (`--model gemini-omni-1.2-flash`)
reworks one video it is given (restyle, relight, change the time of day). To animate a drawing that must keep its look and land back on its still (a painted animal runs, then stops), give Omni that still as both `--first-frame` and `--last-frame`: HeyGen redraws a painted subject toward a photo once it moves, and a reversed clip plays the motion backwards. **MiniMax H3 Max**
(`--model minimax-h3-max`) keeps a flat 2D drawing and its room steadier than Seedance: try it first
for drawn dialogue scenes. A photoreal person animated from a still goes on Omni (`--first-frame`), not HeyGen, which
adds an AI look; ask for "extremely natural, organic, physically realistic motion". All add
their own sound; only Seedance takes `--no-audio`. Mute what's left in the edit.

## Writing for each model

Workflows say what a clip prompt carries (task, who is who, timeline, lines, sound); lay it out in its
model's own syntax, never another's. The timeline adds up to `--duration`, and the last beat gets at
least 2 seconds or it is dropped. A clip covers only its own lines (the next line's action waits for its clip) and one main action, except short
lines in a row (a list, under ~2 s each): those go in one clip of hard-cut shots, timed `[0-1s] …`, each shot with its
own still, said which image is which shot; it costs one clip and keeps the pace. Otherwise a row with two
story beats (feeling ill, then fainting) becomes two clips, or the model rushes and blurs both; each opens with
everyone already in place, not walking into position. Something that
enters mid-clip gets told exactly where it comes from and how it meets what's already there (the box is already on
the floor; she holds the jar over it and never lets go). A group doing one thing (a line, a crowd, a parade) gets
exactly who, how many and in what order, and that nobody is added or doubled. It
names only who and what is in frame: someone out of frame isn't in the prompt, unless the one on screen looks or
reacts toward them. A clip that picks up an action mid-way (mid-stairs, mid-walk) gets the previous picked take's frame
at its cut as its last reference (`ffmpeg -ss <out point> -i <take> -frames:v 1 <ad>/refs/clip-NN-end.png`), stated as
position only ("the last image is the last moment of the previous shot: use it only to know how far up the stairs
they already are, not for the framing or the camera"); without it the action starts over. A camera angle the user
liked in a 480p picked take becomes a clean shot still, so it doesn't drift: its frame plus the sheets of who's in it
go to **write-image-prompt** ("recreate this exact shot sharp, same framing… take his face and clothes from image 2"),
1K, for the user to check; that still is the first reference of its next take (Approve remakes a 480p take at 720p from
its own plan, so the still must already be in it) and of any later clip from that angle
("the first image is the shot: keep its framing, camera angle and light exactly"). When nobody and nothing new enters
that angle, pass the still as `--first-frame` instead (no other refs): it holds the framing exactly, where a reference
drifts and lets off-screen people creep in. A shot back in a setting the film already showed starts from a frame of its approved 720p take, never a newly invented still. Never the raw frame: its blur
carries into the take. Every new shot still (a new angle or setting) also gets a frame of an approved 720p take as its
first image (one the user calls the look; a daylight close-up carries it best, a dim or wide frame drifts), named for the look only ("match its look exactly… not its scene or people"), so stills made from bare
sheets don't drift from the film's look (the clip made from that still already carries it, so it gets no look frame). A changed still is made fresh the same way, never as an edit of the old still: each edit drifts further from the look. It's a candid frame caught mid-moment, never a posed portrait. A person taken from footage (a hook clip) gets a sheet made from it, and each still of her takes that sheet plus a
frame of that footage for the look: her face alone makes the model copy the person and the background of that photo. Whoever has a sheet is named by it ("Linda is
the woman in image 3"), never described: say only what differs from the sheet (other clothes) and what they feel and do. Every clip carries the sheet of everyone in it, even when its still already shows them; when the still changes
their clothes, the prompt says to keep the clothes from the still. Write the clip's plan with the still as a ref before
making it, so the user watches it land on the clip's card.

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
  the whole result on frame sheets (AGENTS.md) before showing it. It keeps the video's motion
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

- **Order:** which reference is who or what; one line on the camera; the timed beats, each specific to its
  seconds; last, the don'ts and the sound ("No one speaks; all mouths stay closed. Sound design: … No subtitles,
  no text.").
- Open with `<Picture 1> is the scene.`: a checked still or setting angle, or the last frame of the take before, seen from the clip's
  own camera direction: HeyGen follows the reference's direction over the words (stairs shot from below made a
  climb come out walking down). When no sheet faces the clip's way, make that view as a new setting angle (an
  empty location, its own SHEETS row: **write-image-prompt**'s Sheets); the characters come from their sheets in
  the clip. Never send another clip for an angle (it copies that shot).
- Name every character's mood in every prompt: left out, it comes out smiling. Their look comes from their reference
  ("<Picture 2> is Jane"), never from words (**write-prompt**). Where an off-screen partner is, only when the one on
  screen looks or reacts toward them ("looks toward the left edge, where Jane sits").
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
