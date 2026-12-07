// policyStateIds: [] - editor creation defaults are reconstructible UI preferences and grant no authority.
import { useSyncExternalStore } from 'react';
import {
  cloneBorderPresetEffects,
  DEFAULT_ANNOTATION_SESSION_DEFAULTS,
  projectBorderPresetToAppliedSettings,
  type AnnotationTemplateSource,
} from '@sniptale/runtime-contracts/highlighter/border-preset';
import type {
  CalloutPresetCatalog,
  CalloutSettings,
} from '@sniptale/runtime-contracts/highlighter/callout';
import type {
  StepBadgePresetCatalog,
  StepBadgeSettings,
} from '@sniptale/runtime-contracts/highlighter/step-badge';
import type {
  AppliedBorderSettings,
  BlurSettings,
  EffectMode,
  FocusSettings,
  HighlighterSettings,
} from '../../features/highlighter/contracts';
import {
  DEFAULT_BLUR_SETTINGS,
  DEFAULT_BORDER_PRESET,
  DEFAULT_FOCUS_SETTINGS,
} from '../../features/highlighter/style/defaults';
import {
  resolveStandaloneCalloutSettings,
  resolveStandaloneStepBadgeSettings,
} from '../../features/highlighter/frame-annotation/model';
import {
  createDefaultFrameCallout,
  createDefaultFrameStepBadge,
} from '../../features/highlighter/frame-annotation/defaults';
import { createDefaultCalloutSettings } from '../../features/highlighter/frame-annotation/callout/model';
import { createStepBadgeSettingsFromTemplate } from '../../features/highlighter/step-badge-presets/catalog';
import type { FrameAnnotationSnapshotV1 } from '../../features/highlighter/frame-annotation';
import { resolveEnabledBorderPreset } from '../../features/highlighter/presets/enabled-catalog';
import {
  getLoadedCalloutPresetCatalogSnapshot,
  loadCalloutPresetCatalog,
} from '../../composition/persistence/callout-presets';
import {
  getLoadedStepBadgePresetCatalogSnapshot,
  loadStepBadgePresetCatalog,
} from '../../composition/persistence/step-badge-presets';

interface FrameAnnotationCreationDefaults {
  blurSettings: BlurSettings;
  borderSettings: AppliedBorderSettings;
  callout: CalloutSettings | null;
  effectMode: EffectMode;
  focusSettings: FocusSettings;
  stepBadge: StepBadgeSettings | null;
}

interface FrameAnnotationTemplateSources {
  callout: AnnotationTemplateSource;
  stepBadge: AnnotationTemplateSource;
}

const DEFAULT_TEMPLATE_SOURCES: FrameAnnotationTemplateSources = {
  callout: DEFAULT_ANNOTATION_SESSION_DEFAULTS.templateSource,
  stepBadge: DEFAULT_ANNOTATION_SESSION_DEFAULTS.templateSource,
};

function createInitialDefaults(): FrameAnnotationCreationDefaults {
  return {
    blurSettings: structuredClone(DEFAULT_BLUR_SETTINGS),
    borderSettings: projectBorderPresetToAppliedSettings(DEFAULT_BORDER_PRESET),
    callout: null,
    effectMode: 'border',
    focusSettings: structuredClone(DEFAULT_FOCUS_SETTINGS),
    stepBadge: null,
  };
}

let current = createInitialDefaults();
let templateSources: FrameAnnotationTemplateSources = { ...DEFAULT_TEMPLATE_SOURCES };
let templateSourceMutated: Record<keyof FrameAnnotationTemplateSources, boolean> = {
  callout: false,
  stepBadge: false,
};
let loadedCalloutCatalog: CalloutPresetCatalog | null = null;
let loadedStepBadgeCatalog: StepBadgePresetCatalog | null = null;
let mutationRevision = 0;
let initialization: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  listeners.forEach((listener) => listener());
}

