'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiBase, getJson } from './api.js';
import { columnsFor } from './masonry.js';

export { masonry } from './masonry.js';

// One watch stream per brand for the whole browser: an open stream holds one of the browser's 6 connections to
// Studio, shared by every tab and pane. The tab holding the brand's lock streams and relays each event to the
// others; when it closes, the next takes over. fn('change') on each change, fn('missed') when changes may have
// been missed (the stream reconnected after a Studio restart, or a tab took over).
const watches = new Map();
function watchBrand(ws, brand, fn) {
  const key = `studio-watch:${ws}/${brand}`;
  let w = watches.get(key);
  if (!w) {
    const fns = new Set(), emit = (type) => fns.forEach((f) => f(type));
    const bc = new BroadcastChannel(key), quit = new AbortController();
    bc.onmessage = (e) => emit(e.data);
    navigator.locks.request(key, { signal: quit.signal }, () => !quit.signal.aborted && new Promise((done) => {
      const send = (type) => { emit(type); bc.postMessage(type); };
      let es = null, timer = 0, dropped = false;
      // The browser retries a dropped stream itself, but gives up for good on an error reply
      // (Studio still starting); then reconnect by hand.
      const connect = () => {
        es = new EventSource(`${apiBase(ws, brand)}/watch`);
        es.addEventListener('change', () => send('change'));
        es.addEventListener('open', () => { if (dropped) { dropped = false; send('missed'); } });
        es.addEventListener('error', () => {
          dropped = true;
          if (es.readyState === EventSource.CLOSED && !quit.signal.aborted) timer = setTimeout(connect, 2000);
        });
      };
      connect();
      send('missed');
      quit.signal.addEventListener('abort', () => { clearTimeout(timer); es.close(); done(); });
    })).catch(() => {}); // quit while waiting for the lock
    w = { fns, stop: () => { quit.abort(); bc.close(); watches.delete(key); } };
    watches.set(key, w);
  }
  w.fns.add(fn);
  return () => { w.fns.delete(fn); if (!w.fns.size) w.stop(); };
}

// Load /api/[ws]/[brand]/<kind>; reload on each change in the brand (updatedAt bumps then), and once when
// changes may have been missed.
export function useBrandData(ws, brand, kind) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(0);

  const load = useCallback(
    () => getJson(`${apiBase(ws, brand)}/${kind}`).then((d) => { setData(d); setError(null); }).catch((e) => setError(String(e.message || e))),
    [ws, brand, kind],
  );
  useEffect(() => { load(); }, [load]);

  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => watchBrand(ws, brand, (type) => {
    if (type === 'change') loadRef.current().then(() => setUpdatedAt(Date.now()));
    else loadRef.current();
  }), [ws, brand]);

  return { data, setData, error, load, updatedAt };
}

