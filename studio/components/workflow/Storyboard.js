'use client';
// The storyboard as a swipeable scroll-snap strip: one card per shot (row, frame, clip takes, generation details);
// the sheets as a stack of cards.
// Media loads lazily: a frame as it nears view, a clip only once played.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { editApi, fileUrl } from '../../lib/client/api.js';
import { when } from '../../lib/client/format.js';
import { isTyping } from '../../lib/client/hooks.js';
import { IcCal, IcCamera, IcCheck, IcChip, IcClock, IcCost, IcCut, IcEye, IcFile, IcFilm, IcFrame, IcGrid, IcImage, IcMotion, IcPlay, IcQuote, IcServer, IcSound, IcSpark, IcText, IcX } from '../icons.js';
import Markdown, { Inline } from './Markdown.js';
import Player from '../Player.js';
import Toc from '../Toc.js';
import ViewerShell from '../ViewerShell.js';

// Approve, at a card's foot: picks a take, a sheet for its subject (kind sheet: pickSheet), a clip take for its clip (kind
// clip: pickClip); the pressed one, Approved, is the pick.
export function PickButton({ ws, brand, ad, file, picked, kind = 'sheet' }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [picked]);
  const go = () => { setBusy(true); editApi(ws, brand, ad)({ [kind]: file }).catch(() => setBusy(false)); };
  return (
    <div className="sb-card__go">
      <button type="button" className="btn btn--mini" aria-pressed={picked} disabled={busy || picked} onClick={go} title={picked ? 'The one to use' : 'Use this one'}>
        <IcCheck />{picked ? 'Approved' : 'Approve'}
      </button>
    </div>
  );
}

// A take's chip: its letter suffix (clip-01-b → Take B; none → Take A), else its model.
const takeLabel = (c) => (c.model === 'orig' ? 'Take A' : /^[a-z]$/i.test(c.model) ? `Take ${c.model.toUpperCase()}` : c.model === 'preview' ? 'Preview' : c.gen?.model || c.model);

// The newest take leads; a preview (clip + voice + music mix) is never the default.
const defaultTake = (clips) => clips.find((c) => c.model !== 'preview') || clips[0];

const PROVIDER = { kie: 'kie.ai', sunra: 'sunra.ai', gateway: 'AI Gateway' };
const span = (ns) => (ns.length > 1 ? `${Math.min(...ns)}–${Math.max(...ns)}` : '');

// [icon, name, value] per non-empty parameter.
// size: the file's [width, height] in pixels, shown beside its resolution.
// Dollars: cents, or a tenth of a cent under 10 cents.
export const usd = (n) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const genRows = (g, shots, size) => [
  [IcChip, 'Model', g.model],
  [IcServer, 'Provider', PROVIDER[g.provider] || g.provider],
  [IcCost, 'Cost', g.cost != null && usd(g.cost)],
  [IcFrame, 'Aspect', g.params.aspect],
  [IcGrid, 'Resolution', [g.params.resolution, size && `${size[0]}×${size[1]}`].filter(Boolean).join(' · ')],
  [IcClock, 'Duration', g.params.duration && `${g.params.duration} s`],
  [IcSpark, 'Quality', g.params.quality],
  [IcSound, 'Audio', g.params.audio != null && (g.params.audio ? 'On' : 'Off')],
  [IcFile, 'Format', g.params.format],
  [IcX, 'Negative', g.params.negative],
  [IcFilm, 'Shots', span(shots || [])],
].filter(([, , v]) => v);
// An <img>'s ref and onLoad that report its pixel size to set([w, h]), also when it loaded from cache before the page
// was ready (no load event then).
const sizeOf = (set) => {
  const read = (el) => el?.complete && el.naturalWidth && set((s) => (s?.[0] === el.naturalWidth && s?.[1] === el.naturalHeight ? s : [el.naturalWidth, el.naturalHeight]));
  return { ref: read, onLoad: (e) => read(e.target) };
};
const rows = (list) => list.length > 0 && (
  <table className="gen__table"><tbody>{list.map(([Icon, k, v]) => <tr key={k}><th scope="row"><Icon />{k}</th><td>{v}</td></tr>)}</tbody></table>
);

