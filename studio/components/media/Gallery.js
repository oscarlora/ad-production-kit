'use client';
// The media library: masonry grid, filter bar, multi-select actions, video scrub, audio waves, and the viewer.
// With `swipe`, the Swipe page: only the swipe items (ads to replicate), each with the ads made from it.
// `?ids=00012,00045` shows just those assets (swipe items too), in that order: how the agent shows a search's picks.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiBase, getJson, mediaPath, mediaUrl, openFile } from '../../lib/client/api.js';
import { clock } from '../../lib/client/format.js';
import { masonry, useBrandData, useColumns } from '../../lib/client/hooks.js';
import { BarSelect, Bars, LoadError, SORTS } from '../BrandPage.js';
import { IcCopy, IcDl, IcFile, IcFolder, IcFrame, IcFull, IcLink, IcSpark, IcUser } from '../icons.js';
import { sheetsOf } from '../Player.js';
import Thumb from '../Thumb.js';
import Wave from '../Wave.js';
import MediaViewer from './MediaViewer.js';

// A card's width / height: the file's, kept between 1:2 and 2:1; audio is a wide strip.
const ratioOf = (r) => {
  if (r.file?.type === 'audio') return 1.5;
  const w = r.file?.width, h = r.file?.height;
  return w && h ? Math.min(2, Math.max(0.5, w / h)) : 1;
};

function matches(r, filters) {
  if (filters.type && r.file?.type !== filters.type) return false;
  if (filters.source && (r.source?.kind || 'upload') !== filters.source) return false;
  if (filters.orientation && r.file?.orientation !== filters.orientation) return false;
  if (filters.person === '?' ? !(r.unknown_people || []).length : (filters.person && !(r.people || []).includes(filters.person))) return false;
  if (filters.q) {
    const q = filters.q.toLowerCase();
    const hay = [
      r.file?.name,
      (r.tags || []).join(' '),
      (r.products || []).join(' '),
      (r.people || []).join(' '),
      r.analysis,
      r.transcript?.text,
      (r.unknown_people || []).map((u) => u.description).join(' '),
    ].join(' ').toLowerCase();
    if (!q.split(/\s+/).every((t) => hay.includes(t))) return false;
  }
  return true;
}

function Card({ ws, brand, rec, selected, onToggleSel, onOpen, actions, label }) {
  const t = rec.file?.type;
  const sprites = t === 'video' && rec.sprites && { ...rec.sprites, urls: sheetsOf(rec.sprites).map((s) => mediaUrl(ws, brand, s)) };
  const pills = [
    ['Open full screen', IcFull, onOpen],
    ['Use as reference', IcLink, () => actions.copyRef([rec.id])],
    ['Download', IcDl, () => actions.download([rec])],
    ['Copy file name', IcCopy, () => actions.copyName(rec)],
    ['Reveal', IcFolder, () => actions.open(rec, 'reveal')],
  ];
  return (
    <div className={`media-frame g-card${selected ? ' sel' : ''}`} style={{ aspectRatio: ratioOf(rec) }}>
      <button
        type="button" className="g-card__open" aria-label={`Open ${rec.file?.name || rec.id}`} onClick={onOpen}
      >
        {t === 'audio'
          ? <Wave src={mediaUrl(ws, brand, rec.file.name)} peaks={mediaUrl(ws, brand, `_catalog/peaks/${rec.id}.json`)} />
          : <Thumb src={mediaUrl(ws, brand, `_catalog/thumbs/${rec.id}.jpg`)} sprites={sprites} dur={rec.file.duration || 0} ratio={ratioOf(rec)} />}
        <span className="g-card__meta">
          <span className="nm">{label ?? rec.file?.name ?? ''}</span>
          {rec.file?.duration != null && <span className="dur">{clock(rec.file.duration)}</span>}
        </span>
      </button>
      <button type="button" className="g-check check" aria-pressed={selected} aria-label="Select" onClick={() => onToggleSel(rec.id)} />
      <div className="g-card__pills">
        {pills.map(([title, Icon, fn]) => (
          <button key={title} type="button" className="g-pill" title={title} aria-label={title} onClick={fn}><Icon /></button>
        ))}
      </div>
    </div>
  );
}

