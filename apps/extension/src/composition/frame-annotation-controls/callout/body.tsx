import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { AnnotationPlacementControl } from '../creation-placement';
import type {
  CalloutAnchor,
  CalloutPlacement,
  CalloutPreset,
  CalloutSettings,
} from '@sniptale/runtime-contracts/highlighter/callout';
import { translate } from '../../../platform/i18n';
import { getPreferredSideFromAnchor } from '../../../features/highlighter/frame-annotation/callout/geometry';
import type { CalloutSettingsPatch } from '../../../features/highlighter/frame-annotation/callout/model';
import { CalloutPositionSection, CalloutPresetSection } from './views';
import {
  CalloutBadgeSubeditorContent,
  CalloutManualSettings,
  CalloutTitleSubeditorContent,
  type CalloutSubeditorId,
} from '../../../ui/highlighter-preset-editor/callout/inspector';
import {
  CalloutSaveSettings,
  type CalloutSaveSectionProps,
} from '../../../ui/highlighter-preset-editor/callout/inspector-save';
import type { CalloutFrameColors } from '../../../features/highlighter/callout-color-bindings';
import type { FloatingPopoverDrag } from '../popover/drag';
import type { SettingsPopoverContext } from '../popover/header';
import { selectOrClosePopoverPreset } from '../popover/preset-selection';
import { AnchoredSecondarySheet } from '../popover/secondary-sheet';
import {
  createTemplateSourceHeaderControl,
  type TemplateSourceControl,
} from '../popover/template-source';
import {
  AnnotationTemplatePopoverShell,
  useAnnotationTemplatePopoverSession,
} from '../popover/template-popover-shell';

const ignoreFloatingInteractionChange = () => undefined;

export function createCalloutAnchorPlacement(
  anchor: CalloutAnchor
): Pick<CalloutPlacement, 'anchor' | 'side'> {
  return { anchor, side: getPreferredSideFromAnchor(anchor) ?? 'top' };
}

