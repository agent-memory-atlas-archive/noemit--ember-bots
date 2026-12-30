import * as React from 'react';
import { CheckCircle2, Loader2, Share2 } from 'lucide-react';
import { Button } from './ui/button';
import {
  groupProvidersByAvailability,
  type ProviderAvailabilityEntry,
} from '../lib/providerGroups';
import {
  destinationProviders,
  parseSharingProviders,
  runProviderShare,
  sharingCandidates,
  type ModelRefreshOptions,
  type ShareTarget,
  type SharingHost,
} from '../lib/providerSharing';
import type { Instance, PiEndpoint } from '../types';

type Props = {
  endpoints: PiEndpoint[];
  instances: Instance[];
  onProviderChange?: (id: string, options?: ModelRefreshOptions) => Promise<unknown> | void;
  onSelectEndpoint?: (id: string) => void;
};

export default function ProvidersOverview({
  endpoints,
  instances,
  onProviderChange,
  onSelectEndpoint,
}: Props) {
  const candidates = React.useMemo(() => sharingCandidates(endpoints, instances), [endpoints, instances]);
  const desktop = endpoints.every((endpoint) => endpoint.hasToken === undefined);
  const hasBridge = typeof window !== 'undefined' && Boolean(window.ember?.piRequest);
  const canInspect = desktop && hasBridge && candidates.length >= 2;

  const [hosts, setHosts] = React.useState<SharingHost[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [sharingProviderId, setSharingProviderId] = React.useState<string | null>(null);
  const [selectedDestIds, setSelectedDestIds] = React.useState<Set<string>>(() => new Set());
  const [sharingBusy, setSharingBusy] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const mounted = React.useRef(true);

  const inspect = React.useCallback(async () => {
    if (!canInspect || typeof window === 'undefined' || !window.ember?.piRequest) {
      setHosts(null);
      return;
    }
    const piRequest = window.ember.piRequest;
    setLoading(true);
    try {
      const rows = await Promise.all(
        candidates.map(async (endpoint): Promise<SharingHost> => {
          try {
            const response = await piRequest<unknown>(endpoint.id, '/alignment');
            if (!response.ok) {
              return {
                endpoint,
                state: [404, 405, 501].includes(response.status) ? 'unsupported' : 'unavailable',
                providers: [],
              };
            }
            const providers = parseSharingProviders(response.data);
            return { endpoint, state: providers ? 'ready' : 'unsupported', providers: providers ?? [] };
          } catch {
            return { endpoint, state: 'unavailable', providers: [] };
          }
        })
      );
      if (mounted.current) setHosts(rows);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [canInspect, candidates]);

  React.useEffect(() => {
    mounted.current = true;
    void inspect();
    return () => {
      mounted.current = false;
    };
  }, [inspect]);

  const groups = React.useMemo(() => (hosts ? groupProvidersByAvailability(hosts) : []), [hosts]);

  if (!canInspect || (!loading && groups.length === 0)) return null;

  const openSharePicker = (entry: ProviderAvailabilityEntry) => {
    if (sharingProviderId === entry.providerId) {
      setSharingProviderId(null);
      setSelectedDestIds(new Set());
      return;
    }
    const shareableIds = entry.missingHosts
      .filter((dest) => dest.blockReason === null)
      .map((dest) => dest.host.endpoint.id);
    setSharingProviderId(entry.providerId);
    setSelectedDestIds(new Set(shareableIds));
    setNotice('');
  };

  const handleShare = async (entry: ProviderAvailabilityEntry) => {
    if (sharingBusy || typeof window === 'undefined' || !window.ember?.piRequest) return;
    const chosen = entry.missingHosts.filter(
      (dest) => dest.blockReason === null && selectedDestIds.has(dest.host.endpoint.id)
    );
    if (chosen.length === 0) return;

    const sourceHost = chosen[0]!.sourceHost;
    const sourceProvider = chosen[0]!.sourceProvider;
    const targets: ShareTarget[] = chosen.map((dest) => ({
      ...dest.host.endpoint,
      providers: [
        {
          providerId: sourceProvider.providerId,
          type: sourceProvider.type,
          ...(sourceProvider.configIdentity
            ? {
                configIdentity: sourceProvider.configIdentity,
                destinationConfigIdentity: destinationProviders(sourceProvider, dest.host)[0]?.configIdentity,
              }
            : {}),
        },
      ],
    }));

    setSharingBusy(true);
    setNotice('');
    const piRequest = window.ember.piRequest;
    try {
      const result = await runProviderShare({
        state: {
          hosts,
          step: 0,
          source: sourceHost.endpoint.id,
          destination: '',
          selected: new Set(),
          experimental: false,
          notice: '',
        },
        targets,
        send: (source, shareTargets) =>
          piRequest<{ results?: Array<{ id: string; ok: boolean; keys?: number }> }>(source, '/alignment/share', {
            method: 'POST',
            body: { targets: shareTargets },
          }),
        onProviderChange,
      });
      if (!mounted.current) return;
      setNotice(result.state.notice);
      if (result.succeeded) {
        setSharingProviderId(null);
        setSelectedDestIds(new Set());
        await inspect();
      }
    } finally {
      if (mounted.current) setSharingBusy(false);
    }
  };

  return (
    <section aria-label="Providers across your instances" className="flex flex-col gap-3 rounded-lg border bg-muted/15 p-3.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Across your instances</h3>
          <p className="text-[11px] text-muted-foreground">
            See which providers are shared everywhere and copy keys to another computer in one step.
          </p>
        </div>
        {loading ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden="true" /> : null}
      </div>

      {notice ? (
        <p role="status" className="rounded-md border bg-background px-2.5 py-1.5 text-xs text-foreground">
          {notice}
        </p>
      ) : null}

      {groups.map((group) => (
        <div key={group.key} className="flex flex-col gap-1.5">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {group.label}
          </h4>
          <div className="flex flex-col gap-1.5">
            {group.entries.map((entry) => {
              const expanded = sharingProviderId === entry.providerId;
              const shareableCount = entry.missingHosts.filter((dest) => dest.blockReason === null).length;
              return (
                <div key={entry.providerId} className="rounded-md border bg-background p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <CheckCircle2 className="size-3.5 flex-none text-success" aria-hidden="true" />
                      <span className="font-medium text-foreground">{entry.label}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {entry.type === 'oauth' ? 'Subscription' : 'API key'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!group.allInstances && entry.missingHosts.length > 0 ? (
                        <Button
                          type="button"
                          size="xs"
                          variant={expanded ? 'secondary' : 'outline'}
                          disabled={sharingBusy}
                          onClick={() => openSharePicker(entry)}
                        >
                          <Share2 className="size-3" aria-hidden="true" />
                          {expanded ? 'Cancel' : 'Share with another computer'}
                        </Button>
                      ) : null}
                      {onSelectEndpoint && entry.presentHosts[0] ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => onSelectEndpoint(entry.presentHosts[0]!.host.endpoint.id)}
                        >
                          Manage
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {expanded ? (
                    <div className="mt-2.5 space-y-2 border-t pt-2.5">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        Choose which computers should receive {entry.label}:
                      </p>
                      <div className="flex flex-col gap-1.5">
                        {entry.missingHosts.map((dest) => {
                          const destId = dest.host.endpoint.id;
                          const blocked = dest.blockReason !== null;
                          return (
                            <label
                              key={destId}
                              className="flex items-start gap-2 rounded border bg-muted/20 px-2.5 py-1.5"
                            >
                              <input
                                type="checkbox"
                                className="mt-0.5 accent-primary"
                                disabled={blocked || sharingBusy}
                                checked={!blocked && selectedDestIds.has(destId)}
                                onChange={(event) => {
                                  const checked = event.target.checked;
                                  setSelectedDestIds((prev) => {
                                    const next = new Set(prev);
                                    if (checked) next.add(destId);
                                    else next.delete(destId);
                                    return next;
                                  });
                                }}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="font-medium text-foreground">{dest.host.endpoint.label}</span>
                                {blocked ? (
                                  <span className="block text-[11px] text-muted-foreground">{dest.blockReason}</span>
                                ) : null}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      {shareableCount > 0 ? (
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            size="xs"
                            disabled={sharingBusy || selectedDestIds.size === 0}
                            onClick={() => void handleShare(entry)}
                          >
                            {sharingBusy ? 'Sharing…' : `Share ${entry.label}`}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