// A key pressed in a text field or select, which keeps it.
// Zoom on a strip of time: scroller's content is (its width - lead()) × zoom wide, lead() a fixed column at its left.
// Pinch or ⌘-scroll zooms on the pointer, zoomBy(k, time, x) on time at x (px into the view); either keeps that time
// under x. Zoom 1 fits dur in the view, max() is the closest. → [zoom, zoomBy].
export function useZoom(scroller, { dur, max, lead = () => 0, initial = 1 }) {
  const [zoom, setZoom] = useState(initial);
  const keep = useRef(null), now = useRef({});
  now.current = { zoom, dur, max, lead };
  const width = () => scroller.current.clientWidth - now.current.lead();
  const zoomBy = (k, time, x) => { keep.current = { time, x }; setZoom(Math.min(Math.max(1, now.current.max()), Math.max(1, now.current.zoom * k))); };
  useLayoutEffect(() => {
    const k = keep.current;
    keep.current = null;
    if (k && scroller.current) scroller.current.scrollLeft = (k.time / now.current.dur) * width() * zoom - k.x;
  }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps -- runs once per zoom step
  useEffect(() => {
    const el = scroller.current;
    const onWheel = (e) => { // a pinch arrives as a ctrl-wheel
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const x = e.clientX - el.getBoundingClientRect().left - now.current.lead(), { zoom: z, dur: d } = now.current;
      zoomBy(Math.exp(-e.deltaY * 0.01), ((el.scrollLeft + x) / (width() * z)) * d, x);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- reads the current values through refs
  return [zoom, zoomBy];
}

export const isTyping = (e) => !!e.target?.closest?.('input, textarea, select, [contenteditable]');

// Undo / redo (⌘Z / ⌘⇧Z; Ctrl+Z / Ctrl+Shift+Z or Ctrl+Y) of the changes made in the last place the user changed
// something; a field being typed in keeps its own. record(entry) after each change; apply(entry, redo) reverts it
// (redo false) or makes it again.
let undoActive = null;
export function useUndo(apply) {
  const stacks = useRef({ past: [], future: [] });
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const record = useCallback((entry) => {
    const s = stacks.current;
    s.past = [...s.past.slice(-99), entry];
    s.future = [];
    undoActive = stacks;
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (undoActive !== stacks || !(e.metaKey || e.ctrlKey) || e.altKey || isTyping(e)) return;
      const k = e.key.toLowerCase(), redo = (k === 'z' && e.shiftKey) || (k === 'y' && e.ctrlKey);
      if (k !== 'z' && !redo) return;
      const s = stacks.current, from = redo ? s.future : s.past, to = redo ? s.past : s.future;
      if (!from.length) return;
      e.preventDefault();
      const entry = from.pop();
      to.push(entry);
      applyRef.current(entry, redo);
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); if (undoActive === stacks) undoActive = null; };
  }, []);
  return record;
}

// useState remembered in this browser (localStorage, as JSON); read after mount, so the server render matches.
export function useStored(key, initial) {
  const [value, setValue] = useState(initial);
  useEffect(() => { try { const s = localStorage.getItem(key); if (s != null) setValue(JSON.parse(s)); } catch {} }, [key]);
  const set = useCallback((x) => setValue((cur) => {
    const next = typeof x === 'function' ? x(cur) : x;
    try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
    return next;
  }), [key]);
  return [value, set];
}

// A map remembered in this browser (localStorage, as JSON, under `name`), its `max` latest keys, shared by every tab:
// changes are merged into what is stored when they're written, at a quiet moment (or the page closing), so a scroll
// doesn't write every frame. Empty on the server: read it after mount.
export function storedMap(name, max = 200) {
  const dirty = new Map();
  let timer = 0, hooked = false;
  const read = () => { try { return new Map(JSON.parse(localStorage.getItem(name)) || []); } catch { return new Map(); } };
  const save = () => {
    clearTimeout(timer);
    if (!dirty.size) return;
    const m = read();
    for (const [k, v] of dirty) { m.delete(k); m.set(k, v); }
    dirty.clear();
    while (m.size > max) m.delete(m.keys().next().value);
    try { localStorage.setItem(name, JSON.stringify([...m])); } catch {}
  };
  return {
    get: (k) => (typeof window === 'undefined' ? undefined : dirty.has(k) ? dirty.get(k) : read().get(k)),
    set: (k, v) => {
      dirty.set(k, v);
      if (!hooked) { hooked = true; addEventListener('pagehide', save); }
      clearTimeout(timer); timer = setTimeout(save, 500);
    },
  };
}

// A width dragged on a separator and remembered: [width, dragging, the separator's props]. measure(pointer event) →
// the new width, clamped by the caller; a double click goes back to initial.
export function useDragWidth(key, initial, measure) {
  const [width, setWidth] = useStored(key, initial);
  const [live, setLive] = useState(null);
  const props = {
    role: 'separator', 'aria-orientation': 'vertical',
    onPointerDown: (e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setLive(width); }, // no text selection
    onPointerMove: (e) => { if (live != null) setLive(Math.round(measure(e))); },
    onPointerUp: () => { if (live != null) setWidth(live); setLive(null); },
    onDoubleClick: () => setWidth(initial),
  };
  return [live ?? width, live != null, props];
}

// const [copied, copy] = useCopied()
export function useCopied() {
  const [copied, setCopied] = useState(false);
  const copy = (text) => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400); }).catch(() => {});
  return [copied, copy];
}

// The masonry's column count for the window's width.
export function useColumns() {
  const [n, setN] = useState(4);
  useEffect(() => {
    const on = () => setN(columnsFor(window.innerWidth));
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return n;
}
