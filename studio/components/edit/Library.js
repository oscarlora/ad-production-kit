'use client';
// The editor's media, in its side panel: what the edit uses (InUse), and a library to search (the brand's, or the
// shared one of music and sound effects) and add from at the playhead or put in the picked clip's place (Library).
// The inspector's Replace lists the same tiles.
import { useEffect, useRef, useState } from 'react';
import { apiBase, fileUrl } from '../../lib/client/api.js';
import { clock } from '../../lib/client/format.js';
import { IcPause, IcPlay, IcSound } from '../icons.js';
import { sheetsOf } from '../Player.js';
import Thumb from '../Thumb.js';

// A media library seen from an ad: the brand's (inputs/media) or the shared one. Its records are read once.
// thumb/play: URLs; sprites: a video's sprite sheet (to scrub); src: the path an edit in the ad's folder uses.
export function mediaSource(ws, brand, shared) {
  const base = shared ? '../../Shared/Library/inputs/media/' : 'inputs/media/';
  let recs;
  return {
    list: () => (recs ||= fetch(`${apiBase(ws, brand)}/media${shared ? '?shared' : ''}`).then((r) => r.json()).then((j) => j.records || [])),
    thumb: (rec) => fileUrl(ws, brand, `${base}_catalog/thumbs/${rec.id}.jpg`),
    sprites: (rec) => rec.file.type === 'video' && rec.sprites && { ...rec.sprites, urls: sheetsOf(rec.sprites).map((s) => fileUrl(ws, brand, base + s)) },
    play: (rec) => fileUrl(ws, brand, base + rec.file.name),
    src: (rec) => `../../${base}${rec.file.name}`,
  };
}

const nameOf = (r) => r.file.name.replace(/^\d+_/, '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
const textOf = (r) => [r.file.original, r.file.name, r.text_in_media, r.analysis, ...(r.products || [])].join(' ').toLowerCase();
const LIMIT = 60;

// The records of those kinds matching every word searched, the first LIMIT, and how many matched.
export function findMedia(recs, q, kinds) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = (recs || []).filter((r) => kinds.includes(r.file?.type) && words.every((w) => textOf(r).includes(w)));
  return [all.slice(0, LIMIT), all.length];
}

// One sound heard at a time, from any list.
let heard = null;
function useHear() {
  const [on, setOn] = useState(null);
  const el = useRef(null);
  useEffect(() => () => { if (heard === el.current) heard?.pause(); }, []);
  const hear = (id, url) => (ev) => {
    ev.stopPropagation();
    if (on === id) { el.current.pause(); return; }
    heard?.pause();
    el.current ||= Object.assign(new Audio(), { onpause: () => setOn(null), onended: () => setOn(null) });
    el.current.src = url;
    heard = el.current;
    el.current.play().then(() => setOn(id), () => {});
  };
  return [on, hear];
}

// Pictures as a grid of tiles, sounds as rows to hear; a click picks one (onPick), and act(record) adds a button.
export function Tiles({ hits, total, from, onPick, act }) {
  const [on, hear] = useHear();
  const pics = hits.filter((r) => r.file.type !== 'audio'), sounds = hits.filter((r) => r.file.type === 'audio');
  const extra = (r) => { const a = act?.(r); return a && <button type="button" className="lib__act" onClick={(ev) => { ev.stopPropagation(); a.run(); }}>{a.label}</button>; };
  return (
    <>
      {pics.length > 0 && (
        <div className="lib__grid">
          {pics.map((r) => (
            <div key={r.id} className="lib__tile" role="button" tabIndex={0} title={nameOf(r)} onClick={() => onPick(r)} onKeyDown={(ev) => { if (ev.key === 'Enter') onPick(r); }}>
              <Thumb src={from.thumb(r)} sprites={from.sprites?.(r)} dur={r.file.duration || 0} ratio={3 / 4} />
              {r.file.duration > 0 && <span className="lib__dur">{clock(r.file.duration)}</span>}
              {extra(r)}
            </div>
          ))}
        </div>
      )}
      {sounds.length > 0 && (
        <ul className="lib__sounds">
          {sounds.map((r) => (
            <li key={r.id} className="lib__sound" role="button" tabIndex={0} title={r.file.original || nameOf(r)} onClick={() => onPick(r)} onKeyDown={(ev) => { if (ev.key === 'Enter') onPick(r); }}>
              <button type="button" className="lib__hear" aria-label={on === r.id ? 'Stop' : 'Listen'} onClick={hear(r.id, from.play(r))}>{on === r.id ? <IcPause /> : <IcPlay />}</button>
              <span className="lib__name">{nameOf(r)}</span>
              {extra(r)}
              {r.file.duration > 0 && <span className="lib__len">{clock(r.file.duration)}</span>}
            </li>
          ))}
        </ul>
      )}
      {total > hits.length && <p className="lib__note">{hits.length} of {total}: search to find the rest</p>}
    </>
  );
}

