'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fileUrl } from '../../lib/client/api.js';
import { IcArchive, IcCheck, IcPanelClose, IcPen, IcPlay, IcUp, IcX } from '../icons.js';

// A brand file's text, refetched when its version changes; null until it arrives.
export function useFileText(ws, brand, p, v) {
  const [text, setText] = useState(null);
  useEffect(() => {
    if (!p) return undefined;
    let dead = false;
    fetch(fileUrl(ws, brand, p, v), { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''))
      .catch(() => '')
      .then((t) => { if (!dead) setText(t); });
    return () => { dead = true; };
  }, [ws, brand, p, v]);
  return text;
}

export const Dot = ({ state, title }) => <span className="dot" data-state={state} title={title} role={title ? 'img' : undefined} aria-label={title} />;

// Fetched on first open.
export function TextDisclosure({ ws, brand, label, file }) {
  const [open, setOpen] = useState(false);
  const text = useFileText(ws, brand, open ? file.p : null, file.v);
  return (
    <details className="disclosure" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{label}</summary>
      <div className="disclosure__body">{text ?? 'Loading'}</div>
    </details>
  );
}

// The field that writes a new comment, the same everywhere: a pill naming what it is on (pill; set: something picked,
// whose × calls onClear and goes back to the default), more pills after it for what else it is about (pills: [{ key,
// label, onRemove }], each with its ×), then the text, flowing after them (on the next line when they leave too little
// room), the send arrow in the corner. It grows with the text and pills up to about three times its height, then
// scrolls. Enter sends (empty only with optional), Esc calls onClear and leaves the field. inputRef reaches the text.
export function Composer({ pill, pillTitle, set, onClear, pills = [], onSend, inputRef, optional, autoFocus, placeholder = 'Write a comment' }) {
  const [text, setText] = useState(''), own = useRef(null), field = inputRef || own;
  const fit = () => { const el = field.current; if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } }; // as tall as its text
  useLayoutEffect(fit);
  useEffect(() => { // and again when its width changes (it may first measure before it has one)
    let w = 0;
    const ro = new ResizeObserver(([e]) => { if (e.contentRect.width !== w) { w = e.contentRect.width; fit(); } });
    if (field.current) ro.observe(field.current);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const send = () => { const t = text.trim(); if (t || optional) { onSend(t); setText(''); } };
  return (
    <div className="ed__write" onClick={(e) => { if (!e.target.closest('button')) field.current?.focus(); }}>
      <div className="ed__write-flow">
        <span className="ed__pill" data-set={set || undefined} title={pillTitle}>
          {pill}
          {set && onClear && <button type="button" aria-label="Clear" title="Clear" onClick={onClear}><IcX /></button>}
        </span>
        {pills.map((p) => (
          <span key={p.key} className="ed__pill" data-set title={p.label}>
            <span className="ed__pill-text">{p.label}</span>
            <button type="button" aria-label={`Remove ${p.label}`} title="Remove" onClick={p.onRemove}><IcX /></button>
          </span>
        ))}
        <textarea
        ref={field} className="ed__write-in" rows={1} autoFocus={autoFocus} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClear?.(); e.currentTarget.blur(); }
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
        }}
        />
      </div>
      <button type="button" className="btn btn--primary ed__send" aria-label="Send comment" title="Send (Enter)" disabled={!text.trim() && !optional} onClick={send}><IcUp /></button>
    </div>
  );
}

const STAGE = { open: ['todo', 'Waiting'], seen: ['current', 'Working on it'], done: ['done', 'Ready to review'], approved: ['done', 'Approved'] };
const ORDER = { done: 0, seen: 1, open: 1 };

// The comments not yet approved, ready to review first: the list's order.
export const openComments = (comments) => comments.filter((n) => n.status !== 'approved').sort((a, b) => (ORDER[a.status] ?? 1) - (ORDER[b.status] ?? 1));

// Each comment's number, 1 for the first one left; approved comments keep theirs, so a number never moves.
export const commentNumbers = (comments) => new Map([...comments].sort((a, b) => String(a.at).localeCompare(String(b.at))).map((n, i) => [n.id, i + 1]));

// Comments as a thread: each round's comment (the user, right) and the agent's reply (left), oldest first; a comment sent back
// keeps its earlier rounds in history.
export const chat = (comments) => comments.flatMap((n) => [...(n.history || []), n].flatMap((r, i) => [
  { key: `${n.id}-${i}`, you: true, body: r.text },
  ...(r.reply ? [{ key: `${n.id}-${i}r`, body: r.reply }] : []),
]));

// Messages in a thread, with action (e.g. a Comment button) beside the latest.
export const Messages = ({ msgs, action }) => msgs.map((m, i) => (
  <div key={m.key} className="ft-say" data-you={m.you || undefined}>
    <div className={`ft-msg ft-msg--${m.you ? 'you' : 'ai'}`}>{m.body}</div>
    {i === msgs.length - 1 && action}
  </div>
));

