import { describe, expect, test } from 'bun:test';
import { DEFAULT_SETTINGS } from '../src/hooks/useEmberSettings';
import {
  SESSION_WINDOW_PROMPT_THRESHOLD,
  SESSION_WINDOW_THREE_DAYS_HOURS,
  shouldShowSessionWindowPrompt,
} from '../src/lib/sessionWindowPrompt';
import { SESSION_WINDOWS } from '../src/types';

describe('session window default & one-time >10 chats prompt', () => {
  test('defaults to All time (0) and includes Last 3 days (72h) in SESSION_WINDOWS', () => {
    expect(DEFAULT_SETTINGS.sessionWindowHours).toBe(0);
    expect(DEFAULT_SETTINGS.sessionWindowPromptSeen).toBe(false);
    expect(SESSION_WINDOWS.some((w) => w.hours === SESSION_WINDOW_THREE_DAYS_HOURS && w.label === 'Last 3 days')).toBe(
      true
    );
  });

  test('triggers only once when settings are loaded, on All time, and active chats exceed 10', () => {
    const base = {
      settingsLoaded: true,
      onboardingOpen: false,
      settingsOpen: false,
      sessionWindowHours: 0,
      promptSeen: false,
      activeSessionCount: SESSION_WINDOW_PROMPT_THRESHOLD + 1,
    };

    expect(shouldShowSessionWindowPrompt(base)).toBe(true);
    expect(shouldShowSessionWindowPrompt({ ...base, activeSessionCount: SESSION_WINDOW_PROMPT_THRESHOLD })).toBe(false);
    expect(shouldShowSessionWindowPrompt({ ...base, promptSeen: true })).toBe(false);
    expect(shouldShowSessionWindowPrompt({ ...base, sessionWindowHours: 72 })).toBe(false);
    expect(shouldShowSessionWindowPrompt({ ...base, settingsLoaded: false })).toBe(false);
    expect(shouldShowSessionWindowPrompt({ ...base, onboardingOpen: true })).toBe(false);
    expect(shouldShowSessionWindowPrompt({ ...base, settingsOpen: true })).toBe(false);
  });
});
