import {
  destinationProviders,
  sharingBlock,
  type SharingHost,
  type SharingProvider,
} from './providerSharing';

export type ProviderAvailabilityEntry = {
  providerId: string;
  label: string;
  type: 'api_key' | 'oauth';
  /** Hosts that currently have a credential for this provider. */
  presentHosts: Array<{ host: SharingHost; provider: SharingProvider }>;
  /** Ready hosts that do NOT have a credential for this provider yet. */
  missingHosts: Array<{
    host: SharingHost;
    sourceHost: SharingHost;
    sourceProvider: SharingProvider;
    blockReason: string | null;
  }>;
};

export type ProviderAvailabilityGroup = {
  key: string;
  label: string;
  allInstances: boolean;
  entries: ProviderAvailabilityEntry[];
};

const KNOWN_PROVIDER_LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  'openai-codex': 'OpenAI Subscription',
  google: 'Google Gemini',
  'github-copilot': 'GitHub Copilot Subscription',
  'kimi-coding': 'Kimi Subscription',
  'opencode-go': 'OpenCode Go Subscription',
  openrouter: 'OpenRouter',
  deepinfra: 'DeepInfra',
  moonshotai: 'Moonshot AI',
  groq: 'Groq',
  mistral: 'Mistral',
  xai: 'xAI',
  'vercel-ai-gateway': 'Vercel AI Gateway',
  'vercel-token-pass': 'Vercel Token Pass',
};

export const providerLabelForId = (providerId: string, configName?: string): string =>
  configName?.trim() || KNOWN_PROVIDER_LABELS[providerId] || providerId;

/**
 * Group configured providers across connected instances:
 * 1. "All computers" (when >= 2 ready hosts and the provider is configured on every one)
 * 2. "Only <Host>" (providers configured on a single host)
 * 3. "On <Host A> & <Host B>" (providers configured on a partial subset of 3+ hosts)
 */
export function groupProvidersByAvailability(hosts: readonly SharingHost[]): ProviderAvailabilityGroup[] {
  const readyHosts = hosts.filter((host) => host.state === 'ready');
  if (readyHosts.length < 2) return [];

  const byId = new Map<
    string,
    {
      providerId: string;
      label: string;
      type: 'api_key' | 'oauth';
      presentHosts: Array<{ host: SharingHost; provider: SharingProvider }>;
    }
  >();

  for (const host of readyHosts) {
    for (const provider of host.providers) {
      if (!provider.hasCredential) continue;
      const existing = byId.get(provider.providerId);
      if (existing) {
        existing.presentHosts.push({ host, provider });
      } else {
        byId.set(provider.providerId, {
          providerId: provider.providerId,
          label: providerLabelForId(provider.providerId, provider.configIdentity?.name),
          type: provider.type,
          presentHosts: [{ host, provider }],
        });
      }
    }
  }

  const groups = new Map<string, ProviderAvailabilityGroup>();

  for (const item of byId.values()) {
    const presentIds = new Set(item.presentHosts.map((entry) => entry.host.endpoint.id));
    const allInstances = presentIds.size === readyHosts.length;

    // Pick the best shareable source host (prefer stored & shareable).
    const preferredSource =
      item.presentHosts.find((entry) => entry.provider.shareable && entry.provider.source === 'stored') ??
      item.presentHosts[0]!;

    const missingHosts = allInstances
      ? []
      : readyHosts
          .filter((host) => !presentIds.has(host.endpoint.id))
          .filter((host) => !destinationProviders(preferredSource.provider, host)[0]?.hasCredential)
          .map((host) => ({
            host,
            sourceHost: preferredSource.host,
            sourceProvider: preferredSource.provider,
            blockReason: sharingBlock(preferredSource.provider, host, false),
          }));

    const key = allInstances
      ? '__all__'
      : item.presentHosts.map((entry) => entry.host.endpoint.id).sort().join('::');

    const label = allInstances
      ? 'All computers'
      : item.presentHosts.length === 1
        ? `Only ${item.presentHosts[0]!.host.endpoint.label}`
        : `On ${item.presentHosts.map((entry) => entry.host.endpoint.label).join(' & ')}`;

    const entry: ProviderAvailabilityEntry = {
      providerId: item.providerId,
      label: item.label,
      type: item.type,
      presentHosts: item.presentHosts,
      missingHosts,
    };

    const existingGroup = groups.get(key);
    if (existingGroup) {
      existingGroup.entries.push(entry);
    } else {
      groups.set(key, { key, label, allInstances, entries: [entry] });
    }
  }

  const hostOrder = new Map(readyHosts.map((host, index) => [host.endpoint.id, index]));

  return [...groups.values()]
    .map((group) => ({
      ...group,
      entries: [...group.entries].sort((a, b) => a.label.localeCompare(b.label)),
    }))
    .sort((a, b) => {
      if (a.allInstances !== b.allInstances) return a.allInstances ? -1 : 1;
      const aFirst = hostOrder.get(a.entries[0]?.presentHosts[0]?.host.endpoint.id ?? '') ?? 999;
      const bFirst = hostOrder.get(b.entries[0]?.presentHosts[0]?.host.endpoint.id ?? '') ?? 999;
      if (aFirst !== bFirst) return aFirst - bFirst;
      return a.label.localeCompare(b.label);
    });
}
