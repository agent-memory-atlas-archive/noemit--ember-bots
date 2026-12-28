import { describe, expect, test } from 'bun:test';
import { initialSmoothRevealLength, nextSmoothRevealLength } from '../src/lib/smoothStream';

describe('smooth streaming text pacing', () => {
  test('settled text and long mid-stream text appear immediately, while a fresh first burst glides in', () => {
    expect(initialSmoothRevealLength('Hello world', false)).toBe(11);
    expect(initialSmoothRevealLength('Hello world', true)).toBe(0);
    const longExisting = 'a'.repeat(300);
    expect(initialSmoothRevealLength(longExisting, true)).toBe(300);
  });

  test('reveals chunky bursts progressively and catches up within a few frames', () => {
    const chunk = 'Here are twenty tokens arriving all at once from a chunky provider response.';
    let revealed = 0;
    let frames = 0;
    while (revealed < chunk.length && frames < 30) {
      const next = nextSmoothRevealLength(revealed, chunk, 16);
      expect(next).toBeGreaterThan(revealed);
      expect(next).toBeLessThanOrEqual(chunk.length);
      revealed = next;
      frames += 1;
    }
    expect(revealed).toBe(chunk.length);
    // Should take multiple frames (smooth) but finish quickly (< 25 frames / ~400ms).
    expect(frames).toBeGreaterThan(3);
    expect(frames).toBeLessThan(25);
  });

  test('never splits UTF-16 surrogate pairs (emojis)', () => {
    const text = 'ab🚀cd';
    // At index 2 we hit high surrogate of 🚀 (indices 2 and 3); step of 1 from 1 or 2 must not land on 3.
    const next = nextSmoothRevealLength(1, text, 16);
    expect(next).not.toBe(3);
  });
});
