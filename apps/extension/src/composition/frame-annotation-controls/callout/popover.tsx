import type { AnnotationPlacementControl } from '../creation-placement';
import { useInspectorLayout } from '../../../ui/compact-inspector-controls/layout';
import { useEffect, useRef, useState } from 'react';

import type {
  CalloutPreset,
  CalloutSettings,
} from '@sniptale/runtime-contracts/highlighter/callout';
import { ContentPopoverAdapter } from '@sniptale/ui/content-popover-adapter';
import { CalloutSettingsPopoverContent } from './body';
import { useCalloutPresetPopoverController } from './preset-controller';
import {
  applyCalloutSettingsPatch,
  cloneForkedCalloutStyle,
  cloneCalloutStyle,
  type CalloutSettingsPatch,
} from '../../../features/highlighter/frame-annotation/callout/model';
import { createCalloutSaveSection } from './save-section';
import { TOOL_DEFAULT_POPOVER_HEIGHT } from '../popover/height-policy';
import { resolvePopoverPortalTarget, SETTINGS_POPOVER_WIDTH } from '../popover/surface';
import type { SettingsPopoverContext } from '../popover/header';
import { useFrameAnnotationPopoverPresentation } from '../popover/presentation';
import type { TemplateSourceControl } from '../popover/template-source';
import type { CalloutFrameColors } from '../../../features/highlighter/callout-color-bindings';
import { useToolbarSettingsPopoverDismissal } from '../popover/toolbar-dismissal';

export function FutureCalloutSettingsPopover(props: {
  anchorEl: HTMLElement | null;
  isOpen: boolean;
  onApplyToFuture?: () => void;
  onChange: (settings: CalloutSettings) => void;
  onClose: () => void;
  onDisable: () => void;
  settings: CalloutSettings;
  portalTarget?: Element | DocumentFragment;
  headerContext?: SettingsPopoverContext;
  hideDisableAction?: boolean;
  resetKey?: string;
  templateSourceControl?: TemplateSourceControl;
  creationPlacement?: AnnotationPlacementControl;
  frameColors?: CalloutFrameColors;
}) {
  const inspector = useInspectorLayout();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [localSettings, setLocalSettings] = useState(props.settings);
  const [nestedLayerOpen, setNestedLayerOpen] = useState(false);
  const presets = useCalloutPresetPopoverController(props.isOpen);
  const saveSection = createCalloutSaveSection({
    create: presets.catalog.create,
    error: presets.catalog.error,
    isSaving: presets.catalog.isSaving,
    overwrite: presets.catalog.overwrite,
    presets: presets.catalog.presets,
    settings: localSettings,
    onCreated: (sourcePresetId) => {
      const next = { ...localSettings, sourcePresetId };
      setLocalSettings(next);
      props.onChange(next);
    },
  });
  const headerContext = props.headerContext ?? 'toolbar';
  const portalTarget = resolvePopoverPortalTarget(props.portalTarget);
  const presentation = useFrameAnnotationPopoverPresentation({
    anchorEl: props.anchorEl,
    context: headerContext,
    height: TOOL_DEFAULT_POPOVER_HEIGHT.callout,
    isOpen: props.isOpen,
    popoverRef,
    resetKey: props.resetKey ?? 'future-callout',
    width: SETTINGS_POPOVER_WIDTH,
  });

  useEffect(() => {
    if (props.isOpen) setLocalSettings(props.settings);
    else setNestedLayerOpen(false);
  }, [props.isOpen, props.settings]);
  useToolbarSettingsPopoverDismissal({
    anchorEl: props.anchorEl,
    enabled: props.isOpen && !nestedLayerOpen,
    onClose: props.onClose,
    popoverRef,
  });

  const commit = (next: CalloutSettings) => {
    setLocalSettings(next);
    props.onChange(next);
  };
  const handleSettingChange = (patch: CalloutSettingsPatch) => {
    commit(
      applyCalloutSettingsPatch(
        localSettings,
        patch.style && !('sourcePresetId' in patch)
          ? { ...patch, sourcePresetId: undefined }
          : patch
      )
    );
  };
  const applyPreset = (preset: CalloutPreset) => {
    commit(
      applyCalloutSettingsPatch(localSettings, {
        content: { titleText: preset.content.titleText },
        placement: {
          ...preset.placement,
          connectorBasePosition: undefined,
          connectorBaseWidth: undefined,
          connectorFramePosition: undefined,
          connectorWaypoint: undefined,
          manualPlacement: undefined,
        },
        sourcePresetId: preset.id,
        style: cloneCalloutStyle(preset.style),
      })
    );
  };
  const forkPreset = (preset: CalloutPreset) => {
    commit(
      applyCalloutSettingsPatch(localSettings, {
        placement: {
          ...preset.placement,
          connectorBasePosition: undefined,
          connectorBaseWidth: undefined,
          connectorFramePosition: undefined,
          connectorWaypoint: undefined,
          manualPlacement: undefined,
        },
        sourcePresetId: undefined,
        style: cloneForkedCalloutStyle(preset.style, localSettings.style),
      })
    );
  };

  return (
    <ContentPopoverAdapter
      anchorEl={props.anchorEl}
      className={[
        inspector
          ? 'sniptale-compact-workspace sniptale-inspector-surface sniptale-content-appearance-surface'
          : '',
        'sniptale-callout-settings-popover sniptale-glass-popover',
        'sniptale-glass-popover--wide sniptale-content-popover--compact',
        'sniptale-content-popover--toolbar-menu sniptale-content-popover--scroll',
        'sniptale-main-toolbar-popover',
      ].join(' ')}
      dataUi="content.toolbar.future-callout-popover"
      isOpen={props.isOpen}
      popoverRef={popoverRef}
      portalTarget={portalTarget}
      style={{ ...presentation.style, width: SETTINGS_POPOVER_WIDTH }}
    >
      <CalloutSettingsPopoverContent
        {...(props.creationPlacement ? { creationPlacement: props.creationPlacement } : {})}
        {...(props.frameColors ? { frameColors: props.frameColors } : {})}
        handleDelete={props.onDisable}
        handleSettingChange={handleSettingChange}
        headerContext={headerContext}
        hideDisableAction={Boolean(props.creationPlacement) || Boolean(props.hideDisableAction)}
        {...(presentation.drag ? { headerDrag: presentation.drag } : {})}
        localSettings={localSettings}
        onApplyPreset={applyPreset}
        {...(props.onApplyToFuture ? { onApplyToFuture: props.onApplyToFuture } : {})}
        onForkPreset={forkPreset}
        onClose={props.onClose}
        onNestedLayerChange={setNestedLayerOpen}
        onResetPreset={(preset) => void presets.editor.reset(preset)}
        onShowPresets={presets.catalog.refresh}
        onTogglePreset={(preset) => void presets.catalog.toggle(preset)}
        parentPopoverRef={popoverRef}
        pendingPresetIds={presets.catalog.pendingPresetIds}
        portalTarget={portalTarget}
        presetError={presets.catalog.error}
        saveSection={saveSection}
        presets={presets.catalog.visiblePresets}
        {...(props.templateSourceControl
          ? { templateSourceControl: props.templateSourceControl }
          : {})}
      />
    </ContentPopoverAdapter>
  );
}
