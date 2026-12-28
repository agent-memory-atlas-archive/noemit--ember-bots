import * as React from 'react';
import { useReducedMotion } from 'motion/react';
import { initialSmoothRevealLength, nextSmoothRevealLength } from '../lib/smoothStream';

/**
 * Smoothly reveals newly appended characters while `streaming` is true so bursty providers
 * (15–30 tokens per SSE packet) flow at 60fps instead of snapping in chunks.
 *
 * Settled messages, reduced-motion users, environments without requestAnimationFrame, and
 * non-prefix replacements render immediately.
 */
export function useSmoothStreamText(text: string, streaming: boolean): string {
  const reducedMotion = useReducedMotion();
  const hasRaf =
    typeof window !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function' &&
    typeof window.cancelAnimationFrame === 'function';
  const active = streaming && !reducedMotion && hasRaf;

  const [state, setState] = React.useState<{ displayed: number; committedText: string }>(() => ({
    displayed: active ? initialSmoothRevealLength(text, streaming) : text.length,
    committedText: text,
  }));
  const displayedRef = React.useRef(state.displayed);
  const targetRef = React.useRef(text);
  targetRef.current = text;

  const isAppend = text.startsWith(state.committedText);
  const effectiveLength = !active || !isAppend ? text.length : Math.min(state.displayed, text.length);

  React.useEffect(() => {
    if (!active || !isAppend) {
      displayedRef.current = text.length;
      setState((prev) =>
        prev.displayed === text.length && prev.committedText === text
          ? prev
          : { displayed: text.length, committedText: text }
      );
      return;
    }

    displayedRef.current = Math.min(displayedRef.current, text.length);
    if (displayedRef.current >= text.length) {
      setState((prev) =>
        prev.displayed === text.length && prev.committedText === text
          ? prev
          : { displayed: text.length, committedText: text }
      );
      return;
    }

    let rafId: number | null = null;
    let cancelled = false;
    let lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tick = (now: number) => {
      if (cancelled) return;
      const dt = now - lastTime;
      lastTime = now;
      const target = targetRef.current;
      const current = Math.min(displayedRef.current, target.length);
      const next = nextSmoothRevealLength(current, target, dt);
      displayedRef.current = next;
      setState({ displayed: next, committedText: target });
      if (next < target.length && !cancelled) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [active, isAppend, text]);

  return effectiveLength >= text.length ? text : text.slice(0, effectiveLength);
}