function getCalloutCatalog(): CalloutPresetCatalog | null {
  return getLoadedCalloutPresetCatalogSnapshot() ?? loadedCalloutCatalog;
}

function getStepBadgeCatalog(): StepBadgePresetCatalog | null {
  return getLoadedStepBadgePresetCatalogSnapshot() ?? loadedStepBadgeCatalog;
}

function getDefaultCalloutPreset(catalog: CalloutPresetCatalog) {
  return (
    catalog.presets.find(
      (preset) => preset.id === catalog.defaultPresetId && preset.enabled !== false
    ) ?? catalog.presets.find((preset) => preset.enabled !== false)
  );
}

function getDefaultStepBadgePreset(catalog: StepBadgePresetCatalog) {
  return (
    catalog.presets.find(
      (preset) => preset.id === catalog.defaultPresetId && preset.enabled !== false
    ) ?? catalog.presets.find((preset) => preset.enabled !== false)
  );
}

export function getFrameAnnotationCreationDefaults(): FrameAnnotationCreationDefaults {
  return structuredClone(current);
}

export function setFrameAnnotationCreationDefaults(
  next:
    | FrameAnnotationCreationDefaults
    | ((value: FrameAnnotationCreationDefaults) => FrameAnnotationCreationDefaults)
): void {
  mutationRevision += 1;
  current = structuredClone(
    typeof next === 'function' ? next(getFrameAnnotationCreationDefaults()) : next
  );
  notifyListeners();
}

export function getFrameAnnotationTemplateSources(): FrameAnnotationTemplateSources {
  return { ...templateSources };
}

export function setFrameAnnotationTemplateSource(
  kind: keyof FrameAnnotationTemplateSources,
  source: AnnotationTemplateSource
): void {
  templateSourceMutated[kind] = true;
  if (templateSources[kind] === source) return;
  templateSources = { ...templateSources, [kind]: source };
  notifyListeners();
}

export function useFrameAnnotationTemplateSources(): FrameAnnotationTemplateSources {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => templateSources,
    () => templateSources
  );
}

function resolveEditorFrameCalloutTemplate(
  fallback: CalloutSettings,
  borderSettings: AppliedBorderSettings | undefined
): CalloutSettings {
  if (templateSources.callout === 'forced') {
    return structuredClone(fallback);
  }
  const presetId = cloneBorderPresetEffects(borderSettings?.effects).linkedTemplates
    ?.calloutPresetId;
  const preset = getCalloutCatalog()?.presets.find((candidate) => candidate.id === presetId);
  if (!preset) return structuredClone(fallback);
  return {
    ...createDefaultCalloutSettings(preset.style, preset.id, preset.placement, preset.content),
    enabled: fallback.enabled,
  };
}

function resolveEditorFrameStepBadgeTemplate(
  fallback: StepBadgeSettings,
  borderSettings: AppliedBorderSettings | undefined
): StepBadgeSettings {
  if (templateSources.stepBadge === 'forced') {
    return structuredClone(fallback);
  }
  const presetId = cloneBorderPresetEffects(borderSettings?.effects).linkedTemplates
    ?.stepBadgePresetId;
  const preset = getStepBadgeCatalog()?.presets.find((candidate) => candidate.id === presetId);
  if (!preset) return structuredClone(fallback);
  return {
    ...createStepBadgeSettingsFromTemplate(preset.settings, preset.id),
    enabled: fallback.enabled,
  };
}

export function createEditorDefaultCalloutSettings(
  borderSettings?: AppliedBorderSettings
): CalloutSettings {
  const catalog = getCalloutCatalog();
  const preset = catalog ? getDefaultCalloutPreset(catalog) : undefined;
  const base = preset
    ? createDefaultCalloutSettings(preset.style, preset.id, preset.placement, preset.content)
    : createDefaultFrameCallout();
  return borderSettings ? resolveEditorFrameCalloutTemplate(base, borderSettings) : base;
}

