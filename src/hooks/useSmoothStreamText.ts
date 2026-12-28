import * as React from 'react';
import { useReducedMotion } from 'motion/react';
import { initialSmoothRevealLength, nextSmoothRevealLength } from '../lib/smoothStream';

/**
 * Smoothly reveals newly appended characters while `streaming` is true so bursty providers
 * (15–30 tokens per SSE packet) flow at 60fps instead of snapping in chunks.
 *
 * Settled messages, reduced-motion users, and non-prefix replacements render immediately.
 */
export function useSmoothStreamText(text: string, streaming: boolean): string {
  const reducedMotion = useReducedMotion();
  const [displayedLength, setDisplayedLength] = React.useState<number>(() =>
    reducedMotion ? text.length : initialSmoothRevealLength(text, streaming)
  );
  const lastTextRef = React.useRef(text);
  const targetRef = React.useRef(text);
  targetRef.current = text;

  const active = streaming && !reducedMotion;

  // If streaming ended, reduced motion turned on, or the text was replaced (not a pure append),
  // snap immediately so settled or reconciled transcripts never lag or show stale prefixes.
  const previousText = lastTextRef.current;
  const isAppend = text.startsWith(previousText);
  lastTextRef.current = text;

  const effectiveLength = !active || !isAppend ? text.length : Math.min(displayedLength, text.length);

  React.useEffect(() => {
    if (!active) {
      setDisplayedLength(text.length);
      return;
    }
    if (!isAppend) {
      setDisplayedLength(text.length);
      return;
    }
    if (effectiveLength >= text.length) return;

    let rafId: number | null = null;
    let lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tick = (now: number) => {
      const dt = now - lastTime;
      lastTime = now;
      let done = false;
      setDisplayedLength((prev) => {
        const target = targetRef.current;
        const clampedPrev = Math.min(prev, target.length);
        const next = nextSmoothRevealLength(clampedPrev, target, dt);
        if (next >= target.length) done = true;
        return next;
      });
      if (!done) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [active, isAppend, text.length, effectiveLength]);

  return effectiveLength >= text.length ? text : text.slice(0, effectiveLength);
}
