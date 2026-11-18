'use client';
// A library file's picture, filling its box: the thumbnail, and for a video with a sprite sheet the frame under the
// pointer as it moves across (a scrub), drawn to cover the box (ratio: the box's width / height).
import { useState } from 'react';
import { spriteCell } from './Player.js';

export default function Thumb({ src, sprites, dur = 0, ratio = 1 }) {
  const [x, setX] = useState(0); // the pointer across it, 0–1
  const fr = sprites?.frameW && sprites.frameH ? sprites.frameW / sprites.frameH : ratio, wide = fr > ratio;
  const size = wide ? { height: '100%', width: `${(fr / ratio) * 100}%`, left: `${50 - (fr / ratio) * 50}%`, top: 0 } : { width: '100%', height: `${(ratio / fr) * 100}%`, top: `${50 - (ratio / fr) * 50}%`, left: 0 };
  return (
    <span className="thumb" onPointerMove={sprites ? (e) => { const r = e.currentTarget.getBoundingClientRect(); setX(Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width))); } : undefined}>
      <img loading="lazy" src={src} alt="" />
      {sprites && <span className="thumb__scrub" style={{ ...size, ...spriteCell(sprites, x * dur, dur) }} />}
    </span>
  );
}
