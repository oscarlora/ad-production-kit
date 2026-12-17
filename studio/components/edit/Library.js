'use client';
// The editor's media, in its side panel: what the edit uses (InUse), and a library to search (the brand's, or the
// shared one of music and sound effects) and add from at the playhead or put in the picked clip's place (Library).
// The inspector's Replace lists the same tiles.
import { Fragment, useEffect, useRef, useState } from 'react';
import { apiBase, fileUrl } from '../../lib/client/api.js';
import { clock } from '../../lib/client/format.js';
import { IcPause, IcPlay, IcSound } from '../icons.js';
import { sheetsOf } from '../Player.js';
import Thumb from '../Thumb.js';
import Wave from '../Wave.js';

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
    peaks: (rec) => fileUrl(ws, brand, `${base}_catalog/peaks/${rec.id}.json`),
    src: (rec) => `../../${base}${rec.file.name}`,
  };
}

const nameOf = (r) => r.file.name.replace(/^\d+_/, '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
// A sound's analysis as its fields ("Genre: …" paragraphs), and whether it is music (it names a genre) or an effect.
const fieldsOf = (r) => (r.analysis || '').split(/\n\s*\n/).map((p) => /^([A-Z][\w &]{1,24}):\s*([\s\S]*)$/.exec(p.trim())).filter(Boolean).map((m) => [m[1], m[2]]);
const kindOf = (r) => (r.file?.type !== 'audio' ? r.file?.type : /^Genre:/m.test(r.analysis || '') ? 'music' : 'sfx');
const BEATS = new Set(['Structure', 'Timeline', 'Shape']); // moment by moment: the waveform shows it
const clause = (v) => v.split(/[.;]/)[0].trim();
// A sound's line under its name: a song's genre and mood, an effect's sound.
const gist = (r) => { const f = Object.fromEntries(fieldsOf(r)); return [f.Genre, f.Mood].filter(Boolean).map(clause).join(' · ') || clause(f.Sound || f.Content || ''); };
const textOf = (r) => [r.file.original, r.file.name, r.text_in_media, r.analysis, ...(r.products || [])].join(' ').toLowerCase();
const LIMIT = 60;

// The records of those kinds matching every word searched, the first LIMIT, and how many matched.
export function findMedia(recs, q, kinds) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = (recs || []).filter((r) => (kinds.includes(r.file?.type) || kinds.includes(kindOf(r))) && words.every((w) => textOf(r).includes(w)));
  return [all.slice(0, LIMIT), all.length];
}

// One sound heard at a time, from any list: hear(id, url, at) plays it (from `at`, 0–1 of it), or stops it if it is
// playing and no `at` is given. → [the id playing, hear, how far it is (0–1)].
let heard = null;
function useHear() {
  const [on, setOn] = useState(null), [at, setAt] = useState(0);
  const el = useRef(null);
  useEffect(() => () => { if (heard === el.current) heard?.pause(); }, []);
  const hear = (id, url, to) => {
    const a = (el.current ||= Object.assign(new Audio(), { onpause: () => setOn(null), onended: () => setOn(null), ontimeupdate: () => setAt(a.duration ? a.currentTime / a.duration : 0) }));
    if (on === id && to == null) return a.pause();
    if (heard !== a) heard?.pause();
    heard = a;
    if (!a.src.endsWith(url)) { a.src = url; setAt(0); }
    const go = () => { if (to != null && a.duration) a.currentTime = to * a.duration; a.play().then(() => setOn(id), () => {}); };
    if (to != null && !a.duration) a.addEventListener('loadedmetadata', go, { once: true }); else go();
  };
  return [on, hear, at];
}

