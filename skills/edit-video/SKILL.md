---
name: edit-video
description: Assemble and revise a video ad in ADPK's own editor — an edit document (outputs/<ad>/edit.json) that Studio previews live and tools/edit-video.mjs exports to MP4 with the same engine. Use when cutting rendered clips into a finished video, adding the hook, captions, music, sound effects, transitions, zooms, color or an end card, applying the user's review comments from Studio, or exporting ("tighten the pacing", "fade between these", "grade them to match", "duck the music", "export it").
---

# Edit video

An ad's edit is one JSON document, `outputs/<ad>/edit.json`. A version that changes only the hook
(`edit-v2.json`, `edit-v3.json`…) holds just its hook on top of `"base": "edit.json"`, so body changes
happen once, in `edit.json` (a music bed that opens the base opens each version too, and so does any audio
from 0 that runs past 5 s: split a voiceover or sound stem at the body's start); one that differs more (a reframe, **recut-shorts**) is a full copy.
Editing marks the ad as yours until you push (sync-brand). Studio's Workflow page shows it live in
the ad's **Edit** step: preview, timeline, and a side panel (review comments, the media in use, the brand's and the shared library to add from, Export, settings). Change the document
(or replace a media file it uses) and the preview follows within a second. Schema, flags and every subcommand: `node tools/edit-video.mjs --help`.
Every edit lives in the document, where the user can see and change it, never baked into a media file: a retimed
shot is a clip with its `rate`, a re-said word a clip on its own voice track over the muted original. Only a new
sound itself (a cleaned or cloned voice) is made as a file. What the editor can't express yet gets added to it
(engine and tool), not worked around outside it.

## Build

