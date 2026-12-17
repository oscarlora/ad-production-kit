# Studio design

How Studio looks. Values live once, as variables in `:root` of `app/globals.css`; this file names
them and says how to use them. Sections follow the DESIGN.md format
(github.com/google-labs-code/design.md).

## Overview

A quiet tool for making and reviewing ads. The ads carry the color; the interface stays out of their
way: black, white and greys only, flat near-black surfaces, hairlines, one font (the look of the
Kino editor). Structure is felt rather than seen. Dense and calm, built for scanning many ads fast.

## Colors

- Surfaces: `--bg` every panel and page (one flat near-black, told apart by hairlines) · `--bg-subtle` viewer stage and empty frames · `--fill` fields, buttons, segmented-control
  tracks and hover · `--raised` the selected segment, rail page or step · `--fill-strong` timeline clips · `--fill-soft` hover on editable blocks · `--fill-strong` pressed · `--media-bg` behind media ·
  `--glass` the translucent dark of bars and controls floating over media
- Text: `--fg` primary (`--fg-hover` on the primary button) · `--muted-emphasis` body in tables and
  panels · `--muted` labels and meta · `--faint` placeholders, to-do steps, hollow dots, waveforms ·
  `--on-media` text and marks over media
- Lines: `--line` dividers and table rules · `--line-strong` hover borders and empty dots
- Status, only as 7px dots, never as fills: `--success` (white) Approved / done, `--info` (grey) Pending Review /
  current, `--warning` errors, the one color. In Progress is a hollow dot, Cancelled a `--faint` one.
- Video stages sit on `--stage` (pure black); the editor letterboxes its preview on `--media-bg`. The only solid white fill is the primary button.

## Typography

- Inter only (`--font-sans`), weights 400, 500, 600. Body 14px, line height 1.55.
- Scale: `--text-xs` 12 labels, meta and dense marks (`.eyebrow`, timeline, key hints) · `--text-sm`
  13 controls, tables, panels · `--text-md` 14 body and prose (the page default) · `--text-lg` 16
  names · `--text-2xl` 24 page titles.
- 400 body · 500 labels, buttons, hooks · 600 headings and names. Headings track -0.015em to -0.02em.
- Tabular numbers for IDs, times and counts. Sentence case everywhere; slugs shown as words.
- Headings balance, paragraphs wrap pretty.

## Layout

- Pages pad by `--page-pad` (20px). Every brand page has a rail on the left as wide as the top bar is tall
  (`--bar-h`: the brand picker, then the pages as icons, no text) and one bar on top, both on `--bg-subtle` for the page's own controls: its count on the left, search centered, filters and actions
  on the right, each filter and the sort a dropdown led by a muted icon, the sort last; Board, Media and the Workflow
  list share this order (filters "Any …", sort Newest / Oldest). An ad's page puts back, ID and name, and the step tabs (names only) in that bar; its editor keeps the timeline (drag its top edge down to hide the tracks, simplified mode, or up to show them; a double click toggles)
  fixed at the bottom, with the preview and comments filling the space above (the comments under a bar like the top bar:
  the V1 · V2 switch, the guides), all on `--bg`.
- The Board, the media library, a Workflow step's generations (when no feed/Story pairs) and the review link's page are one masonry grid (`lib/client/masonry.js`,
  `app/gallery.css`): 4 columns from 1200px, 3 from 900, 2 from 640, else 1; each item keeps its own shape. The Workflow list caps at 64rem, centered; prose caps
  at 46rem.
- Long text (prompts, persona detail, Meta copy) lives in the viewer's side panel, not in lists.
- Spacing steps of 2, 4, 6, 8, 10, 12, 16, 20, 24, 32px. Grids use `auto-fill`.
- Under 900px the editor and viewer narrow.

## Elevation & Depth

Mostly flat. Buttons and cards are drawn with `--shadow-border` (a hairline plus a trace of
shadow), which darkens on hover (`--shadow-border-hover`). Things floating over content — the
hover preview, the comment composer, the toast, play buttons — use `--shadow-float`.
A masked shape (the open step) uses `--shadow-shape`, a drop-shadow filter.
Media gets an inset hairline (`--media-outline`) so dark images keep their edge. Never a border
and a shadow on the same element.

## Shapes

