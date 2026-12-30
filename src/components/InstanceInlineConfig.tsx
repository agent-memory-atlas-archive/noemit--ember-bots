import * as React from 'react';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { INSTANCE_MARKER_COLORS } from '../blob/contrast';
import type { ModelList } from '../api';
import { effectiveInstanceDefaultModel, withInstanceDefaultModel } from '../lib/instanceDefaultModel';
import type { ProjectUsage } from '../lib/projectUsage';
import type { ModelRefreshOptions } from '../lib/providerSharing';
import { DEFAULT_MODEL, modelRefKey, type EmberSettings, type EmberSettingsPatch, type Instance, type InstanceDefaults, type Project } from '../types';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { Toggle } from './ui/toggle';
import ContextCompactionSettings from './ContextCompactionSettings';
import ModelPicker from './ModelPicker';
import ProjectPicker from './ProjectPicker';

type Props = {
  instance: Instance;
  instances: Instance[];
  settings: EmberSettings;
  projects: Project[];
  projectUsage?: ProjectUsage[];
  models?: ModelList;
  recentModels: string[];
  onChange: (patch: EmberSettingsPatch) => void | Promise<unknown>;
  onRefreshModels?: (endpointId: string, options?: ModelRefreshOptions) => Promise<unknown> | void;
};

export function summarizeInstanceDefaults(
  defaults: InstanceDefaults | undefined,
  models?: ModelList
): string {
  const parts: string[] = [];
  if (defaults?.model) {
    const key = modelRefKey(defaults.model);
    const match = models?.models.find((m) => modelRefKey(m) === key);
    parts.push(match?.label ?? `${defaults.model.providerID} / ${defaults.model.modelID}`);
  } else {
    parts.push('Server default model');
  }
  if (defaults?.directory) {
    const folder = defaults.directory.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || defaults.directory;
    parts.push(folder);
  }
  parts.push(defaults?.bypass ? 'YOLO on' : 'Ask before tools');
  return parts.join(' · ');
}