const KINDS = [['video', 'Videos'], ['image', 'Images'], ['audio', 'Sounds']];

// A library to search: a click adds a file at the playhead (onAdd); with a clip picked that it can stand in for
// (`swaps`: the kinds it takes), Replace puts it there instead (onReplace).
export function Library({ from, swaps, onAdd, onReplace, label }) {
  const [recs, setRecs] = useState(null), [q, setQ] = useState(''), [kind, setKind] = useState(null);
  useEffect(() => { from.list().then(setRecs, () => setRecs([])); }, [from]);
  const has = KINDS.filter(([k]) => recs?.some((r) => r.file?.type === k));
  const [hits, total] = findMedia(recs, q, kind ? [kind] : KINDS.map(([k]) => k));
  return (
    <div className="lib">
      <input className="field" type="search" placeholder={`Search ${label}`} value={q} onChange={(e) => setQ(e.target.value)} />
      {has.length > 1 && (
        <div className="chips">
          <button type="button" className="chip" aria-pressed={!kind} onClick={() => setKind(null)}>All</button>
          {has.map(([k, name]) => <button key={k} type="button" className="chip" aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>{name}</button>)}
        </div>
      )}
      <div className="lib__list">
        {recs == null ? <p className="lib__note">Loading</p> : !hits.length ? <p className="lib__note">{recs.length ? 'Nothing found' : `Nothing in the ${label} yet`}</p>
          : <Tiles hits={hits} total={total} from={from} onPick={onAdd} act={(r) => swaps?.includes(r.file.type) && { label: 'Replace', run: () => onReplace(r) }} />}
      </div>
      {recs?.length > 0 && <p className="lib__note">Click one to add it at the playhead{swaps ? ', or Replace to put it in the picked clip' : ''}.</p>}
    </div>
  );
}

// The media the edit uses, one row per file with the moments it plays: a click goes there and picks that clip.
export function InUse({ clips, thumb, onPick }) {
  const files = new Map();
  for (const c of clips) if (c.src && ['video', 'image', 'audio'].includes(c.type)) (files.get(c.src) || files.set(c.src, []).get(c.src)).push(c);
  if (!files.size) return <p className="lib__note">No media on the timeline yet.</p>;
  return (
    <ul className="lib__use">
      {[...files].map(([src, uses]) => {
        const pic = thumb(src, uses[0].type), name = src.split('/').pop().replace(/^\d+_/, '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
        return (
          <li key={src} className="lib__used">
            <button type="button" className="lib__used-pic" onClick={() => onPick(uses[0])} title={src.split('/').pop()}>
              {pic?.img ? <img loading="lazy" src={pic.img} alt="" /> : pic?.video ? <video src={`${pic.video}#t=0.5`} preload="metadata" muted playsInline /> : <IcSound />}
            </button>
            <span className="lib__used-text">
              <span className="lib__name">{name}</span>
              <span className="lib__times">{uses.map((c) => <button key={c.id} type="button" className="lib__time" onClick={() => onPick(c)}>{clock(c.at, true)}</button>)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
