---
name: write-prompt
description: The rules every generation prompt follows (image, video, voice) — the product-reference rules, revisions, how a model reads a prompt (with the troubleshooting every generation uses), photography direction, and the ad naming convention (IDs, folders, files). Load it with write-image-prompt or write-video-prompt, and whenever naming an ad.
---

# Write prompt

Rules for every prompt; **write-image-prompt** and **write-video-prompt** lay one out and generate it.
Decide everything; never leave a choice to the model (no "water or can").

## Core rules

- **Scene effects wrap around the product, never onto it.** Whenever a render adds lighting or atmosphere near the product, state: *"nothing printed on the product — no text, no graphic, no signature — may be altered, replaced, or redrawn to match the lighting; the product's surface is pixel-identical to its reference, only the light falling on it and the space around it changes."*
- **Never describe how the product looks**, anywhere in the prompt: no size, shape, proportions, label colors, artwork or typography; describing invites a redraw. Name it, point to the image, add the negative rule: *"The Acme serum bottle. Use the referenced product image(s). Do not regenerate, redraw, or modify the product or its packaging text — place it as-is."* Scene, layout and overlay text are free to describe. For per-flavor positions, name the flavor, never its look.
- **Use the sharpest packshot there is** (the store's product images often beat the library's crops; catalog it
  first): a small crop comes back with a blurred or redrawn label.