// Hover preview is fixed to the viewport so card overflow can't clip it; flips side near the right edge.
function Peek({ peek }) {
  if (!peek) return null;
  const w = Math.min(360, window.innerWidth * 0.4), gap = 16;
  const left = peek.x + gap + w > window.innerWidth ? peek.x - gap - w : peek.x + gap;
  const top = Math.max(gap, Math.min(peek.y - w / 2, window.innerHeight - gap - w * 1.8));
  return <img className="gen__peek" src={peek.src} alt="" style={{ left, top, width: w }} />;
}

// Media opened over the page in the viewer (images, and videos playing), ← / → stepping through items; Esc closes.
const NOOP = () => {};
export function Lightbox({ ws, brand, items, index, onStep = NOOP, onClose }) {
  const f = items[index];
  const src = fileUrl(ws, brand, f.p, f.v);
  const [loaded, setLoaded] = useState({ src: '', ratio: 0 }); // the shown image's width / height, for the guides
  return (
    <ViewerShell onStep={onStep} onClose={onClose} nav={items.length > 1} title={f.name.split('/').pop()} ratio={loaded.src === src ? loaded.ratio : 0}>
      {f.type === 'video' ? <Player key={src} src={src} autoPlay keys label={f.name} />
        : <img src={src} alt={f.name} onLoad={(e) => setLoaded({ src, ratio: e.target.naturalWidth / e.target.naturalHeight })} />}
    </ViewerShell>
  );
}

// Lightbox state for a list of items: [open(i), the viewer or null].
function useLightbox(ws, brand, items) {
  const [at, setAt] = useState(-1);
  const step = (d) => setAt((i) => (i + d + items.length) % items.length);
  return [setAt, at >= 0 && items[at] ? <Lightbox ws={ws} brand={brand} items={items} index={at} onStep={step} onClose={() => setAt(-1)} /> : null];
}

// A storyboard row's sheets as pills: hovering a picked one previews it, a click opens it in the viewer; one not picked
// yet is muted. Clicks stay off the table cell under them.
export function SheetPills({ ws, brand, pills }) {
  const [peek, setPeek] = useState(null), shown = pills.filter((x) => x.p);
  const [view, viewer] = useLightbox(ws, brand, shown);
  const stop = (e) => e.stopPropagation();
  return (
    <span className="sheet-pills" onClick={stop} onMouseDown={stop}>
      {viewer}
      {pills.map((x) => (x.p ? (
        <button key={x.stem} type="button" className="pill-mark" onClick={() => { setPeek(null); view(shown.indexOf(x)); }}
          onMouseMove={(e) => setPeek({ src: fileUrl(ws, brand, x.p, x.v), x: e.clientX, y: e.clientY })} onMouseLeave={() => setPeek(null)}>{x.stem}</button>
      ) : <span key={x.stem} className="pill-mark pill-mark--muted" title="No pick yet">{x.stem}</span>))}
      <Peek peek={peek} />
    </span>
  );
}

// A long text: its first lines fading out, and a Show all button under them when there's more (Show less closes it).
function Clamp({ text, open: start }) {
  const [open, setOpen] = useState(!!start), [more, setMore] = useState(!!start), box = useRef(null);
  useLayoutEffect(() => { const el = box.current; if (el && !open) setMore(el.scrollHeight > el.clientHeight + 1); }, [text, open]);
  return (
    <div className={`clamp${open ? ' clamp--open' : more ? ' clamp--more' : ''}`}>
      <div ref={box} className="clamp__text">{text}</div>
      {more && (
        <button type="button" className="clamp__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show all'}
        </button>
      )}
    </div>
  );
}

