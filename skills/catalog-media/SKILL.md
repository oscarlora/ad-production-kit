---
name: catalog-media
description: Ingest media into a brand's searchable library — photos, videos, audio from a folder, a Google Drive link, or a URL. One command probes, prepares each file for you to describe (or sends it to Gemini when the workspace says so), and once described saves a scene-by-scene analysis, products, people and a Whisper transcript, embeds vectors for search, indexes, and pushes to R2. Use when onboarding a brand's media, adding new assets, emptying the brand's upload inbox, or when asked to ingest/catalog media.
---

# Catalog media

Each file becomes a record at `inputs/media/_catalog/json/<id>.json` (schema in
`tools/record-media.mjs`): its **analysis** (scene by scene with exact timestamps: what is seen, the
motion and transitions, what is heard and said — enough to recreate it), its **transcript** (local
Whisper's words and timings) and its **source**. Originals sit flat in
`inputs/media/<id>_<descriptor>.<ext>` (the descriptor leads with the file's own name when that names it, e.g.
`00033_chopin-nocturne-op-9-no-2-solo-piano.mp3`); derivatives and `vectors.json` live in `_catalog/`. Search
it with **search-media**.

## Before starting

`inputs/products.json` and `_catalog/people.json` hold the names analysis matches and spells right in
transcripts (seeded by **research-brand**); missing files just mean nothing gets matched.

- `products.json`: one entry per SKU, `[{ name, aliases, look }]` — the canonical full name (no
  abbreviations), its short forms (`"ASG"`), and its look (packaging colors, wrapper text, shape,
  distinguishing marks). When a name is said differently than it's spelled, use
  `{ products, vocabulary }`, e.g. `"vocabulary": ["Acme (said \"Ack-mee\")"]`.
- `people.json`: `[{ name, description }]`, the description stable physical traits (age range,
  build, skin tone, hair, face).

## Ingest

```
node tools/catalog-media.mjs --brand workspaces/<WS>/<Brand> --source "<folder|Drive link|URL>"
```

Flags: `--help`. Run it straight on the link or folder (it reports what it pulls), as one job with a
generous timeout; it prints each step's time. Re-running is safe: cataloged files and near-duplicate
re-exports are skipped (each logged with its reason), failed analyses retry (a failed Whisper pass
alone, keeping the paid analysis), a file gone here and in the cloud is marked lost and skipped, and a
Drive folder pulls incrementally (**pull-media**), so the same command can run on a schedule. A Drive folder larger
than the free disk goes in rounds: `--max-gb 20`, describe and finish, `sync-brand --free`, then run it again.

A folder can be anywhere (another drive too): its files are copied in and pushed to the brand's store (AGENTS.md), so
afterwards the user can delete it, and `node tools/sync-brand.mjs --free <brand dir>` deletes the local
copies the store holds (Studio streams them; tools fetch them back).

**Playbook:** a brand whose `inputs/uploads.json` has `"playbook": { "org": "<workspace slug>", "board": "<root board
token>" }` (key `<WS>_PLAYBOOK_API_KEY`) keeps each new file's original in Playbook, in the `--board` path under the root (`/…`: from the top level;
made when missing; default `ADPK`, or for `--generated` files the board its `playbook.generated` names per type, e.g. `{"image": "/IA / Images", "video": "/IA / Video"}`), and writes its title, description and tags there once it is described.
Those originals never go to R2: `sync-brand --free` deletes the local copy, and tools and Studio fetch it back from
Playbook when needed.

Pass `--generated` only for what ADPK made (the user says so, or it comes from an ad's folder; never
guess from file names), `--swipe` for ads or posts to replicate (**replicate-ad**;
kept out of footage searches), `--tags` for any labels the user asks for (e.g. `unaware`). A folder **pull-media** downloaded into keeps each file's link
as its source.

## Describe locally

Analysis is local unless the workspace sets `<WS>_ANALYSIS=gemini` (then Gemini on sunra.ai does it in the same run, paid; `<WS>_SUNRA_API_KEY`). Locally,
the run stops after writing one brief per file, `_catalog/.local/<id>.json`, and lists them: its `prompt` (the rules),
`schema`, and inputs: the image (`file`), or a video's `sheets` (8 frames a second), `keyframes` (one sharp frame per
scene, for on-screen text) and its sound (`sound` labels, `loudness`, `speech`). Each brief is answered by writing
JSON to its `out` path; then run the same command without `--source` to save them and finish. Files cataloged before
and still undescribed get briefs with `analyze-media.mjs --media <…/media> --all`.

Up to 10 images or 1 video, describe them yourself. More, split them across Sonnet sub-agents in this session
(about 5 videos or 10 images each, up to 10 at once), each briefed only: "For each brief file below, read it and the
images it lists, follow its prompt, and write the JSON it asks for to its `out` path. Edit nothing else." plus the
brief paths. Read every answer before finishing.

Single steps: `analyze-media.mjs --media <…/media> --ids 00012 --force` (redo one),
`embed-media.mjs --media <…/media>` (after hand edits), `record-media.mjs --index <…/media>`.

## After ingest

- **People pass** — collect `unknown_people` across new records, cluster by description + source,
  and ask the user to name them once. Add each to `people.json`, move the entry from
  `unknown_people` to `people` in the matching records, then re-run `embed-media`.
- **Short SFX check** — analysis often names sound effects under ~2 s wrongly (a whoosh as a chime).
  Listen, fix the `analysis` by hand, then re-run `embed-media`.
- Browse in Studio's Media page (**open-studio**): `/<Workspace>/<Brand>/media`.