export function CalloutSettingsPopoverContent(props: {
  handleDelete: () => void;
  headerContext: SettingsPopoverContext;
  hideDisableAction?: boolean;
  headerDrag?: FloatingPopoverDrag;
  handleSettingChange: (patch: CalloutSettingsPatch) => void;
  frameColors?: CalloutFrameColors;
  localSettings: CalloutSettings;
  onApplyPreset: (preset: CalloutPreset) => void;
  onForkPreset?: (preset: CalloutPreset) => void;
  onResetPreset?: ((preset: CalloutPreset) => void) | undefined;
  onShowPresets: () => void | Promise<void>;
  onTogglePreset?: (preset: CalloutPreset) => void;
  parentPopoverRef?: RefObject<HTMLElement | null>;
  pendingPresetIds: ReadonlySet<string>;
  portalTarget?: Element | DocumentFragment;
  presets: CalloutPreset[];
  presetError: string | null;
  saveSection: CalloutSaveSectionProps;
  onClose: () => void;
  onNestedLayerChange?: ((open: boolean) => void) | undefined;
  onApplyToFuture?: () => void;
  templateSourceControl?: TemplateSourceControl;
  creationPlacement?: AnnotationPlacementControl;
}) {
  const session = useAnnotationTemplatePopoverSession({
    activeTemplateId: props.localSettings.sourcePresetId,
    headerContext: props.headerContext,
    onApplyToFuture: props.onApplyToFuture,
    onFork: props.onForkPreset ?? (() => props.handleSettingChange({ sourcePresetId: undefined })),
    onRestore: props.onApplyPreset,
    onShowTemplates: props.onShowPresets,
    templates: props.presets,
    tool: 'callout',
  });
  const { applyToFuture, popoverHeight, saveOpen, scrollBodyRef, showGuards, workflow } = session;
  const [activeSubeditor, setActiveSubeditor] = useState<CalloutSubeditorId | null>(null);
  const fallbackPopoverRef = useRef<HTMLElement | null>(null);
  const subeditorTriggerRef = useRef<HTMLButtonElement | null>(null);
  const nestedLayersRef = useRef({ manual: false, sheet: false });
  const reportedNestedRef = useRef(false);
  const onNestedLayerChangeRef = useRef(props.onNestedLayerChange);
  onNestedLayerChangeRef.current = props.onNestedLayerChange;

  const emitNestedLayer = useCallback(() => {
    const next = nestedLayersRef.current.manual || nestedLayersRef.current.sheet;
    if (next === reportedNestedRef.current) return;
    reportedNestedRef.current = next;
    onNestedLayerChangeRef.current?.(next);
  }, []);

  const handleManualNestedLayerChange = useCallback(
    (open: boolean) => {
      nestedLayersRef.current.manual = open;
      emitNestedLayer();
    },
    [emitNestedLayer]
  );

  const handleSheetNestedLayerChange = useCallback(
    (open: boolean) => {
      nestedLayersRef.current.sheet = open;
      emitNestedLayer();
    },
    [emitNestedLayer]
  );

  useLayoutEffect(() => {
    if (props.parentPopoverRef) return;
    fallbackPopoverRef.current =
      scrollBodyRef.current?.closest<HTMLElement>(
        '.sniptale-callout-settings-popover, .sniptale-content-popover'
      ) ?? null;
  });

  useEffect(() => {
    if (workflow.session.mode !== 'temporary') {
      setActiveSubeditor(null);
    }
  }, [workflow.session.mode]);

  useEffect(() => {
    if (saveOpen || applyToFuture.confirming || workflow.confirmingReturn) {
      setActiveSubeditor(null);
    }
  }, [applyToFuture.confirming, saveOpen, workflow.confirmingReturn]);

  useEffect(() => {
    if (activeSubeditor === 'title' && !props.localSettings.style.title.enabled) {
      setActiveSubeditor(null);
    }
    if (activeSubeditor === 'badge' && !props.localSettings.style.badge.enabled) {
      setActiveSubeditor(null);
    }
  }, [
    activeSubeditor,
    props.localSettings.style.badge.enabled,
    props.localSettings.style.title.enabled,
  ]);

  useEffect(
    () => () => {
      if (reportedNestedRef.current) {
        reportedNestedRef.current = false;
        onNestedLayerChangeRef.current?.(false);
      }
    },
    []
  );

  const effectivePopoverRef = props.parentPopoverRef ?? fallbackPopoverRef;
  const handleOpenSubeditor = useCallback(
    (id: CalloutSubeditorId | null, triggerEl?: HTMLButtonElement | null) => {
      if (triggerEl) subeditorTriggerRef.current = triggerEl;
      setActiveSubeditor(id);
    },
    []
  );

  const sourceControl = props.templateSourceControl
    ? createTemplateSourceHeaderControl(props.templateSourceControl, {
        forcedDescription: translate('content.callout.templateSourceForcedHint'),
        forcedLabel: translate('content.callout.templateSourceForced'),
        frameDescription: translate('content.callout.templateSourceFrameHint'),
        frameLabel: translate('content.callout.templateSourceFrame'),
      })
    : null;

  return (
    <AnnotationTemplatePopoverShell
      afterBody={
        workflow.session.mode === 'temporary' && !saveOpen && !showGuards && activeSubeditor ? (
          <AnchoredSecondarySheet
            backLabel={translate('content.callout.manualElements')}
            closeLabel={translate('content.callout.closeSettings')}
            dataUi={`content.callout-settings.secondary-sheet.${activeSubeditor}`}
            heightAction={popoverHeight.heightAction}
            isOpen
            onClose={() => setActiveSubeditor(null)}
            onNestedLayerChange={handleSheetNestedLayerChange}
            parentPopoverRef={effectivePopoverRef}
            portalTarget={props.portalTarget}
            returnFocusRef={subeditorTriggerRef}
            showBackButton
            title={translate(
              activeSubeditor === 'title'
                ? 'content.callout.manualTitle'
                : 'content.callout.manualBadge'
            )}
          >
            {activeSubeditor === 'title' ? (
              <CalloutTitleSubeditorContent
                {...(props.frameColors ? { frameColors: props.frameColors } : {})}
                onChange={props.handleSettingChange}
                onNestedLayerChange={handleManualNestedLayerChange}
                settings={props.localSettings}
              />
            ) : (
              <CalloutBadgeSubeditorContent
                {...(props.frameColors ? { frameColors: props.frameColors } : {})}
                onChange={props.handleSettingChange}
                onNestedLayerChange={handleManualNestedLayerChange}
                settings={props.localSettings}
              />
            )}
          </AnchoredSecondarySheet>
        ) : null
      }
      closeLabel={translate('content.callout.closeSettings')}
      creationPlacement={props.creationPlacement}
      destructiveAction={
        props.hideDisableAction
          ? undefined
          : {
              label: translate('content.callout.disableButton'),
              onClick: props.handleDelete,
            }
      }
      headerContext={props.headerContext}
      headerDrag={props.headerDrag}
      onClose={props.onClose}
      pendingPresetIds={props.pendingPresetIds}
      session={session}
      sourceControl={sourceControl}
      title={translate('content.callout.settingsTitle')}
    >
      {workflow.session.mode === 'templates' ? (
        <CalloutPresetSection
          {...(props.frameColors ? { frameColors: props.frameColors } : {})}
          {...(props.localSettings.sourcePresetId
            ? { activePresetId: props.localSettings.sourcePresetId }
            : {})}
          onApplyPreset={(preset) => {
            selectOrClosePopoverPreset({
              isActive: props.localSettings.sourcePresetId === preset.id,
              onApply: props.onApplyPreset,
              onClose: props.onClose,
              preset,
            });
          }}
          onFloatingInteractionChange={
            props.onNestedLayerChange
              ? handleManualNestedLayerChange
              : ignoreFloatingInteractionChange
          }
          {...(props.onResetPreset ? { onResetPreset: props.onResetPreset } : {})}
          pendingPresetIds={props.pendingPresetIds}
          presets={props.presets}
          error={props.presetError}
        />
      ) : saveOpen ? (
        <CalloutSaveSettings
          {...props.saveSection}
          onCreate={(name) =>
            props.saveSection.onCreate(name, workflow.session.sourceTemplate?.tagIds ?? [])
          }
          onCreated={workflow.completeSave}
          onOverwritten={workflow.completeSave}
        />
      ) : (
        <CalloutManualSettings
          {...(props.frameColors ? { frameColors: props.frameColors } : {})}
          settings={props.localSettings}
          onNestedLayerChange={handleManualNestedLayerChange}
          onSectionChange={(section) => {
            if (section !== 'elements') setActiveSubeditor(null);
          }}
          positionSection={
            <CalloutPositionSection
              embedded
              anchor={props.localSettings.placement.anchor}
              onChange={(anchor) =>
                props.handleSettingChange({
                  placement: createCalloutAnchorPlacement(anchor),
                })
              }
            />
          }
          subeditorHost={{
            activeSubeditor,
            onOpenSubeditor: handleOpenSubeditor,
          }}
          onChange={props.handleSettingChange}
        />
      )}
    </AnnotationTemplatePopoverShell>
  );
}
