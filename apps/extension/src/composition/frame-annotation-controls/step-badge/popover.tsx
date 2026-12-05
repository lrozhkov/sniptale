import type { AnnotationPlacementControl } from '../creation-placement';
import { useInspectorLayout } from '../../../ui/compact-inspector-controls/layout';
import { useEffect, useRef, useState } from 'react';

import type {
  StepBadgeAlphabet,
  StepBadgeAnchor,
  StepBadgeOffsetDirection,
  StepBadgePreset,
  StepBadgeSettings,
  StepBadgeType,
} from '@sniptale/runtime-contracts/highlighter/step-badge';
import { ContentPopoverAdapter } from '@sniptale/ui/content-popover-adapter';
import { StepBadgePopoverContent } from './body';
import { useStepBadgePresetPopoverController } from './preset-controller';
import {
  filterStepBadgeValue,
  getDefaultStepBadgeAlphabet,
  toggleStepBadgeOffset,
} from './helpers';
import { useAppLocale } from '../../../platform/i18n';
import {
  createStepBadgeSettingsFromTemplate,
  createStepBadgeTemplateFromSettings,
} from '../../../features/highlighter/step-badge-presets/catalog';
import { getLinkedStepBadgeDiameter } from '../../../features/highlighter/step-badge-presets/style';
import { TOOL_DEFAULT_POPOVER_HEIGHT } from '../popover/height-policy';
import { resolvePopoverPortalTarget, SETTINGS_POPOVER_WIDTH } from '../popover/surface';
import { usePopoverInteractionDismissal } from '../popover/interaction-dismissal';
import type { SettingsPopoverContext } from '../popover/header';
import { useFrameAnnotationPopoverPresentation } from '../popover/presentation';
import type { TemplateSourceControl } from '../popover/template-source';
import { useToolbarSettingsPopoverDismissal } from '../popover/toolbar-dismissal';

