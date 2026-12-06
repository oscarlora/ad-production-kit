'use client';
// The Workflow page: the ad list with current steps (no `ad`), or one ad's step bar and artifacts.
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { brandUrl, editApi, fileUrl, workflowUrl } from '../../lib/client/api.js';
import { renderName, words } from '../../lib/client/format.js';
import { storedMap, useBrandData, useColumns, useCopied, useStored } from '../../lib/client/hooks.js';
import { masonry } from '../../lib/client/masonry.js';
import { BarSelect, Bars, byId, formatOptions, LoadError, Param, SORTS, statusOf, statusOptions } from '../BrandPage.js';
import Editor from '../edit/Editor.js';
import { IcCheck, IcClock, IcCopy, IcEye, IcFilm, IcLeft, IcQuote, IcSound, IcSpark, IcStatus, IcTrash } from '../icons.js';
import Player from '../Player.js';
import ViewerShell from '../ViewerShell.js';
import Footage from './Footage.js';
import { chat, Dot, Messages, TextDisclosure } from './parts.js';
import Markdown from './Markdown.js';
import MdEditor from './MdEditor.js';
import Storyboard, { GenInfo, ImageCard, PlanCard, Sheets, Strip } from './Storyboard.js';

const baseName = (n) => n.split('/').pop();
const STATE = { done: 'Done', current: 'Current', todo: 'Not started' };

function Lightbox({ ws, brand, images, index, onStep, onClose }) {
  const f = images[index];
  const src = fileUrl(ws, brand, f.p, f.v);
  const [loaded, setLoaded] = useState({ src: '', ratio: 0 }); // the shown image's width / height, for the guides
  return (
    <ViewerShell onStep={onStep} onClose={onClose} nav={images.length > 1} title={baseName(f.name)} ratio={loaded.src === src ? loaded.ratio : 0}>
      <img src={src} alt={f.name} onLoad={(e) => setLoaded({ src, ratio: e.target.naturalWidth / e.target.naturalHeight })} />
    </ViewerShell>
  );
}

// An image ad's render: Approve moves it to final/, the pressed Approved moves it back to drafts/ (moveRender). The page
// updates live, so the tile reappears in the other step.
function RenderButton({ ws, brand, ad, file }) {
  const [busy, setBusy] = useState(false);
  const final = file.startsWith('final/');
  const move = () => { setBusy(true); editApi(ws, brand, ad)({ render: file }).catch(() => setBusy(false)); };
  return (
    <button type="button" className="btn btn--mini" aria-pressed={final} disabled={busy} onClick={move}
      title={final ? 'Move back to Drafts' : 'Move to Final'}>
      <IcCheck />{final ? 'Approved' : 'Approve'}
    </button>
  );
}

// Deletes a draft, a generation in clips/ or a generation plan for good (discardRender): for takes the user rejects on sight.
const DISCARDABLE = /^(drafts|clips)\/([^/]+|plans\/[^/]+\.json)$/;
function DiscardButton({ ws, brand, ad, file }) {
  const [busy, setBusy] = useState(false);
  const discard = () => { setBusy(true); editApi(ws, brand, ad)({ discard: file }).catch(() => setBusy(false)); };
  return <button type="button" className="btn btn--icon btn--mini" disabled={busy} onClick={discard} aria-label="Delete" title="Delete for good"><IcTrash /></button>;
}

// A generation plan (clips/plans/): Generate leaves the agent a comment to run it, which its review loop picks up.
function GenerateButton({ ws, brand, ad, file, asked }) {
  const [busy, setBusy] = useState(false);
  const go = () => { setBusy(true); editApi(ws, brand, ad)({ comment: { file, text: 'Generate this.' } }).catch(() => setBusy(false)); };
  return <button type="button" className="btn btn--mini" aria-pressed={asked} disabled={busy || asked} onClick={go} title="Ask the agent to generate it"><IcSpark />{asked ? 'Asked' : 'Generate'}</button>;
}

