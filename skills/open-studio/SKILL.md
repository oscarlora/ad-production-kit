---
name: open-studio
description: Launch Ad Production Kit Studio, the local web app for every human-facing view: the ads Board (review grid), the Media library, the Swipe page (ads to replicate), the Workflow page (each ad's progress, its storyboard, and the video edit's live preview, comments and export), and Pages (the brand's research, read as pages). One app for all workspaces and brands. Use when the human wants to review ads or a video edit, browse media, track an ad's progress or read the brand's research, or asks to "open the studio / board / gallery / batch UI".
---

# Open studio

The human-facing web app (`studio/`). One instance covers every workspace and brand, with a brand
switcher and URLs `/<Workspace>/<Brand>/board`, `…/media`, `…/swipe`,
`/<Workspace>/<Brand>/workflow[/<ad folder>]` and `/<Workspace>/<Brand>/pages[/<path under inputs/, no .md>]`. Pages **update live** as records and renders land.

## Launch

```
node studio/dev.mjs        # from the repo root → http://localhost:4179, or the next free port
                           # --dev while changing Studio's code: hot reload, no rebuild per change
```

Run it as a background command and read the address it prints; if Studio is already running (on any
port) it prints that address and exits, and one that stopped answering it restarts, so there is never a second one. Then open the address for the user
in the agent app's in-app browser whenever it has one (its tabs: AGENTS.md's Visual), bringing the pane up if it's hidden; only
without one, `open <url>` (`start <url>` on Windows). For an ad, open its own page by ID
(`/<Workspace>/<Brand>/workflow/<ID>`, which survives a folder rename), not the list. Never wait on a
browser that doesn't answer: after one timeout, stop using it and check from the shell (`curl` the page and its API).
Deps install via `tools/setup.sh` / `setup.ps1` (or `npm install --prefix studio` once).

When you run inside Studio's chat (the Mac app, or `/app` in a browser), Studio is already open
beside you: show a page with the `open_page` tool instead of launching anything.

## Pages

- **Board** — the ad records (`outputs/json/*.json`) and batch plans (`outputs/batches/*.json`) by
  status: In Progress (plan slots and ads being made), Pending Review, Approved, plus where each was
  sent. Read-only: the user reviews and calls approvals and revisions here.
- **Media** — the catalog (`inputs/media/_catalog/`); `?ids=<id>,<id>` shows only those (**search-media**). Its sidebar shows each record's source, analysis
  and transcript, and edits the record's products, people and analysis directly.
- **Swipe** — the catalog's swipe items (**replicate-ad**), the same view, each marked "To swipe" or
  with the ads made from it.
- **Pages** — every .md under `inputs/` (`studio/lib/server/pages.js`; not `media/` or `sources/files/`): an index
  grouped as Research, Products and Sources; opening one keeps them all in a sidebar beside it and edits it in blocks,
  as a brief is in Workflow (below). Its comments land in `inputs/comments/`: while the user works there, run
  **edit-video**'s review loop on `inputs` (`comments <brand>/inputs --wait`). To show research, open its page, e.g.
  `…/pages/products/<product>-angles`.