`--radius-sm` (6px) for controls, thumbnails and small marks; `--radius` (10px) for cards, frames
and panels. A segmented track is 8px around 6px segments. Circles only for status dots, round play
and nav buttons. A dashed border means empty or a draft.

## Components

- **Button** `.btn`: `--fill` with a hairline; `--primary` white fill; `--mini` small;
  `--icon` square. Presses scale to 0.97. Toggle buttons use `aria-pressed`. Small controls are
  `--control-h-sm` (26px) tall, the rest `--control-h` (32px).
- **Segmented control** `.chips`: a `--fill` track; the selected segment is `--raised`. Used for clip takes and plan versions.
- **Rail** `.rail`: the current page's icon is `--raised` like a selected segment; the brand picker shows
  the brand's initials on `--fill` (workspace and brand on hover), one select over it, brands grouped by workspace.
- **Step bar** `.flow-steps`: the steps in one `--fill` track like a segmented control, a faint chevron between
  each; the open step is a `--raised` arrow with rounded corners pointing on (`--shadow-shape`); steps not started are
  `--faint`. No status dots.
- **Markdown editor** `.mde`: rendered markdown, edited as it reads: a clicked block or table cell becomes editable
  in place (bold, italic, links, lists; code, front matter and rules as raw text), framed by a hairline (a cell by a 1.5px `--fg` frame with `--radius-sm`,
  floating a little past its edges); a labeled line edits as its title and its text; only comments edit as raw text. Grips (`--faint`) sit in a margin outside the content and show on hover: left of a block; for a table, the
  hovered column's in a strip above the header, the hovered row's in a left gutter. Table columns fit their
  content, wrapping at 20rem (40rem in a two-column table; the row label 5–9rem) until a header's right edge is dragged (a 2px `--line-strong` line on hover,
  `col-resize` cursor; a double click resets), and a wider table scrolls sideways. A shot table's What we see cell ends with
  its sheets (the SHEETS table's Lines) as pill marks: a picked one previews on hover and opens in the viewer on click; one
  not picked yet is muted (no fill, a `--line` hairline).
  A 2px `--fg` line marks where a drag drops; hovering a grip shades its row or column. A clicked grip selects its block, row or column (`--fill`; a drag across rows or Shift+click selects several) and opens a
  floating menu (`--shadow-float`), Delete last under a hairline. A script table ends with its word count and spoken time
  (estimated, or the voice take's own length once there is one), each after a muted icon; the hook in that sentence is
  a bold word that opens a list; one mini button on its
  right is the voice: Generate voice, then play / pause with the time ("0:12 / 2:09"), the button filling `--raised` as it plays and dragged across to go back or forward, and the word being said lit `--fg` on `--bg` in the table as it plays (karaoke: the take's own word times, from local Whisper once per take), Regenerate voice once the script
  changes; no other player controls. A page split by `## V1`… headings shows one version at a time under a row of
  `.chip` tabs (V1, V2…), each with its own count and voice. Comments on the text list beside it past a full-height hairline, the editor's
  panel (the same list and field): their quotes marked with `--fill-strong` and an underline (the picked thread's in `--fg` at 26%); selected text (or rows
  picked, their menu's Comment) becomes the field's pill, else "This page"; a panel icon in their head hides them
  (remembered), and a mini button at the top right brings them back.
- **Pages** `.pages-*`: the index is the Workflow list's rows (title, file, updated) under a group label; an open
  page puts every page in a `--bg-subtle` sidebar on its left (16rem; drag the hairline between them to resize it,
  a double click resets), sticky under the bar, its groups collapsible
  (Sources folders start closed), the open page raised like the rail's current icon; the page itself is the markdown
  editor below, its file and updated time as a muted line above with an Open file mini button.
- **Footage step** `.ft-*`: a `--fill` verdict box, then one row per scene: its clip (sticky, a dashed empty frame
  when missing) beside the scene name, a status dot once called, a ticked count, and its checks as shadow-bordered
  cards, then Approve / Reshoot mini buttons. A card is a check box beside what was asked, over its thread; its Comment opens the shared comment field under it, the check's name as the pill (Reshoot opens one with a Reshoot pill, its text optional).
  Result icons (passed, the edit fixes it, reshoot) are `--muted`, never status colors.
- **Comments** `.ed__comments` (the editor's and every page's, one component; a new one is written in the shared field, `Composer`: a pill for what it is on, then the text, the send arrow in its corner): the count on the left, then Approve all and a plain
  archive icon (no background) that shows the approved ones, then one bordered card per comment (no fill): what it's
  on (in the editor its number in a circle colored like its ruler dot, then its time and its clips, each after a small muted icon; elsewhere the quote), its stage as a dot and word (Waiting, Working on it, Ready to review), and
  its rounds as a chat thread. A comment ready to review gets mini buttons on the right: Approve (primary), Watch
  change; Edit (while waiting) and Delete show on hover. Picked, it gets a dark ring and a reply field at its bottom, always
  open (the new comment's field and send arrow); a reply is the user's next bubble and reopens the comment. Hovered or
  pointed at from the timeline, a card lifts. In the editor the list is the Comments tab, in time order, of a side
  panel (`--bg`, a hairline from the preview) right of the frame (under a wide video on a narrow window). Its head is a row of
  icon tabs, the open one on `--fill` and named when the panel is over 300px wide (Comments with its open count · In use ·
  Library · Shared · Export with its percent while it runs · Settings), then a panel icon that closes it; closed, a
  panel icon in the preview's top right opens it, and the Comment tool opens it on Comments. Its left edge drags its width (the same hover grip, a double click back to 320px), holding at 240px and then snapping shut past that, and snapping open at 240px when dragged back; closed, the preview's right edge drags it out. Each comment is also a small numbered dot on the timeline's
  ruler (grey, blue once seen, green when done; white when lit; dots at one moment sit side by side) and, when it marks
  a spot, a numbered circle there on the frame (while that moment shows); a click on either picks its card. At the
  panel's foot one field writes a new comment (N): on the playhead's moment, or on what Comment mode marked (a spot
  dragged on the frame, a white outline with a dark hairline either side; or a stretch), shown as a pill at the start
  of the field, the text flowing after its pills (on a line of its own when they leave under half the width); the field
  grows with them up to about three times its height, then scrolls (`--raised`, the playhead's time in `--muted`, following it; a marked stretch or spot in `--fg` with
  an × back to the playhead), then a pill for each clip picked, following the picking both ways (its × lets go of that clip), sent with the comment as the clips it is about; sending lets go of them. In Comment mode, dragging along the timeline's ruler
  picks a stretch for it: a faint `--fg` band with hairline edges over every track, its edges snapping
  to block edges (with Shift, as the playhead does, always to the nearest); a comment on a stretch draws a
  thin line along it through its dot. The ruler is the timeline's only head row, pinned on top as the tracks scroll under it.
- **Image card** `ImageCard` (every generated image or video a step shows: drafts, finals, sheets, looks, generations): a storyboard frame's
  card in a grid, newest first (left to right, then down): its name ("V8 · Piel de bebe", the file name on hover) with a trash icon in the top right corner (Delete, on a draft or generation) and, where one is picked from several
  (a subject's sheet takes, a clip's takes), Approve at its foot, full width where a plan card has Generate (pressed: Approved, and the card gets a 2px `--fg` ring),
  the picture at its own ratio (click opens the viewer; a video plays in place), the step's actions as mini buttons (a render's Approve, or the pressed Approved that moves it back to Drafts),
  then what it shows (a line's scene), the generation details, always open (model, provider and cost, settings, the resolution with the file's pixel
  size; References with their count as the value, then each, opening in the viewer; Prompt with its length as the value, then its first four lines
  fading out over a Show all text button that opens all of it in place (no inner scroll), Show less once open; when it was made, last), and its comments. Nothing on a card opens a new page.
- **Line card** `LineCard` (a song's line, a drama's clip): a column of stacked cards, each sweeping only while its own render runs. The scene: pill marks (Line 5 or Lines 5–6, then its length and span, 4.3 s (0:19.0–0:23.3), from a drama's CLIPS table) and its lines. The video, titled Clip 05 with its take tabs (Draft, Take 1…) beside the name: an Image card, else a Plan card. The still (images made for it, each on the first card that uses it; Still 1, 2… tabs beside the name): an Image card, one being made a 9:16 Generating… box (or why it failed), its reference thumbnail spinning too.
- **Plan card** `PlanCard` (a generation not run yet): "Not generated" by its name, the step's info, everything it would send (open), then Generate last, full width. While its tool runs, Generating… with a spinner in its place (and by its Draft chip); after a failed run, why, in `--muted` above Generate.
- **Sheets checklist** `Sheets` (the Sheets step): an eyebrow per kind (Characters, Settings, Props, then Other for
  files no subject claims), each subject its name in `--fg` with a badge (Pending, To pick, Picked), its lines ("Lines 1–9, 12" with a Show text button
  that lists each line's number and text), details and voice in a line each, then its image cards, the picked one first. Its contents float bottom right (`Toc`).
- **Step cost** `.flow-cost`: atop a step's panel, in `--muted` `--text-xs`, what its generations billed so far ("$0.48 spent on this step so far"), from their sidecars' cost.
- **Contents** `Toc` (a long checklist step's "on this page"): fixed bottom right, 220px, `--bg` with `--shadow-float`;
  a header (title, a `--muted` note like "13/14 picked", an arrow) folds it to just that header, remembered. Under it each
  group's eyebrow and its items: a mark (check: done; small dot: to do; hollow ring: empty) and the name; a click
  scrolls to it, and the one in view sits on `--fill` in `--fg`.
- **Check box** `.check`: 18px, `--fill` with a hairline, `--radius-sm`; ticked, a `--fg` fill with a dark tick.
- **Thread** `.ft-thread`: chat messages, `--radius` with the tail corner `--radius-sm`: the AI and the agent on the
  left on `--bg-subtle`, the user on the right on `--fill-strong`; a `--faint` Comment link beside the latest.
- **Input / select** `.input` `.select` `.field`: 32px, 1px `--line` border that darkens on hover.
- **Font picker** `.font`: a field like a number's with a caret; it opens a floating list (`--shadow-float`) under it, or over it when there's more room: a search field, then Brand fonts (each with its use in `--muted` on the right) and Google Fonts, every name in its own font, the current one ticked, the highlighted one on `--fill`. Arrows or the moving pointer preview a font on the frame; Enter or a click keeps it, Esc or a click outside puts the first back.
- **Badge** `.badge`: status dot and word. **Pill mark** `.pill-mark`: a `--fill` tag.
- **Media card** (Board and Media): a media frame at the render's own ratio; name, ID or status show
  on hover over a dark fade. Media cards add select and action buttons on hover.
- **Media frame** `.media-frame`: media on `--media-bg` with the inset hairline; zooms 2% on hover.
- **Details** `.param`: side panels list everything as a small muted label over its value, grouped
  by space, never by dividers. Copy buttons show on hover.
- **Viewer** `.vw`: on `--bg-subtle`, three rows on the left, nothing floating over the media: a top row of
  buttons (Close, prev/next, the page's tools), the media (full height or full width), and a player's controls
  in a row under it, each row past a hairline; 420px panel on the right. Prev/next wrap around at the ends. An ad with several versions gets a
  segmented V1 · V2 … switch in the top bar (and Feed · Story when a version has both); its card says how many.
- **Player** `Player.js`: every video and audio uses Studio's own controls, never the browser's:
  play, the time and progress in one pill, mute, the guides and full screen, each its own round or pill control.
  Media blocks in a doc (`compact`) drop mute and the guides. In a viewer they sit in a
  row under the picture; on an inline video they are a row across its bottom edge, shown only while the pointer is on it. Clicking the picture plays or pauses.
  In the viewers: Space plays / pauses; once a video is started, ← / → step one frame (Shift: 5 s),
  otherwise they and ↑ / ↓ move between files. Library videos mark scene cuts on the progress bar
  (hover shows that moment's frame, time and scene) and show their transcript as captions (toggle);
  library audio shows its waveform and transcript (the word being said lit) above the controls.
  The guide button cycles overlays on any video or image, and on the editor's preview: the 4:5 and 1:1
  feed crops it can be cut to, then (9:16 only) Meta's Reels safe zone, then off.
- **Editing by hand** (the editor): the frame's tools sit under it, centered, icons in one segmented track with
  their keys in the tooltips: the two modes (Select, Comment with its open count), a hairline, the guides button. A shape's
  settings open on Shape, four tiles each drawing a kind (Rectangle, Rounded, Pill, Circle), and add Fill (in Style) and W and H (in Layout). The versions (V1, V2, …, when there are several) sit in a row in the preview's top left corner, stacking into a column (scrolling when there are more than fit) when the row would reach the frame. An error floats at the top center as a dismissable pill. The mode switches what the frame does. **Select**: a click on the frame
  picks the top clip there and opens its inspector; Shift or ⌘ click picks several, and a box dragged from nothing (or from a
  clip filling the frame) picks every clip it touches (a dashed white box, as a comment's spot). Each picked clip is outlined;
  dragging any moves them all, and the arrows move them a pixel (Shift: ten) until something is picked on the timeline.
  **Comment**: the frame marks spots, written in the comments panel. Picking a clip or a comment anywhere switches to
  its mode (V and C too). A click on nothing lets go of the picked block; Shift or ⌘ click picks several, as does a box dragged from an empty spot of the lanes (a faint `--fg` fill, hairline edge; held near the timeline's edge it scrolls that way; letting go opens their settings over it); their settings show only what all of them have, "Mixed" (as a placeholder) where their values differ, and a change goes to all of them. A video block shows its frames and an image block its picture, repeated along it, each under a name bar. A click picks a timeline block (a dark ring); its
  middle drags to move (onto another track's row, which tints, or the ruler's for a new top track; a video or sound in a run of touching clips, along its own track, carries its whole stretch of the edit, every track's layers over it, to the cut nearest the pointer, marked by a 2px `--fg` line, so lines swap places), its edges to trim (never over another clip on its track: it lands in the nearest free stretch; trimming a video or sound in a sequence moves what follows), snapping to block edges and the playhead; a picked clip is outlined on the frame and drags there
  to place it, its center snapping to the frame's and to other clips', a hairline guide showing each. The pointer over the timeline skims: the preview shows that moment under a faint `--muted` line, the playhead staying put (a click on an empty lane moves it there; where nothing plays there, on a track or a group's row (folded or open), it also picks that gap, up to whatever starts next on any track: a faint band with, when nothing is heard there on another track, a small `--fg` Close gap pill, which, or Delete, takes the gap's time out of every track, and a quieter This track (This group) pill (alone: Close on this track; Shift-Delete) that moves only that row's later clips up, with their linked takes; a trim that shortens a clip picks the gap it leaves). A track's name drags up or down to reorder the tracks, a 2px `--fg` line marking where it lands (between two tracks of a group it joins it; away from its group it leaves it); a click on it picks it (tinted `--fill`; Shift or ⌘: several) and every clip on it, and with two or more picked a small `--fg` Group pill (⌘G) puts them in a group, ⇧⌘G takes them out. A group is a folder row over its tracks, which indent under it on a hairline guide: folded into its row (their blocks shown small there) until its chevron opens them (remembered per group); a track dropped on the row (ringed in `--fg` while over it) joins the group under its tracks, its eye and speaker act on all of them, its name drags the group and renames on a double click, and hovered it shows Ungroup; hovered, a bin at its end deletes the track; a double click types over the name. The timeline's top edge resizes it (hovered, a short grip bar shows in its middle), from its top row to all its tracks and never taller; a double click on it collapses it to its top row or opens it back. Pinch or ⌘-scroll zooms the timeline (+ / -, Shift+Z to fit) from the whole edit down to single frames, the ruler's labels and ticks following (a mark off a whole second reads as its frame, "12f"), which then scrolls under the track names.
  Every change shows at once and undoes with ⌘Z. With several clips picked, dragging any of them by its middle moves them all by the same time, each on its own track (snapping by the grabbed one's edges, nudged to the nearest spot where none overlaps another clip), and a click picks it alone. Option-drag (on the frame or the timeline; several picked: all of them) moves a copy and leaves the clip (on the frame, the copy on a new track just above); ⌘D duplicates the picked clips; ⌘C, ⌘X and ⌘V copy, cut and paste them at the playhead (on their own tracks, or a new one just above where taken), even into another of the brand's edits; ⌘A picks every clip.
- **Inspector** `.insp`, in a popover `.pop`: settings show only when asked for, floating by what was clicked so the
  page stays the preview, its bar, the comments and the timeline. A click on a timeline block opens it over the block,
  growing upward; a click on a clip on the frame opens it beside the frame. The edit's own (frame size with ratio
  presets, background, frame rate, loudness) are the side panel's Settings tab. Esc, its ×, or a press outside
  closes it; a drag never opens it. A clip's has its name with Split (at the playhead, dimmed when it is off the clip), Duplicate, Delete and Close, then one hairline-divided section per
  setting (Text, Timing, Layout, Style, Media, Volume), two fields a row; the optional ones (a text's Stroke,
  Background and Shadow; a sound's Voice: Compress and EQ chips, Room and Echo, then each EQ band's dB; a picture's Adjust: exposure, contrast, saturation, warmth, tint, gamma, vignette, grain, blur; Fade, Animation, Transition) are a muted title with a + that adds them, then a − that takes
  them away. Style opens with its templates, a row of small black tiles each drawing "Aa" in a look (a picture's or shape's: a grey square with its corners, frame and shadow) (the brand's saved styles first, an × on hover removing one); a click applies one. A picked text whose look is new leads the row as a dashed Save tile. A color is a `.num` with its hex to type and a swatch that opens a small floating row: the brand's colors (from its DESIGN.md), then Custom for the browser's picker; the font is a `.num` that searches Google Fonts' families as it is typed. A number is one field `.num`, which drags sideways anywhere on it to change
  the value live (a click types it): its label, the value right-aligned, a faint unit; a keyframed one reads "keyed"; one off its default has its label in `--fg`, and a double click on the label resets it.
- **Media** `.lib` (the side panel's tabs, the inspector's Replace): **In use** lists each file on the timeline, its
  picture then its name over a pill per moment it plays (a click goes there and picks that clip). **Library** (the
  brand's) and **Shared** (music, sound effects) are a search field, kind chips when there are several kinds (All ·
  Videos · Images · Music · Sound effects), then pictures as a grid of thumbnails (a video's length in a corner; the pointer across a video scrubs its frames, as on the Media page: `Thumb.js`) and sounds as rows, each a small player (a
  pill holding a round play button, one sound at a time, the length (in tenths of a second under 10 s) and the waveform,
  its played part in `--fg` with a 1px playhead, a click playing from there; under it the name over a `--muted` line, a song's genre and mood or an
  effect's sound), the first 60 found. A
  click on a sound's name opens it and plays it: its original file name and its analysis but the moment-by-moment parts,
  then Add at playhead (and Replace). A picture's click, or Add, puts the file at the playhead, picked: on the first track of its kind free there, else a new one above the pictures (sounds: at the
  bottom), never running past the edit's end; with one picture or sound picked, a picture of the same kind shows a
  Replace pill on hover (an open sound, a Replace button) that puts it in the clip's place, keeping its spot, length and look. **Replace** `.insp__swap` (under
  a picture's or sound's Media) opens the brand's library the same way in place, where a click replaces.
- **Source strip** `.trim` (a media clip's inspector, under Media): its whole source as two strips (frames, waveform), and the
  part it plays as a dark-edged selection over both to drag (edges, or the middle to slide); letting go saves and plays the new cut.
  Like the timeline, it zooms (pinch or ⌘-scroll, then scrolls sideways) and skims: the picture shows the frame under the pointer, under a faint line.
- **Notice** `.notice`: a `--fill` box in a side panel, for something to act on (an unnamed person to name).
- **Toast** `.toast`: near-black, bottom center, slides up 6px.
- **Focus**: always visible, never a ring outside the thing: its own edge darkens to `--muted` (a field's border; else a 1px `--focus-ring` where its border sits).

## Motion

Only to show a change of state; nothing animates on page load. Ease-out (`--ease-out`): `--dur`
150ms for color, shadow and hover reveals, `--dur-press` 120ms for presses, `--dur-enter` 180ms for
a panel or toast appearing and the media zoom. Animate transform and opacity, never `all`. The only loops show work
under way: a spinner, and `Sweep` on a card with a take or still rendering (2px `--muted-emphasis` dashes running round
its edge, a lap every 12 s; it stops when the file lands, so a card waiting for the user is still).
Everything stops under reduced motion.

## Do's and Don'ts

- Do use the `:root` variables; add one there before using a new value.
- Do keep color for status; show selection with the raised segment.
- Do put long text in the viewer panel and keep lists to one line per field.
- Don't add gradients, tints, colored icon backgrounds or a second accent.
- Don't add a second font, a third radius, or a border plus a shadow.
- Don't let the interface compete with the ads: no decoration, icons 13–16px and muted.
