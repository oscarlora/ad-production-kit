---
name: write-image-prompt
description: Build an image ad in code (tools/render-html.mjs), with AI (an image prompt run through tools/generate-image.mjs), or both — the final step of making an image ad, and how every still is made (start frames, sheets, base images). Turns the locked concept into a structured prompt under write-prompt's rules, with the image-only layout rules and defaults.
---

# Write image prompt

Turn the locked concept into one structured, easy-to-read prompt under **200 words**, on
**write-prompt**'s rules, then generate.

## Code, AI or both

Decide first, by what the ad must show:

- **Code** — a flat layout: text, real product photos and simple drawn shapes (arrows, underlines, boxes) on a plain
  background. Exact type, an untouched label, free, and any change re-renders at once. An HTML page in the ad's
  `layout/` (one page for every version, picked by `?v=`), in the brand's fonts, rendered with
  `node tools/render-html.mjs <page> --query v=V1 --scale 2 --out <drafts/ path>`. The record takes `"model": "code"`
  and the page as `layout`. A white-background packshot sits on a light background with `mix-blend-mode: multiply`.
- **AI** — what only a picture can show: a scene, a person, hands, an illustration, light and texture.
- **Both** — a code layout that needs a shot the library lacks (the jar open, from above): generate just that shot
  (`--background transparent`, 1K), keep it in `layout/`, list it in the record's `assets`, and place it in the page.

## Image rules

- **Multi-unit rows: zone-filling beats true proportions.** N products in a row must fit the canvas width at true proportions, or the model stretches them. Let height follow proportions and declare the empty space intentional: *"the row spans the canvas with small gaps; can height follows true proportions, leaving open background above inside the zone; do not scale the product to fill the zone."*
- **A single pre-composited reference needs an exact width-and-height pair**, never a width-only target or a zone. Compute both from the reference's ratio (3.63:1 in a 1002px slot = 1002×276px) and state them as fixed: *"renders at exactly 1002px wide by 276px tall — not a suggestion or an upper bound. There will be visible empty background around it since this is smaller than the zone — that is correct and expected, do not enlarge it to fill more."* Drop any "hero / prominent" framing on the product; it nudges oversizing.
- **An illustrated or redrawn product keeps its real proportions:** state them ("short and wide, about as wide as tall"), or the model draws a generic tall bottle.
- **Versions of one layout share a pixel grid.** Give each band its top and bottom in px, the gaps between them,
  the side margin and each text size; words like "below" or "generous" come out different every time.
  A line placed away from the headline gets "appears exactly once, only in <its zone>", or it is also set under the headline.
- **A before/after split of one body part** runs its line through the middle of that part (between two fingers,
  down the neck) and says it is one subject, not a mirror image; a split along an edge comes back mirrored (two thumbs).
- **Defaults for image ads:** 1 generation, GPT Image 2.6 Flare (its fast variant), 4:5, 1K tier (every aspect it takes: `--help`). Never change aspect, resize or upscale on your own.

## Sheets