// Each take's chip on line n: Take 1, 2… oldest first for those made for the line (clip-NN-sLL…), Whole 1, 2… for the
// clip's whole takes, else its file name (a take of another line the edit plays here).
const takeChips = (takes, n) => {
  const kind = (t) => { const m = /^clip-\d+(?:-s0*(\d+))?(?:-[^/.]+)?\.\w+$/.exec(baseName(t.name)); return !m ? null : m[1] ? (m[1] === n ? 'Take' : null) : 'Whole'; };
  const count = {}, label = new Map();
  for (const t of [...takes].sort((a, b) => a.v - b.v)) { const k = kind(t); label.set(t, k ? `${k} ${(count[k] = (count[k] || 0) + 1)}` : baseName(t.name).replace(/\.\w+$/, '')); }
  return label;
};

// A song ad's storyboard (make-ai-song): a card per line.
function LineCards({ ws, brand, ad, cards, comments }) {
  return <Strip label="Lines">{cards.map((c, i) => <LineCard key={`${c.n}-${i}`} ws={ws} brand={brand} ad={ad} c={c} comments={comments} />)}</Strip>;
}

// A line with its draft first (a plan newer than its newest take, to generate), else the take picked by its chips
// (newest first; the one the edit plays first shown, ticked), else the line alone. Top to bottom: clip, line and time
// (Delete at the right), the take (a draft has no picture: its refs are the look, not the shot), the scene, the take
// chips, how the picked take was (or would be) made, then the line's stills (images made for it), each with how it was
// made. A take landing while it shows is picked and scrolled to, and played if this window is the one in use (another
// Studio window or tab left open on it stays quiet).
function LineCard({ ws, brand, ad, c, comments }) {
  const [picked, setPicked] = useState(null), [fresh, setFresh] = useState(null);
  const newest = c.takes[0]?.name, seen = useRef(newest);
  useEffect(() => {
    if (!newest || newest === seen.current) return;
    seen.current = newest;
    setPicked(newest);
    if (document.visibilityState === 'visible' && document.hasFocus()) setFresh(newest);
    requestAnimationFrame(() => { // along the strip only, the page stays put
      const card = document.querySelector(`.sb-card[aria-label="${CSS.escape(baseName(newest))}"]`), strip = card?.closest('.sb__strip');
      if (strip) strip.scrollBy({ left: card.getBoundingClientRect().left - strip.getBoundingClientRect().left - (parseFloat(getComputedStyle(strip).scrollPaddingLeft) || 0), behavior: 'smooth' });
    });
  }, [newest]);
  const draft = c.plan && (!c.takes.length || c.plan.v > c.takes[0].v) ? c.plan : null, s = c.shot;
  const take = !(draft && (picked == null || picked === draft.name)) && (c.takes.find((t) => t.name === picked) || c.takes.find((t) => t.name === c.used) || c.takes[0]);
  const name = `Clip ${c.clip} · #${c.n} · ${s.time} s`, where = [s.setting, s.who].filter((x) => x && x !== '—').join(' · ');
  const labels = takeChips(c.takes, c.n), chips = c.takes.length > 0 && (
    <div className="chips sb-takes" role="group" aria-label="Takes">
      {draft && <button type="button" className="chip" aria-pressed={!take} title={baseName(draft.name)} onClick={() => setPicked(draft.name)}>Draft</button>}
      {c.takes.map((t) => (
        <button key={t.p} type="button" className="chip" aria-pressed={t === take} title={`${baseName(t.name)}${t.name === c.used ? ' (in the edit)' : ''}`} onClick={() => setPicked(t.name)}>
          {t.name === c.used && <IcCheck />}{labels.get(t)}
        </button>
      ))}
    </div>
  );
  const shots = (
    <div className="sb-fields">
      {where && <div className="sb-line__who" title="Setting · who">{where}</div>}
      {s.line && <div className="sb-line" title="Line"><IcQuote /><strong>{s.line}</strong></div>}
      {s.feeling && <div className="sb-line" title="Feeling"><IcSpark /><span>{s.feeling}</span></div>}
      {s.see && <div className="sb-line" title="What we see"><IcEye /><span>{s.see}</span></div>}
    </div>
  );
  const stills = c.stills.length > 0 && <Stills ws={ws} brand={brand} stills={c.stills} />;
  if (take) return (
    <ImageCard key={take.p} ws={ws} brand={brand} name={name} title={baseName(take.name)} file={take} gen={take.gen} autoPlay={take.name === fresh}
      info={<>{shots}{chips}</>} thread={<><ImageThread comments={comments.filter((n) => n.file === take.name)} />{stills}</>}
      remove={<DiscardButton ws={ws} brand={brand} ad={ad} file={take.name} />} />
  );
  if (draft) return (
    <PlanCard ws={ws} brand={brand} name={name} gen={draft.gen} picture={false} thread={stills} remove={<DiscardButton ws={ws} brand={brand} ad={ad} file={draft.name} />} info={<>{shots}{chips}
      <div className="sb-card__acts"><GenerateButton ws={ws} brand={brand} ad={ad} file={draft.name} asked={comments.some((n) => n.file === draft.name && n.status === 'open')} /></div></>} />
  );
  return (
    <article className="sb-card sb-card--file" aria-label={name}>
      <div className="sb-card__head"><span className="sb-card__name">{name}</span><small className="sb-card__tag">No plan yet</small></div>
      <div className="sb-card__body">{shots}{stills}</div>
    </article>
  );
}

