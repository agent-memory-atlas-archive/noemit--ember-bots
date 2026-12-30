import { describe, expect, test } from 'bun:test';
import { groupProvidersByAvailability } from '../src/lib/providerGroups';
import type { SharingHost } from '../src/lib/providerSharing';

const makeHost = (
  id: string,
  label: string,
  providers: SharingHost['providers'],
  state: SharingHost['state'] = 'ready'
): SharingHost => ({
  endpoint: { id, label, url: 'http://127.0.0.1:3002', token: 'tok' },
  state,
  providers,
});

describe('groupProvidersByAvailability', () => {
  test('returns empty when fewer than 2 ready hosts exist', () => {
    const one = makeHost('pi:local', 'This computer', [
      { providerId: 'anthropic', type: 'api_key', shareable: true, hasCredential: true, source: 'stored' },
    ]);
    expect(groupProvidersByAvailability([one])).toEqual([]);
  });

  test('groups into All computers, Only <Host>, and subset groups with missingHosts', () => {
    const local = makeHost('pi:local', 'This computer', [
      { providerId: 'anthropic', type: 'api_key', shareable: true, hasCredential: true, source: 'stored' },
      { providerId: 'openai', type: 'api_key', shareable: true, hasCredential: true, source: 'stored' },
      { providerId: 'google', type: 'api_key', shareable: true, hasCredential: false, source: 'missing' },
    ]);
    const sandbox = makeHost('pi:sandbox', 'Research Sandbox', [
      { providerId: 'anthropic', type: 'api_key', shareable: true, hasCredential: true, source: 'stored' },
      { providerId: 'openai', type: 'api_key', shareable: true, hasCredential: false, source: 'missing' },
      { providerId: 'google', type: 'api_key', shareable: true, hasCredential: true, source: 'stored' },
    ]);
    const tower = makeHost('pi:tower', 'Tower', [
      { providerId: 'anthropic', type: 'api_key', shareable: true, hasCredential: true, source: 'stored' },
      { providerId: 'openai', type: 'api_key', shareable: true, hasCredential: true, source: 'stored' },
      { providerId: 'google', type: 'api_key', shareable: true, hasCredential: false, source: 'missing' },
    ]);

    const groups = groupProvidersByAvailability([local, sandbox, tower]);
    expect(groups.map((g) => g.label)).toEqual([
      'All computers',
      'On This computer & Tower',
      'Only Research Sandbox',
    ]);

    // All computers: Anthropic has no missing hosts.
    expect(groups[0]!.allInstances).toBe(true);
    expect(groups[0]!.entries[0]!.providerId).toBe('anthropic');
    expect(groups[0]!.entries[0]!.missingHosts).toEqual([]);

    // On This computer & Tower: OpenAI is missing on Research Sandbox.
    expect(groups[1]!.entries[0]!.providerId).toBe('openai');
    expect(groups[1]!.entries[0]!.missingHosts.map((m) => m.host.endpoint.id)).toEqual(['pi:sandbox']);

    // Only Research Sandbox: Google Gemini is missing on This computer and Tower.
    expect(groups[2]!.entries[0]!.providerId).toBe('google');
    expect(groups[2]!.entries[0]!.missingHosts.map((m) => m.host.endpoint.id)).toEqual(['pi:local', 'pi:tower']);
  });
});
