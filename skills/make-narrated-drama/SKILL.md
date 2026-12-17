---
name: make-narrated-drama
description: Make a narrated drama video ad — a storyteller narrator tells a woman's story in scenes while realistic AI actors act out every line, nobody speaking on screen, like YouTube "story recap" Shorts. Use when someone wants an AI drama, a narrated story or reenactment ad, a mini-drama with a narrator, or a real-looking story ad that isn't a testimonial.
---

# Make narrated drama

Entertainment first: a grounded, emotional story the viewer wants to see end, with the product as
one turn of its plot. A narrator tells it in the third person; real-looking actors play each line and
never speak. Format `Narrated-Drama` (**write-prompt**). Files: `storyboard.md` (concept and shots),
`script.md` (the lines alone, under SCRIPT), `voice/`, `sheets/`, `prompts/`, `clips/`, `edit.json`; Studio's steps
follow this file's.

## 1. Concept

**make-ai-animation** step 1, without Style. The look comes from references, never from words: never
ask for "realistic", "photoreal" or "cinematic" in a prompt; pass references that already look that way
(the brand's media, a swipe, a still from elsewhere). The brand's `memory.md` may require an AI
disclaimer on real-looking people: follow it.

## 2. Script

In `storyboard.md`'s STORYBOARD table (**make-ai-animation** step 2's layout and one-story rules), at the
length the user asks, with a one-line scene note per line; once approved, copy the lines into `script.md`
(`| # | Line |`). Time it at the reference narrator's pace (about 4 words a second for story recaps).

- **The narrator tells, never sells:** third person, past tense ("Carol was 54 when…"), one plain
  sentence per picture, every line something to film. It flows like a story read aloud, never punchy:
  each line carries on from the last ("And then…", "So…", "That's when…") in full spoken sentences.
  Quoted lines sound like whoever says them (a doctor speaks clinically).
- **Hook:** the first line breaks an ordinary moment with a jolt ("…when she suddenly collapsed").
- **A turn every 10–15 s,** opened as a storyteller would ("But…", "As it turned out…", "But she had
  no idea…"), leaving a question open until the next one.
- **Grounded:** each turn follows from the last and from her real life (`customers.md`'s words); no
  coincidence saves her.
- **The product enters as a plot turn,** found by someone in the story (never shown to the camera),
  after the people who should have helped didn't. From there it stays a story: each result is a moment
  she lives (weeding at 3 pm, the crossword), never a claim listed.
- **End** on the story's last beat. The narrator never says the offer or a CTA; the end card carries them.

## 3. Voice

Two takes (**generate-voice**), each a clear, engaging narrator and clearly different from the other
(voice and delivery), modeled on the reference's narrator when there is one. The user picks one;
its word timings set every shot (**make-ai-animation** step 3).

## 4. Storyboard

Once a take is picked, time every line from its word timings and add `Time` (start–end) and `Clip` columns
after `#` (Studio's Storyboard step shows #, Time, Clip, Line and What we see), with a CLIPS table below.
What we see on each line, in the What we see column: one shot per line (split a line over ~6 s),
each 5–15 s clip cutting only where a line starts. A line whose shot differs from the line before gets its own
clip, even under 5 s (4 s is the minimum take). The storyboard decides the cast, settings and props.

## 5. Sheets

Every character, setting and prop in more than one shot, from the storyboard (**write-image-prompt**'s Sheets).

## 6. Clips

One clip per line or lines, made one at a time on **Seedance 2.5** at 480p (**write-video-prompt**; plans and
Studio cards as in **make-ai-song** step 6), its refs the picked sheets of who and what is in it.
A character may say their quoted line softly on camera; the edit mutes that clip under the narrator. The camera moves like a film's, never handheld or phone-shot.
Each plan carries how its clip is placed, `"place": {}`, with `"mute": true` when a character speaks and `"grade"`: the
past look (step 7) for a flashback. Approve on a 480p take runs `edit-video.mjs approve` by itself: a 720p remake from the same
plan (`<name>-720`; the card's border runs while it renders), then `clips.json` and `edit.json` at the clip's CLIPS slot;
Approve on a 720p take only places it. Its comment closes when it's done; act on it only if it stays open (a failed
remake: fix and rerun `node tools/edit-video.mjs approve <ad>/clips/<take>.mp4 --comment <id>`). Nothing else is edited
until all clips are in.

    node tools/generate-video.mjs --model seedance-2.5 --prompt-file <ad>/prompts/clip-NN.txt --image <ref> … \
      --aspect 9:16 --resolution 480p --duration <seconds, rounded up> --out <ad>/clips/clip-NN.mp4 --timeout 1500

## 7. Edit

**make-ai-animation** step 7, narrated: the narrator, a music bed under it (**add-music**), each clip's
own sound, and word-timed captions with the key word highlighted (**caption-video**). Every flashback
gets the same past look, set as its clip's `grade` when it's placed: `{ saturation: 0.45, temperature: 0.35,
contrast: 0.9, vignette: 0.5, grain: 0.35 }`.