export default function Gallery({ ws, brand, swipe = false }) {
  const { data, setData, error, load, updatedAt } = useBrandData(ws, brand, 'media');
  const [filters, setFilters] = useState({ q: '', type: '', source: '', person: '', orientation: '', sort: 'new' });
  const [sel, setSel] = useState(() => new Set());
  const [viewerId, setViewerId] = useState(null);
  const [sideOpen, setSideOpen] = useState(true);
  const [toastMsg, setToastMsg] = useState('');
  const toastTimer = useRef(null);
  const [ids, setIds] = useState(null);
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get('ids');
    if (v) setIds(v.split(',').map((x) => x.trim()).filter(Boolean));
  }, []);
  const showAll = () => {
    const u = new URL(window.location.href);
    u.searchParams.delete('ids');
    window.history.replaceState(null, '', u);
    setIds(null);
  };

  const toast = useCallback((m) => {
    setToastMsg(m);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(''), 1800);
  }, []);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const records = useMemo(() => {
    const all = data?.records || [];
    if (!ids) return all.filter((r) => !!r.swipe === swipe);
    const byId = new Map(all.map((r) => [r.id, r]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  }, [data, swipe, ids]);
  const madeFrom = data?.swipedBy || {};
  const view = useMemo(() => {
    const v = records.filter((r) => matches(r, filters));
    if (!ids) v.sort((a, b) => (filters.sort === 'old' ? String(a.id).localeCompare(String(b.id)) : String(b.id).localeCompare(String(a.id))));
    return v;
  }, [records, filters, ids]);

  const persons = useMemo(() => {
    const s = new Set();
    records.forEach((r) => (r.people || []).forEach((p) => s.add(p)));
    return [...s].sort();
  }, [records]);

  const n = useColumns();
  const columns = useMemo(() => masonry(view, n, (r) => 1 / ratioOf(r)), [view, n]);

  const actions = useMemo(() => ({
    // Each file's reference link, all copied at once (one per line).
    copyRef: async (ids) => {
      try {
        const rs = await Promise.all(ids.map((id) => getJson(`${apiBase(ws, brand)}/presign?id=${encodeURIComponent(id)}`)));
        await navigator.clipboard.writeText(rs.map((r) => new URL(r.url, window.location.origin).href).join('\n'));
        toast(rs[0].local ? rs[0].message : ids.length > 1 ? `Copied ${ids.length} reference links` : 'Copied reference link');
      } catch (e) { toast(String(e.message || e)); }
    },
    // One file at a time, a beat apart: clicks in a row start only the first download.
    download: async (recs) => {
      for (const [i, rec] of recs.entries()) {
        if (i) await new Promise((r) => setTimeout(r, 400));
        const a = document.createElement('a');
        a.href = `${mediaUrl(ws, brand, rec.file?.name)}&dl=1`;
        a.download = rec.file?.name || '';
        a.click();
      }
    },
    copyName: async (rec) => {
      try { await navigator.clipboard.writeText(rec.file?.name || ''); toast('Copied file name'); } catch {}
    },
    open: (rec, mode) =>
      openFile(ws, brand, mediaPath(rec.file?.name), mode)
        .then(() => toast(mode === 'open' ? 'Opened' : 'Revealed'))
        .catch((e) => toast(String(e.message || e))),
  }), [ws, brand, toast]);

  const toggleSel = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const eachSelected = (fn) => [...sel].forEach((id) => { const r = records.find((x) => x.id === id); if (r) fn(r); });

  const nav = useCallback((d) => {
    setViewerId((cur) => {
      const i = view.findIndex((r) => r.id === cur);
      return i < 0 ? cur : view[(i + d + view.length) % view.length].id;
    });
  }, [view]);

  const onSaved = (rec) => {
    if (!rec) return;
    setData((d) => (d ? { ...d, records: d.records.map((r) => (r.id === rec.id ? rec : r)) } : d));
  };

  const setF = (k, v) => setFilters((f) => ({ ...f, [k]: v }));
  const viewerRec = viewerId != null ? records.find((r) => r.id === viewerId) : null;

  return (
    <div>
      <Bars
        ws={ws} brand={brand} current={swipe ? 'swipe' : 'media'} count={data ? (ids ? `${view.length} picked` : `${view.length} of ${records.length} ${swipe ? 'swipe items' : 'assets'}`) : 'Loading'} updatedAt={updatedAt}
        search={sel.size === 0 && <input className="input bar__search" placeholder={swipe ? 'Search swipe' : 'Search media'} aria-label={swipe ? 'Search swipe' : 'Search media'} value={filters.q} onChange={(e) => setF('q', e.target.value)} />}
      >
        {sel.size > 0 ? (
          <>
            <span className="bar__count">{sel.size} selected</span>
            <button type="button" className="btn" onClick={() => actions.copyRef([...sel])}>Use</button>
            <button type="button" className="btn" onClick={() => actions.download(records.filter((r) => sel.has(r.id)))}>Download</button>
            <button type="button" className="btn" onClick={() => eachSelected((r) => actions.open(r, 'reveal'))}>Reveal</button>
            <button type="button" className="btn" onClick={() => setSel(new Set())}>Clear</button>
          </>
        ) : (
          <>
            <BarSelect label="Type" icon={IcFile} value={filters.type} onChange={(v) => setF('type', v)} options={[['', 'Any type'], ['image', 'Images'], ['video', 'Videos'], ['audio', 'Audio']]} />
            <BarSelect label="Source" icon={IcSpark} value={filters.source} onChange={(v) => setF('source', v)} options={[['', 'Any source'], ['link', 'Link'], ['upload', 'Upload'], ['generated', 'Generated']]} />
            <BarSelect label="Person" icon={IcUser} value={filters.person} onChange={(v) => setF('person', v)} options={[['', 'Anyone'], ['?', 'Unidentified'], ...persons.map((p) => [p, p])]} />
            <BarSelect label="Ratio" icon={IcFrame} value={filters.orientation} onChange={(v) => setF('orientation', v)} options={[['', 'Any ratio'], ['portrait', 'Portrait'], ['landscape', 'Landscape'], ['square', 'Square']]} />
            {ids ? <button type="button" className="btn" onClick={showAll}>Show all</button> : <BarSelect label="Sort" value={filters.sort} onChange={(v) => setF('sort', v)} options={SORTS} />}
          </>
        )}
      </Bars>

      {error && <LoadError what="the media catalog" error={error} onRetry={load} />}

      <div className="grid-page">
        {!error && data && view.length === 0 && <div className="empty-state">{swipe && !records.length ? 'No swipe items yet. Add them with catalog-media --swipe.' : 'No media matches these filters.'}</div>}
        <div className="masonry">
          {columns.map((col, ci) => (
            <div className="masonry__col" key={ci}>
              {col.map((r) => (
                <Card
                  key={r.id}
                  ws={ws} brand={brand} rec={r}
                  selected={sel.has(r.id)}
                  onToggleSel={toggleSel}
                  onOpen={() => setViewerId(r.id)}
                  actions={actions}
                  label={swipe ? (madeFrom[r.id] ? `Ads ${madeFrom[r.id].join(', ')}` : 'To swipe') : undefined}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      {viewerRec && (
        <MediaViewer
          ws={ws} brand={brand} rec={viewerRec}
          sideOpen={sideOpen}
          onToggleSide={() => setSideOpen((o) => !o)}
          onNav={nav}
          onClose={() => setViewerId(null)}
          onSaved={onSaved}
          actions={actions}
          toast={toast}
        />
      )}

      <div className={`toast${toastMsg ? ' show' : ''}`}>{toastMsg}</div>
    </div>
  );
}