// A line's stills (newest first), one at a time picked by its chips (Still 1, 2… oldest first), with how it was made: the
// newest, until one is picked; a new one landing is picked.
function Stills({ ws, brand, stills }) {
  const [picked, setPicked] = useState(null);
  const newest = stills[0].name, seen = useRef(newest);
  useEffect(() => { if (newest !== seen.current) { seen.current = newest; setPicked(null); } }, [newest]);
  const f = stills.find((s) => s.name === picked) || stills[0], src = fileUrl(ws, brand, f.p, f.v);
  return (
    <section className="sb-still" aria-label="Stills">
      <div className="eyebrow">{stills.length > 1 ? 'Stills' : 'Still'}</div>
      {stills.length > 1 && (
        <div className="chips sb-takes" role="group" aria-label="Stills">
          {stills.map((s, i) => <button key={s.p} type="button" className="chip" aria-pressed={s === f} title={baseName(s.name)} onClick={() => setPicked(s.name)}>Still {stills.length - i}</button>)}
        </div>
      )}
      <a href={src} target="_blank" rel="noreferrer" title={baseName(f.name)}><img src={src} alt="" loading="lazy" /></a>
      <GenInfo ws={ws} brand={brand} label="Still" gen={f.gen} bare />
    </section>
  );
}

// "5_V8_Piel-De-Bebe_Static_…" → "V8 · Piel de bebe" (sentence case; "… · Story" for its 9:16); other names as they are.
const renderLabel = (rel) => { const r = renderName(rel); return r ? `${r.v} · ${r.name}${r.story ? ' · Story' : ''}` : baseName(rel); };

// The comments on an image (from a review link: share-ads.mjs), each led by who wrote it.
const ImageThread = ({ comments }) => comments.length > 0 && (
  <div className="ft-thread ft-thread--scene"><Messages msgs={chat(comments.map((n) => ({ ...n, text: n.by ? `${n.by}: ${n.text}` : n.text })))} /></div>
);

// Newest first: by the minute made, then by name (V13 before V2), so a batch made together keeps its order.
const newest = (a, b) => Math.floor(b.v / 6e4) - Math.floor(a.v / 6e4) || b.name.localeCompare(a.name, undefined, { numeric: true });
// A generation's width / height from its sidecar's aspect ("9:16"), else 4:5; masonry only balances columns with it.
const aspectOf = (f) => { const [w, h] = String(f.gen?.params?.aspect || '4:5').split(':').map(Number); return w / h || 0.8; };

