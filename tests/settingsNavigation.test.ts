import { describe, expect, test } from 'bun:test';
import { SETTINGS_SECTIONS, settingsSection } from '../src/lib/settingsNavigation';
describe('Settings destinations', () => {
  test('keeps old navigation entrypoints useful without a General junk drawer', () => {
    expect(settingsSection('general')).toBe('appearance');
    expect(settingsSection('computers')).toBe('instances');
    expect(settingsSection('unknown')).toBe('providers');
  });
  test('has seven real destinations, including instances, usage, and updates', () => {
    expect(SETTINGS_SECTIONS).toHaveLength(7);
    expect(SETTINGS_SECTIONS.find(section => section.id === 'instances')?.label).toBe('Instances');
    expect(SETTINGS_SECTIONS.find(section => section.id === 'usage')?.label).toBe('Usage');
    expect(SETTINGS_SECTIONS.find(section => section.id === 'updates')?.label).toBe('Updates');
    for (const section of SETTINGS_SECTIONS) expect(settingsSection(section.id)).toBe(section.id);
  });
});