// Pictures as a grid of tiles (a click picks one: onPick), sounds as rows, each a small player: one pill of play, its length and
// its waveform (the played part lit, a playhead running through it; a click there plays from that point), under them
// its name and description. A click on those opens it and plays it: what it is, with the pick button (pickLabel) and
// act(record)'s.
export function Tiles({ hits, total, from, onPick, pickLabel, act }) {
  const [on, hear, at] = useHear(), [open, setOpen] = useState(null);
  const pics = hits.filter((r) => r.file.type !== 'audio'), sounds = hits.filter((r) => r.file.type === 'audio');
  const extra = (r) => { const a = act?.(r); return a && <button type="button" className="lib__act" onClick={(ev) => { ev.stopPropagation(); a.run(); }}>{a.label}</button>; };
  const toggle = (r) => { setOpen(open === r.id ? null : r.id); if (open !== r.id && on !== r.id) hear(r.id, from.play(r)); };
  return (
    <>
      {pics.length > 0 && (
        <div className="lib__grid">
          {pics.map((r) => (
            <div key={r.id} className="lib__tile" role="button" tabIndex={0} title={`${nameOf(r)}: ${pickLabel || 'click'} to use it`} onClick={() => onPick(r)} onKeyDown={(ev) => { if (ev.key === 'Enter') onPick(r); }}>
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
            <li key={r.id} className="lib__sound" data-open={open === r.id || undefined}>
              <div className="lib__player">
                <button type="button" className="lib__hear" aria-label={on === r.id ? 'Stop' : 'Listen'} onClick={() => hear(r.id, from.play(r))}>
                  <span className="lib__dot">{on === r.id ? <IcPause /> : <IcPlay />}</span>
                  {r.file.duration > 0 && <span className="lib__len">{r.file.duration < 10 ? `${r.file.duration.toFixed(1)} s` : clock(r.file.duration)}</span>}
                </button>
                <div className="lib__track" title="Play from here" onClick={(ev) => { const b = ev.currentTarget.getBoundingClientRect(); hear(r.id, from.play(r), (ev.clientX - b.left) / b.width); }}>
                  {/* decoded from the file only once opened: stored peaks draw the rest */}
                  <Wave className="lib__wave" src={open === r.id ? from.play(r) : null} peaks={from.peaks?.(r)} progress={on === r.id ? at : -1} />
                  {on === r.id && <i className="lib__head" style={{ left: `${at * 100}%` }} />}
                </div>
              </div>
              <div className="lib__sound-row" role="button" tabIndex={0} aria-expanded={open === r.id} onClick={() => toggle(r)} onKeyDown={(ev) => { if (ev.key === 'Enter') toggle(r); }}>
                <span className="lib__text">
                  <span className="lib__name">{nameOf(r)}</span>
                  {gist(r) && <span className="lib__gist">{gist(r)}</span>}
                </span>
              </div>
              {open === r.id && (
                <div className="lib__more">
                  <dl className="lib__fields">
                    {r.file.original && <><dt>File</dt><dd>{r.file.original}</dd></>}
                    {fieldsOf(r).filter(([k]) => !BEATS.has(k)).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}
                  </dl>
                  <div className="lib__acts">
                    {[{ label: pickLabel || 'Use', run: () => onPick(r) }, act?.(r)].filter(Boolean).map((a) => <button key={a.label} type="button" className="btn btn--mini" onClick={a.run}>{a.label}</button>)}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {total > hits.length && <p className="lib__note">{hits.length} of {total}: search to find the rest</p>}
    </>
  );
}

const KINDS = [['video', 'Videos'], ['image', 'Images'], ['music', 'Music'], ['sfx', 'Sound effects']];

// A library to search: a picture's click, or a sound's Add, puts the file at the playhead (onAdd); with a clip picked
// that it can stand in for (`swaps`: the kinds it takes), Replace puts it there instead (onReplace).
export function Library({ from, swaps, onAdd, onReplace, label }) {
  const [recs, setRecs] = useState(null), [q, setQ] = useState(''), [kind, setKind] = useState(null);
  useEffect(() => { from.list().then(setRecs, () => setRecs([])); }, [from]);
  const has = KINDS.filter(([k]) => recs?.some((r) => kindOf(r) === k));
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
          : <Tiles hits={hits} total={total} from={from} onPick={onAdd} pickLabel="Add at playhead" act={(r) => swaps?.includes(r.file.type) && { label: 'Replace', run: () => onReplace(r) }} />}
      </div>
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
