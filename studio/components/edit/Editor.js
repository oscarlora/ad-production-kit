'use client';
// An ad's edit: the live preview (Studio's engine, the same one the export runs), its timeline, and review comments
// pinned to a moment and a spot on the frame. The agent edits the document and the preview follows the file; the
// user edits it here too (engine/ops.js): each change shows at once, is saved to the file, and can be undone.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { apiBase, editApi, fileUrl, openFile } from '../../lib/client/api.js';
import { clock } from '../../lib/client/format.js';
import { isTyping, storedMap, useStored, useUndo } from '../../lib/client/hooks.js';
import { ORIGIN, compose, cutDoc, isBed, joint, moveStretch, r3, reframe, unstack } from '../../engine/doc.js';
import * as ops from '../../engine/ops.js';
import { IcClock, IcCursor, IcDl, IcFilm, IcFolder, IcGear, IcPanelClose, IcPanelOpen, IcPause, IcPlay, IcQuote, IcSound } from '../icons.js';
import { Comments, Composer, commentNumbers } from '../workflow/parts.js';
import { SafeZones, sheetsOf, useZones, ZoneButton } from '../Player.js';
import Inspector, { BrandColors, Pop, Settings } from './Inspector.js';
import { InUse, Library, mediaSource } from './Library.js';
import Timeline, { labelOf } from './Timeline.js';

const VIDEO = /\.(mp4|mov|m4v|webm)$/i;
const PREVIEW_W = 720;