- **A product whose label must read goes first in the references and fills about a third of the
  frame height**; small, or listed after the people, it gets its label redrawn. Keep fingers off
  the label. In a stylized world (stop-motion, 3D), the real product photo still sets the label: ask
  only for the scene's light and material on it. The video workflows' product reference is the ad's
  `sheets/product.png`, and in a drawn style the drawn product sheet too (**write-image-prompt**'s Sheets).
- **A product held in a hand needs an in-hand reference.** Add a photo of it held in a hand (**search-media**), cropped to the hand and product (a face in it takes over the character), and tell the model to match that product-to-hand size; the packshot alone gets the scale wrong. What comes out of it (capsules, gummies, powder) gets its own real close-up too, or the model invents it.
- **Each generation is stateless.** Describe the final image, never an edit of a previous attempt (no "don't do X" caveats about a prior output). Hard requirements (element counts, "natural undistorted proportions", single image) go in the prompt's constraints. To fix an ad, rebuild the whole prompt fresh; never add product-appearance or dimension language to force a fix.
- **Revisions regenerate — never edit a previous render.** For any revision (ad, frame, clip), fold the change into the prompt that made it (an ad's is in its record) and generate fresh with the original refs. No image-to-image edit pass on a prior render, and don't ask edit-vs-regenerate (image edits stay fine for preparing base photos, or when the user asks). When recasting real footage, the base is always **the original source frame**, with a short prompt naming only the change. To keep a person across shots, add a **face-only crop** (head and hair) from their approved frame and say "use image 2 only for the face and hair, nothing else". Never feed a whole generated frame back as a reference: each pass gets crisper until it reads fake (except a previous take's last frame for position only, **write-video-prompt**, or an approved
still a video edit takes as its look: **write-video-prompt**).
- **References:** the tool hosts local files itself (on the provider's file hosting, or signed R2 URLs for the AI Gateway); there is nothing to upload or delete. Pass an existing HTTPS URL directly when the reference isn't a cataloged brand asset.

## How a model reads a prompt (every generator: image, video, voice)

- **Every word is an instruction, and the model may take it literally.** A word with a second meaning
  can turn into it: "marigold dress" grew a flower. Use words with one meaning, and state speed,
  size and timing outright instead of implying them. Say each thing once, and only what you want, never
  what to avoid (except a feeling's loud neighbour, below): a "no Y" pulls the model toward Y, and a "keep X" that the change needs undone wins over it.
- **Traits leak.** The model fills whatever the prompt leaves open from everything else it sees.
  State every trait that matters (age, tone, speed; an accent as in **generate-voice**) first and
  outright, describe the rest in plain, neutral words, and leave out what the model doesn't need,
  such as a name nobody says in the shot. A story's person or place ("Linda", "Jen's house") is named only
  beside the reference that shows it ("Linda, reference image 2"); without one, describe it plainly ("one
  straight staircase in a modest American house"): the model doesn't know the story.
- **The reference image is an instruction too.** Its pose, expression and composition decide what
  happens first: the person who looks mid-speech gets the first line. Make the starting image set
  up the action you want. Everything in it can land in the output, so crop it to what the shot needs:
  a jar left in a frame used for a "before" shot (a frozen face) comes back in her hand, tying the product to the problem.
- **Name each subject one way, everywhere.** With several people or objects in a shot, identify each
  by position and look, in the same words every time. A label must fit only its subject: calling an
  off-screen speaker "GREEN" while a dancer in green is in frame points at the dancer.
- **Tag each reference by kind and number, in the order attached, and say who is in frame.** `@image1`, `@image2`, …
  and `@video1`, … ("Linda from @image1, the reception from @image2"); the product goes first in both. One image, one
  job: crop a grid sheet into its panels and pass only those the shot uses, each named for what it shows ("the living
  room facing the sofa"); a grid passed whole gets its panels mixed (an invented door, a table that moves). List exactly
  who is in the shot; otherwise the model fills it with people from the sheets. A subject with a reference isn't
  described (no face, hair, clothes or room contents): the prompt says which reference is who, their mood and where
  they are. Describe only a subject without one, plainly.
- **Say what kind of footage it is, in the camera line,** or people look into the lens. A drama: "A scene from a
  drama film, one continuous shot. Nobody ever looks at the camera."; a UGC format names its own type. The aspect
  ratio stays out of the prompt: the tool's `--aspect` carries it.
- **No mirrors.** The model duplicates people and the reflection doesn't match.
- **Keep bodies neutral for content filters.** Anatomy and pose words ("from the chest up", "leaning
  far forward") get frames blocked. Frame by waist, shoulders or collarbones, and use neutral poses
  ("sitting on the edge of the seat").
- **One main motion per moment.** Stacked movements (a camera orbit around a spin) blur together and
  slow down; give one main motion and its tempo.
- **Open mid-motion.** A clip whose first second is someone standing still wastes it: state that
  from the very first frame they are already moving ("already turning, arms rising").
- **A feeling is a reaction to the moment, not a trait or a pose.** "A small, shy laugh, like a
  friend just teased her for showing off" reads real; "quietly confident", a shrug or a shoulder
  roll reads staged. For an everyday act (taking a capsule), "neutral" means calm and quietly
  content, unhurried, looking off into the distance: never unhappy, and never a performed smile. A quiet state
  gets pushed to a big face ("dizzy" came out a wide-eyed gasp): write the face plainly ("dazed, eyes heavy, mouth
  relaxed") and rule out its loud neighbour ("no gasp, no surprise"); speech too ("says it softly, not as a
  secret", never "whispers"). Give it one or two small everyday gestures that carry the feeling (waking up: lifts
  her head, blinks, wipes the corner of her mouth) and close with "calm, organic, small movements, nothing dramatic".
  At most two actions in a 4–5 s clip, at real-time pace ("she is in no rush"): more plays fast and forced. Spell out a physical exchange (a handoff, a hug) the way real people do it, step by step (her hand under his head, only then she lets go), or it looks fake.
- **A hand with nothing to do rests on something** (the counter, her hip). Left hanging in the air,
  it reads fake.
- **Animate from the frame, not against it.** A clip's action works with what its start frame
  already shows. Asking for something the frame contradicts (jars standing in a row, prompted to
  slide over one at a time) or lacks (a friend handing over a cup in a frame they aren't in) breaks
  the physics. Keep each motion simple (point, pick up, lift, turn, light up), but keep plenty of
  it: one clear beat after another, each on its word.

**Pass references as a bash array** (`R=(); R+=(--ref a.png)`, then `"${R[@]}"`).

**When an output surprises you,** the cause is in the prompt, the references or the parameters.
Find what could explain the result, rewrite it, and regenerate only that item.
Never patch with a negative ("no yellow flower"): naming the thing plants it. Then fold the cause
into this section as a general rule.

## Photography direction (when photography is needed)

Default to a realistic, handheld, casually composed iPhone photo, not a styled brand shot: imperfect and grainy, noisy shadows, no glare, no extreme softness on skin, no specular polish. Always write the exact phrase **"amateur, user generated iPhone photo"** (for video, **"amateur, user generated iPhone video"**) in any prompt meant to read as real (UGC scenes, start frames, backgrounds behind faux UI, lifestyle shots) unless the user asks otherwise.

A realistic scene starts from a real one: find a frame of a similar scene in the media library (**search-media**) or a photo, pass it as image 1, and ask only for the changes. Replace the person in it unless their consistency is the point. A frame keeps the real detail and quality that a scene described from scratch loses.
Recasting someone else's footage (a creator's clip, made to fit another persona or to reuse) changes it completely: a different person, clothes and scene, keeping only framing, timing, gestures and the product. A few added wrinkles still reads as the same creator. The product is never touched: say the jar, label and the cream's colour and texture stay pixel-identical in every frame, and never write "no text", which erases or redraws the label.

## Filename convention (canonical — every other skill points here)

Every ad gets its own folder in `outputs/`. A render lands in `drafts/`; on approval, move it to
`final/` and update the path in the record. Other working files (prompts, plans) get their own subfolders.

- **Folder:** `[ID]_[Creator]_[Concept]_[Format]_[Persona]_[Awareness]_[Angle]_[Product]`
- **Approved file:** `[ID]_[Creator]_[Variation]_[Concept]_[Format]_[Persona]_[Awareness]_[Angle]_[Product]` — the
  same name with the variation added. `File name:` is this.

- **ID** — next integer. **If the brand reviews on a Notion Ads Board, the board is the ID
  authority**: at the start of a batch, peek with `node tools/upload-to-notion.mjs next-id <WS>
  "<Brand>"` and number from there.
  Otherwise take the highest of the brand's `outputs/` leading numbers and its batch plans' slot IDs
  (**plan-batch**), and add 1, after a pull (other sessions' ads land through the brand's store). Never write over an
  existing folder or `outputs/json/<ID>.json`: it's another ad.
- **Creator** — the initials of whoever makes the ad, in capitals (`OL` for Oscar Lora): `.env`'s `ADPK_INITIALS`;
  when it's missing, ask the user and add that line.
- **Variation** — `V1`, `V2`, … versions of the same concept, numbered apart in `drafts/` (in the order made)
  and `final/` (in the order approved, no gaps); a 9:16 Story is its 4:5's name plus `_Story`. Files only, never folders. A new
  concept is a new ad with its own ID.
- **Concept** — 2–4 words naming the angle's core message (`Greens-Beat-Pills`), not a line lifted
  from the script.
- **Format** — e.g. `Static`, `UGC`, `Voiceovered-Mashup`, `Podcast`, `Animation`, `Narrated-Drama`, `Slides`, `Motion`, `Song`, `Text-Over-B-Roll`.
  A Voiceovered Mashup is a voiceover over visuals that show closely what each line says: existing footage
  first, and AI or motion graphics only for what it lacks or doesn't fit. Its music is chosen in the edit, not a step of its own.
- **Awareness** — the stage this ad targets (**ideate-personas-angles**): `Unaware`, `Problem-Aware`,
  `Solution-Aware`, `Product-Aware` or `Most-Aware`.
- Underscores between parts, hyphens inside a part (`Disappearing-Woman`).

Example: folder `3_JD_Energy-Without-Coffee_UGC_Busy-Parent_Problem-Aware_Afternoon-Crash_Acme-Greens`, approved file
`3_JD_V1_Energy-Without-Coffee_UGC_Busy-Parent_Problem-Aware_Afternoon-Crash_Acme-Greens.mp4` (the render's own
extension: `.png` for an image, `.mp4` for a video). To rename an ad, rename its folder and files and
update the paths in its edit documents.

An ad's record is its source of truth; the words on the image live in its prompt.
