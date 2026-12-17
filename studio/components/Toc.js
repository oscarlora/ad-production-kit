'use client';
// A floating "on this page" list, bottom right, for a long checklist step: groups of items (id: the element it scrolls
// to, label, status: done, todo or empty), the one in view lit. Its header (title, note) folds it away, remembered per name.
import { useEffect, useState } from 'react';
import { useStored } from '../lib/client/hooks.js';
import { IcCheck, IcUp } from './icons.js';

export default function Toc({ name, title, note, groups }) {
  const [open, setOpen] = useStored(`ad-production-kit-studio:toc:${name}`, true);
  const [lit, setLit] = useState(null);
  const ids = groups.flatMap((g) => g.items.map((i) => i.id)).join('\n');
  // Lit: the first item that crosses the band from just under the bar to the middle of the window.
  useEffect(() => {
    const els = ids.split('\n').map((id) => document.getElementById(id)).filter(Boolean), on = new Set();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) (e.isIntersecting ? on.add(e.target) : on.delete(e.target));
      const first = els.find((el) => on.has(el));
      if (first) setLit(first.id);
    }, { rootMargin: '-80px 0px -50% 0px' });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids]);
  const go = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <nav className={`toc${open ? ' toc--open' : ''}`} aria-label={title}>
      <button type="button" className="toc__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{title}</span>{note && <small>{note}</small>}<IcUp />
      </button>
      {open && (
        <div className="toc__body">
          {groups.map((g) => (
            <div key={g.label} className="toc__group">
              <div className="eyebrow">{g.label}</div>
              {g.items.map((i) => (
                <button key={i.id} type="button" className="toc__item" aria-current={lit === i.id || undefined} onClick={() => go(i.id)}>
                  <span className="toc__mark" data-s={i.status}>{i.status === 'done' && <IcCheck />}</span>{i.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </nav>
  );
}
