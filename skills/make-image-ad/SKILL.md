---
name: make-image-ad
description: The end-to-end image ad workflow — run this to make an image ad from scratch. An interview: at each step offer options and lock one, then write the plan and generate. Use when the user asks to make or start an image ad.
---

# Make image ad

Make one image ad as an **interview**: each step ideates one variable and the user locks one option.
What's locked lives in the ad's .md: the concept in its CONCEPT section, the rest in its PLAN section. Skip any
step the starting point already locked.

The **format decides the text slots**: `hook` is always present, and every other text element the
format places gets its own named slot in the plan (hook on top, two sublines, three pills bottom-right:
`hook`, `subline-top`, `subline-bottom`, `pill-1`, `pill-2`, `pill-3`).

## Before starting

Load the brand context (AGENTS.md). **Never repeat** a persona/angle/format already in the brand's
ads (check `outputs/index.md` or the records) unless asked.

For **more than one** ad, plan the set first with **plan-batch**, then run this workflow once per ad,
from the next open slot.

## Starting point

Pick how to begin; it sets the order of the concept steps:

- **Angle first** — angle, then format.
- **Format first** — format, then angle.
- **Reference photo first** — a library photo found with **search-media** → photo-centric.
- **Reference ad first** — replicate an ad's format; the reference decides photo- vs graphic-centric.

## Steps

The **concept** is product + persona + angle + format. Then copy, then design.

1. **Product** — ask which **product** the ad is for, by name (offer the brand's products if there are several). Call it the "product," not the "subject."
2. **Persona** — pick or ideate one (**ideate-personas-angles**).
3. **Angle** — pick or ideate one (**ideate-personas-angles**).
4. **Format** — image type + layer layout (**ideate-image-format**).
5. **Copy** — hook, plus subline and tertiary if the format uses them (**write-copy**).
6. **Design** — colors, fonts, hierarchy, legibility (**ideate-image-format**, Design).
7. **Plan** — write the ad's **PLAN** section into its .md, under CONCEPT: every text slot's copy, the design, how
   it's built (code, AI or both) and the prompt of every asset to generate (**write-image-prompt**); never the ad's
   renders, which show on Drafts and Final. Studio shows it on the Plan step, where the user reads and edits it; say in
   one line it's there, and build on their yes.
8. **Approve** — on the user's yes, or their Approve in Studio, the render moves to `final/` as the next final
   version (**write-prompt**, filename convention). A stray mark on a good render (a quote, a speck) is painted out
   by code (`ffmpeg -vf delogo=x:y:w:h` over its box, on the 4:5 and its Story), never regenerated: the rest stays
   pixel-identical. Versions "in other styles" keep the scene, layout and copy and change only the rendering
   (illustration, 3D, paper), unless the user asks for a new format.
9. **Story version** — every image is made 4:5 first; once a 4:5 is approved, make its 9:16 Story
    unasked (Studio's Approve reaches you through the review loop as a comment), by extension, never a new layout:
    `node tools/extend-to-story.mjs --in <approved 4:5>
    --out drafts/<the 4:5's name>_Story.png --above "<what continues above>" --below "<what continues below>" --paste`,
    so the ad's text and product stay pixel-identical. A flat background that code can extend without hurting the
    design is extended by code: that bar takes `plain` as its text, and when both do, `--smear` instead (no
    generation); a gradient background takes `--gradient`; solid color bars take `--fill <color>` (when the brand's memory asks for them); only a bar that must continue part of the design (a photo,
    an illustration, a texture, furniture the edge cuts, which needs its legs and floor drawn) goes to AI. Continue only what the 4:5 already shows (background, the rest of
    a head it shows); a body part it crops out (the face above a neck) gets invented and comes out wrong, and one
    that fades into the background at the edge (an arm into black) stays faded: that bar is `plain`. On approval it
    goes to `final/` keeping the 4:5's V.
10. **Meta copy** — when the ad runs on Meta, its headline and primary text (**write-meta-copy**),
    before upload (**upload-ads**).