A video ad's sheets lock how each character, setting and prop looks, for every format that makes them. Make one for
each that is in more than one shot (one in a single shot is described in that shot's prompt).

Before the first sheet, end the storyboard's doc (`storyboard.md`; a song's `concept.md`) with a SHEETS section, one
row per subject, the product included: `| Sheet | Kind | Lines | Details | Voice |`. Sheet is the file stem (`linda` →
`sheets/linda-a.png`, `sheets.json`'s key); Kind is Character, Setting or Prop; Lines the storyboard
rows it is in (`1–9, 12, 27–34`; Studio shows them as pills on those rows); Details what is locked (a character's
look and wardrobe, what a setting's angle shows, what a prop is); Voice only for a character who speaks on camera. Details are
what its sheet is made from; a prompt that passes the sheet doesn't repeat them. Studio's Sheets step is this checklist: each subject Pending,
To pick or Picked, done when all are picked.

    node tools/generate-image.mjs --prompt-file <ad>/sheets/<name>.txt --ref <look reference> --aspect <16:9; a setting 9:16> \
      --resolution 2K --out <ad>/sheets/<name>-a.png

1. **Hero first, alone:** the main character, 16:9, two rows of four: full body front, back, left side, right side;
   below, four face close-ups, each with a different expression. The user approves it as the style lock before any
   other sheet. Every character sheet, babies included, uses this layout; character and prop sheets sit on a plain
   light grey background. Every sheet's look comes only from reference image 1, one that already has it (a frame
   from the media library, a swipe): the prompt says to match its camera, lens, light, color, sharpness and skin
   texture and use it for nothing else, never words like "realistic" or "iPhone photo". A transformation gets a
   before and an after sheet of the same person, each showing only the change (the before: extra weight with a
   neutral face, no eye bags or messy hair; the after: healthy, not thin).
2. **Then the rest, in parallel**, each from the look reference alone (they match because they share it): one per recurring character (varied
   in age, build and skin tone when the brief asks), setting and prop that must match. A setting is one 9:16 image per angle the shots use, each
   its own row and pick (`<setting>-<angle>`, or just `<setting>` for one angle), in the same light; its second and later
   angles come only once the first is picked, with that pick as reference image 2, after the look reference. Such a prompt says only where the camera
   stands and points ("from the top of the stairs, pointing down the flight") and "the same room as reference image
   2", never what should be in view: a named thing gets invented into the frame. It asks the model to work out
   reference image 2's floor plan first, then turn the camera in it: what was ahead is now behind, walls and railings
   swap sides, and the view shows only what that layout allows. The first angle's prompt
   describes only what those shots show, nothing more (no rooms or floors the story doesn't use). Every setting prompt says the room is laid out like a real one:
   each piece of furniture has the space it needs to be used, nothing blocking a drawer or a door. Character and prop
   sheets are 16:9; a prop sheet is a 2×2 grid of front, back, side and top.
3. **Props that stand for an idea carry their word** when a word reads faster than a symbol (jars labeled FOCUS,
   ENERGY, SLEEP, spelled exactly as given). Otherwise no text on sheets.
4. **The product sheet:** 16:9 on light grey. Top row: the closed product from the front, back, left and right, so
   the whole label shows; bottom row: open from above (what's inside, the capsules), then the contents alone. Its
   references: the look reference, then a real photo of the product (its shape and material), then the flat label
   artwork, every word copied as the artwork spells it. Its front crop is `sheets/product.png`. In a drawn style,
   instead: the real product cropped from a store photo into `sheets/product.png`, plus a drawn sheet, 3:2, adding
   the open top and one of what's inside (a capsule), each view drawn from a real photo of it (the flat label art, a
   frame of the open jar, a close-up of the contents).
5. **Crops:** cut each sheet into one file per panel (`sheets/<who>-face.png`, `<who>-body.png`,
   the product's front; a setting's angle is used whole). Prompts get only the crops a shot uses (**write-prompt**), never a
   whole sheet: faces and places stay steadier.
6. **Generate each sheet once.** No sheet takes a generated image as a reference (not the hero, not an earlier
   take; only a setting's picked first angle, above): each pass through one loses quality and looks more AI. A redo runs fresh from the look reference and the
   changed prompt.
7. **Takes and picks:** a subject's takes are `sheets/<subject>-a.png`, `-b`, …; the user picks one in Studio (Use),
   saved in the ad's `sheets.json` (`{ "<subject>": "sheets/<subject>-e.png" }`). Build only from the picked take.

## Prompt structure (image ads)

Write these sections in order:

1. **Task** — "Create [1/2/3] [1K/2K/4K], [aspect ratio] static image ad(s)"
2. **Composition** — layers and their positions (**ideate-image-format**'s bands or anchor points, never percentages), background, layout
3. **Text** — the copy, with case; end with a short note that typography references follow
4. **Design** — per text type: font, color, alignment, and any legibility treatment (weight, background, shadow, stroke, gradient)
5. **Photography direction** — only if applicable (**write-prompt**)
6. **Constraints** — single image, no logos, no URLs
7. **`File name:`** — always last, exactly once (**write-prompt**, Filename convention)

## Generate

Delegation and long renders: AGENTS.md (operating principles).

1. **Update the record** (concept, prompt, params).
2. **Generate.** Pass the prompt (in a throwaway temp file, to avoid shell-escaping), the refs —
   product/scene photos found with **search-media** plus the brand's type sheet (**pull-fonts**) —
   and any non-default params:
   ```bash
   node tools/generate-image.mjs --prompt-file /tmp/<id>_prompt.txt --timeout 600 \
     --ref "workspaces/<WS>/Acme/inputs/media/00042_bottle.png" \
     --ref "workspaces/<WS>/Acme/inputs/media/brand/type_sheet.png" \
     --out "workspaces/<WS>/Acme/outputs/3_Calm-Mornings_Static_Sarah_Problem-Aware_Stress-Relief_Acme/drafts/3_V1_Calm-Mornings_Static_Sarah_Problem-Aware_Stress-Relief_Acme.png"
   ```
3. **When it lands**, set `generation.output` to the printed `Saved:` path (it must match the
   prompt's `File name:` line) and remove the temp prompt file. Index refresh and push: AGENTS.md.

An ad with **versions** keeps one full prompt per version in the record's `generation.versions` (`{ "V1": "…",
"V2": "…" }`; the PLAN section lists them all) and generates one with `--record <record> --version V2
--out <its drafts/ path>`.

To **re-generate** from an existing record, `generate-image.mjs --record <record.json>` reads the
prompt, refs and params and stamps the result back. All flags: `--help`.
