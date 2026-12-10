import type { AnnotationPlacementControl } from '../creation-placement';
import { translate } from '../../../platform/i18n';
import type {
  StepBadgeAnchor,
  StepBadgeSettings,
  StepBadgePreset,
  StepBadgeTemplateSettings,
} from '@sniptale/runtime-contracts/highlighter/step-badge';
import { StepBadgePresetSection } from './preset-list';
import { StepBadgeManualSettings } from './manual';
import { StepBadgeSaveSection } from './save-section';
import type { FloatingPopoverDrag } from '../popover/drag';
import type { SettingsPopoverContext } from '../popover/header';
import { selectOrClosePopoverPreset } from '../popover/preset-selection';
import {
  createTemplateSourceHeaderControl,
  type TemplateSourceControl,
} from '../popover/template-source';
import {
  AnnotationTemplatePopoverShell,
  useAnnotationTemplatePopoverSession,
} from '../popover/template-popover-shell';

type StepBadgePopoverContentProps = {
  frameId: string;
  headerContext: SettingsPopoverContext;
  hideDisableAction?: boolean;
  headerDrag?: FloatingPopoverDrag;
  isAuto: boolean;
  localStepBadgeSettings: StepBadgeSettings;
  onClose: () => void;
  onApplyToFuture?: () => void;
  onFloatingInteractionChange?: (open: boolean) => void;
  onAlphabetChange: (alphabet: 'cyrillic' | 'latin') => void;
  onAnchorChange: (anchor: StepBadgeAnchor) => void;
  onAutoModeChange: (auto: boolean) => void;
  onDisable: () => void;
  onOffsetToggle: (direction: 'up' | 'down' | 'left' | 'right') => void;
  onTypeChange: (type: 'number' | 'letter') => void;
  onValueChange: (value: string) => void;
  onSettingsChange: (patch: Partial<StepBadgeSettings>) => void;
  onApplyPreset: (preset: StepBadgePreset) => void;
  onForkPreset?: (preset: StepBadgePreset) => void;
  onCreatePreset: (
    name: string,
    settings: StepBadgeTemplateSettings,
    tagIds?: readonly string[]
  ) => Promise<{ id?: string; outcome: string }>;
  onTemplateCreated?: (templateId: string) => void;
  onUpdatePreset: (
    preset: StepBadgePreset,
    settings: StepBadgeTemplateSettings
  ) => Promise<{ outcome: string }>;
  onResetPreset: (preset: StepBadgePreset) => void;
  onShowPresets: () => void | Promise<void>;
  onTogglePreset?: (preset: StepBadgePreset) => void;
  pendingPresetIds: ReadonlySet<string>;
  presets: StepBadgePreset[];
  presetError: string | null;
  templateSettings: StepBadgeTemplateSettings;
  templateSourceControl?: TemplateSourceControl;
  creationPlacement?: AnnotationPlacementControl;
  frameVisuals: {
    borderColor: string;
    borderWidth: number;
    fillColor?: string;
  };
  onReorder?: (direction: 'up' | 'down', frameId: string) => void;
};

export function StepBadgePopoverContent(props: StepBadgePopoverContentProps) {
  const session = useAnnotationTemplatePopoverSession({
    activeTemplateId: props.localStepBadgeSettings.sourcePresetId,
    headerContext: props.headerContext,
    onApplyToFuture: props.onApplyToFuture,
    onFork: props.onForkPreset ?? (() => props.onSettingsChange({})),
    onRestore: props.onApplyPreset,
    onShowTemplates: props.onShowPresets,
    templates: props.presets,
    tool: 'step-badge',
  });
  const sourceControl = props.templateSourceControl
    ? createTemplateSourceHeaderControl(props.templateSourceControl, {
        forcedDescription: translate('content.stepBadge.templateSourceForcedHint'),
        forcedLabel: translate('content.stepBadge.templateSourceForced'),
        frameDescription: translate('content.stepBadge.templateSourceFrameHint'),
        frameLabel: translate('content.stepBadge.templateSourceFrame'),
      })
    : null;

  return (
    <AnnotationTemplatePopoverShell
      closeLabel={translate('content.stepBadge.closeSettings')}
      creationPlacement={props.creationPlacement}
      destructiveAction={
        props.hideDisableAction
          ? undefined
          : {
              label: translate('content.stepBadge.disableButton'),
              onClick: props.onDisable,
            }
      }
      headerContext={props.headerContext}
      headerDrag={props.headerDrag}
      onClose={props.onClose}
      pendingPresetIds={props.pendingPresetIds}
      session={session}
      sourceControl={sourceControl}
      title={translate('content.stepBadge.settingsTitle')}
    >
      {renderStepBadgePopoverBody(props, session.workflow, session.saveOpen)}
    </AnnotationTemplatePopoverShell>
  );
}

function renderStepBadgePopoverBody(
  props: StepBadgePopoverContentProps,
  workflow: ReturnType<typeof useAnnotationTemplatePopoverSession<StepBadgePreset>>['workflow'],
  saveOpen: boolean
) {
  if (workflow.session.mode === 'templates')
    return (
      <StepBadgePresetSection
        {...(props.localStepBadgeSettings.sourcePresetId
          ? { activePresetId: props.localStepBadgeSettings.sourcePresetId }
          : {})}
        error={props.presetError}
        onApply={(preset) => {
          selectOrClosePopoverPreset({
            isActive: props.localStepBadgeSettings.sourcePresetId === preset.id,
            onApply: props.onApplyPreset,
            onClose: props.onClose,
            preset,
          });
        }}
        {...(props.onFloatingInteractionChange
          ? { onFloatingInteractionChange: props.onFloatingInteractionChange }
          : {})}
        onReset={props.onResetPreset}
        pending={props.pendingPresetIds}
        presets={props.presets}
      />
    );
  if (saveOpen)
    return (
      <StepBadgeSaveSection
        embedded
        {...(workflow.session.sourceTemplate
          ? { createTagIds: workflow.session.sourceTemplate.tagIds }
          : {})}
        onCreate={props.onCreatePreset}
        onCreated={(templateId) => {
          props.onTemplateCreated?.(templateId);
          workflow.completeSave();
        }}
        {...(props.onFloatingInteractionChange
          ? { onFloatingInteractionChange: props.onFloatingInteractionChange }
          : {})}
        onUpdate={props.onUpdatePreset}
        presets={props.presets}
        settings={props.templateSettings}
      />
    );
  return <StepBadgeManualSettings {...props} settings={props.localStepBadgeSettings} />;
}