export function createEditorDefaultStepBadgeSettings(
  borderSettings?: AppliedBorderSettings
): StepBadgeSettings {
  const catalog = getStepBadgeCatalog();
  const preset = catalog ? getDefaultStepBadgePreset(catalog) : undefined;
  const base = preset
    ? createStepBadgeSettingsFromTemplate(preset.settings, preset.id)
    : createDefaultFrameStepBadge();
  return borderSettings ? resolveEditorFrameStepBadgeTemplate(base, borderSettings) : base;
}

export function applyEditorFrameToFutureDefaults(
  settings: Pick<
    FrameAnnotationCreationDefaults,
    'blurSettings' | 'borderSettings' | 'effectMode' | 'focusSettings'
  >
): void {
  setFrameAnnotationCreationDefaults((previous) => ({
    ...previous,
    blurSettings: structuredClone(settings.blurSettings),
    borderSettings: structuredClone(settings.borderSettings),
    effectMode: settings.effectMode,
    focusSettings: structuredClone(settings.focusSettings),
  }));
}

export function applyEditorCalloutToFutureDefaults(callout: CalloutSettings): void {
  const snapshot = createDefaultCalloutSettings(
    callout.style,
    callout.sourcePresetId,
    {
      anchor: callout.placement.anchor,
      connectorAttachments: callout.placement.connectorAttachments,
      side: callout.placement.side,
    },
    { titleText: callout.content.titleText }
  );
  setFrameAnnotationTemplateSource('callout', 'forced');
  setFrameAnnotationCreationDefaults((previous) => ({
    ...previous,
    callout: snapshot,
  }));
}

export function applyEditorStepBadgeToFutureDefaults(stepBadge: StepBadgeSettings): void {
  const snapshot = structuredClone(stepBadge);
  delete snapshot.manualPlacement;
  snapshot.enabled = true;
  setFrameAnnotationTemplateSource('stepBadge', 'forced');
  setFrameAnnotationCreationDefaults((previous) => ({
    ...previous,
    stepBadge: snapshot,
  }));
}

export function initializeFrameAnnotationCreationDefaults(
  load: () => Promise<HighlighterSettings>,
  loaders?: {
    loadCalloutCatalog?: () => Promise<CalloutPresetCatalog>;
    loadStepBadgeCatalog?: () => Promise<StepBadgePresetCatalog>;
  }
): Promise<void> {
  if (initialization) return initialization;
  const startRevision = mutationRevision;
  const loadCallouts = loaders?.loadCalloutCatalog ?? loadCalloutPresetCatalog;
  const loadStepBadges = loaders?.loadStepBadgeCatalog ?? loadStepBadgePresetCatalog;

  initialization = Promise.allSettled([load(), loadCallouts(), loadStepBadges()])
    .then(([highlighterResult, calloutResult, stepBadgeResult]) => {
      let changed = false;
      let nextDefaults = current;
      const canMutateDefaults = mutationRevision === startRevision;

      if (highlighterResult.status === 'fulfilled' && canMutateDefaults) {
        const settings = highlighterResult.value;
        const preset = resolveEnabledBorderPreset(settings, settings.defaultBorderPresetId);
        const effects = preset.effects;
        nextDefaults = {
          ...nextDefaults,
          effectMode: settings.defaultEffectMode,
          borderSettings: projectBorderPresetToAppliedSettings(preset),
          blurSettings: {
            ...settings.defaultBlurSettings,
            ...(effects?.blur ?? {}),
          },
          focusSettings: {
            ...settings.defaultFocusSettings,
            ...(effects?.focus ?? {}),
          },
        };
        changed = true;
      }

      if (calloutResult.status === 'fulfilled') {
        const catalog = calloutResult.value;
        loadedCalloutCatalog = catalog;
        const defaults = catalog.newSessionDefaults ?? DEFAULT_ANNOTATION_SESSION_DEFAULTS;
        if (!templateSourceMutated.callout && templateSources.callout !== defaults.templateSource) {
          templateSources = { ...templateSources, callout: defaults.templateSource };
          changed = true;
        }
        if (canMutateDefaults && defaults.enabled && nextDefaults.callout === null) {
          const preset = getDefaultCalloutPreset(catalog);
          if (preset) {
            nextDefaults = {
              ...nextDefaults,
              callout: createDefaultCalloutSettings(
                preset.style,
                preset.id,
                preset.placement,
                preset.content
              ),
            };
            changed = true;
          }
        }
      }

      if (stepBadgeResult.status === 'fulfilled') {
        const catalog = stepBadgeResult.value;
        loadedStepBadgeCatalog = catalog;
        const defaults = catalog.newSessionDefaults ?? DEFAULT_ANNOTATION_SESSION_DEFAULTS;
        if (
          !templateSourceMutated.stepBadge &&
          templateSources.stepBadge !== defaults.templateSource
        ) {
          templateSources = { ...templateSources, stepBadge: defaults.templateSource };
          changed = true;
        }
        if (canMutateDefaults && defaults.enabled && nextDefaults.stepBadge === null) {
          const preset = getDefaultStepBadgePreset(catalog);
          if (preset) {
            nextDefaults = {
              ...nextDefaults,
              stepBadge: {
                ...createStepBadgeSettingsFromTemplate(preset.settings, preset.id),
                enabled: true,
              },
            };
            changed = true;
          }
        }
      }

      if (changed) {
        current = nextDefaults;
        notifyListeners();
      }
    })
    .catch(() => undefined);
  return initialization;
}