- **Workflow** — each ad folder's step bar for its format, inferred from the folder's files and the
  record (`studio/lib/server/workflow.js`). Every ad's bar opens with **Concept**: the
  **CONCEPT** section of the ad's .md: only Product; Persona with the awareness stage and core driver this ad targets; Angle; Format;
  Reference: the ad or post it's based on, its file in `refs/` embedded under it, left out when there is none (UGC adds
  Message and For, animation Style and Cast), each a labeled block (`**Persona:** …`). Persona,
  Angle and Format each give the name, then a full description (who she is, what the angle says with its problem and
  product mechanism, how it's delivered) with why it fits this ad folded in, never a separate reason line. Nothing else:
  no idea line, notes or script; the script is its own section (**SCRIPT**: just the table), shown on Script. A brief (any a creator,
  talent or editor works from) renames them for its reader instead of adding to them: Angle (with its mechanisms)
  becomes Message, Persona becomes For, Format stays Format, written to that reader. No Concept, Product, Persona or
  Angle lines, reasons or notes. The review link (**write-handoff**) shows them beside the ad. Every bar ends with **Meta copy**
  (`meta.md`; its primary text ends with the same word count, spoken time and voice button as a script; `## V1`… headings
  show as tabs, one version at a time, a thread's pick opening its tab). In between:
  - Image: Plan (the .md's **PLAN** section: copy, design, build, prompts) · Drafts · Final. Each render's Approve moves it to `final/` as the next V (finals stay
    V1, V2, … with no gaps) and Unapprove back to `drafts/`, repointing the record (approved while `final/` has one) and the index.
  - Animation: Concept · Script · Voice · Sheets · Frames · Clips · Edit
  - Narrated Drama: Concept · Script (`script.md`) · Voice · Storyboard (`storyboard.md`'s table) · Sheets · Clips (the Song's line cards, one per clip with all its lines) · Edit
  - Slides: Concept · Script · Voices · Storyboard · Sheets · Frames · Clips · Edit
  - Motion: Concept · Script · Sounds · Edit
  - Text Over B-Roll (and the older B-Roll-Text, Stare-Text, Text-Mashup and Voiceoverless-Mashup): Concept · Script · Generations (generated clips and stills, each with Delete, in a masonry; a generation not run yet is
    `clips/plans/<name>.json`, a sidecar's shape plus `out`, shown as a card with its source, settings and prompt until `out`
    exists: its Generate leaves you a comment to run it, one at a time; it shows Generating… while the tool runs, and why if it fails, from the marker every `generate-*` tool keeps at `out`'s sidecar) · Music · Edit
  - Song: Concept · Lyrics · Song · Sheets · Storyboard (a swipe strip, a card per line, headed by its clip, line and length as tags: its takes picked by chips, Take 1, 2… oldest first, the approved one (Approve at the card's foot, saved in `clips.json` with an "Approved take …" comment to place it) or else the one the edit plays ticked; a plan newer than its takes leads, with Generate) · Edit
  - Podcast: Look · Script · Clips · Music · Edit
  - UGC: Profile (only when the ad is for a known creator: `references/profile.md`) · Concept · Script
    · Storyboard · Brief · Footage · Edit
  - Voiceovered Mashup (and the older Voiceover-Mashup): Script · Voice (a card per `voice/<name>.txt`: its speakers from `voice/voices.txt`, lines, and takes `voice/<name>-<letter>.mp3` with how each was made) · Storyboard (a column per script line, as the song's: its What we see, what the edit plays at its Time (`m:ss–m:ss`, a column the agent adds once the voice is cut), its plan `clips/plans/clip-NN-….json` (NN the line's #), takes `clips/clip-NN….mp4` and stills) · Edit
  - Other video: Script · Voice · Look · Clips · Music · Edit

  Animation's Concept shows `storyboard.md`'s CONCEPT section; Script the shot table's #, Line and What we see columns, editable, each row's sheets as pills under What we see (hover previews the pick, a click opens it; the drama's Storyboard too), with word count and a voice button (the shots show as cards from Frames on, each clip take with Approve, as the line cards); Voice each take with a pick button (`voice.json`); Sheets the SHEETS table's subjects by kind (Characters, Settings, Props), each with its status (Pending, To pick, Picked), storyboard lines (Show lists each line's text), details and sheets, the picked one ringed, with a folding contents list bottom right that jumps to each (without the table, each sheet as a card). UGC steps show the brief's sections: Concept its Message, For, Format and Reference lines and the media under them,
  Script the LINES TO CAMERA (or VOICE OVER) Scene and Line (or Talking points) columns (with word count, spoken time and a voice
  button), Storyboard every column (with the same count, time and button) and the SLIDES / B-ROLL / EDITOR CLIPS tables, Footage each scene's clip and
  checklist under a delivery and approval summary (**review-ugc-footage**). Every .md shown is a
  page of blocks, editable in place. One block carries one thing: a title is its own bold block
  (`**Message**`) over its text, and an image, audio or video is its own `![](path)` line (relative
  to the ad folder), so put a step's reference reels and stills in its .md that way; a table cell
  holding only `` `path.jpg` `` shows the image. Selecting text, and each finished edit, leaves a comment
  for the agent; changes on disk show live, so re-read a file before editing it. An ad with an edit
  document opens on its **Edit** step: live preview, a timeline the user edits by hand too, their comments (answered by
  **edit-video**'s review loop) and Export.