const FUTURE_ID = 'future-frame-step-badge';
export function FutureStepBadgeSettingsPopover(props: {
  anchorEl: HTMLElement | null;
  frameVisuals: {
    borderColor: string;
    borderWidth: number;
    fillColor?: string;
  };
  isOpen: boolean;
  onApplyToFuture?: () => void;
  onChange: (settings: StepBadgeSettings) => void;
  onClose: () => void;
  onDisable: () => void;
  onReorder?: (direction: 'up' | 'down', frameId: string) => void;
  settings: StepBadgeSettings;
  portalTarget?: Element | DocumentFragment;
  headerContext?: SettingsPopoverContext;
  hideDisableAction?: boolean;
  resetKey?: string;
  templateSourceControl?: TemplateSourceControl;
  creationPlacement?: AnnotationPlacementControl;
}) {
  const inspector = useInspectorLayout();
  const locale = useAppLocale();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [local, setLocal] = useState(props.settings);
  const presets = useStepBadgePresetPopoverController(props.isOpen);
  const dismissal = usePopoverInteractionDismissal({
    blocked: presets.editor.isOpen,
    isOpen: props.isOpen,
  });
  const headerContext = props.headerContext ?? 'toolbar';
  const portalTarget = resolvePopoverPortalTarget(props.portalTarget);
  const presentation = useFrameAnnotationPopoverPresentation({
    anchorEl: props.anchorEl,
    context: headerContext,
    height: TOOL_DEFAULT_POPOVER_HEIGHT['step-badge'],
    isOpen: props.isOpen,
    popoverRef,
    resetKey: props.resetKey ?? FUTURE_ID,
    width: SETTINGS_POPOVER_WIDTH,
  });
  useEffect(() => {
    if (props.isOpen) setLocal(props.settings);
  }, [props.isOpen, props.settings]);
  useToolbarSettingsPopoverDismissal({
    anchorEl: props.anchorEl,
    enabled: dismissal.isDismissalEnabled,
    onClose: props.onClose,
    popoverRef,
  });
  const commit = (patch: Partial<StepBadgeSettings>) => {
    const next = {
      ...local,
      ...patch,
      sourcePresetId: undefined,
      ...(patch.style ? { style: { ...patch.style } } : {}),
    };
    setLocal(next);
    props.onChange(next);
  };
  const markTemplateCreated = (sourcePresetId: string) => {
    const next = { ...local, sourcePresetId };
    setLocal(next);
    props.onChange(next);
  };
  const applyPreset = (preset: StepBadgePreset) => {
    const next = createStepBadgeSettingsFromTemplate(preset.settings, preset.id);
    setLocal(next);
    props.onChange(next);
  };
  const forkPreset = (preset: StepBadgePreset) => {
    const next = createStepBadgeSettingsFromTemplate(preset.settings);
    setLocal(next);
    props.onChange(next);
  };
  const template = createStepBadgeTemplateFromSettings(
    local,
    getLinkedStepBadgeDiameter(props.frameVisuals.borderWidth)
  );
  return (
    <ContentPopoverAdapter
      anchorEl={props.anchorEl}
      className={[
        inspector
          ? 'sniptale-compact-workspace sniptale-inspector-surface sniptale-content-appearance-surface'
          : '',
        'sniptale-callout-settings-popover sniptale-step-badge-popover sniptale-glass-popover',
        'sniptale-glass-popover--wide sniptale-content-popover--compact',
        'sniptale-content-popover--toolbar-menu sniptale-content-popover--scroll',
        'sniptale-main-toolbar-popover',
      ].join(' ')}
      dataUi="content.toolbar.future-step-badge-popover"
      isOpen={props.isOpen}
      popoverRef={popoverRef}
      portalTarget={portalTarget}
      style={{ ...presentation.style, width: SETTINGS_POPOVER_WIDTH }}
    >
      <StepBadgePopoverContent
        {...(props.creationPlacement ? { creationPlacement: props.creationPlacement } : {})}
        frameId={FUTURE_ID}
        frameVisuals={props.frameVisuals}
        headerContext={headerContext}
        hideDisableAction={Boolean(props.creationPlacement) || Boolean(props.hideDisableAction)}
        {...(presentation.drag ? { headerDrag: presentation.drag } : {})}
        isAuto={local.auto !== false}
        localStepBadgeSettings={local}
        onAlphabetChange={(alphabet: StepBadgeAlphabet) => commit({ alphabet })}
        onAnchorChange={(anchor: StepBadgeAnchor) => commit({ anchor, manualPlacement: undefined })}
        onApplyPreset={applyPreset}
        {...(props.onApplyToFuture ? { onApplyToFuture: props.onApplyToFuture } : {})}
        onForkPreset={forkPreset}
        onAutoModeChange={(auto) => commit({ auto })}
        onCreatePreset={presets.catalog.create}
        onClose={props.onClose}
        onDisable={props.onDisable}
        onFloatingInteractionChange={dismissal.onFloatingInteractionChange}
        onOffsetToggle={(direction: StepBadgeOffsetDirection) =>
          commit({
            manualPlacement: undefined,
            offsetDirections: toggleStepBadgeOffset(local.offsetDirections ?? [], direction),
          })
        }
        onResetPreset={(preset) => void presets.catalog.reset(preset)}
        {...(props.onReorder ? { onReorder: props.onReorder } : {})}
        onShowPresets={presets.catalog.refresh}
        onSettingsChange={commit}
        onTogglePreset={(preset) => void presets.catalog.toggle(preset)}
        onTemplateCreated={markTemplateCreated}
        onTypeChange={(type: Extract<StepBadgeType, 'number' | 'letter'>) =>
          commit(
            type === 'letter' ? { type, alphabet: getDefaultStepBadgeAlphabet(locale) } : { type }
          )
        }
        onUpdatePreset={presets.catalog.update}
        onValueChange={(value) =>
          commit({
            value: filterStepBadgeValue({ auto: local.auto !== false, type: local.type, value }),
          })
        }
        pendingPresetIds={presets.catalog.pending}
        presetError={presets.catalog.error}
        presets={presets.catalog.visiblePresets}
        templateSettings={template}
        {...(props.templateSourceControl
          ? { templateSourceControl: props.templateSourceControl }
          : {})}
      />
    </ContentPopoverAdapter>
  );
}