export function resetFrameAnnotationCreationDefaultsForTesting(): void {
  current = createInitialDefaults();
  templateSources = { ...DEFAULT_TEMPLATE_SOURCES };
  templateSourceMutated = { callout: false, stepBadge: false };
  loadedCalloutCatalog = null;
  loadedStepBadgeCatalog = null;
  mutationRevision = 0;
  initialization = null;
  notifyListeners();
}

export function useFrameAnnotationCreationDefaults(): FrameAnnotationCreationDefaults {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current
  );
}

export function createFrameAnnotationFromDefaults(input: {
  id: string;
  ordering: number;
  annotationKind?: FrameAnnotationSnapshotV1['annotationKind'];
  x: number;
  y: number;
}): FrameAnnotationSnapshotV1 {
  const defaults = getFrameAnnotationCreationDefaults();
  if (input.annotationKind) {
    return {
      version: 1,
      id: input.id,
      ordering: input.ordering,
      annotationKind: input.annotationKind,
      x: input.x - 0.5,
      y: input.y - 0.5,
      width: 1,
      height: 1,
      ...(input.annotationKind === 'callout'
        ? {
            callout: resolveStandaloneCalloutSettings({
              ...(defaults.callout ?? createEditorDefaultCalloutSettings()),
              enabled: true,
            }),
          }
        : {
            stepBadge: resolveStandaloneStepBadgeSettings({
              ...(defaults.stepBadge ?? createEditorDefaultStepBadgeSettings()),
              enabled: true,
              anchor: 'center',
              offsetDirections: [],
              manualPlacement: undefined,
            }),
          }),
    };
  }
  return {
    version: 1,
    id: input.id,
    ordering: input.ordering,
    x: input.x,
    y: input.y,
    width: 0,
    height: 0,
    effectMode: defaults.effectMode,
    borderSettings: defaults.borderSettings,
    blurSettings: defaults.blurSettings,
    focusSettings: defaults.focusSettings,
    ...(defaults.callout
      ? { callout: resolveEditorFrameCalloutTemplate(defaults.callout, defaults.borderSettings) }
      : {}),
    ...(defaults.stepBadge
      ? {
          stepBadge: resolveEditorFrameStepBadgeTemplate(
            defaults.stepBadge,
            defaults.borderSettings
          ),
        }
      : {}),
  };
}