// The comments on a video or a brief: open ones (ready to review first), or with the archive button the approved ones
// (newest first). lead(n) shows what a comment is on (its number and moment, or the text it quotes); onReview (optional)
// plays a done one's change; lit (an id, or a list) highlights the comments pointed at elsewhere and scrolls to the
// first, onLit(id | null) tells which one the pointer is on; footer goes under the list (the add-a-comment field);
// onHide (optional) adds a button that hides the list.
export function Comments({ comments, focus, lit, onLit, onPick, onReview, onAction, lead, hint, footer, onHide, byTime }) {
  const [showArchived, setShowArchived] = useState(false);
  const archived = comments.filter((n) => n.status === 'approved').reverse();
  const open = byTime ? openComments(comments).sort((a, b) => a.t - b.t) : openComments(comments);
  const ready = open.filter((n) => n.status === 'done');
  const list = showArchived ? archived : open;
  const approveAll = !showArchived && ready.length > 1;
  const lits = [lit].flat(), box = useRef(null);
  const jump = list.find((n) => n.id === focus || lits.includes(n.id))?.id;
  useEffect(() => { box.current.querySelector(`[data-id="${jump}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [lit, focus]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="ed__comments" ref={box}>
      <div className="ed__comments-head">
        <span className="ed__count">{list.length} {showArchived ? 'archived' : list.length === 1 ? 'comment' : 'comments'}</span>
        <div className="spacer" />
        {approveAll && (
          <button type="button" className="ed__history" onClick={() => ready.forEach((n) => onAction({ approve: n.id }))}>Approve all</button>
        )}
        <button
          type="button" className="ed__history" aria-pressed={showArchived} onClick={() => setShowArchived(!showArchived)}
          title="Archived comments" aria-label="Show archived comments"
        ><IcArchive /></button>
        {onHide && <button type="button" className="ed__history" onClick={onHide} title="Hide comments" aria-label="Hide comments"><IcPanelClose /></button>}
      </div>
      {!list.length && (showArchived || hint) && <p className="flow-note">{showArchived ? 'Approved comments land here.' : hint}</p>}
      {list.length > 0 && (
        <ul>
          {list.map((n) => (
            <Comment key={n.id} n={n} focused={n.id === focus} lit={lits.includes(n.id)} onLit={onLit} onPick={onPick} onReview={onReview} onAction={onAction} lead={lead} />
          ))}
        </ul>
      )}
      {footer}
    </section>
  );
}

// One comment as a little chat: what it's on and its stage, the thread, a ready one's Approve and Watch change, and, while
// picked, a reply field (a reply opens a new round); Edit (while waiting: the text moves into that field) and Delete show
// on hover.
export function Comment({ n, focused, lit, onLit, onPick, onReview, onAction, lead }) {
  const [state, label] = STAGE[n.status] || STAGE.open;
  const [say, setSay] = useState(''); // the reply, or the comment's text being edited, in the one field
  const [edit, setEdit] = useState(false);
  const field = useRef(null);
  const pick = (e) => { if (!e.target.closest('button, textarea')) onPick(n); };
  const done = () => { setSay(''); setEdit(false); };
  const send = () => { const text = say.trim(); if (text) { onAction(edit ? { comment: { ...n, text } } : { sendBack: { id: n.id, text } }); done(); } };
  const startEdit = () => { setEdit(true); setSay(n.text); requestAnimationFrame(() => field.current?.focus()); };
  return (
    <li
      className="ed-comment" data-id={n.id} data-status={n.status} data-lit={lit || undefined} aria-current={focused || undefined} onClick={pick}
      onPointerEnter={onLit && (() => onLit(n.id))} onPointerLeave={onLit && (() => onLit(null))}
    >
      <div className="ed-comment__head">
        <button type="button" className="ed-comment__lead" onClick={() => onPick(n)}>{lead(n)}</button>
        <span className="ed-comment__stage"><Dot state={state} />{label}</span>
        {n.status !== 'approved' && (
          <span className="ed-comment__more">
            {n.status === 'open' && !n.edit && !edit && (
              <button type="button" className="ed-comment__act" title="Edit" aria-label="Edit comment" onClick={startEdit}><IcPen /></button>
            )}
            <button type="button" className="ed-comment__act" title="Delete" aria-label="Delete comment" onClick={() => onAction({ remove: n.id })}><IcX /></button>
          </span>
        )}
      </div>
      <div className="ft-thread"><Messages msgs={chat([n])} /></div>
      {n.status === 'done' && (
        <div className="ed-comment__acts">
          <button type="button" className="btn btn--mini btn--primary" onClick={() => onAction({ approve: n.id })}><IcCheck />Approve</button>
          {onReview && <button type="button" className="btn btn--mini" onClick={() => onReview(n)}><IcPlay />Watch change</button>}
        </div>
      )}
      {(focused || edit) && n.status !== 'approved' && (
        <div className="ed__add-row">
          <textarea
            ref={field} autoFocus className="field ed__add" rows={1} value={say} placeholder="Reply…" onChange={(e) => setSay(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
              if (e.key === 'Escape' && edit) { e.preventDefault(); done(); }
            }}
          />
          <button type="button" className="btn btn--primary ed__send" aria-label={edit ? 'Save edit' : 'Send reply'} title={edit ? 'Save (Enter)' : 'Send (Enter)'} disabled={!say.trim()} onClick={send}>{edit ? <IcCheck /> : <IcUp />}</button>
        </div>
      )}
    </li>
  );
}
