export const SESSION_WINDOW_PROMPT_THRESHOLD = 10;
export const SESSION_WINDOW_THREE_DAYS_HOURS = 72;

export const shouldShowSessionWindowPrompt = (input: {
  settingsLoaded: boolean;
  onboardingOpen: boolean;
  settingsOpen: boolean;
  sessionWindowHours: number;
  promptSeen?: boolean;
  activeSessionCount: number;
}): boolean =>
  input.settingsLoaded &&
  !input.onboardingOpen &&
  !input.settingsOpen &&
  input.sessionWindowHours === 0 &&
  !input.promptSeen &&
  input.activeSessionCount > SESSION_WINDOW_PROMPT_THRESHOLD;
