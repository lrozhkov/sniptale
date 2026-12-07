import { useEffect, useRef, useState } from 'react';
import {
  AnnotationCreationPlacement,
  type AnnotationPlacementControl,
} from '../creation-placement';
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
import { SettingsPopoverHeader, type SettingsPopoverContext } from '../popover/header';
import { useAnnotationPopoverHeight } from '../popover/use-popover-height';
import { PresetListCustomizeFooter, TemplateForkFooterBar } from '../popover/fork-footer';
import { selectOrClosePopoverPreset } from '../popover/preset-selection';
import {
  createTemplateSourceHeaderControl,
  type TemplateSourceControl,
} from '../popover/template-source';
import { TemplateSourceRow } from '../popover/template-source-row';
import { TemplateForkReturnGuard, useTemplateForkWorkflow } from '../popover/template-fork';
import { ApplyToFutureFramesGuard, useApplyToFutureFrames } from '../popover/apply-future';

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
  const workflow = useTemplateForkWorkflow({
    ...(props.localStepBadgeSettings.sourcePresetId
      ? { activeTemplateId: props.localStepBadgeSettings.sourcePresetId }
      : {}),
    onFork: props.onForkPreset ?? (() => props.onSettingsChange({})),
    onRestore: props.onApplyPreset,
    onShowTemplates: props.onShowPresets,
    templates: props.presets,
  });
  const applyToFuture = useApplyToFutureFrames(props.onApplyToFuture);
  const [saveOpen, setSaveOpen] = useState(false);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (workflow.saveRequest > 0) setSaveOpen(true);
  }, [workflow.saveRequest]);

  useEffect(() => {
    if (workflow.session.mode !== 'temporary') setSaveOpen(false);
  }, [workflow.session.mode]);

  const onUseForNewFrames =
    workflow.session.mode === 'temporary' &&
    props.headerContext === 'element' &&
    props.onApplyToFuture
      ? applyToFuture.request
      : undefined;
  const sourceControl = props.templateSourceControl
    ? createTemplateSourceHeaderControl(props.templateSourceControl, {
        forcedDescription: translate('content.stepBadge.templateSourceForcedHint'),
        forcedLabel: translate('content.stepBadge.templateSourceForced'),
        frameDescription: translate('content.stepBadge.templateSourceFrameHint'),
        frameLabel: translate('content.stepBadge.templateSourceFrame'),
      })
    : null;
  const activePreset = props.presets.find(
    (preset) => preset.id === props.localStepBadgeSettings.sourcePresetId
  );
  const showGuards = applyToFuture.confirming || workflow.confirmingReturn;
  const heightViewMode = showGuards
    ? 'guard'
    : workflow.session.mode === 'templates'
      ? 'picker'
      : saveOpen
        ? 'save'
        : 'manual';
  const popoverHeight = useAnnotationPopoverHeight({
    contentRef: scrollBodyRef,
    context: props.headerContext,
    tool: 'step-badge',
    viewMode: heightViewMode,
  });

  return (
    <>
      <SettingsPopoverHeader
        {...(workflow.session.mode === 'temporary'
          ? {
              action: {
                label: translate('content.templateFork.backToTemplates'),
                onClick: workflow.requestTemplates,
              },
              statusBadge: translate('content.templateFork.modifiedBadge'),
            }
          : {})}
        closeLabel={translate('content.stepBadge.closeSettings')}
        context={props.headerContext}
        {...(!props.hideDisableAction
          ? {
              destructiveAction: {
                label: translate('content.stepBadge.disableButton'),
                onClick: props.onDisable,
              },
            }
          : {})}
        {...(props.headerDrag ? { drag: props.headerDrag } : {})}
        heightAction={popoverHeight.heightAction}
        onClose={props.onClose}
        title={translate('content.stepBadge.settingsTitle')}
      />
      {props.creationPlacement ? (
        <AnnotationCreationPlacement {...props.creationPlacement} />
      ) : null}
      {sourceControl && workflow.session.mode === 'templates' && !showGuards ? (
        <TemplateSourceRow control={sourceControl} />
      ) : null}
      <div
        className="sniptale-popover-scroll-body"
        data-annotation-scroll-owner="true"
        ref={scrollBodyRef}
      >
        {renderStepBadgePopoverBody(props, workflow, applyToFuture, saveOpen)}
      </div>
      {!showGuards && workflow.session.mode === 'templates' && activePreset ? (
        <PresetListCustomizeFooter
          disabled={props.pendingPresetIds.has(activePreset.id)}
          onClick={() => workflow.fork(activePreset)}
        />
      ) : null}
      {!showGuards && workflow.session.mode === 'temporary' ? (
        <TemplateForkFooterBar
          onToggleSave={() => setSaveOpen((current) => !current)}
          {...(onUseForNewFrames ? { onUseForNewFrames } : {})}
          saveOpen={saveOpen}
        />
      ) : null}
    </>
  );
}

function renderStepBadgePopoverBody(
  props: StepBadgePopoverContentProps,
  workflow: ReturnType<typeof useTemplateForkWorkflow<StepBadgePreset>>,
  applyToFuture: ReturnType<typeof useApplyToFutureFrames>,
  saveOpen: boolean
) {
  if (applyToFuture.confirming)
    return (
      <ApplyToFutureFramesGuard onCancel={applyToFuture.cancel} onConfirm={applyToFuture.confirm} />
    );
  if (workflow.confirmingReturn)
    return (
      <TemplateForkReturnGuard
        onContinue={workflow.continueEditing}
        onDiscard={workflow.discard}
        onGoToSave={workflow.goToSave}
      />
    );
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
