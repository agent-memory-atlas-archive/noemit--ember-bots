import * as React from 'react';
import type { ModelList } from '../api';
import type { ModelRefreshOptions } from '../lib/providerSharing';
import type { ProjectUsage } from '../lib/projectUsage';
import type { EmberSettings, EmberSettingsPatch, Instance, Project } from '../types';
import EndpointsSettings from './EndpointsSettings';
import { InstanceDefaultsSettings } from './SettingsPanel';

type Props = {
  settings: EmberSettings;
  instances: Instance[];
  projectsByInstance: Record<string, Project[]>;
  projectUsageByInstance?: Record<string, ProjectUsage[]>;
  modelsByInstance: Record<string, ModelList>;
  recentModelsByInstance: Record<string, string[]>;
  onChange: (patch: EmberSettingsPatch) => void | Promise<unknown>;
  onRefreshInstances?: () => void;
  onRefreshModels?: (endpointId: string, options?: ModelRefreshOptions) => Promise<unknown> | void;
};

export default function InstancesView({
  settings,
  instances,
  projectsByInstance,
  projectUsageByInstance,
  modelsByInstance,
  recentModelsByInstance,
  onChange,
  onRefreshInstances,
  onRefreshModels,
}: Props) {
  return (
    <div
      data-testid="instances-view"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-background"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 sm:px-8">
        <header>
          <h1 className="text-xl font-semibold tracking-tight">Instances</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage where your bots run — this computer, isolated containers, and other computers on your network.
          </p>
        </header>

        <section className="space-y-3 border-b border-border/60 pb-6" aria-label="Connections">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Your instances
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Each instance keeps its own conversations, files, and tools.
            </p>
          </div>
          <EndpointsSettings
            endpoints={settings.piEndpoints}
            instances={instances}
            onChange={onChange}
            onRefreshInstances={onRefreshInstances}
            onRefreshModels={onRefreshModels}
            localHarnessEnabled={settings.localHarnessEnabled}
            dismissedInstances={settings.dismissedInstances}
            dismissedSshHosts={settings.dismissedSshHosts}
          />
        </section>

        <section className="space-y-3 pb-6" aria-label="Defaults for new conversations">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Defaults for new conversations
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Choose a model, project folder, and approval mode for each instance. Existing chats keep their choices.
            </p>
          </div>
          <InstanceDefaultsSettings
            instances={instances}
            projectsByInstance={projectsByInstance}
            projectUsageByInstance={projectUsageByInstance}
            modelsByInstance={modelsByInstance}
            recentModelsByInstance={recentModelsByInstance}
            settings={settings}
            onChange={onChange}
            onRefreshModels={onRefreshModels}
          />
        </section>
      </div>
    </div>
  );
}