// A doc path (relative to the ad folder, may climb with ../) as a brand-relative path; climbing past the
// brand keeps its ../ (the shared library).
function brandPath(ad, src) {
  const out = ['outputs', ad];
  for (const part of String(src).split('/')) {
    if (part === '..' && out.length && out.at(-1) !== '..') out.pop(); else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

// A file in a media library (the brand's or the shared one), by its brand-relative path: [its library's folder, its id].
const catalogOf = (path) => /^((?:\.\.\/\.\.\/Shared\/Library\/)?inputs\/media\/)(\d+)_[^/]+$/.exec(path)?.slice(1);

// The side panel's tabs: [key, name, title, icon].
const TABS = [
  ['comments', 'Comments', 'Comments', IcQuote],
  ['use', 'In use', 'The media on the timeline', IcFilm],
  ['library', 'Library', 'The brand\'s media library', IcFolder],
  ['shared', 'Shared', 'The shared library: music and sound effects', IcSound],
  ['export', 'Export', 'Export', IcDl],
  ['settings', 'Settings', 'Video settings: size, background, frame rate, loudness', IcGear],
];

// Clips copied (⌘C), kept while Studio is open, to paste in any of the brand's edits: [{ clip, track }].
let clipboard = null;
// Each edit's playhead, remembered in this browser, so it is where it was after a switch to another step or a reload.
const playheads = storedMap('ad-production-kit-studio:playheads');

const parse = (text) => { const doc = JSON.parse(text); unstack(doc); return doc; };

export default function Editor({ ws, brand, ad, edit }) {
  const [planFile, setPlanFile] = useState(edit.plans[0].file);
  const plan = edit.plans.find((p) => p.file === planFile) || edit.plans[0];
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const [doc, setDoc] = useState(null); // the engine's normalized doc
  const [error, setError] = useState('');
  const editKey = `${ws}/${brand}/${ad}`;
  const [t, setT] = useState(() => playheads.get(editKey) || 0);
  useEffect(() => { playheads.set(editKey, t); }, [editKey, t]);
  const [playing, setPlaying] = useState(false);
  // The frame and the side follow one mode: 'edit' picks and moves clips, with the picked one's properties beside;
  // 'comment' marks spots, with the comments beside. Picking a clip or a comment anywhere switches to its mode.
  const [stored, setMode] = useStored('ad-production-kit-studio:editor-mode', 'comment'), mode = stored === 'edit' ? 'edit' : 'comment';
  const [boxes, setBoxes] = useState([]); // where the frame on screen drew each clip (engine.boxes), bottom first
  const [waiting, setWaiting] = useState(false); // a clip's footage is still opening (its preview copy being made)
  const [draft, setDraft] = useState(null); // a spot marked on the frame for the next comment: { t, from (drag start), box }
  const [focus, setFocus] = useState(null); // comment id
  const [lit, setLit] = useState(null); // the comment id under the pointer, in the list or on the timeline
  const [panel, setPanel] = useStored('ad-production-kit-studio:comments-panel', true); // the side panel shown
  const [tab, setTab] = useStored('ad-production-kit-studio:panel-tab', 'comments'); // its tab (TABS)
  const [panelW, setPanelW] = useStored('ad-production-kit-studio:comments-w', null); // its width, dragged on its left edge (null: 320px)
  const openComments = () => { setPanel(true); setTab('comments'); };
  // Its left edge drags its width, from 240px; dragged on past that, it holds at 240 and then snaps shut (keeping
  // the width it had), and dragged back it snaps open at 240. Closed, the preview's right edge drags it back out.
  const resizePanel = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const main = e.currentTarget.closest('.ed__main'), x0 = e.clientX, w0 = panel ? main.querySelector('.ed__panel').offsetWidth : 0, most = Math.min(640, main.offsetWidth * 0.6);
    const kept = panelW;
    let w = w0;
    const onMove = (ev) => {
      w = Math.round(Math.min(most, w0 - (ev.clientX - x0)));
      setPanel(w >= 160);
      setPanelW(w < 160 ? (w0 >= 240 ? w0 : kept) : Math.max(240, w));
    };
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const [range, setRange] = useState(null); // a stretch picked on the timeline for the next comment: [from, to]
  const addRef = useRef(null);
  const [off, setOff] = useState(() => new Set()); // track names hidden in the preview (never written to the doc)
  const [sel, setSel] = useState(null); // the picked clip or caption line: { id, li (the line's index in its file) }
  // The picked clip's settings, floating where it was clicked ({ kind: 'clip', rect, x, y, side }). Pop places it.
  const [pop, setPop] = useState(null);
  const closePop = useCallback(() => setPop(null), []);
  const [also, setAlso] = useState([]); // more picked with it (Shift or ⌘ click), for one change to them all
  const [gap, setGap] = useState(null); // a picked empty stretch to close: { track (its name) or group, t (a moment in it) }
  useEffect(() => { if (!sel) setAlso([]); }, [sel]);
  const api = editApi(ws, brand, ad);
  // The edit's documents as last read from disk or changed here: { own: { file, text, doc }, base (a version's) }.
  // text is what the file holds, or will once the saves under way land. doc has any clips that overlapped on a track
  // on tracks of their own (unstack), which the first change made here saves.
  const [raws, setRaws] = useState(null);
  const [reread, setReread] = useState(0);
  const saves = useRef({ chain: Promise.resolve(), n: 0, lost: false });
  const cur = raws;
  // Writes a document, one save at a time; when the file changed on disk since, what is there is read again.
  const write = (file, text, expect) => {
    const S = saves.current;
    S.n++;
    S.chain = S.chain.then(() => api({ save: { file, text, expect } })).then(() => { S.n--; }, (e) => { S.n--; S.lost = true; setError(e.message); setReread((n) => n + 1); });
  };
  // ⌘Z / ⌘⇧Z undo and redo the changes made here: each puts its document back as it was, unless it changed since.
  const recordUndo = useUndo(({ file, before, after }, redo) => {
    const text = redo ? after : before;
    setRaws((r) => r && Object.fromEntries(Object.entries(r).map(([k, f]) => [k, f?.file === file ? { file, text, doc: parse(text) } : f])));
    write(file, text, redo ? before : after);
  });
  // A change made here: shown at once, then saved. show(key, doc) alone previews one still being dragged.
  const show = (key, doc, from = cur) => setRaws({ ...from, [key]: { ...from[key], doc } });
  const commit = (key, doc, from = cur) => {
    const { file, text: before } = from[key], after = `${JSON.stringify(doc, null, 1)}\n`;
    setRaws({ ...from, [key]: { file, text: after, doc } });
    write(file, after, before);
    recordUndo({ file, before, after });
  };
  const rootRef = useRef(null);
  // The fixed timeline's height sizes the preview above it, watched on whichever element the timeline is now (it
  // remounts), so the preview never runs under it.
  const tlSeen = useRef(null);
  const tlMount = useCallback((el) => {
    tlSeen.current?.disconnect();
    tlSeen.current = el && new ResizeObserver(() => rootRef.current?.style.setProperty('--tl-h', `${el.offsetHeight}px`));
    tlSeen.current?.observe(el);
  }, []);
  // The timeline's height, dragged on its top edge (a grip in the middle marks it) and remembered in this browser: from
  // its top row to all its tracks, never taller than they are (it caps the height). A double click collapses it to
  // its top row, or opens it back to all its tracks.
  const [tlH, setTlH] = useStored('ad-production-kit-studio:timeline-h', null);
  const tlSpan = (el) => ({ min: el.querySelector('.tl-track--head').offsetHeight + 1, max: el.querySelector('.tl-in').offsetHeight + 1 });
  const toggleTl = (e) => { const { min } = tlSpan(e.currentTarget.parentElement); setTlH(tlH && tlH <= min + 2 ? null : min); };
  const resizeTl = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget.parentElement, y0 = e.clientY, h0 = el.offsetHeight, { min, max } = tlSpan(el);
    const onMove = (ev) => setTlH(Math.round(Math.min(max, window.innerHeight * 0.75, Math.max(min, h0 - (ev.clientY - y0)))));
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const toggleTrack = useCallback((name) => setOff((s) => { const n = new Set(s); n.has(name) ? n.delete(name) : n.add(name); return n; }), []);
  const live = useRef({ t: playheads.get(editKey) || 0, busy: false, pending: null, stop: null, until: null, starting: false, actx: null, c0: 0, t0: 0, raf: 0 });

  const versions = useRef({}); // src -> mtime, so a replaced file gets a new URL
  versions.current = plan.media || {};
  // Videos preview from a light copy (PREVIEW_W wide); the export reads the originals.
  const url = useCallback((src) => fileUrl(ws, brand, brandPath(ad, src), versions.current[src], VIDEO.test(src) ? PREVIEW_W : undefined), [ws, brand, ad]);
  // src -> what the media library saved for that file (its frames and waveform), or null when it isn't a library file;
  // the timeline draws a clip's frames and waveform once its src is here.
  const [lib, setLib] = useState({});
  const asked = useRef(new Set());
  const libKey = [...new Set((doc?.tracks || []).flatMap((tr) => tr.clips).map((c) => c.src).filter((s) => s && !asked.current.has(s)))].join('\n');
  useEffect(() => {
    if (!libKey) return;
    for (const src of libKey.split('\n')) {
      asked.current.add(src);
      const [dir, id] = catalogOf(brandPath(ad, src)) || [];
      (id ? fetch(fileUrl(ws, brand, `${dir}_catalog/json/${id}.json`)).then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null)).then((rec) => {
        const dur = rec?.file?.duration;
        const saved = rec && {
          dur,
          sprites: rec.sprites && { ...rec.sprites, urls: sheetsOf(rec.sprites).map((s) => fileUrl(ws, brand, dir + s)), dur },
          peaks: rec.file?.type === 'audio' ? fileUrl(ws, brand, `${dir}_catalog/peaks/${id}.json`) : null,
        };
        setLib((m) => ({ ...m, [src]: saved }));
      });
    }
  }, [libKey, ws, brand, ad]);

  // The canvas draws at the size it shows on screen (device pixels), up to the doc's own size.
  const stageRef = useRef(null);
  const fitCanvas = useCallback(([w, h]) => {
    const cv = canvasRef.current, box = stageRef.current?.getBoundingClientRect();
    if (!cv || !box?.width) return false;
    const cw = Math.min(w, 2 * Math.round((box.width * (window.devicePixelRatio || 1)) / 2));
    const ch = Math.round((cw * h) / w);
    if (cv.width === cw && cv.height === ch) return false;
    cv.width = cw;
    cv.height = ch;
    return true;
  }, []);

  // Draw the newest requested time; requests made while drawing collapse into one.
  const draw = useCallback(async (time) => {
    const L = live.current, eng = engineRef.current;
    L.pending = time;
    if (L.busy || !eng?.doc) return;
    L.busy = true;
    try {
      while (L.pending != null) {
        const x = L.pending;
        L.pending = null;
        await eng.render(x, L.stop ? 1 : 0);
        setWaiting(eng.waiting > 0);
        const key = JSON.stringify(eng.boxes);
        if (key !== L.boxes) { L.boxes = key; setBoxes(eng.boxes); }
      }
    } catch (e) { setError(String(e.message || e)); } finally { L.busy = false; }
  }, []);

  useEffect(() => {
    const ro = new ResizeObserver(() => {
      const d = engineRef.current?.doc;
      if (d && fitCanvas([d.W, d.H])) { engineRef.current.resize(); draw(live.current.t); }
    });
    ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, [fitCanvas, draw]);

  const pause = useCallback(() => {
    const L = live.current;
    cancelAnimationFrame(L.raf);
    L.stop?.();
    L.stop = null;
    setPlaying(false);
  }, []);

  const seek = useCallback((time) => {
    const d = engineRef.current?.doc;
    const x = Math.max(0, Math.min(d ? d.duration - 1 / d.fps : 0, time));
    live.current.t = x;
    setT(x);
    if (live.current.stop) { pause(); }
    draw(x);
  }, [draw, pause]);

  // Plays from the playhead; with `until`, stops there (a comment's review).
  const play = useCallback(async (until = null) => {
    const L = live.current, eng = engineRef.current;
    if (!eng?.doc || L.stop || L.starting) return;
    L.starting = true;
    L.until = until;
    if (L.t >= eng.doc.duration - 0.05) L.t = 0;
    L.actx ??= new AudioContext({ latencyHint: 'playback' });
    await L.actx.resume();
    const { at, stop } = await eng.play(L.actx, L.t).finally(() => { L.starting = false; });
    L.stop = stop;
    L.c0 = at;
    L.t0 = L.t;
    setPlaying(true);
    setDraft(null);
    const tick = () => {
      if (!L.stop) return;
      const now = L.t0 + Math.max(0, L.actx.currentTime - L.c0);
      const end = Math.min(eng.doc.duration - 1 / eng.doc.fps, L.until ?? Infinity);
      if (now >= end) { L.t = end; setT(end); pause(); return; }
      L.t = now;
      setT(now);
      draw(now);
      L.raf = requestAnimationFrame(tick);
    };
    L.raf = requestAnimationFrame(tick);
  }, [draw, pause]);

  // One engine per mount; the AudioContext lives as long as the editor.
  const [engine, setEngine] = useState(null);
  useEffect(() => {
    let dead = false, eng = null;
    import('../../engine/index.js').then(async ({ createEngine }) => {
      eng = await createEngine({ canvas: canvasRef.current, url, light: true, onOpen: () => draw(live.current.t) });
      if (dead) { eng.close(); return; }
      engineRef.current = eng;
      setEngine(eng);
    }).catch((e) => setError(String(e.message || e)));
    return () => { dead = true; pause(); eng?.close(); engineRef.current = null; };
  }, [url, pause, draw]);
  useEffect(() => () => { const a = live.current.actx; live.current.actx = null; a?.close().catch(() => {}); }, []);

  // Read the documents whenever a file changes on disk; a read that matches what is here changes nothing.
  useEffect(() => {
    let dead = false;
    (async () => {
      // A file caught mid-write reads as broken JSON: read it again before calling it an error.
      const get = async (file) => { const text = await fetch(fileUrl(ws, brand, plan.p.replace(/[^/]+$/, file), plan.v), { cache: 'no-store' }).then((r) => r.text()); return { file, text, doc: parse(text) }; };
      const read = async () => { const own = await get(plan.file); return { own, base: own.doc.base ? await get(own.doc.base) : null }; };
      const next = await read().catch(() => new Promise((r) => setTimeout(r, 250)).then(read));
      const S = saves.current;
      if (dead || S.n) return; // a save under way lands as another change
      const lost = S.lost;
      S.lost = false;
      setRaws((r) => (!lost && r && r.own.file === next.own.file && r.own.text === next.own.text && r.base?.text === next.base?.text ? r : next));
    })().catch((e) => { if (!dead) setError(`${plan.file}: ${e.message || e}`); });
    return () => { dead = true; };
  }, [ws, brand, plan.p, plan.v, plan.file, reread]);

  // What plays: a version over its base. Each clip's id says where it sits: "o.<track>.<clip>" in the document
  // itself, "b.…" in its base.
  const plays = useMemo(() => {
    if (!cur) return null;
    try {
      if (!cur.base) return { ...cur.own.doc, tracks: (cur.own.doc.tracks || []).map((tr, ti) => ({ ...tr, clips: (tr.clips || []).map((c, ci) => ({ ...c, id: `o.${ti}.${ci}` })) })) };
      const d = compose(cur.own.doc, cur.base.doc);
      for (const c of d.tracks.flatMap((tr) => tr.clips)) c.id = `${c[ORIGIN][0] ? 'o' : 'b'}.${c[ORIGIN][1]}.${c[ORIGIN][2]}`;
      return d;
    } catch (e) { return e; }
  }, [cur]);

  // Load what plays into the engine, one load at a time.
  const loads = useRef(Promise.resolve());
  useEffect(() => {
    if (!engine || !plays) return undefined;
    if (plays instanceof Error) { setError(`${plan.file}: ${plays.message}`); return undefined; }
    let dead = false;
    loads.current = loads.current.then(async () => {
      if (dead) return;
      const wasPlaying = !!live.current.stop;
      if (wasPlaying) pause();
      fitCanvas(plays.size || [1080, 1920]);
      const d = await engine.load({ ...plays, tracks: plays.tracks.map((tr) => (off.has(tr.name) ? { ...tr, hidden: true } : tr)) }, plays.fx ? `${url(plays.fx)}&v=${plan.v}` : null); // fx.js re-imported when it changes
      if (dead) return;
      setDoc(d);
      setError('');
      await draw(Math.min(live.current.t, d.duration - 1 / d.fps));
      if (wasPlaying) play(live.current.until);
    }).catch((e) => { if (!dead) setError(`${plan.file}: ${e.message || e}`); });
    return () => { dead = true; };
  }, [engine, plays, plan.file, plan.v, off, url, draw, pause, play, fitCanvas]);

  // ---- Editing by hand ----
  const clips = doc?.tracks.flatMap((tr) => tr.clips) || [];
  // Where a shown clip (or its line li) lives: which document (key), its ref there, and how far that document's
  // clock runs ahead of the timeline's (a version shows its base from the join on; a sound bed from its start).
  const target = (c, li) => {
    const [k, ti, ci] = c.id.split('.'), key = k === 'o' ? 'own' : 'base', raw = cur[key].doc.tracks[ti].clips[ci];
    const [start, head] = key === 'base' ? joint(cur.own.doc, cur.base.doc) : [0, 0];
    return { key, ref: li == null ? [+ti, +ci] : [+ti, +ci, li + raw.lines.length - c.lines.length], shift: key === 'base' && !isBed(raw) ? start - head : 0 };
  };
  // The document a moment of the timeline belongs to (a version's own clips come before its base's).
  const where = (time) => {
    if (!cur.base) return { key: 'own', shift: 0 };
    const [start, head] = joint(cur.own.doc, cur.base.doc);
    return time < head ? { key: 'own', shift: 0 } : { key: 'base', shift: start - head };
  };
  // A copy of a document to change, each clip's end written in (a media clip without one plays to its source's end).
  const copyOf = (key, from = cur) => {
    const d = structuredClone(from[key].doc);
    for (const c of clips) {
      const tg = target(c), raw = tg.key === key && d.tracks[tg.ref[0]].clips[tg.ref[1]];
      if (raw && !raw.lines && raw.end == null && raw.dur == null) raw.end = r3(c.end + tg.shift);
    }
    return d;
  };
  const pickedClip = sel && cur ? clips.find((c) => c.id === sel.id) : null;
  const pickedLine = pickedClip?.lines && sel.li != null ? sel.li - target(pickedClip, 0).ref[2] : null; // its index as shown
  const picked = pickedClip && (sel.li == null || pickedClip.lines?.[pickedLine]) ? pickedClip : null;
  const line = picked && sel.li != null ? picked.lines[pickedLine] : null;
  // Every picked block as shown: the first (the one the inspector reads), then the rest.
  const picks = !picked ? [] : [{ c: picked, li: line ? pickedLine : null }, ...also.flatMap((a) => {
    const c = clips.find((x) => x.id === a.id), li = c?.lines && a.li != null ? a.li - target(c, 0).ref[2] : null;
    return c && (a.li == null || c.lines?.[li]) ? [{ c, li }] : [];
  })];
  // The picked blocks are what the next comment is about: pills in its field, which come and go with the picking.
  const pillOf = ({ c, li }) => (li == null ? labelOf(c) : `“${c.lines[li].text}”`);
  const tlSel = picks.map((p) => `${p.c.id}:${p.li ?? ''}`).join('|');
  // A media clip's source length (s), for trims to stop at: the library's, else read from the file once.
  const lens = useRef(new Map());
  const lenOf = (c) => {
    if (c.type !== 'video' && c.type !== 'audio') return undefined;
    if (!lens.current.has(c.src)) {
      lens.current.set(c.src, undefined);
      const m = document.createElement(c.type);
      m.preload = 'metadata';
      m.onloadedmetadata = () => lens.current.set(c.src, m.duration);
      m.src = url(c.src);
    }
    return lens.current.get(c.src) ?? lib[c.src]?.dur;
  };
  // A click on nothing (not a control, the frame, the timeline's blocks and ruler, or the clip's own panels) lets go of it.
  const holding = !!sel;
  useEffect(() => {
    if (!holding) return undefined;
    const onDown = (e) => { if (!e.target.closest?.('button, a, input, select, textarea, label, .ed__stage, .pop, .tl-clip, .tl-scrub, .tl-name, .ed__panel')) setSel(null); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [holding]);
  // One picked block let go of ({ id, li (its index in its file) }).
  const drop = (one) => {
    const same = (x) => x.id === one.id && x.li === one.li;
    if (!same(sel)) return setAlso(also.filter((x) => !same(x)));
    setSel(also[0] || null);
    setAlso(also.slice(1));
  };
  // add (Shift or ⌘): one more picked, or one fewer when it already is.
  const select = (c, li, add) => {
    setGap(null);
    if (!c) return setSel(null);
    lenOf(c);
    setMode('edit');
    setPop(null); // its settings open where it is clicked, once the press is let go without a drag
    const one = { id: c.id, li: li == null ? null : target(c, li).ref[2] }, same = (x) => x.id === one.id && x.li === one.li;
    if (!add || !sel) { setAlso([]); return setSel(one); }
    if (same(sel) || also.some(same)) return drop(one);
    setAlso([...also, one]);
  };
  // Several picked at once (a box dragged over the timeline).
  const selectMany = (list) => {
    const ones = list.map(({ c, li }) => { lenOf(c); return { id: c.id, li: li == null ? null : target(c, li).ref[2] }; });
    if (ones.length) setMode('edit');
    setPop(null);
    setGap(null);
    setSel(ones[0] || null);
    setAlso(ones.slice(1));
  };
  // The picked gap as it now is ([from, to] on the timeline), and closing it: its time leaves every track (the code path
  // of edit-video's cut). In a version, each part goes from the document it belongs to: its own hook before the join,
  // the shared body after.
  const gapTis = !gap || !doc ? [] : doc.tracks.flatMap((tr, i) => ((gap.group ? tr.group === gap.group : tr.name === gap.track) ? [i] : []));
  const gapRange = gapTis.length ? ops.gapAt(doc, gapTis, gap.t) : null, gapOwn = gapTis.length ? ops.gapAt(doc, gapTis, gap.t, true) : null;
  // only: on its track (or group) alone (ops.closeTrackGap), in the document of the clip after it.
  const closeGap = (only) => {
    if (only || !gapRange) {
      const [a, b] = gapOwn || [], next = gapOwn && gapTis.flatMap((i) => doc.tracks[i].clips).find((c) => !c.lines && c.at >= b - 1e-3);
      if (!next) return;
      const tg = target(next), d = copyOf(tg.key), names = gapTis.map((i) => doc.tracks[i].name);
      ops.closeTrackGap(d, d.tracks.flatMap((x, i) => (names.includes(x.name || `Track ${i + 1}`) ? [i] : [])), a + tg.shift, b + tg.shift);
      commit(tg.key, d);
      return setGap(null);
    }
    const [a, b] = gapRange, head = cur.base ? joint(cur.own.doc, cur.base.doc)[1] : Infinity;
    let from = cur;
    for (const [x, y] of [[Math.max(a, head), b], [a, Math.min(b, head)]].filter(([x, y]) => y > x)) {
      const w = where(x), d = copyOf(w.key, from);
      cutDoc(d, x + w.shift, y + w.shift);
      commit(w.key, d, from);
      from = { ...from, [w.key]: { ...from[w.key], text: `${JSON.stringify(d, null, 1)}\n`, doc: d } };
    }
    setGap(null);
  };
  // A talking clip's stretch of the edit, every track's layers over it, moved to the cut at t (moveStretch, edit-video's
  // move): within a version's hook or within the body, never the body's first clip, which opens every version.
  const moveClipStretch = (c, t) => {
    const [start, head] = cur.base ? joint(cur.own.doc, cur.base.doc) : [0, Infinity], key = c.end <= head + 1e-3 ? 'own' : 'base';
    const shift = key === 'base' ? start - head : 0, a = r3(c.at + shift), b = r3(c.end + shift), to = r3(t + shift);
    if ((key === 'own') !== (t <= head + 1e-3) || (cur.base && key === 'base' && (Math.abs(a - start) < 1e-3 || Math.abs(to - start) < 1e-3))) return setError('Move a line within the hook or within the body, after its first clip.');
    commit(key, moveStretch(copyOf(key), a, b, to));
    setSel(null);
  };
  // The media libraries: the brand's and the shared one (music, sound effects). A file from one goes in the picked
  // clip's place (the inspector's Replace, the panel's), or at the playhead.
  const sources = useMemo(() => ({ library: mediaSource(ws, brand), shared: mediaSource(ws, brand, true) }), [ws, brand]);
  const swapMedia = (rec, from = sources.library) => change(picked, null, (d, ref) => { ops.swap(d, ref, from.src(rec), rec.file.duration, rec.file.type); });
  const swaps = picks.length === 1 && !line && { video: ['video', 'image'], image: ['video', 'image'], audio: ['audio'] }[picked.type];
  const addMedia = (rec, from) => {
    const wh = where(live.current.t), d = copyOf(wh.key), [ti, ci] = ops.addMedia(d, live.current.t + wh.shift, from.src(rec), rec.file.duration, rec.file.type, doc.duration + wh.shift);
    commit(wh.key, d);
    setSel({ id: `${wh.key === 'own' ? 'o' : 'b'}.${ti}.${ci}`, li: null });
    setMode('edit');
  };
  // In use: a file's picture (the library's, an image itself, a video's first frame), and a click on one of its clips.
  const thumbOf = (src, type) => {
    const [dir, id] = catalogOf(brandPath(ad, src)) || [];
    return id && type !== 'audio' ? { img: fileUrl(ws, brand, `${dir}_catalog/thumbs/${id}.jpg`) } : type === 'image' ? { img: url(src) } : type === 'video' ? { video: url(src) } : null;
  };
  // Several picked clips moved (or copied) together by one shift, when they all live in one document (a version's own,
  // or the base it shares).
  const together = (ids) => {
    const tgs = ids.map((id) => target(clips.find((c) => c.id === id)));
    return tgs.every((tg) => tg.key === tgs[0].key) ? { key: tgs[0].key, refs: tgs.map((tg) => tg.ref) } : null;
  };
  const dragMany = (ids) => { const g = together(ids), d = g && copyOf(g.key); return g && ((by) => ops.clearShift(d, g.refs, by)); };
  const moveMany = (ids, by, copy) => {
    const g = together(ids), d = g && copyOf(g.key);
    if (!g) return;
    const made = copy ? ops.copyClips(d, g.refs, by) : (ops.moveClips(d, g.refs, by), null);
    commit(g.key, d);
    if (!made) return;
    const one = made.map(([ti, ci]) => ({ id: `${g.key === 'own' ? 'o' : 'b'}.${ti}.${ci}`, li: null }));
    setSel(one[0]);
    setAlso(one.slice(1));
  };
  const useClip = (c) => { seek(c.at); select(c); };
  // The versions sit in a row in the preview's top left, stacking into a column when the row would reach the frame.
  const versionsRef = useRef(null), rowW = useRef(0), [stack, setStack] = useState(false);
  useLayoutEffect(() => { setStack(false); rowW.current = 0; }, [edit.plans.length]); // laid out as a row again, to measure it
  useLayoutEffect(() => {
    const el = versionsRef.current, st = stageRef.current;
    if (!el || !st) return undefined;
    const check = () => {
      if (!stack) rowW.current = el.offsetWidth;
      const room = st.getBoundingClientRect().left - el.parentElement.getBoundingClientRect().left - 24;
      if ((rowW.current > room) !== stack) setStack(!stack);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el.parentElement);
    ro.observe(st);
    return () => ro.disconnect();
  }, [stack, edit.plans.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // Change a clip's document: fn(doc, ref, shift) may return the ref to pick next (null: nothing).
  const change = (c, li, fn, from = cur) => {
    const tg = target(c, li), d = copyOf(tg.key, from), next = fn(d, tg.ref, tg.shift);
    commit(tg.key, d, from);
    if (next !== undefined) setAlso([]);
    if (next !== undefined) setSel(next && { id: `${tg.key === 'own' ? 'o' : 'b'}.${next[0]}.${next[1]}`, li: next[2] ?? null });
  };
  const changeOne = (fn) => picked && change(picked, line ? pickedLine : null, fn); // the first picked block alone
  // The same change to every picked block (last in its document first, so a deletion leaves the others in place).
  // live: only shown, from the documents as they were when the changing began (a number being dragged), until a call
  // without it saves the last one.
  const dragged = useRef(null);
  const changePicked = (fn, live) => {
    if (fn === null) { const s0 = dragged.current; dragged.current = null; if (s0) setRaws(s0.from); return; } // a preview dropped
    if (!picked) return;
    const s = dragged.current ||= { from: cur, tgs: picks.map((p) => target(p.c, p.li)) };
    const docs = {};
    let next;
    for (const tg of [...s.tgs].sort((a, b) => b.ref[0] - a.ref[0] || b.ref[1] - a.ref[1] || (b.ref[2] ?? 0) - (a.ref[2] ?? 0))) {
      const r = fn(docs[tg.key] ||= copyOf(tg.key, s.from), tg.ref, tg.shift);
      if (tg === s.tgs[0]) next = r;
    }
    if (live) return setRaws({ ...s.from, ...Object.fromEntries(Object.entries(docs).map(([key, doc]) => [key, { ...s.from[key], doc }])) });
    dragged.current = null;
    let from = s.from;
    for (const [key, d] of Object.entries(docs)) { commit(key, d, from); from = { ...from, [key]: { ...from[key], text: `${JSON.stringify(d, null, 1)}\n`, doc: d } }; }
    if (next !== undefined) setSel(s.tgs.length > 1 || !next ? null : { id: `${s.tgs[0].key === 'own' ? 'o' : 'b'}.${next[0]}.${next[1]}`, li: next[2] ?? null });
  };
  const block = line || picked;
  const tools = {
    // S: the picked clip, else every clip under the playhead but a sound bed, splits there.
    split: () => {
      const time = live.current.t;
      if (picked && !line) return changeOne((d, ref, shift) => { ops.split(d, time + shift, ref); });
      const w = where(time), d = copyOf(w.key);
      if (ops.split(d, time + w.shift)) commit(w.key, d);
    },
    duplicate: () => !line && changePicked((d, ref) => ops.duplicate(d, ref)),
    // ⌘C: the picked clips, their times on the timeline's clock. ⌘V: pasted at the playhead, picked.
    copy: () => {
      const docs = {};
      clipboard = picks.filter((p) => p.li == null).map((p) => {
        const tg = target(p.c), d = (docs[tg.key] ||= copyOf(tg.key)), clip = structuredClone(d.tracks[tg.ref[0]].clips[tg.ref[1]]);
        ops.shiftClips([clip], -tg.shift);
        return { clip, track: d.tracks[tg.ref[0]].name || `Track ${tg.ref[0] + 1}` };
      });
    },
    paste: () => {
      if (!clipboard?.length) return;
      const wh = where(live.current.t), d = copyOf(wh.key), ids = ops.paste(d, clipboard, live.current.t + wh.shift).map(([ti, ci]) => ({ id: `${wh.key === 'own' ? 'o' : 'b'}.${ti}.${ci}`, li: null }));
      commit(wh.key, d);
      setMode('edit');
      setPop(null);
      setSel(ids[0]);
      setAlso(ids.slice(1));
    },
    remove: (ripple) => changePicked((d, ref) => { (ripple ? ops.rippleRemove : ops.remove)(d, ref); return null; }),
    retime: (mode, by) => changeOne((d, ref) => { ops.retime(d, ref, mode, by, lenOf(picked)); }),
  };

  // Space plays, arrows step a frame (with Shift, a second), or move the clips picked on the frame a pixel (Shift: ten); N writes a comment, ↑ / ↓ move between comments, A approves
  // the picked one and W watches its change. Editing: S splits at the playhead, ⌫ deletes the picked clip
  // (Shift: and its time), ⌘D duplicates the picked, ⌘C / ⌘X / ⌘V copy, cut and paste them (at the playhead), ⌘A picks every clip, [ and ] bring its start or end to the playhead, , and . nudge it a frame
  // (Shift: ten), Esc lets go of it. V and C switch
  // to editing and commenting.
  useEffect(() => {
    const onKey = (e) => {
      if (isTyping(e) || !doc || !cur || e.altKey) return;
      const k = e.key.toLowerCase(), n = pending.find((x) => x.id === focus);
      if (e.metaKey || e.ctrlKey) {
        if (k === 'd' && picked) { e.preventDefault(); tools.duplicate(); }
        if ((k === 'c' || k === 'x') && picked && !line && !window.getSelection()?.toString()) { e.preventDefault(); tools.copy(); if (k === 'x') tools.remove(); }
        if (k === 'v' && clipboard) { e.preventDefault(); tools.paste(); }
        if (k === 'a') { e.preventDefault(); selectMany(clips.map((c) => ({ c, li: null }))); }
        return;
      }
      if (k === 's') tools.split();
      if ((gapRange || gapOwn) && !picked && (e.key === 'Backspace' || e.key === 'Delete')) { e.preventDefault(); closeGap(e.shiftKey || !gapRange); }
      if ((gapRange || gapOwn) && e.key === 'Escape') setGap(null);
      if (picked) {
        if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); tools.remove(e.shiftKey); }
        if (e.key === '[' || e.key === ']') tools.retime(e.key === '[' ? 'start' : 'end', live.current.t - (e.key === '[' ? block.at : block.end));
        if (',.<>'.includes(e.key)) tools.retime('move', ((e.key === ',' || e.key === '<' ? -1 : 1) * (e.shiftKey ? 10 : 1)) / doc.fps);
        if (e.key === 'Escape' && !draft) pop ? setPop(null) : setSel(null);
      }
      if (k === 'v') setMode('edit');
      if (k === 'c') setMode('comment');
      if (k === 'n') { e.preventDefault(); pause(); toComment(); }
      if (e.key.startsWith('Arrow') && frameKeys.current && picked && mode === 'edit') { e.preventDefault(); return nudge(e.key, e.shiftKey ? 10 : 1); }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && pending.length) {
        e.preventDefault();
        const byTime = [...pending].sort((a, b) => a.t - b.t), i = byTime.indexOf(n);
        pick(byTime[i < 0 ? 0 : Math.max(0, Math.min(byTime.length - 1, i + (e.key === 'ArrowUp' ? -1 : 1)))]);
      }
      if (n?.status === 'done' && k === 'a') commentAction({ approve: n.id });
      if (n?.status === 'done' && k === 'w') review(n);
      if (e.key === ' ' && !e.target.closest?.('button')) { e.preventDefault(); live.current.stop ? pause() : play(); } // a focused button takes Space
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        seek(live.current.t + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / doc.fps));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }); // re-bound each render: it reads the current comments and focus

  // Drag on the frame to mark a spot (a click marks the moment), then write the comment.
  const at = (e) => {
    const r = stageRef.current.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  // Commenting, a click or drag on the frame marks a spot for a comment. Editing, a click picks the top clip drawn there
  // (Shift or ⌘: one more, or one fewer), a drag from nothing draws a box picking every clip it touches, and a drag on a
  // clip moves it with the others picked (Option: copies of them move): the pressed one's center snaps to the frame's
  // and to the other clips' on screen, a guide line showing each.
  const [guides, setGuides] = useState(null); // [x, y] the drag is snapped to (frame px), null where it isn't
  const [lasso, setLasso] = useState(null); // the box being dragged on the frame: { from, box, add }
  const frameKeys = useRef(false); // the clips were picked on the frame: arrows move them
  // { from (the documents when the drag began), docs (their drafts), items ({ key, raw (the clip in its draft), x0, y0 }), lead (the pressed one's), p0, xs, ys (what it snaps to), moved, copy }
  const moving = useRef(null);
  const placed = (k) => k.type !== 'custom' && k.type !== 'audio' && typeof (k.x ?? 0) === 'number' && typeof (k.y ?? 0) === 'number'; // not placed by its layer, or keyframed
  const nudge = (key, by) => {
    const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[key], done = new Set();
    changePicked((d, ref) => {
      const raw = d.tracks[ref[0]].clips[ref[1]];
      if (done.has(raw) || !placed(raw)) return;
      done.add(raw);
      raw.x = Math.round((raw.x ?? W / 2) + dx);
      raw.y = Math.round((raw.y ?? H / 2) + dy);
    });
  };
  const onPointerDown = (e) => {
    if (!doc || e.button !== 0) return;
    pause();
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = at(e), now = live.current.t, add = e.shiftKey || e.metaKey;
    if (mode === 'comment') { setFocus(null); setRange(null); setDraft({ t: now, from: [x, y], box: [x, y, 0, 0] }); return; }
    // inside a clip's corners: on the same side of all four edges
    const inside = (q) => { const s = q.map(([ax, ay], i) => { const [bx, by] = q[(i + 1) % 4]; return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0; }); return s.every((v) => v === s[0]); };
    const c = cur && clips.find((k) => k.id === boxes.findLast(([, q]) => inside(q))?.[0]);
    frameKeys.current = true;
    pressed.current = c && !add ? { x: e.clientX, y: e.clientY } : null;
    const li = c?.lines ? c.lines.findIndex((l) => now >= l.at && now < l.end) : -1, one = li < 0 ? null : li;
    const inPicks = !!c && picks.some((p) => p.c.id === c.id);
    // Nothing there, or a clip filling the frame (a background) not picked yet: a drag draws the box (a click picks that clip).
    if (!c || (fills(c.id) && !inPicks && !add)) { if (!add) setSel(null); setLasso({ from: [x, y], box: [x, y, 0, 0], add, under: c && { c, one } }); return; }
    if (add) return select(c, one, true);
    if (!inPicks) select(c, one);
    else if (picks.length > 1) pressed.current.only = () => select(c, one); // a click without a drag picks it alone
    const group = (inPicks ? [...new Set(picks.map((p) => p.c))] : [c]).filter(placed);
    if (!group.includes(c)) return;
    const docs = {}, items = group.map((k) => { const tg = target(k), d = (docs[tg.key] ||= copyOf(tg.key)); return { key: tg.key, raw: d.tracks[tg.ref[0]].clips[tg.ref[1]], x0: k.x ?? W / 2, y0: k.y ?? H / 2 }; });
    const others = clips.filter((k) => !group.includes(k) && k.type !== 'audio' && now >= k.at && now < k.end);
    const stops = (k, mid) => [mid, ...others.map((o) => o[k]).filter((v) => typeof v === 'number')];
    moving.current = { from: cur, docs, items, lead: items[group.indexOf(c)], alt: e.altKey, p0: [x, y], xs: stops('x', W / 2), ys: stops('y', H / 2) };
  };
  const fills = (id) => { const q = boxes.findLast(([b]) => b === id)?.[1], xs = q?.map((v) => v[0]) || [], ys = q?.map((v) => v[1]) || []; return !!q && Math.min(...xs) <= 0.001 && Math.max(...xs) >= 0.999 && Math.min(...ys) <= 0.001 && Math.max(...ys) >= 0.999; };
  const refIn = (d, raw) => { const ti = d.tracks.findIndex((tr) => tr.clips?.includes(raw)); return [ti, d.tracks[ti].clips.indexOf(raw)]; };
  const onPointerMove = (e) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const [x1, y1] = at(e), m = moving.current;
    const boxed = (d) => d && { ...d, box: [Math.min(d.from[0], x1), Math.min(d.from[1], y1), Math.abs(x1 - d.from[0]), Math.abs(y1 - d.from[1])] };
    if (lasso) return setLasso(boxed);
    if (m) {
      if (!m.moved && Math.hypot(x1 - m.p0[0], y1 - m.p0[1]) < 0.01) return;
      if (!m.moved && (e.altKey || m.alt)) { m.copy = true; for (const it of m.items) { const d = m.docs[it.key]; it.raw = ops.get(d, ops.copyAbove(d, refIn(d, it.raw))); } }
      m.moved = true;
      const snap = (v, to) => to.find((s) => Math.abs(v - s) < W * 0.015);
      const lx = m.lead.x0 + (x1 - m.p0[0]) * W, ly = m.lead.y0 + (y1 - m.p0[1]) * H, sx = snap(lx, m.xs), sy = snap(ly, m.ys);
      const dx = (sx ?? Math.round(lx)) - m.lead.x0, dy = (sy ?? Math.round(ly)) - m.lead.y0;
      for (const it of m.items) { it.raw.x = Math.round(it.x0 + dx); it.raw.y = Math.round(it.y0 + dy); }
      setGuides([sx ?? null, sy ?? null]);
      return setRaws({ ...m.from, ...Object.fromEntries(Object.entries(m.docs).map(([key, d]) => [key, { ...m.from[key], doc: d }])) });
    }
    setDraft(boxed);
  };
  const pressed = useRef(null); // where a clip on the frame was pressed
  const onPointerUp = () => {
    const m = moving.current, p = pressed.current;
    moving.current = pressed.current = null;
    setGuides(null);
    if (lasso) {
      const [bx, by, bw, bh] = lasso.box, now = live.current.t;
      const hit = (q) => { const xs = q.map((v) => v[0]), ys = q.map((v) => v[1]); return Math.max(...xs) >= bx && Math.min(...xs) <= bx + bw && Math.max(...ys) >= by && Math.min(...ys) <= by + bh; };
      setLasso(null);
      if (bw + bh <= 0.01) { if (lasso.under) { select(lasso.under.c, lasso.under.one); setPop({ kind: 'clip', rect: stageRef.current.getBoundingClientRect(), x: p.x, y: p.y, side: 'right' }); } return; }
      const got = clips.filter((c) => c.type !== 'audio' && !fills(c.id) && boxes.some(([id, q]) => id === c.id && hit(q)));
      const list = got.map((c) => { const li = c.lines ? c.lines.findIndex((l) => now >= l.at && now < l.end) : -1; return { c, li: li < 0 ? null : li }; });
      return list.length && selectMany(lasso.add ? [...picks.filter((x) => !got.includes(x.c)), ...list] : list);
    }
    if (m?.moved) {
      let from = m.from;
      for (const [key, d] of Object.entries(m.docs)) { commit(key, d, from); from = { ...from, [key]: { ...from[key], text: `${JSON.stringify(d, null, 1)}\n`, doc: d } }; }
      if (m.copy) { const ids = m.items.map((it) => { const [ti, ci] = refIn(m.docs[it.key], it.raw); return { id: `${it.key === 'own' ? 'o' : 'b'}.${ti}.${ci}`, li: null }; }); setSel(ids[0]); setAlso(ids.slice(1)); }
    } else if (p && mode === 'edit') { p.only?.(); setPop({ kind: 'clip', rect: stageRef.current.getBoundingClientRect(), x: p.x, y: p.y, side: 'right' }); } // a click: its settings, beside the frame
    if (mode === 'comment') { openComments(); requestAnimationFrame(() => addRef.current?.focus()); } // the click itself takes focus off the field
  };
  // Esc or a click anywhere but the frame and the comments panel lets go of the marked spot.
  const drafting = !!draft;
  useEffect(() => {
    if (!drafting) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setDraft(null); };
    const onDown = (e) => { if (!stageRef.current?.contains(e.target) && !e.target.closest?.('.ed__panel')) setDraft(null); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [drafting]);

  const commentAction = (body) => api(body).catch((e) => setError(e.message));
  // Comments live in the panel beside the frame (below it for a wide video): picking one there, by its dot on the
  // timeline or its circle on the frame goes to its moment and opens it in the panel, where it is answered.
  const pick = (n) => {
    setFocus(n.id);
    seek(n.t);
    openComments();
  };
  // To commenting, the cursor in the panel's field (for the marked spot, the picked stretch, or the playhead).
  const toComment = () => {
    setMode('comment');
    openComments();
    requestAnimationFrame(() => addRef.current?.focus());
  };
  // Plays what changed for a comment: its changed stretch (or its moment), with a second either side.
  const review = (n) => {
    const [a, b] = n.span || [n.t, n.t + 1];
    setFocus(n.id);
    seek(Math.max(0, a - 1));
    play(b + 1);
  };

  const comments = useMemo(() => edit.comments.filter((n) => (n.plan || 'edit.json') === plan.file), [edit.comments, plan.file]);
  // A comment's head: its number in a circle colored like its dot on the ruler, then its moment and its clips, each by
  // its icon.
  const lead = (n) => (
    <span className="ed-comment__tags">
      <b className="ed-comment__num" data-status={n.status}>{nums.get(n.id)}</b>
      <span className="ed-comment__tag"><IcClock />{clock(n.t, true)}{n.to > n.t && `–${clock(n.to, true)}`}</span>
      {n.clips?.length > 0 && <span className="ed-comment__tag ed-comment__clips" title={n.clips.join(', ')}><IcFilm /><span>{n.clips.join(', ')}</span></span>}
    </span>
  );
  const pending = useMemo(() => comments.filter((n) => n.status !== 'approved'), [comments]);
  const nums = useMemo(() => commentNumbers(comments), [comments]);
  // Only open comments mark the frame: a done one's box would cover the change it asks you to judge.
  // Comments marking a spot that is on screen now: a numbered circle there.
  const marked = pending.filter((n) => n.box && (n.id === focus || n.id === lit || (!playing && Math.abs(n.t - t) < 0.2)));
  const shown = comments.filter((n) => n.box && n.status !== 'done' && n.status !== 'approved' && (n.id === focus || n.id === lit || (!playing && Math.abs(n.t - t) < 0.2)));
  const exp = edit.export?.plan === plan.file ? edit.export : null;
  const W = doc?.W || 1080, H = doc?.H || 1920;
  const [zone, nextZone] = useZones(W / H);
  // The part of its source the picked clip plays (the inspector's strip). A base clip a version shows from its join
  // on is cut on the base's clock.
  const applySource = ({ in: inS, dur }) => {
    const tg = target(picked), raw = cur[tg.key].doc.tracks[tg.ref[0]].clips[tg.ref[1]], skip = r3((raw.in ?? 0) - picked.in); // ≤ 0: what the join hides
    if (inS + skip < 0) return setError(`this clip is shared with ${cur.base.file} and starts before the join there; trim its start in ${cur.base.file}`);
    change(picked, null, (d, ref) => { ops.source(d, ref, inS + skip, dur - skip / picked.rate); });
  };
  // The panel's field writes a comment on the marked spot, else the picked stretch, else the playhead's moment.
  const spot = draft && (draft.box[2] > 0.01 || draft.box[3] > 0.01) ? draft.box : null;
  const aim = draft ? `${clock(draft.t, true)}${spot ? ' · spot' : ''}` : range ? `${clock(range[0], true)}–${clock(range[1], true)}` : null;
  const sendAdd = (text) => {
    const at = draft ? { t: draft.t, box: spot } : range ? { t: range[0], to: range[1], box: null } : { t: live.current.t, box: null };
    api({ comment: { ...at, text, plan: plan.file, ...(picks.length && { clips: picks.map(pillOf) }) } }).catch((er) => setError(er.message));
    setRange(null);
    setDraft(null);
    setSel(null);
  };
  const pickRange = (r, done) => { setRange(r); if (done) toComment(); };
  // Around each picked clip, kept inside the frame, so a clip filling it (or larger) still shows its outline.
  const outlines = mode === 'edit' && !playing ? [...new Set(picks.map((p) => p.c.id))].flatMap((id) => { const q = boxes.findLast(([b]) => b === id)?.[1]; return q ? [q.map((p) => p.map((v) => Math.min(1, Math.max(0, v))).join()).join(' ')] : []; }) : [];
  // Mutes or unmutes a track (or a list of them); a version without that track mutes its base's.
  const muteTrack = (tracks, mute) => {
    const docs = {}, changed = new Set();
    for (const name of [tracks].flat()) for (const key of ['own', 'base']) {
      const d = cur[key] && (docs[key] ||= structuredClone(cur[key].doc));
      if (d && ops.muteTrack(d, name, mute)) { changed.add(key); break; }
    }
    let from = cur;
    for (const key of changed) { const d = docs[key]; commit(key, d, from); from = { ...from, [key]: { ...from[key], text: `${JSON.stringify(d, null, 1)}\n`, doc: d } }; }
  };
  // A change to each document (a version and its base): fn(doc, key) → whether it changed it.
  const changeEach = (fn) => {
    let from = cur;
    for (const key of ['own', 'base']) {
      const d = from[key] && structuredClone(from[key].doc);
      if (d && fn(d, key)) { commit(key, d, from); from = { ...from, [key]: { ...from[key], text: `${JSON.stringify(d, null, 1)}\n`, doc: d } }; }
    }
  };
  // A track dragged above another (null: to the bottom), in each document that has both.
  const orderTrack = (name, before) => {
    changeEach((d) => ops.orderTrack(d, name, before));
    setSel(null); // clips are known by their track's place
  };
  // Groups of tracks (ops.groupTracks): in each document, as a track's order is.
  const regroup = (fn) => { changeEach(fn); setSel(null); };
  // The edit's own settings: a new size reframes every clip; the rest live in the base when there is one (its
  // versions share them).
  const setEdit = ({ size, ...rest }) => changeEach((d, key) => {
    if (size) reframe(d, size);
    const main = key === (cur.base ? 'base' : 'own');
    for (const [k, v] of Object.entries(rest)) { if (main && v != null) d[k] = v; else delete d[k]; }
    return true;
  });
  // The brand's saved text styles (inputs/text-styles.json): the inspector's first templates.
  const [looks, setLooks] = useState({ text: [], clip: [] }); // the brand's saved styles, per kind (lib/server/edit.js saveLooks)
  useEffect(() => {
    for (const kind of ['text', 'clip']) fetch(fileUrl(ws, brand, `inputs/${kind}-styles.json`), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])).then((l) => setLooks((x) => ({ ...x, [kind]: l })), () => {});
  }, [ws, brand]);
  // The brand's font files, as paths from the ad's folder, and what the brand uses each for: the font picker lists them first.
  const [brandFonts, setBrandFonts] = useState({}), [fontRoles, setFontRoles] = useState({});
  useEffect(() => {
    fetch(`${apiBase(ws, brand)}/fonts`).then((r) => (r.ok ? r.json() : {})).then((r) => { setBrandFonts(Object.fromEntries(Object.entries(r.fonts || {}).map(([k, p]) => [k, `../../${p}`]))); setFontRoles(r.roles || {}); }, () => {});
  }, [ws, brand]);
  // The brand's colors (the hex values in its inputs/DESIGN.md, in order): the swatches every color picker in the inspector opens with.
  const [colors, setColors] = useState([]);
  useEffect(() => {
    fetch(fileUrl(ws, brand, 'inputs/DESIGN.md'), { cache: 'no-store' }).then((r) => (r.ok ? r.text() : ''))
      .then((md) => setColors([...new Set((md.match(/#[0-9a-f]{6}\b/gi) || []).map((x) => x.toLowerCase()))].slice(0, 16)), () => {});
  }, [ws, brand]);
  const saveLooks = (kind, next) => { setLooks((x) => ({ ...x, [kind]: next })); editApi(ws, brand)({ looks: next, kind }).catch((er) => setError(er.message)); };
  // A frame tool: a mode (on: whether it is the current one) or an action; n: a count beside its icon.
  const chip = (Icon, label, keys, run, on, n) => <button type="button" className="chip" aria-label={label} title={`${label} (${keys})`} aria-pressed={on} disabled={!cur} onClick={run}><Icon />{n && <span className="ed__count">{n}</span>}</button>;
  // Export (its tab): the version shown as an MP4, its progress while it runs, then the video to open; a failure says why.
  const exporting = exp?.state === 'running';

  return (
    <div className="ed" ref={rootRef} style={{ '--ar': W / H }}>
      <div className="ed__main" data-panel={panel || undefined} data-wide={W > H || undefined} style={panelW ? { '--panel-w': `${panelW}px` } : undefined}>
        <div className="ed__view">
        {error && <button type="button" className="ed__error" title="Dismiss" onClick={() => setError('')}>{error}</button>}
        <div className="ed__stage" ref={stageRef} data-mode={mode} style={{ aspectRatio: `${W} / ${H}` }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} role="img" aria-label="Preview: click or drag to leave a comment">
          <canvas ref={canvasRef} />
          {outlines.length > 0 && <svg className="ed__outline" viewBox="0 0 1 1" preserveAspectRatio="none">{outlines.map((o) => <polygon key={o} points={o} vectorEffect="non-scaling-stroke" />)}</svg>}
          {lasso && <div className="ed__box ed__box--draft" style={boxStyle(lasso.box)} />}
          {guides?.[0] != null && <i className="ed__guide" style={{ left: pct(guides[0] / W), top: 0, bottom: 0 }} />}
          {guides?.[1] != null && <i className="ed__guide" style={{ top: pct(guides[1] / H), left: 0, right: 0 }} />}
          {zone && <div className="ed__zones"><SafeZones mode={zone} ratio={W / H} /></div>}
          {marked.map((n) => (
            <button key={`pin-${n.id}`} type="button" className="ed__pin" data-pop data-status={n.status} style={{ left: pct(n.box[0]), top: pct(n.box[1]) }} title={n.text} aria-label={`Comment ${nums.get(n.id)}: ${n.text}`}
              onPointerDown={(ev) => ev.stopPropagation()} onClick={() => pick(n)}>{nums.get(n.id)}</button>
          ))}
          {mode === 'comment' && shown.map((n) => (
            <div key={n.id} className="ed__box" data-status={n.status} style={boxStyle(n.box)} />
          ))}
          {spot && <div className="ed__box ed__box--draft" style={boxStyle(spot)} />}
          {!doc && !error && <div className="ed__wait">Loading</div>}
          {doc && waiting && <div className="ed__wait">Preparing this clip's preview…</div>}
        </div>
        {edit.plans.length > 1 && (
          <div ref={versionsRef} className="chips ed__corner ed__corner--left ed__versions" data-stack={stack || undefined} role="toolbar" aria-label="Versions">
            {edit.plans.map((p) => (
              <button key={p.file} type="button" className="chip" aria-pressed={p.file === plan.file} onClick={() => { pause(); setPlanFile(p.file); }}>{p.label}</button>
            ))}
          </div>
        )}
        {!panel && (
          <div className="chips ed__corner ed__corner--right">
            <button type="button" className="chip" aria-label="Open the panel" title="Open the panel: comments, media, export, settings" onClick={() => setPanel(true)}><IcPanelOpen /></button>
          </div>
        )}
        <div className="ed__bar">
        <div className="chips ed__tools" role="toolbar" aria-label="Frame tools">
          {chip(IcCursor, 'Select: pick and move clips', 'V', () => setMode('edit'), mode === 'edit')}
          {chip(IcQuote, 'Comment: mark spots to comment on', 'C', () => { setMode('comment'); openComments(); }, mode === 'comment', pending.length || null)}
          {nextZone && <><i /><ZoneButton mode={zone} onClick={nextZone} className="chip" /></>}
        </div>
        </div>
        </div>
        {!panel && <div className="ed__grip ed__grip--side ed__grip--out" role="separator" aria-orientation="vertical" aria-label="Drag to open the panel" title="Drag to open the panel" onPointerDown={resizePanel} />}
        {panel && (
          <aside className="ed__panel" aria-label="Panel">
            <div className="ed__grip ed__grip--side" role="separator" aria-orientation="vertical" aria-label="Drag to resize the panel, all the way right to close it; double-click for the usual width" title="Drag to resize, or right to close · double-click for the usual width" onPointerDown={resizePanel} onDoubleClick={() => setPanelW(null)} />
            <div className="ed__tabs" role="tablist">
              {TABS.map(([k, name, title, Icon]) => (
                <button key={k} type="button" role="tab" className="ed__tab" aria-selected={tab === k} title={title} aria-label={name} onClick={() => setTab(k)}>
                  <Icon />{tab === k && <span className="ed__tab-name">{name}</span>}
                  {k === 'comments' && pending.length > 0 && <span className="ed__count">{pending.length}</span>}
                  {k === 'export' && exporting && <span className="ed__count">{Math.round((exp.progress || 0) * 100)}%</span>}
                </button>
              ))}
              <div className="spacer" />
              <button type="button" className="ed__history" title="Close the panel" aria-label="Close the panel" onClick={() => setPanel(false)}><IcPanelClose /></button>
            </div>
            {tab === 'comments' && (
              <>
                <Comments byTime comments={comments} focus={focus} lit={lit} onLit={setLit} onPick={pick} onReview={review} onAction={commentAction} lead={lead}
                  hint="Write below for the playhead's moment, click or drag on the frame to mark a spot, or drag along the ruler in Comment mode for a stretch." />
                {/* on the playhead's moment (following it), or the stretch or spot marked */}
                <Composer inputRef={addRef} pill={aim || clock(t, true)} set={!!aim} onClear={() => { setDraft(null); setRange(null); }} onSend={sendAdd}
                  pills={picks.map((p) => ({ key: `${p.c.id}:${p.li}`, label: pillOf(p), onRemove: () => drop({ id: p.c.id, li: p.li == null ? null : target(p.c, p.li).ref[2] }) }))}
                  pillTitle={aim ? 'What the comment is on' : 'The playhead\'s moment: drag along the ruler in Comment mode for a stretch, or on the frame for a spot'} />
              </>
            )}
            {tab === 'use' && <div className="lib"><div className="lib__list"><InUse clips={clips} thumb={thumbOf} onPick={useClip} /></div></div>}
            {(tab === 'library' || tab === 'shared') && doc && (
              <Library key={tab} from={sources[tab]} label={tab === 'shared' ? 'shared library' : 'library'} swaps={swaps || null}
                onAdd={(r) => addMedia(r, sources[tab])} onReplace={(r) => swapMedia(r, sources[tab])} />
            )}
            {tab === 'export' && (
              <div className="ed__export">
                <button type="button" className="btn" disabled={!cur || exporting} onClick={() => api({ export: plan.file }).catch((er) => setError(er.message))}>
                  <IcDl />{exporting ? `Exporting ${Math.round((exp.progress || 0) * 100)}%` : `Export ${edit.plans.length > 1 ? plan.label : 'the video'}`}
                </button>
                {exporting && <progress max={1} value={exp.progress || 0} />}
                {exp?.state === 'failed' && <p className="ed__export-error">The export failed: {exp.error}</p>}
                {exp?.state === 'done' && exp.out && <button type="button" className="btn btn--ghost" onClick={() => openFile(ws, brand, brandPath(ad, exp.out)).catch((er) => setError(er.message))}>Open {exp.out.split('/').pop()}</button>}
                <p className="lib__note">An MP4 of {edit.plans.length > 1 ? 'the version shown' : 'the edit'} at full quality.</p>
              </div>
            )}
            {tab === 'settings' && doc && <div className="ed__settings"><Settings doc={doc} set={setEdit} /></div>}
          </aside>
        )}
      </div>
      {doc && (
        <div className="ed__tl" ref={tlMount} style={tlH ? { maxHeight: tlH } : undefined}>
        <div className="ed__grip" role="separator" aria-orientation="horizontal" aria-label="Drag to resize the timeline; double-click to collapse or open it" title="Drag to resize · double-click to collapse or open" onPointerDown={resizeTl} onDoubleClick={toggleTl} />
        <div className="ed__tl-in">
        <Timeline viewKey={editKey} doc={doc} t={t} comments={pending} nums={nums} url={url} lib={lib} lit={lit} range={range} picking={mode === 'comment'} onRange={pickRange} onHover={setLit} onSeek={seek} onPick={pick} off={off} onToggle={toggleTrack} onMute={muteTrack} playing={playing} sel={tlSel} onSelect={(...a) => { frameKeys.current = false; select(...a); }} onSelectMany={(l) => { frameKeys.current = false; selectMany(l); }} onInspect={(at) => setPop({ kind: 'clip', ...at })}
          onDrag={(c, li) => { const tg = target(c, li), d = copyOf(tg.key), len = lenOf(c); return Object.assign((mode, by, loose, stretch) => ops.limit(d, tg.ref, mode, by, len, loose, stretch), { rate: (mode, by) => ops.stretchRate(d, tg.ref, mode, by) }); }}
          onRetime={(c, li, mode, by, to, stretch) => {
            change(c, li, (d, ref) => { ops.retime(d, ref, mode, by, lenOf(c), to != null, stretch); return to == null ? undefined : ops.toTrack(d, ref, to); });
            // made shorter: the gap it leaves is picked, so Delete (or its button) closes it
            if (to == null && li == null && ((mode === 'end' && by < 0) || (mode === 'start' && by > 0))) setGap({ track: doc.tracks.find((tr) => tr.clips.some((x) => x.id === c.id))?.name, t: mode === 'end' ? c.end - 1e-3 : c.at + 1e-3 });
          }}
          gap={(gapRange || gapOwn) && { ...gap, range: gapRange || gapOwn, all: !!gapRange, own: !!gapOwn }} onGap={(row, t) => setGap(row && { ...row, t })} onCloseGap={closeGap}
          onSkim={(x) => draw(x ?? live.current.t)} onOrder={orderTrack} onMoveStretch={moveClipStretch} onDragMany={dragMany} onMoveMany={moveMany} onCopy={(c, by, to) => change(c, null, (d, ref) => ops.copyTo(d, ref, by, to))} onGroup={(names) => regroup((d) => ops.groupTracks(d, names))} onUngroup={(names) => regroup((d) => ops.ungroupTracks(d, names))}
          onOrderGroup={(g, before) => regroup((d) => ops.orderGroup(d, g, before))} onJoin={(name, g) => regroup((d) => ops.joinGroup(d, name, g))} onRenameGroup={(g, to) => changeEach((d) => ops.renameGroup(d, g, to))} onRename={(name, to) => changeEach((d) => ops.renameTrack(d, name, to))} onRemove={(name) => { changeEach((d) => ops.removeTrack(d, name)); setSel(null); }}>
          <button type="button" className="ed__play" onClick={() => (playing ? pause() : play())} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? <IcPause /> : <IcPlay />}
          </button>
          <span className="ed__clock">{clock(t, true)}<span> / {clock(doc.duration, true)}</span></span>
        </Timeline>
        </div>
        </div>
      )}
      <BrandColors.Provider value={colors}>
        {pop?.kind === 'clip' && picked && <Pop at={pop} onClose={closePop}><Inspector key={`${sel.id}.${sel.li}`} clip={picked} line={line} W={W} H={H} len={lenOf(picked)} fonts={{ ...brandFonts, ...doc.fonts }} fontUrl={url} fontRoles={fontRoles} all={picks.map((p) => ({ c: p.c, b: p.li != null ? p.c.lines[p.li] : p.c }))} looks={looks} onLooks={saveLooks} edit={changePicked} name={line ? line.text : labelOf(picked)}
            src={picked.src && url(picked.src)} saved={lib[picked.src]} onSource={applySource} swap={picks.length > 1 ? null : { ...sources.library, pick: swapMedia }} onDuplicate={line ? null : tools.duplicate} onSplit={line || picks.length > 1 ? null : t > picked.at + ops.MIN / 2 && t < picked.end - ops.MIN / 2 ? tools.split : false} onDelete={tools.remove} onClose={closePop} /></Pop>}
      </BrandColors.Provider>
    </div>
  );
}

const pct = (x) => `${x * 100}%`;
const boxStyle = ([x, y, w, h]) => ({ left: pct(x), top: pct(y), width: pct(w), height: pct(h) });
