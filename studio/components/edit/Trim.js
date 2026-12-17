'use client';
// The part of its source a media clip plays, in the inspector: the whole source as two strips (frames, waveform) with
// the part it plays as a selection over both to drag (its edges, or its middle to slide). A video's picture above them
// shows the frame under the edge being dragged, and the part as it plays (looping, at the clip's speed). Letting go
// saves the new cut (onApply({ in, dur }): the server keeps what follows in sync) and plays it. As on the timeline, the
// strips zoom (pinch or ⌘-scroll, then scroll sideways) and the pointer over them skims: the picture shows that frame
// under a faint line.
import { useEffect, useRef, useState } from 'react';
import { clock } from '../../lib/client/format.js';
import { useZoom } from '../../lib/client/hooks.js';
import { IcPause, IcPlay } from '../icons.js';
import Film from '../Film.js';
import Wave from '../Wave.js';

const MIN = 0.1;
const PX_PER_FRAME = 12, FPS = 30, MAX_PX = 16000; // the closest zoom: a tick per frame (at 30 fps), within a canvas's reach

export default function Trim({ clip, src, saved, onApply }) {
  const mediaRef = useRef(null), barRef = useRef(null), stripRef = useRef(null), loop = useRef(null), held = useRef(false);
  const [len, setLen] = useState(0); // the source's length (s)
  const [zoom] = useZoom(barRef, { dur: len, max: () => Math.min(len * FPS * PX_PER_FRAME, MAX_PX) / barRef.current.clientWidth });
  const [skim, setSkim] = useState(null);
  const out0 = clip.in + (clip.end - clip.at) * clip.rate;
  const [sel, setSel] = useState([clip.in, out0]);
  const [playing, setPlaying] = useState(false);
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => { if (!held.current) setSel([clip.in, out0]); }, [clip.in, out0]); // changed elsewhere (a trim on the timeline, undo)

  // Plays from `from` to b, then loops a–b, until paused.
  const playRange = (a, b, from = a) => {
    const m = mediaRef.current;
    if (!m) return;
    m.playbackRate = clip.rate || 1;
    m.currentTime = from;
    loop.current = [a, b];
    m.play().then(() => setPlaying(true)).catch(() => {});
  };
  const show = (t) => { const m = mediaRef.current; if (m) { m.pause(); m.currentTime = t; } };
  const drag = (mode) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    const r = stripRef.current.getBoundingClientRect(), x0 = e.clientX, [a0, b0] = sel;
    held.current = true;
    setSkim(null);
    mediaRef.current?.pause();
    const onMove = (ev) => {
      const dt = ((ev.clientX - x0) / r.width) * len;
      let a = a0, b = b0;
      if (mode === 'start') a = Math.min(Math.max(0, a0 + dt), b0 - MIN);
      if (mode === 'end') b = Math.max(Math.min(len, b0 + dt), a0 + MIN);
      if (mode === 'move') { const d = Math.min(Math.max(dt, -a0), len - b0); a = a0 + d; b = b0 + d; }
      setSel([a, b]);
      show(mode === 'end' ? b : a);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
      held.current = false;
      const [a, b] = selRef.current;
      if (Math.abs(a - a0) < 1e-3 && Math.abs(b - b0) < 1e-3) return;
      onApply({ in: +a.toFixed(3), dur: +((b - a) / clip.rate).toFixed(3) });
      playRange(a, b, mode === 'end' ? Math.max(a, b - 1.5) : a);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const play = () => { if (playing) { mediaRef.current?.pause(); setPlaying(false); } else playRange(sel[0], sel[1]); };
  // Skimming, with nothing held or playing: the picture shows the frame under the pointer, back at the part's start after.
  const onSkim = (e) => {
    if (e.buttons || playing || !len) return;
    const r = stripRef.current.getBoundingClientRect(), x = Math.min(len, Math.max(0, ((e.clientX - r.left) / r.width) * len));
    setSkim(x);
    show(x);
  };
  const endSkim = () => { if (skim == null) return; setSkim(null); if (!playing) show(selRef.current[0]); };
  const onTime = () => { const m = mediaRef.current, l = loop.current; if (l && !m.paused && m.currentTime >= l[1]) m.currentTime = l[0]; };

  const pct = (t) => `${(len ? t / len : 0) * 100}%`;
  const isVideo = clip.type === 'video';
  return (
    <div className="trim insp__wide">
      {isVideo
        ? <video ref={mediaRef} className="trim__pic" src={src} preload="auto" playsInline muted={!!clip.mute} onLoadedMetadata={(e) => { setLen(e.currentTarget.duration); e.currentTarget.currentTime = sel[0]; }} onTimeUpdate={onTime} onPause={() => setPlaying(false)} />
        : <audio ref={mediaRef} src={src} preload="auto" onLoadedMetadata={(e) => setLen(e.currentTarget.duration)} onTimeUpdate={onTime} onPause={() => setPlaying(false)} />}
      <div className="trim__bar" ref={barRef} data-video={isVideo || undefined} onPointerMove={onSkim} onPointerLeave={endSkim}>
        <div className="trim__strip" ref={stripRef} style={{ width: `${zoom * 100}%` }}>
          {isVideo && <Film className="trim__film" src={src} sprites={saved?.sprites} />}
          <Wave className="trim__wave" src={src} peaks={saved?.peaks} />
          {len > 0 && (
            <div className="trim__sel" style={{ left: pct(sel[0]), width: pct(sel[1] - sel[0]) }} onPointerDown={drag('move')} title="Drag to slide">
              <span className="trim__edge trim__edge--start" onPointerDown={drag('start')} title="Drag to change where it starts" />
              <span className="trim__edge trim__edge--end" onPointerDown={drag('end')} title="Drag to change where it ends" />
            </div>
          )}
          {skim != null && <div className="tl-skim" style={{ left: pct(skim) }} />}
        </div>
      </div>
      <div className="trim__row">
        <button type="button" className="btn btn--mini btn--icon" onClick={play} aria-label={playing ? 'Pause' : 'Play this part'}>{playing ? <IcPause /> : <IcPlay />}</button>
        <span className="trim__meta">{clock(sel[0], true)}–{clock(sel[1], true)} of {clock(len, true)}</span>
      </div>
    </div>
  );
}