// A step's files, rendered by kind; .md files edit in place (view and script: see MdEditor).
function Files({ ws, brand, ad, files, view, script, comments }) {
  const [zoom, setZoom] = useState(-1);
  // Each 4:5 beside its Story (<name>_Story), feed first, newest first by the feed.
  const pairs = useMemo(() => {
    const byStem = new Map();
    files.filter((f) => f.type === 'image').sort(newest)
      .forEach((f) => { const k = f.name.replace(/_Story(?=\.\w+$)/, ''); byStem.set(k, [...(byStem.get(k) || []), f]); });
    const groups = [...byStem.values()].map((g) => g.sort((a, b) => /_Story\.\w+$/.test(a.name) - /_Story\.\w+$/.test(b.name)));
    return groups.sort((a, b) => newest(a[0], b[0]));
  }, [files]);
  const images = pairs.flat();
  const videos = files.filter((f) => f.type === 'video');
  const plans = files.filter((f) => f.type === 'plan');
  // Without feed/Story pairs (generations, looks), plans then images and videos share one masonry, as on Media.
  const n = useColumns();
  const columns = useMemo(() => (pairs.some((g) => g.length > 1) ? null : masonry([...plans, ...[...images, ...videos].sort(newest)], n, (f) => 1 / aspectOf(f))), [pairs, plans, images, videos, n]);
  const card = (f) => f.type === 'plan' ? (
    <PlanCard key={f.p} ws={ws} brand={brand} name={baseName(f.name).replace(/\.json$/, '')} gen={f.gen} remove={<DiscardButton ws={ws} brand={brand} ad={ad} file={f.name} />}>
      <GenerateButton ws={ws} brand={brand} ad={ad} file={f.name} asked={comments.some((c) => c.file === f.name && c.status === 'open')} />
    </PlanCard>
  ) : (
    <ImageCard
      key={f.p} ws={ws} brand={brand} name={f.type === 'image' ? renderLabel(f.name) : baseName(f.name)} title={baseName(f.name)} file={f} gen={f.gen}
      onOpen={() => setZoom(images.indexOf(f))}
      promptText={f.prompt && <TextDisclosure ws={ws} brand={brand} label="Prompt" file={f.prompt} />}
      thread={<ImageThread comments={comments.filter((n) => n.file === f.name)} />}
      remove={DISCARDABLE.test(f.name) && <DiscardButton ws={ws} brand={brand} ad={ad} file={f.name} />}
    >
      {f.type === 'image' && /^(drafts|final)\//.test(f.name) && <RenderButton ws={ws} brand={brand} ad={ad} file={f.name} />}
    </ImageCard>
  );
  const step = useCallback((d) => setZoom((i) => (i + d + images.length) % images.length), [images.length]);
  const close = useCallback(() => setZoom(-1), []);
  const name = (f) => <figcaption>{baseName(f.name)}</figcaption>;
  const mds = files.filter((f) => f.type === 'md');
  return (
    <div className="flow-files">
      {mds.map((f) => (
        <section key={f.p}>
          {mds.length > 1 && <div className="eyebrow">{baseName(f.name)}</div>}
          <MdEditor ws={ws} brand={brand} ad={ad} file={f} view={view} script={script} comments={comments.filter((n) => n.file === f.name)} />
        </section>
      ))}
      {(images.length > 0 || videos.length > 0) && (
        // Beside a brief, media lines up with its blocks.
        <div className={mds.length ? 'flow-media' : 'flow-files'}>
          {columns ? (
            <div className="masonry">
              {columns.map((col, ci) => <div className="masonry__col" key={ci}>{col.map(card)}</div>)}
            </div>
          ) : (
            <>
              <div className="flow-grid flow-grid--pairs">
                {pairs.map((g) => <div key={g[0].p} className="flow-pair">{g.map(card)}</div>)}
              </div>
              {videos.length > 0 && <div className="flow-grid flow-grid--cards">{videos.map(card)}</div>}
            </>
          )}
        </div>
      )}
      {files.filter((f) => f.type === 'audio').map((f) => (
        <figure key={f.p} className="flow-audio">
          {name(f)}
          <Player kind="audio" src={fileUrl(ws, brand, f.p, f.v)} preload="none" label={baseName(f.name)} />
        </figure>
      ))}
      {files.filter((f) => f.type === 'txt').map((f) => <TextDisclosure key={f.p} ws={ws} brand={brand} label={baseName(f.name)} file={f} />)}
      {files.filter((f) => f.type === 'pdf' || f.type === 'other').map((f) => (
        <a key={f.p} className="flow-link" href={fileUrl(ws, brand, f.p, f.v)} target="_blank" rel="noreferrer">{baseName(f.name)}</a>
      ))}
      {zoom >= 0 && images[zoom] && <Lightbox ws={ws} brand={brand} images={images} index={zoom} onStep={step} onClose={close} />}
    </div>
  );
}

// The voiceover takes; picking one tells the agent to retime the storyboard to it.
function Voices({ ws, brand, ad, takes }) {
  const [picked, setPicked] = useState(null);
  const current = picked || takes.find((t) => t.picked)?.name;
  const pick = (name) => { setPicked(name); editApi(ws, brand, ad)({ voice: name }).catch(() => setPicked(null)); };
  return takes.map((t) => (
    <figure key={t.p} className="flow-audio">
      <figcaption>{baseName(t.name)}</figcaption>
      <div className="flow-audio__row">
        <Player kind="audio" src={fileUrl(ws, brand, t.p, t.v)} preload="none" label={baseName(t.name)} />
        <button type="button" className="chip" aria-pressed={t.name === current} onClick={() => pick(t.name)}>
          {t.name === current ? <><IcCheck />Picked</> : 'Pick this take'}
        </button>
      </div>
    </figure>
  ));
}

// A voiceover's Voice step as cards like a storyboard's frames: per script, who speaks (voice and description), the lines,
// then each take with how it was made; a choice of takes gets a pick.
function VoiceCards({ ws, brand, ad, cards }) {
  const [picked, setPicked] = useState(null);
  const pick = (name) => { setPicked(name); editApi(ws, brand, ad)({ voice: name }).catch(() => setPicked(null)); };
  return (
    <div className="flow-grid flow-grid--rows">
      {cards.map((c) => {
        const current = c.takes.some((t) => t.name === picked) ? picked : c.takes.find((t) => t.picked)?.name;
        return (
          <article key={c.name} className="sb-card sb-card--file" aria-label={c.name}>
            <div className="sb-card__head"><span className="sb-card__name">{c.name}</span></div>
            <div className="sb-card__body">
              {c.speakers.map((s) => (
                <div key={s.name} className="sb-line" title="Voice">
                  <IcSound /><span><span className="sb-line__who">{s.name}{s.voice && ` (${s.voice})`}</span> {s.description}</span>
                </div>
              ))}
              {c.lines.map((l, i) => (
                <div key={i} className="sb-line" title={l.who || 'Line'}>
                  <IcQuote /><span>{l.who && <span className="sb-line__who">{l.who} </span>}<strong>“{l.text}”</strong></span>
                </div>
              ))}
              {c.takes.length ? c.takes.map((t) => (
                <figure key={t.p} className="flow-audio">
                  <figcaption>{baseName(t.name)}</figcaption>
                  <div className="flow-audio__row">
                    <Player kind="audio" src={fileUrl(ws, brand, t.p, t.v)} preload="none" label={baseName(t.name)} />
                    {c.takes.length > 1 && (
                      <button type="button" className="chip" aria-pressed={t.name === current} onClick={() => pick(t.name)}>
                        {t.name === current ? <><IcCheck />Picked</> : 'Pick'}
                      </button>
                    )}
                  </div>
                  <GenInfo ws={ws} brand={brand} label="Details" gen={t.gen} fold />
                </figure>
              )) : <div className="sb-line"><span>No take yet</span></div>}
            </div>
          </article>
        );
      })}
    </div>
  );
}

// A prompt's words, with the ad's own copy (anything in quotes) set in the text color and each hex color led by its swatch.
const QUOTE_HEX = /([“"][^”"]+[”"]|#[0-9a-f]{6}\b)/gi;
function PromptText({ text }) {
  return text.split(QUOTE_HEX).map((part, i) => (
    i % 2 === 0 ? part
      : part[0] === '#' ? <span key={i} className="prompt__hex"><i style={{ background: part }} />{part.toUpperCase()}</span>
      : <span key={i} className="prompt__copy">{part}</span>
  ));
}

// The prompt as its sections ("Composition: …" opens one; "- " lines list), beside the settings and the references
// (renders show on Drafts and Final). Versions (V1, V2…) switch on tabs above; the Task section shows as Prompt,
// with its copy button.
function PromptPanel({ ws, brand, prompt }) {
  const [copied, copy] = useCopied();
  const [vi, setVi] = useState(0);
  const ver = prompt.versions?.[Math.min(vi, prompt.versions.length - 1)];
  const text = ver ? ver.text : prompt.text;
  const secs = text.split(/\n\s*\n/).map((para) => {
    const lines = para.trim().split('\n');
    const m = /^([A-Z][^:\n]{0,40}):\s*(.*)$/.exec(lines[0]);
    const body = [m ? m[2] : lines[0], ...lines.slice(1)].filter((l) => l.trim());
    return { label: m?.[1] || '', body };
  });
  const copyBtn = <button type="button" className="btn" onClick={() => copy(text)}><IcCopy />{copied ? 'Copied' : 'Copy prompt'}</button>;
  return (
    <>
      {prompt.versions && (
        <div className="chips prompt__versions" role="group" aria-label="Versions">
          {prompt.versions.map((v, i) => <button key={v.name} type="button" className="chip" aria-pressed={v === ver} onClick={() => setVi(i)}>{v.name}</button>)}
        </div>
      )}
      <div className="prompt">
        <div className="prompt__main">
          {secs.map((x, i) => {
            // Lines in order; a run of "- " or "1. " lines is one list.
            const runs = [];
            for (const l of x.body) {
              const item = /^\s*(?:-|\d+\.)\s+(.*)$/.exec(l)?.[1];
              if (item == null) runs.push(l);
              else if (Array.isArray(runs.at(-1))) runs.at(-1).push(item);
              else runs.push([item]);
            }
            const task = i === 0 && /^task$/i.test(x.label);
            return (
              <section key={i} className="prompt__sec">
                {task ? <div className="prompt__head"><h3 className="eyebrow">Prompt</h3>{copyBtn}</div>
                  : x.label && <h3 className="eyebrow">{x.label}</h3>}
                {runs.map((r, k) => (Array.isArray(r)
                  ? <ul key={k}>{r.map((l, j) => <li key={j}><PromptText text={l} /></li>)}</ul>
                  : <p key={k}><PromptText text={r} /></p>))}
              </section>
            );
          })}
        </div>
        <aside className="prompt__side">
          {!/^task$/i.test(secs[0]?.label) && copyBtn}
          <div className="params">
            {prompt.settings.map(([k, v]) => <Param key={k} label={k}>{v}</Param>)}
            {prompt.refs.length > 0 && (
              <Param label="References">
                <div className="refstrip">
                  {prompt.refs.map((r, k) => (
                    <a key={r.p} href={fileUrl(ws, brand, r.p, r.v)} target="_blank" rel="noreferrer" title={`Image ${k + 1} · ${r.name}`}>
                      <span className="media-frame"><img loading="lazy" src={fileUrl(ws, brand, r.p, r.v, 160)} alt={`Reference image ${k + 1}`} /></span>
                    </a>
                  ))}
                </div>
              </Param>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}

function Panel({ ws, brand, step, data }) {
  const pn = step.panel || {};
  const { storyboard, footage } = data;
  if (pn.editor) return <section className="flow-panel"><Editor ws={ws} brand={brand} ad={data.folder} edit={data.edit} /></section>;
  const has = pn.prompt || pn.note || pn.md || pn.fields || pn.files || pn.voices || pn.voiceCards || pn.lineCards || pn.sheets || (pn.storyboard && storyboard) || (pn.footage && footage);
  return (
    <section className="flow-panel">
      {!has && (
        <div className="empty-state">
          {step.key === 'final' && !step.done ? 'Approve a draft to move it here.' : step.done ? 'Nothing to show for this step.' : `Ask the agent to start ${step.key === 'edit' ? 'editing' : 'this step'}.`}
        </div>
      )}
      {pn.note && <p className="flow-note">{pn.note}</p>}
      {pn.prompt && <PromptPanel ws={ws} brand={brand} prompt={pn.prompt} />}
      {pn.md && <Markdown text={pn.md} />}
      {pn.fields && pn.fields.map(([k, v]) => (
        <div key={k} className="kv">
          {pn.fields.length > 1 && <div className="k eyebrow">{k}</div>}
          <div className="v v--pre">{v}</div>
        </div>
      ))}
      {pn.storyboard && storyboard && <Storyboard ws={ws} brand={brand} sb={storyboard} />}
      {pn.sheets && <Sheets ws={ws} brand={brand} sheets={pn.sheets} />}
      {pn.voices && <Voices ws={ws} brand={brand} ad={data.folder} takes={pn.voices} />}
      {pn.voiceCards && <VoiceCards ws={ws} brand={brand} ad={data.folder} cards={pn.voiceCards} />}
      {pn.lineCards && <LineCards ws={ws} brand={brand} ad={data.folder} cards={pn.lineCards} comments={data.comments || []} />}
      {pn.files && <Files ws={ws} brand={brand} ad={data.folder} files={pn.files} view={pn.view} script={step.key === 'script' || step.script} comments={data.comments || []} />}
      {pn.footage && footage && <Footage ws={ws} brand={brand} ad={data.folder} footage={footage} comments={data.comments || []} />}
    </section>
  );
}

// Opens on the edit when there is one, else a slides storyboard, else the step in progress if it shows something, else the last one done.
const defaultStep = (d) => d.steps.find((s) => s.panel?.editor)?.key
  || d.steps.find((s) => s.key === 'storyboard' && s.done)?.key
  || d.steps.find((s) => s.state === 'current' && Object.keys(s.panel || {}).length)?.key
  || [...d.steps].reverse().find((s) => s.done)?.key
  || d.steps[0]?.key;

// Where each ad's steps were scrolled (the page, and each swipe strip across), remembered in this browser.
const spots = storedMap('ad-production-kit-studio:spots');

function Detail({ ws, brand, ad }) {
  const { data, error, load } = useBrandData(ws, brand, `workflow?ad=${encodeURIComponent(ad)}`);
  const [sel, setSel] = useStored(`ad-production-kit-studio:step:${ws}/${brand}/${ad}`, null);
  const steps = data?.steps || [];
  const step = steps.find((s) => s.key === sel) || (data && steps.find((s) => s.key === defaultStep(data)));
  // A step opens where it was left: its scroll is noted as it moves and put back once it shows, again and again for
  // 2 s as its media loads in (scrolls then aren't noted), until the user moves.
  const key = step && `${ws}/${brand}/${ad}:${step.key}`;
  useEffect(() => {
    if (!key) return undefined;
    const strips = () => [...document.querySelectorAll('.flow-page .sb__strip')], page = document.scrollingElement, s = spots.get(key);
    const note = () => spots.set(key, { y: page.scrollTop, x: strips().map((el) => el.scrollLeft) });
    const put = () => { page.scrollTop = s.y; strips().forEach((el, i) => { el.scrollLeft = s.x[i] ?? el.scrollLeft; }); };
    const MOVES = ['wheel', 'pointerdown', 'keydown', 'touchstart'];
    let held = 0;
    const free = () => { clearInterval(held); held = 0; MOVES.forEach((m) => removeEventListener(m, free, true)); };
    if (s) {
      put();
      held = setInterval(put, 100);
      setTimeout(free, 2000);
      MOVES.forEach((m) => addEventListener(m, free, true));
    }
    const onScroll = () => { if (!held) note(); };
    document.addEventListener('scroll', onScroll, true);
    return () => { free(); document.removeEventListener('scroll', onScroll, true); };
  }, [key]);

  const head = (
    <>
      <Link className="flow-back" href={brandUrl(ws, brand, 'workflow')} aria-label="All ads" title="All ads"><IcLeft /></Link>
      {data && <h1 className="flow-title"><span className="flow-title__id">{data.id}</span>{words(data.concept)}</h1>}
      <nav className="flow-steps" aria-label="Steps">
        {steps.map((s) => (
          <button key={s.key} type="button" className="flow-step" data-state={s.state} aria-pressed={s === step} title={STATE[s.state]} onClick={() => setSel(s.key)}>
            {s.label}
          </button>
        ))}
      </nav>
    </>
  );
  return (
    <div>
      <Bars ws={ws} brand={brand} current="workflow" head={head} />
      {error && <LoadError what="this ad" error={error} onRetry={load} />}
      {!error && data && step && <div className="flow-page"><Panel ws={ws} brand={brand} step={step} data={data} /></div>}
    </div>
  );
}

function List({ ws, brand }) {
  const { data, error, load, updatedAt } = useBrandData(ws, brand, 'workflow');
  const ads = useMemo(() => data?.ads || [], [data]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [format, setFormat] = useState('');
  const [sort, setSort] = useState('new');
  const view = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return ads.filter((a) => (!status || statusOf(a) === status) && (!format || a.format === format)
      && (!needle || [a.id, a.concept, a.format, a.step?.label].join(' ').toLowerCase().replace(/[-_]/g, ' ').includes(needle))).sort(byId(sort));
  }, [ads, q, status, format, sort]);
  return (
    <div>
      <Bars
        ws={ws} brand={brand} current="workflow" count={data ? `${view.length} of ${ads.length} ads` : 'Loading'} updatedAt={updatedAt}
        search={<input className="input bar__search" placeholder="Search ads" aria-label="Search concept, format, step" value={q} onChange={(e) => setQ(e.target.value)} />}
      >
        <BarSelect label="Status" icon={IcStatus} value={status} onChange={setStatus} options={statusOptions} />
        <BarSelect label="Format" icon={IcFilm} value={format} onChange={setFormat} options={formatOptions(ads.map((a) => a.format))} />
        <BarSelect label="Sort" value={sort} onChange={setSort} options={SORTS} />
      </Bars>
      {error && <LoadError what="ads" error={error} onRetry={load} />}
      {!error && data && ads.length === 0 && <div className="empty-state">No ad folders in <code>outputs/</code> yet.</div>}
      {!error && data && ads.length > 0 && view.length === 0 && <div className="empty-state">No ads match.</div>}
      {!error && view.length > 0 && (
        <ul className="flow-list">
          <li className="flow-row flow-row--head eyebrow" aria-hidden="true">
            <span>ID</span><span>Concept</span><span>Format</span><span>Progress</span><span>Now</span>
          </li>
          {view.map((a) => (
            <li key={a.folder}>
              <Link className="flow-row" href={workflowUrl(ws, brand, a.folder)}>
                <span className="cell-id">{a.id}</span>
                <span className="flow-row__concept">{words(a.concept)}</span>
                <span className="pill-mark">{words(a.format) || '—'}</span>
                <span className="flow-row__dots" aria-hidden="true">{a.states.map((st, i) => <Dot key={i} state={st} />)}</span>
                <span className="flow-row__step">{a.step ? <>{a.step.label}{a.step.count && <small>{a.step.count}</small>}</> : 'Done'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Workflow({ ws, brand, ad }) {
  return ad ? <Detail ws={ws} brand={brand} ad={ad} /> : <List ws={ws} brand={brand} />;
}
