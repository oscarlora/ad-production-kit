---
name: make-text-over-broll
description: Make a Text Over B-Roll video ad — full-screen B-roll or stock (or someone staring at the lens) with text cards on top carrying the message, no one speaking, usually over a music bed, in 1, 2 or 3+ scenes. Use when someone wants a text-over-B-roll, B-roll text, stare text or text mashup ad.
---

# Make a text over B-roll ad

No one speaks: the text carries the message, the picture keeps the eye. Work in `outputs/<ad>/` (format
`Text-Over-B-Roll` in the **write-prompt** name): `script.md`, `music/`, `clips/` (only for generated
B-roll), `edit.json`. Studio's Workflow page shows Concept · Script · Generations · Music · Edit.

## 1. Concept

Load the brand context (AGENTS.md). `script.md` opens with the **CONCEPT** section (**open-studio**):
Product, Persona, Angle, Format, Reference. Format says how many scenes and what each switch changes:
the B-roll, the text, or both (one shot can hold while only the text changes). The stare variant uses a
person looking into the lens, silent, as the background; a reference reel goes under Reference.

## 2. Script as text cards

The **SCRIPT** section is one table, `| # | Text | B-roll |`, a row per card: the words on screen and the
shot under them. Hooks for each version are extra rows for card 1 (`Hook, V2`). A card stacking several
lines (a list, an offer) gives each line in the cell, split by `<br>`. Each card holds about as long as
its words take to read aloud (about 2.6 words a second, never under 1.5 s); the text takes the brand's
fonts from its `DESIGN.md` (never from the ad it iterates on), and its voice rules from `memory.md`. Get the user's yes on the words before building.

## 3. B-roll

One shot per scene, in this order: the brand's library and the ad's own footage (**search-media**),
the shared library for stock, then a generated clip (**write-video-prompt**) only when the user asks (into `clips/`;
each first as a plan the user approves in Studio: **open-studio**, Generations). Pick
shots that show what the card says, with room for the text in the safe zone, and nothing in them
speaking to camera (a stare is silent), except the product going onto real skin, which stays.
Under music, mute their sound; with none, it carries the ad (**edit-video**, Sound). Scenes run ~3 s,
~4 s for a longer card.

## 4. Music

A bed under everything (**add-music**), unless the concept says none. Cuts land on its strong beats. An ad modeled
on another one uses that edit's own song file (a library clip of a similar name can be another song) and its cut times.

## 5. Edit

Write `edit.json` (**edit-video**): a Video track with one clip per scene (`fit: cover`), a Text track
with one clip per card (a stacked card puts each line on its own track, those tracks in one `group`
named for the card), and the Music track. For a vertical Meta ad, text stays inside the 4:5 safe zone
(y 285–1635) and clear of the shot's subject; a card that would hide the product splits it instead (the same
clip in the top and bottom halves). Text that types (`reveal: { letters: true }`) gets a key click per letter at
its moment, one sound file built from single clicks, never a looped typing recording. Each version is its own edit file sharing the body
(**edit-video**'s versions). Run `check` and a `frames` sheet across every card (nothing cut off, each
card readable over its shot), then the user reviews on Studio's Edit step; **edit-video** owns comments
and export.
