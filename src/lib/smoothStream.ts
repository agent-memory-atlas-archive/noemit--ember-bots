/**
 * Pure catch-up pacing for streaming text so chunky provider bursts (e.g. 15–30 tokens at once)
 * reveal smoothly at display refresh rate without falling behind or splitting emojis.
 */

const CATCHUP_WINDOW_MS = 110;
const FAST_CATCHUP_WINDOW_MS = 70;
const FAST_BACKLOG_CHARS = 500;
const MIN_CHARS_PER_FRAME = 2;
const SNAP_TAIL_CHARS = 3;

/**
 * Initial revealed length on mount:
 * - Settled text (not streaming) or already-long in-progress text (switching back to a live chat)
 *   appears immediately at full length.
 * - A fresh streaming message's first small burst (<= 160 chars) starts at 0 so it glides in.
 */
export const initialSmoothRevealLength = (text: string, streaming: boolean): number => {
  if (!streaming) return text.length;
  return text.length <= 160 ? 0 : text.length;
};

/**
 * Compute the next revealed character count after `dtMs` milliseconds.
 * Never splits a UTF-16 surrogate pair.
 */
export const nextSmoothRevealLength = (
  displayedLength: number,
  targetText: string,
  dtMs: number
): number => {
  const targetLen = targetText.length;
  if (displayedLength >= targetLen) return targetLen;
  const remaining = targetLen - displayedLength;
  if (remaining <= SNAP_TAIL_CHARS) return targetLen;

  const clampedDt = Math.min(Math.max(dtMs, 8), 50);
  const windowMs = remaining > FAST_BACKLOG_CHARS ? FAST_CATCHUP_WINDOW_MS : CATCHUP_WINDOW_MS;
  const step = Math.max(MIN_CHARS_PER_FRAME, Math.ceil((remaining * clampedDt) / windowMs));
  let next = Math.min(targetLen, displayedLength + step);

  // Never cut between a UTF-16 high surrogate and its low surrogate (e.g. emoji).
  if (next < targetLen) {
    const code = targetText.charCodeAt(next - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      next += 1;
    }
  }
  return next;
};