export default function InstanceInlineConfig({
  instance,
  instances,
  settings,
  projects,
  projectUsage,
  models,
  recentModels,
  onChange,
  onRefreshModels,
}: Props) {
  const [modelPickerOpen, setModelPickerOpen] = React.useState(false);
  const defaults: InstanceDefaults = settings.instanceDefaults[instance.id] ?? {};
  const modelList = models?.models ?? [];
  const modelKey = defaults.model ? modelRefKey(defaults.model) : DEFAULT_MODEL;
  const modelLabel = defaults.model
    ? modelList.find((entry) => modelRefKey(entry) === modelKey)?.label ??
      `${defaults.model.providerID} / ${defaults.model.modelID}`
    : 'Server default';

  const update = (patch: Partial<InstanceDefaults>) =>
    onChange({
      instanceDefaults: {
        ...settings.instanceDefaults,
        [instance.id]: { ...defaults, ...patch },
      },
    });

  const suggestMarkerColor = () => {
    const used = new Set(
      instances
        .filter((item) => item.id !== instance.id)
        .map((item) => settings.instanceDefaults[item.id]?.markerColor)
        .filter((color): color is number => typeof color === 'number')
    );
    const free = INSTANCE_MARKER_COLORS.findIndex((_, index) => !used.has(index));
    update({ markerColor: free >= 0 ? free : 0 });
  };

  return (
    <div
      data-testid={`instance-config-${instance.id}`}
      className="mt-3 space-y-3 border-t border-border/60 pt-3 text-xs"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="font-medium text-foreground">Default model</span>
          <button
            type="button"
            onClick={() => setModelPickerOpen(true)}
            className="flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted"
          >
            <span className="min-w-0 truncate">{modelLabel}</span>
            <ChevronRight className="size-3.5 flex-none text-muted-foreground" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-md border bg-background px-3 py-2">
          <div className="min-w-0">
            <span className="block font-medium text-foreground">YOLO mode by default</span>
            <span className="block text-[11px] text-muted-foreground">Auto-approve tool calls in new chats.</span>
          </div>
          <Toggle
            pressed={defaults.bypass === true}
            onPressedChange={(bypass) => update({ bypass })}
            variant="outline"
            size="sm"
            aria-label={`YOLO mode by default for ${instance.label}`}
            className="data-[state=on]:border-warning/60 data-[state=on]:bg-warning/10 data-[state=on]:text-warning"
          >
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            {defaults.bypass ? 'On' : 'Off'}
          </Toggle>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="font-medium text-foreground">Workspace folder</span>
          <ProjectPicker
            instance={instance}
            projects={projects}
            projectUsage={projectUsage}
            workspaceOnly
            workspace={defaults.workspaceDirectory}
            value={defaults.workspaceDirectory ?? ''}
            onWorkspaceChange={(workspaceDirectory) => update({ workspaceDirectory })}
            onSelect={() => {}}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="font-medium text-foreground">Default project</span>
          <ProjectPicker
            instance={instance}
            projects={projects}
            projectUsage={projectUsage}
            workspace={defaults.workspaceDirectory}
            value={defaults.directory ?? ''}
            onWorkspaceChange={(workspaceDirectory) => update({ workspaceDirectory })}
            onSelect={(directory) => update({ directory })}
          />
          {defaults.directory ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="self-start px-1 text-[11px]"
              onClick={() => update({ directory: undefined })}
            >
              Use most recent project instead
            </Button>
          ) : null}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-foreground">Sidebar underline</span>
          {defaults.markerColor === undefined ? (
            <button
              type="button"
              onClick={suggestMarkerColor}
              className="rounded px-1 text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              Suggest a colour
            </button>
          ) : null}
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          <button
            type="button"
            aria-label="No underline"
            aria-pressed={defaults.markerColor === undefined}
            onClick={() => update({ markerColor: undefined })}
            className={cn(
              'flex h-7 items-center justify-center rounded-md border text-[10px] text-muted-foreground transition-colors hover:bg-muted',
              defaults.markerColor === undefined && 'border-highlight ring-2 ring-highlight/20'
            )}
          >
            None
          </button>
          {INSTANCE_MARKER_COLORS.map((_, index) => (
            <button
              key={index}
              type="button"
              aria-label={`Connection underline color ${index + 1}`}
              aria-pressed={defaults.markerColor === index}
              onClick={() => update({ markerColor: index })}
              className={cn(
                'flex h-7 items-center justify-center rounded-md border transition-colors hover:bg-muted',
                defaults.markerColor === index && 'border-highlight ring-2 ring-highlight/20'
              )}
            >
              <span
                className="h-1 w-5 rounded-full"
                style={{ backgroundColor: `var(--instance-marker-${index})` }}
              />
            </button>
          ))}
        </div>
      </div>

      {instance.kind === 'pi' ? (
        <details className="rounded-md border border-border/60 bg-muted/20 px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium text-foreground">
            Context &amp; compaction
          </summary>
          <div className="mt-3">
            <ContextCompactionSettings instances={[instance]} fixedInstanceId={instance.id} />
          </div>
        </details>
      ) : null}

      <ModelPicker
        open={modelPickerOpen}
        models={modelList}
        recentModels={recentModels}
        value={modelKey}
        variant={defaults.variant ?? ''}
        defaultModelId={models?.defaultModelId ?? null}
        instanceDefaultModelId={effectiveInstanceDefaultModel(defaults, models?.defaultModelId)}
        onSetInstanceDefault={(model) => update(withInstanceDefaultModel(defaults, model))}
        collapseProviders
        onSelect={(key, variant) => {
          const model = modelList.find((entry) => modelRefKey(entry) === key);
          update({
            model:
              key === DEFAULT_MODEL || !model
                ? undefined
                : { providerID: model.providerID, modelID: model.modelID },
            variant: variant || undefined,
          });
        }}
        onOpenChange={setModelPickerOpen}
        onRefresh={onRefreshModels ? () => onRefreshModels(instance.id) : undefined}
      />
    </div>
  );
}