1. **Gather:** clips in `clips/` (a creator's footage in `footage/`, checked by **review-ugc-footage**), voiceover, music (**add-music**), sound effects (**generate-sfx**),
   product graphics (**search-media**). The preview loads a file the moment the document names it: finish new media
   (write it under a temp name, then rename it) before pointing the document at it.
2. **Write the document:** tracks top to bottom (hook and text, captions, video, voice, music, SFX),
   every time on the timeline clock, one clip at a time per track (what overlaps in time goes on its own track; Studio shows it that way and saves it so on the user's first edit). Clips trim with `in`, play at `rate` and get `transition`s. Studio labels a media clip by its file name; give it a `name` only to link a take's picture and voice. A speaker's
   take goes in whole: `tighten` finds where its speech starts and ends (a transcript's word ends run early).
   Anything that changes over time (zoom, volume, saturation…) takes keyframes, at timeline times too, not the clip's
   (a clip at 10.4 s zooms with `[[10.4, 1.5, "ease"], [12.7, 1.9]]`). An element built from several tracks
   (an end card and its offer lines, a hook's stacked text and badge, a motion graphic, a list) goes in one `group`
   named for it (`"group": "End card"` on each, the tracks together); Studio shows it folded into one row.
3. **Captions:** `captions --words <transcript or song timing>` writes word-timed lines (**caption-video**).
4. **Check:** `check` (it also flags a cut into speech, which listening misses, and starts in the background
   whatever Studio's preview would otherwise make on first play, so playback never stalls), and `frames --at …`
   when you need to see a moment. Run it after every change that adds or retimes a clip.

## Revise: live review

The user also edits by hand in Studio (moves, trims, splits, deletes and duplicates clips, edits text and captions,
sets volume, speed and position, mutes tracks), which writes straight into the document: re-read it before each
change, change it in place from then on, and never rebuild it from a script over their edits.

The user leaves comments on the preview (a moment, optionally a box on the frame, or a stretch: `t` to `to`). Work through them as
they come:

1. `node tools/edit-video.mjs comments outputs/<ad> --wait` as a tracked background command with no
   time limit: it exits with the open comments the moment there is one, with a contact sheet of their
   moments (the rest, and `--take`: `--help`).
2. The comment's `clips` (the clips the user attached) say what it's about, ahead of its moment and
   what was `showing`; then look at the sheet: the box says which word, face or object it means. Make each change on
   what it's about: a clip's look on the clip (it then starts and ends with it), keyframes only for
   change over time, timed to cuts or word times, never by ear.
3. When a change moves or retimes something (a cut, a keyframe, a position), check one `frames`
   sheet for the whole batch at the first and last frame of each change and just outside it. A
   change of wording, color or volume needs no sheet. A change to what's heard: `audio --from --to
   --transcribe` on the changed stretch, never an export.
4. `comments outputs/<ad> --done <id> --reply "<what changed, in a few words>" --span <from>-<to>`
   (the changed stretch, which Studio's Watch change button plays), as soon as its change lands, even
   when it was settled in chat; until then Studio shows it as being worked on. The user watches it and approves
   it, which archives it, or sends it back: it comes back open with what's still off, the earlier
   rounds in its `history`.
5. Start the wait again.

Comments are one file each in `outputs/<ad>/comments/`, in the language the user writes in; reply in it.
A comment on a brief (.md) or `footage.json` has `file` and `quote` (the text it's about) instead of a
moment; its `--done` takes no `--span` (and on a brief, a `--reply` only when you changed something).
One left on a review link (**write-handoff**) also has `by`, who wrote it; on an image it has `file` and
`box` instead of a moment, and its `--done` takes a `--reply` and no `--span`. The reply shows on the link.
One from the user's own edit in Studio carries `edit: { where, from, to }` (plus `deleted: true`
when it deleted rows, a column or blocks; `from` is what went): bring what depends on it in step.

## Pick the style

For talking-head or UGC footage, settle this first:

- **Retention** (the default for UGC talking heads) — footage that isn't engaging on its own. Every
  edit has to earn watch time: stacked lists, slapped words, a tracked highlighter on the label,
  zooms and sound effects. No music unless asked.
- **Plain ("yapper")** — the person or footage already holds attention. Hook text and captions only;
  no music (the clip runs continuous, often with its own native sound). A zoom only where it helps,
  never where it breaks the raw, organic feel.

## What to reach for

Work in this order, since each step shifts the timing of the ones after it: clips and fixes,
`tighten`, speed (UGC speech plays at 1.2×, every time on the timeline rescaled with it; judge it by her movement too, since a close-up shows speed more than a wide shot, so a stretch can run slower than the rest), overlays
and zooms, sound effects. A hook version (`edit-v2.json`…) owns its hook clips: copy V1's opening
settings into it (the push-out, the whoosh's trim, the hook text's position) and recheck after each
change to V1's. A version spliced from stretches (`recut`, or a line inserted from a raw take) gets its
zoom keyframes set again per stretch, every keyframed track moved with its clips, and a `frames` sheet
across each join.

- **Cuts and pacing** — shots on the voiceover's lines (`place`); cut to music: a music-led stretch cuts on
  the downbeats, and under a voiceover each shot cuts on the half-beat at or just before its word, never after it. A voiceover
  that reads the on-screen cards is one take with linking words between cards ("Then…", "And…"), each card showing
  as its sentence starts; a shot held past ~4 s drifts, so split it with a second clip of the same thing; `cut` removes a stretch (a pause,
  a line) from every track and closes the gap, captions and keyframes included; `move` puts a line
  (every track's layers over it) at another cut, to reorder lines. For a real speaker
  (UGC, talking head), `tighten` takes out every breath, lead-in and pause by waveform, guarded by the
  words; run it once the takes are placed, and again after any retake. Then find the pauses it left, again after any take swap or speed change: transcribe the `audio` mix (music muted), read it for a phrase said twice (two tries both kept), and take every gap over ~0.25 s between words (a loudness threshold misses pauses filled with a breath or room tone), bound each by where her speech stops and restarts (10 ms loudness steps), and `cut` each to ~0.12 s. A quiet stretch inside a word (the closed lips of the "p" in "improve") is not a pause: after the cuts, transcribe the whole mix and undo any cut that lost or split a word. A soft last sound (the "ss" of "moodiness", the "n" of "iron") can fall outside a line's end: check every cut's tail, high-passed (~3 kHz) for an s and full band for an n or m, and extend to keep it. A join between two tries starts on the new try's first word: settle every `check` "cuts into sound" by transcribing the mix across it (`audio --from --to --transcribe`), never by assuming, since a stray syllable of the other try ("…dy it took") or of a dropped word ("story-a…", "…ber you") reads as a glitch. To drop a word mid-line, cut from
  the end of the word before it to the start of the next word, each on a loudness dip (10 ms steps). A dip can sit
  inside a word (the "b" of "November") and word times run a syllable off, so test each edge: move it one dip at a
  time and transcribe the join; the first dip where the transcript reads right ("fact that", not "factor that") is
  the word's edge. Never cut inside sounds that run together; use a take where the word stands apart if
  one has it; keep both sides in the same take, and check by ear. When two tries run together with no quiet between them, keep the take as said: a repeated word reads natural, a garbled join doesn't. Across any join, match the two words' loudness by turning the louder one down, and never leave a gap of digital silence (her room tone carries through). A wrong number is fixed the same way, by
  cutting its extra syllable ("sixty-three" → "sixty"), never by muting the rest of the line. Punch in ~1.2× at
  the cut only when the jump shows (a smaller step reads as a jump); when it barely does, a push reads as a mistake.
- **B-roll** — never a flash of the talking head under ~0.7 s between two B-roll shots (extend the
  B-roll instead), and a B-roll shot or photo ends exactly on the cut it meets, never a frame early, no jump cut inside a B-roll shot under ~0.8 s, and no one in it visibly talking
  for long (a beat of product in use is fine). A B-roll shot holds ~1.5 s or more (shorter shows
  nothing; run it on over the next phrase), and a shot of an action shows it land (the capsules in
  her hand, not the bottle tipping). Slow a shot down (to ~0.8×, no slower: below that it drags) to use only the moment that fits, ending before she lowers the prop or reaches for the camera. A take starts on its action, never on the lead-in (an empty frame before she walks in, a blank look, eyes off camera): pick each shot's `in` from a sheet across the whole clip, never a guessed offset, and check its first second on a sheet. Wherever the speaker looks off camera mid-line (reading her script), cover it with B-roll: check every second she's on screen on a sheet (~0.3 s steps). Under an off-camera voice's line, her
  own shot runs on, muted (still listening, or holding the gesture she ended on), and she answers ~0.2 s after it ends; a
  reaction lifted from another moment (a laugh) reads staged. A shot
  goes where its action happens in the story (her bag of bottles as she reaches into it); when she starts on camera an action a B-roll shot shows close up (knocking a bottle over, sweeping bottles into a bag), cut on that action, the B-roll picking up the same moment, so the move carries across the cut (never the setup). Every shot
  shows what its line says: one placed only to fill or to cover (an eye dip) that the words don't name
  stays out, and she stays on screen. The product's own shots (the jar held up) start at the line that
  names it, never while she's still on the problem: shown earlier, it sells before the story earns it. No shot appears twice in an ad, an edited or generated variant of it included. Under a speaker, B-roll plays muted (`mute`): her voice and the music carry the sound. Stock that
  illustrates a line can take the top half (`w` 1080, `h` 960, `y` 480, `feather: { bottom: 160 }` so it fades
  into her) while the speaker's clip moves down to the bottom half (`y` keyframed, held), for that line only.
  A retention edit mixes all three across the ad: full-screen B-roll, top-half B-roll over her, and overlays on her. A static stretch (the product held up to the
  camera through the CTA) gets product-in-use B-roll, one shot per phrase, nothing already shown, keeping
  the speaker for the last line and the end card. Check every product shot for a mirrored label
  (**review-ugc-footage**) as you place it.
- **Cut-out (green screen)** — a speaker filmed for new backgrounds (a green screen or any plain one):
  `node tools/remove-background.mjs <clips> --out <ad>/mattes` makes each clip's matte (run it in the
  background: ~0.3 s a frame), and each of her clips takes `matte`. A background track below her changes
  with the line (a still drifts slowly, `scale` 1 → 1.06); cut out, she can step aside (`x`) for a card.
  No zooms on her: a cut-out pushing in over a still background reads fake. Beside a card she points
  at it: check each pointing gesture on a sheet and `flip` the shots where she points away (not one
  where she points straight up with both hands).
  A reaction under someone else's voice (a mashup hook) comes from a silent clip (an empty transcript), never one
  whose lips move: frozen or slowed frames hiding the talking read fake. Dark footage mattes badly: give her a
  rough soft spot shaped around her head and shoulders (a blurred drawn matte), not a box.
- **Transitions** — UGC: hard cuts, anything else only on request. Otherwise `transition` on the
  incoming clip: fade for a mood shift, slide, push or wipe for a jump in place or time.
- **Zooms** — plan them all before keyframing any: list the sentences and key phrases with their times, then give
  a move only to a sentence it reinforces (a hook or reveal building curiosity, a resolve, a punchline);
  most hold still at the clip's framing, stepped between ~1.0 and ~1.1 at each cut so a jump cut reads
  as a cut (the step on the cut's own frame, never on a word after it). Set moves on the track's `transform` so a cut inside the sentence keeps one running
  (a move never changes mid-sentence). Vary type and depth (1.1–1.3): a hard punch (a set scale from
  the sentence's first frame), a slow push-in (~1.06–1.1 across the sentence, eased `ease`; suits a
  question that builds tension), or a fast push on the start of a key *phrase* of 2–5 words, over
  ~0.35–0.6 s eased `out`, held to the sentence's end; a hook or reveal can chain a slow push into a fast one. Pick each move from what the line
  means (a calm line gets a slow push or none; a shock or a punchline gets the hit), and let moves flow:
  a slow push carries straight on from a fast hit (a stop, then a start, reads as a bug), never more than
  one change of move in ~1.5 s, and a line that recurs (the same excuse, the same joke) gets the same move
  each time. A hit needs about a second before the cut,
  else it snaps back and reads as a glitch; a zoom-out happens on a cut, or mid-shot only as a fast
  pull-out on a punchline. A
  phrase that names a motion ("up and down") can take a literal camera move: frame that shot a little
  tighter from its first frame so the move has room without a visible zoom. Keyframe `scale` with an
  `origin` on the subject. None during an
  on-screen list; text never rides a zoom. Stills (photos, generated images) get the same planning, each its own move
  from its line (a hit on the word it names, a slow push, a hold that creeps in, a pull-back reveal), never one
  identical push on every image. A keyframe's easing sits on the keyframe that starts its segment.
- **Tracking** — a zoom or overlay on something that moves (a label, a jar, a hand) follows it
  frame by frame: `track --clip <name> --at <t> --box x,y,w,h`, with `--follow` for the overlays and
  `--zoom` to zoom the clip onto it. It follows the first clip with that name: give each cut of a take its own
  name (`Body1 · 2`) before tracking inside it.
- **Hiding** — a competitor's name on screen (a label, a logo) gets a `hide` clip per object (soft
  pixelation, `cell` ~7, so it still reads as a bottle; `style: "blur"` when asked), on a track above the footage
  and below the text, following the object with `track --follow`. Where the tracker loses it (a hand
  over it), keyframe the box by hand; check every shot it's in on a `frames` sheet, hooks included. One
  box over a still cluster can't follow a bottle she lifts: each lifted one gets its own, tracked.
- **Replacing a screen** (a tablet or phone showing the wrong page) — the ad's own `fx.js` layer pinned to
  the screen's four corners in perspective, from zoomed full-size frames (rough corners show), confirmed
  frame by frame (a screen that looks still drifts, and footage can jump), each edge pushed ~5 px under the
  bezel so no sliver of the old page shows. A hand crossing it: a muted copy of her clip on top with a matte
  of only what covers the screen (each frame against a clean plate of the screen, skin only). `cut` plays a
  muted copy through and moves keyframes it doesn't know: after a cut, split the copy by hand and recheck
  the layer's corners.
- **Open and close on a move** — open on a fast push-out (1.2 → 1.0 in ~0.2 s, `ease`), its fastest
  moment on the whoosh's peak; close on a fast zoom (~3×, `track --zoom`) onto the product after the
  last word, centered and above the badge, the offer coming in once the zoom clears the face.
- **Color** — `match` grades every clip toward the median look (`--ref` toward one clip); `grade`
  takes exposure, contrast, saturation, temperature, grain, vignette, each keyframable.
- **Sound** — you choose it: music (**add-music**) and effects (**generate-sfx**); reference a shared
  library file in place (`../../../../Shared/Library/inputs/media/<file>`). An effect earns its place by marking something (a
  move, a reveal, a list item) on a line that is a joke or a hit, never as decoration or on a calm line, and goes when what it marks goes or moves (`check` flags one left
  marking nothing). Time each effect from its peak (**generate-sfx**, Place). The music sits at one
  flat level (**add-music**); `moves` lists where the picture moves, for effects on actions.
  A noisy or mumbled voice: **generate-voice** (`isolate`, `patch`). Footage shot in several rooms runs every clip,
  each version's hook included, through the same voice fix before the edit (`enhance`, or `isolate`; the workspace's
  call), then each shot's level is matched to the rest. A speaker's own takes, even from two sessions, get only
  `volume`: eq, compression or echo on them reads processed. A patched or cloned line sits in the edit dry
  and is matched there: `voice-match --clip <it> --ref <the speaker's own take>` writes its eq, compression, room
  echo and volume until each band is within ~2 dB, and a looped `audio` clip of the take's room tone (a pause in it)
  runs quietly under it. With no music (ASMR), every
  shot plays its own sound, voices included; a voice comes out only where it fights the text, with
  another shot's handling sound under it. Even out the shots' levels (`volume` in dB): a cream going on
  is often ~25 dB under a machine.
- **Proof visuals** — big and high-contrast, with a thin `border`, cutting in. A review shows as one card, the
  photo on the left and the words on the right, both one person's own (a store's results section; never a drawing, or
  someone else's photo beside a review). A diagram that explains (where fat sits) goes full screen with its point
  above it as "X = Y"; a line on how something works (X runs on Y) gets a full-screen motion graphic of a visual analogy a
  child would get (one battery powering what she names), minimal: dark background, one accent, thin lines, smooth fades,
  timed to her words, no sound effects. Something she names that has footage (the capsules, an ingredient's source) plays as full-screen
  B-roll, not an overlay; an ingredient shows its living source (the animal on its land, the plant picked by hand), never raw
  meat, which reads as disgust. A study she cites shows as a screenshot whose own visible words state her point (its title or
  headline, highlighted), not a page that only relates to it. A comparison (X vs Y) is one minimal static chart: a dark
  see-through panel holding a short title and one row per item, its label and bar inside, under the product rather than over
  its label; no build-up animation on anything shown under ~2 s.
- **Text** — hook, lists and end card as `text` / `rect` / `image` clips. Text overlays cut in, no entrance animation, unless the user asks. Everything sits where both
  feeds show it: inside the 4:5 crop (y 285–1635 on 1920) and above the Reels UI, which covers the
  bottom ~35% (so no text below y ~1250), with room to spare — about 90 px inside the zone on every
  side (no text above y ~375), text blocks at most ~880 px wide (a hook may run a little wider, ~960 px, to stay at 3 lines without shrinking) — and clear of the face and the product. When it won't all fit, the
  safe zone wins, then the face and product, and size gives way: shrink a graphic before moving it
  out (`check` flags anything outside the zone). An end card centers as one group (headline, product, line) in the
  4:5 crop, with even space above and below. Never zoom or shift a shot to make room for text alone;
  move the text (over the legs, low in the zone) instead. An ad built on visual proof (photos, review cards,
  diagrams) keeps the top ~40% for its text and visuals: frame her talking shots lower and centered (`scale`
  ~1.25, the top edge held at the frame's top, `x` on her face) so they never cover her face. No text repeats what other text on screen already
  says, and each reads on its own (not a lone "ORGANS": "ORGANS = B12 + IRON"). Text that replaces the
  captions sits in their spot (a list stacking up from it), so the eye never moves; only the hook sits
  higher. Captions stay centered
  in one spot; while the product is held they may shift only up or down, inside the safe zone, and
  overlap it when it can't be cleared. Other on-screen text replaces the captions for its whole
  sentence (**caption-video**, Hook); when that text is shortened or moved, the captions come back for what it no longer covers. Break text into lines by hand (`\n`) on its spoken beats, one phrase
  per line ("Spent more on supplements / than your car insurance? / You need to hear this" is three), the lines of
  similar length and never one word alone on a line, and never a dot (·) between phrases. When the speaker lists things, stack them: one line per item with an
  emoji (a person in it matches the viewer: a woman for a women's ad), in on its word with no sound, held to the cut. Small print
  (a results disclaimer: small white text, no outline, opacity 0.7, a light shadow) sits at the very bottom edge, the one thing allowed outside the safe zone, and shows only beside the claim it covers, never in the hook, and none in a
  first-person story. Text marks facts, lists and proof; the speaker's own experience ("my skin hasn't
  looked this calm") stays in the captions, since a graphic over it reads as an ad. Cards and
  stickers (a review, benefit pills) look like the platform's native stickers: flat, no shadow, one
  corner radius and fill for all of them, each thing in its own box (benefits apart from the review).
  The hook text names the problem as the viewer pictures it ("breaking out like you're 14 again"),
  not a summary of it, and a hook card shows whole from the first frame, never built up item by item.
  A hook that steps through results over time (A, then B, then C) zigzags: each step on its own line,
  offset left and right, joined by hand-drawn marker arrows (white, no outline, the text's soft shadow, an
  open V head) leaving the side of one line and pointing into the near side of the next, so the eye reads
  the chain at a glance.
- **Short cuts** — more ads from the same footage, under 30 s: **recut-shorts**.
- **Other placements** — `reframe --size 1080x1350` (4:5) or `1080x1080` into a new version, then
  check its text on a `frames` sheet.
- **Motion graphics and anything else** — the ad's own `fx.js` (custom layers, transitions, animations;
  the contract is in `studio/engine/draw.js`; a whole coded video: **make-motion-graphics**), one file with
  no imports (Studio loads it alone). A layer draws with `env.mg` (`studio/engine/mg.js`) and animates with
  `env.motion`: `timeline(c, t, build)` for a GSAP timeline, `three(ctx, c, t, env, setup)` for
  a Three.js scene in the clip's box. Both are posed for the exact frame, so the preview follows a save
  within a second and the export matches; check moments with `frames`. Something a second ad needs moves
  into the engine.

## Export

The Studio preview is the live edit, so review and revisions never need an export. Export only when the user
asks or approves the cut; with several versions, only once every one is approved, then all together. An approval
also means pushing the brand (AGENTS.md) right after the export (and again after each later approval). `node tools/edit-video.mjs export outputs/<ad>/edit.json` (or the user's Export button): H.264 + AAC at
−14 LUFS into `final/<id>_<initials>_V<n>_…mp4`, about 20 s for 80 s of 1080p; `--out` names it per the brand's
brief template if it has one. Several versions go in one command (`export edit.json edit-v2.json …`), all at once (one by one on a light computer). `--scale 0.5` makes a quick draft,
`--from`/`--to` a section. Never grade your own render; hand over the path.

HDR phone footage (iPhone HLG / Dolby Vision, PQ, BT.2020) is tone-mapped to SDR BT.709 automatically
(tools/lib/hdr.mjs: libplacebo, else zscale + hable, else a plain colorspace conversion), so preview and export
match what the phone shows instead of looking washed out. The SDR copy is made once per file (cached in the OS
temp folder; the first preview or export of a long clip waits for it, roughly 0.75x real time). SDR files pass
through untouched, and exports are tagged BT.709. Or shoot SDR: iPhone Settings > Camera > Record Video > HDR Video off.

Final cuts are heavy files a plain push skips: push with
`node tools/sync-brand.mjs --push workspaces/<WS>/<Brand> --originals`.