// How a frame or clip was generated (its sidecar), nothing without one: its settings, its references (click opens them
// in the viewer), its prompt folded to its first lines (open: unfolded), then when it was made. size: as genRows'. fold: closed under a
// Details toggle; bare: no heading (the caller has its own toggle).
export function GenInfo({ ws, brand, label, gen, shots, size, fold, bare, open }) {
  const [peek, setPeek] = useState(null);
  const files = gen?.refs.filter((r) => r.p) || [];
  const [view, viewer] = useLightbox(ws, brand, files);
  if (!gen) return null;
  const Box = fold ? 'details' : 'section';
  return (
    <Box className={`gen${fold ? ' gen--fold' : ''}`} aria-label={`${label} generation`}>
      {fold ? <summary className="eyebrow">{label}</summary> : !bare && <div className="eyebrow">{label}</div>}
      {rows(genRows(gen, shots, size))}
      {gen.refs.length > 0 && (
        <>
          {rows([[IcImage, 'References', String(gen.refs.length)]])}
          <ul className="gen__refs">
            {gen.refs.map((r, i) => {
              const href = r.p ? fileUrl(ws, brand, r.p, r.v) : r.url;
              const img = r.type === 'image' && href;
              const hover = img ? {
                onMouseMove: (e) => setPeek({ src: href, x: e.clientX, y: e.clientY }),
                onMouseLeave: () => setPeek(null),
              } : {};
              const body = (
                <>
                  {img ? <img src={href} alt="" loading="lazy" {...hover} /> : <span className="gen__ph">{r.run?.state === 'generating' && <span className="spinner" aria-label="Generating" />}</span>}
                  <span className="gen__name">{r.name}</span>
                  {r.role !== 'ref' && <small>{r.role}</small>}
                </>
              );
              return (
                <li key={i}>
                  {r.p ? <button type="button" title={r.p} onClick={() => { setPeek(null); view(files.indexOf(r)); }}>{body}</button>
                    : href ? <a href={href} target="_blank" rel="noreferrer" title={r.url}>{body}</a> : <span title={r.name}>{body}</span>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {gen.prompt && (
        <>
          {rows([[IcText, 'Prompt', `${gen.prompt.length.toLocaleString()} characters`]])}
          <Clamp text={gen.prompt} open={open} />
        </>
      )}
      {gen.at && rows([[IcCal, 'Generated', when(gen.at)]])}
      <Peek peek={peek} />
      {viewer}
    </Box>
  );
}

// onSize(kind, f): f(the last [w, h]) is the frame's ('frame') or the playing take's ('clip') pixel size.
function ShotMedia({ ws, brand, shot, take, onTake, ratio, onSize }) {
  const [playing, setPlaying] = useState(false);
  const frame = shot.frame && fileUrl(ws, brand, shot.frame.p, shot.frame.v);
  return (
    <>
      <div className="sb-media" style={ratio ? { aspectRatio: ratio } : undefined}>
        {playing && take ? (
          <Player key={take.p} src={fileUrl(ws, brand, take.p, take.v)} poster={frame || undefined} autoPlay muted preload="none" label={`Clip ${shot.n}`}
            onLoadedMetadata={(e) => e.target.videoWidth && onSize('clip', () => [e.target.videoWidth, e.target.videoHeight])} />
        ) : frame ? (
          <img src={frame} alt={`Frame ${shot.n}`} loading="lazy" {...sizeOf((f) => onSize('frame', f))} />
        ) : (
          <div className="sb-media__empty">No frame yet</div>
        )}
        {!playing && take && (
          <button type="button" className="sb-play" aria-label={`Play clip ${shot.n}`} onClick={() => setPlaying(true)}>
            <IcPlay />
          </button>
        )}
      </div>
      {shot.clips.length > 1 && (
        <div className="chips sb-takes" role="group" aria-label="Clip takes">
          {shot.clips.map((c) => (
            <button key={c.p} type="button" className="chip" aria-pressed={c === take} title={c.picked ? 'Picked' : undefined} onClick={() => { onTake(c.model); setPlaying(true); }}>
              {c.picked && <IcCheck />}{takeLabel(c)}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function ShotCard({ ws, brand, ad, shot }) {
  const isShot = shot.n != null;
  const [size, setSize] = useState({}); // { frame, clip }: [w, h] each, so a 16:9 slide isn't cropped to 9:16
  const [chosen, setChosen] = useState(null);
  const shown = size.clip || size.frame, ratio = shown && shown[0] / shown[1];
  const take = isShot ? shot.clips.find((c) => c.model === chosen) || shot.clips.find((c) => c.picked) || defaultTake(shot.clips) : null;
  const scene = shot.scene.split(/\s+[—(]/)[0];
  const setting = shot.setting && shot.setting !== '—' ? `Setting ${shot.setting}` : '';
  return (
    <article className={`sb-card${ratio > 1 ? ' sb-card--wide' : ''}${take?.picked ? ' sb-card--picked' : ''}`} aria-label={isShot ? `Shot ${shot.n}` : shot.scene}>
      {(scene || setting) && <div className="sb-card__head"><span className="sb-card__meta">{[scene, setting].filter(Boolean).join(' · ')}</span></div>}
      {isShot && <ShotMedia ws={ws} brand={brand} shot={shot} take={take} onTake={setChosen} ratio={ratio} onSize={(k, f) => setSize((s) => { const wh = f(s[k]); return wh === s[k] ? s : { ...s, [k]: wh }; })} />}
      <div className="sb-card__body">
        {shot.onScreen && <div className="sb-on"><span className="eyebrow">On screen</span> {shot.onScreen}</div>}
        {(isShot || shot.lines.length > 0 || shot.see || shot.moves || shot.hear || shot.camera || shot.transition) && (
          <div className="sb-fields">
            {(isShot || shot.secs) && (
              <div className="sb-fields__row">
                {isShot && <span className="pill-mark" title="Shot"><span className="sb-hash" aria-hidden="true">#</span>{shot.n}</span>}
                {shot.secs && <span className="pill-mark" title="Time"><IcClock />{shot.from && shot.to ? `${shot.from}–${shot.to} (${shot.secs} s)` : `${shot.secs} s`}</span>}
              </div>
            )}
            {shot.lines.map((l, i) => (
              <div key={i} className="sb-line" title={l.who || 'Line'}>
                <IcQuote /><span>{l.who && <span className="sb-line__who">{l.who} </span>}<strong>“<Inline text={l.text} />”</strong></span>
              </div>
            ))}
            {shot.see && <div className="sb-line" title="Scene"><IcEye /><span><Inline text={shot.see} /></span></div>}
            {shot.moves && <div className="sb-line" title="What moves"><IcMotion /><span><Inline text={shot.moves} /></span></div>}
            {shot.hear && <div className="sb-line" title="What we hear"><IcSound /><span><Inline text={shot.hear} /></span></div>}
            {shot.camera && <div className="sb-line" title="Camera"><IcCamera /><span><Inline text={shot.camera} /></span></div>}
            {shot.transition && <div className="sb-line" title="Transition in"><IcCut /><span><Inline text={shot.transition} /></span></div>}
          </div>
        )}
        {isShot && <GenInfo ws={ws} brand={brand} label="Frame" gen={shot.frame?.gen} size={size.frame} />}
        {isShot && <GenInfo ws={ws} brand={brand} label="Clip" gen={take?.gen} shots={take?.shots} size={size.clip} />}
        {take && ad && <PickButton ws={ws} brand={brand} ad={ad} file={take.name} picked={!!take.picked} kind="clip" />}
      </div>
    </article>
  );
}

// A working card's outline: dashes running round it (pathLength 100, so the same on any card size).
export const Sweep = () => <svg className="sweep" aria-hidden="true"><rect pathLength="100" /></svg>;

// Any generated image a step shows (a draft, a final, a sheet, a look) as a frame's card: its name, the picture at its own
// ratio (click opens it in the viewer, or calls onOpen; a video plays in place), the step's actions (children), then what it shows (info), how it was made, and its comments
// (thread). A file without a sidecar shows its prompt file (promptText) instead. remove: its Delete, in the top right corner;
// pick: its Approve (PickButton), last before the thread, where a plan card has Generate (picked: approved, and the card is ringed).
// working: something for it is rendering (a take or a still): Sweep runs round its edge.
export function ImageCard({ ws, brand, name, title, tags, tabs, working, file, gen, promptText, info, thread, onOpen, pick, picked, remove, autoPlay, children }) {
  const [size, setSize] = useState(null), ratio = size && size[0] / size[1];
  const [view, viewer] = useLightbox(ws, brand, [file]);
  const src = fileUrl(ws, brand, file.p, file.v);
  return (
    <article className={`sb-card sb-card--file${picked ? ' sb-card--picked' : ''}${working ? ' sb-card--working' : ''}`} aria-label={title || name} aria-busy={working || undefined}>
      {viewer}
      {working && <Sweep />}
      <div className="sb-card__head"><span className={tags ? 'sb-card__tags' : 'sb-card__name'} title={title}>{name}</span>{tabs}{remove}</div>
      {file.type === 'video' ? (
        <div className="sb-media" style={ratio ? { aspectRatio: ratio } : undefined}>
          <Player src={src} label={title || name} autoPlay={autoPlay} onLoadedMetadata={(e) => setSize([e.target.videoWidth, e.target.videoHeight])} />
        </div>
      ) : (
        <button type="button" className="sb-media sb-media--open" style={ratio ? { aspectRatio: ratio } : undefined} onClick={onOpen || (() => view(0))} aria-label={`Open ${title || name}`}>
          <img src={src} alt="" loading="lazy" {...sizeOf(setSize)} />
        </button>
      )}
      {(children || gen || promptText || info || pick || thread) && (
        <div className="sb-card__body">
          {children && <div className="sb-card__go">{children}</div>}
          {info}
          <GenInfo ws={ws} brand={brand} label="Details" gen={gen} size={size} bare />
          {!gen && promptText}
          {pick}
          {thread}
        </div>
      )}
    </article>
  );
}

// A generation not run yet (a plan): its source video (or first reference) as the picture unless picture is false,
// then the step's info and everything it would send, open, so the user checks it before credits are spent, then its
// actions (children: Generate). remove: as ImageCard's;
// thread: what follows, last.
export function PlanCard({ ws, brand, name, title, tags, tabs, working, gen, info, picture = true, remove, thread, children }) {
  const src = picture && (gen?.refs.find((r) => r.type === 'video' && r.p) || gen?.refs.find((r) => r.type === 'image' && r.p));
  const href = src && fileUrl(ws, brand, src.p, src.v);
  return (
    <article className={`sb-card sb-card--file sb-card--plan${working ? ' sb-card--working' : ''}`} aria-label={title || name} aria-busy={working || undefined}>
      {working && <Sweep />}
      <div className="sb-card__head"><span className={tags ? 'sb-card__tags' : 'sb-card__name'}>{name}</span>{tabs || (!tags && <small className="sb-card__tag">Not generated</small>)}{remove}</div>
      {href && (
        <div className="sb-media" style={{ aspectRatio: String(gen.params.aspect || '9:16').replace(':', ' / ') }}>
          {src.type === 'video' ? <Player src={href} label={title || name} /> : <img src={href} alt="" loading="lazy" />}
        </div>
      )}
      <div className="sb-card__body">
        {info}
        <GenInfo ws={ws} brand={brand} label="Plan" gen={gen} bare open />
        {children && <div className="sb-card__go">{children}</div>}
        {thread}
      </div>
    </article>
  );
}

// Generations newest first, as every card grid shows them (left to right, then down): by the minute made (the sidecar's
// time, else the file's), then by name (V13 before V2), so a batch made together keeps its order.
const madeAt = (f) => Math.floor((Date.parse(f.gen?.at) || f.v) / 6e4);
export const byNewest = (a, b) => madeAt(b) - madeAt(a) || b.name.localeCompare(a.name, undefined, { numeric: true });

// The Sheets step: with groups (sheetsStep's checklist), each kind's subjects, each with its status, locked details and
// files, the pick first; files no subject claims go under Other. remove(sheet), pick(sheet): its delete and pick buttons
// (a pick only on a subject's take).
// A subject's storyboard lines as written ("1–9, 12"); Show lists each with its text.
function SheetLines({ label, lines }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="sheets__line">
      <span className="eyebrow">Lines</span> {label}{' '}
      <button type="button" className="clamp__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</button>
      {open && <ol className="sheets__lines">{lines.map((l) => <li key={l.n}><span>{l.n}</span>{l.text}</li>)}</ol>}
    </div>
  );
}

const STATUS = { pending: ['in-progress', 'Pending'], pick: ['pending-review', 'To pick'], picked: ['approved', 'Picked'] };
export function Sheets({ ws, brand, sheets, groups, remove, pick }) {
  const grid = (list) => (
    <div className="flow-grid flow-grid--cards">
      {[...list].sort((a, b) => !!b.picked - !!a.picked || byNewest(a, b)).map((sh) => <ImageCard key={sh.p} ws={ws} brand={brand} name={sh.name} file={sh} gen={sh.gen} remove={remove?.(sh)} pick={sh.subject && pick?.(sh)} picked={sh.picked} />)}
    </div>
  );
  if (!groups) return grid(sheets);
  const rest = sheets.filter((sh) => !sh.of), all = groups.flatMap((g) => g.subjects);
  const toc = groups.map((g) => ({ label: g.label, items: g.subjects.map((o) => ({ id: `sheet-${o.stem}`, label: o.stem, status: { picked: 'done', pick: 'todo', pending: 'empty' }[o.status] })) }));
  return (
    <div className="sheets">
      <Toc name="sheets" title="Sheets" note={`${all.filter((o) => o.status === 'picked').length}/${all.length} picked`} groups={toc} />
      {[...groups, ...(rest.length ? [{ label: 'Other', rest }] : [])].map((g) => (
        <section key={g.label} className="sheets__kind">
          <h3 className="eyebrow">{g.label}</h3>
          {g.rest ? grid(g.rest) : g.subjects.map((o) => {
            const [status, word] = STATUS[o.status], own = sheets.filter((sh) => sh.of === o.stem);
            return (
              <div key={o.stem} id={`sheet-${o.stem}`} className="sheets__subject">
                <div className="sheets__head"><strong>{o.stem}</strong><span className="badge" data-status={status}>{word}</span></div>
                {o.lines.length > 0 && <SheetLines label={o.linesText} lines={o.lines} />}
                {o.details && <p className="sheets__line"><Inline text={o.details} /></p>}
                {o.voice && <p className="sheets__line"><span className="eyebrow">Voice</span> <Inline text={o.voice} /></p>}
                {own.length > 0 && grid(own)}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

// Cards in a horizontal swipe strip (scroll-snap); the arrow keys (unless a field has focus) step it a card at a time.
// lead: what sits above it.
export function Strip({ lead, label, children }) {
  const strip = useRef(null);
  // Scroll d cards from the one at the snap edge.
  const step = (d) => {
    const el = strip.current;
    if (!el) return;
    const edge = el.getBoundingClientRect().left + (parseFloat(getComputedStyle(el).scrollPaddingLeft) || 0);
    const cards = [...el.querySelectorAll(':scope > :is(.sb-card, .sb-col)')];
    const at = cards.findIndex((c) => c.getBoundingClientRect().left >= edge - 4);
    const j = (at < 0 ? cards.length - 1 : at) + d;
    const left = j < 0 ? 0 : el.scrollLeft + cards[Math.min(j, cards.length - 1)].getBoundingClientRect().left - edge;
    el.scrollTo({ left, behavior: 'smooth' });
  };
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const onKey = (e) => {
      if (isTyping(e)) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); stepRef.current(e.key === 'ArrowRight' ? 1 : -1); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div>
      {lead && <div className="sb__bar">{lead}</div>}
      <div className="sb__strip" ref={strip} aria-label={label}>{children}</div>
    </div>
  );
}

export default function Storyboard({ ws, brand, ad, sb }) {
  return (
    <Strip label="Storyboard shots" lead={sb.blocking && (
      <details className="disclosure sb__blocking">
        <summary>Blocking</summary>
        <Markdown text={sb.blocking} />
      </details>
    )}>
      {sb.rows.map((r, i) => (
        <Fragment key={`${r.n ?? 'x'}-${i}`}>
          {r.scene && r.scene !== sb.rows[i - 1]?.scene && <div className="sb-scene"><span>{r.scene}</span></div>}
          <ShotCard ws={ws} brand={brand} ad={ad} shot={r} />
        </Fragment>
      ))}
    </Strip>
  );
}
