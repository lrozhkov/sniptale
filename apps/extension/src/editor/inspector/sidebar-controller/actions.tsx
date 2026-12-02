import { useRef } from 'react';
import type { BrowserFrameState } from '../../../features/editor/document/types';
import { translate } from '../../../platform/i18n';
import { toast } from '@sniptale/ui/product-feedback/toast-service';
import { useEditorController } from '../../application/controller-context';
import { useEditorStore } from '../../state/useEditorStore';
import type { EditorRenderedImageOptions } from '../../document/model/render-options';
import { createStaticSidebarOptions, buildSidebarUtilityActions } from './actions.helpers';
import { useBorderPresetsState, useRecentColorsState } from './actions.state';
import { useSelectionSettingsHistoryPreview } from './history-preview';
import {
  createWorkspaceColorActionForSidebar,
  createWorkspaceDefaultSaveActionForSidebar,
} from './workspace-color-action';
import type { SidebarActionArgs } from './types';

function useBrowserFrameSyncAction(
  args: SidebarActionArgs,
  controller: ReturnType<typeof useEditorController>
) {
  const pending = useRef<{
    sessionId: string | null;
    sourceLayerId: string | undefined;
    browserFrame: BrowserFrameState;
    updates: Partial<BrowserFrameState>;
    completion: ReturnType<typeof Promise.withResolvers<void>>;
  } | null>(null);
  return async (updates: Partial<BrowserFrameState>) => {
    if (updates.enabled === false) {
      pending.current = null;
      await controller.removeBrowserFrame();
      return;
    }
    const { sessionId, layers, browserFrame } = useEditorStore.getState();
    const sourceLayerId = layers.find((layer) => layer.type === 'source-image')?.id;
    const previous = pending.current;
    // The controller can supersede an in-flight render. Carry its edits into the replacement.
    const batch =
      previous?.sessionId === sessionId &&
      previous.sourceLayerId === sourceLayerId &&
      previous.browserFrame === browserFrame
        ? previous
        : {
            sessionId,
            sourceLayerId,
            browserFrame,
            updates: {},
            completion: Promise.withResolvers<void>(),
          };
    const requested = { ...batch.updates, ...updates };
    batch.updates = requested;
    pending.current = batch;
    const { enabled, ...draft } = requested;
    const next = { ...browserFrame, ...draft };
    const apply = async () => {
      if (enabled === true || next.enabled) await controller.applyBrowserFrame(next);
      else args.setBrowserFrame(next);
    };
    const finish = () => {
      if (batch.updates !== requested) return false;
      if (pending.current === batch) pending.current = null;
      return true;
    };
    // Effects started by an earlier edit must wait for the merged header to publish.
    void apply().then(
      () => {
        if (finish()) batch.completion.resolve();
      },
      (error: unknown) => {
        if (finish()) batch.completion.reject(error);
      }
    );
    return batch.completion.promise;
  };
}

export function useEditorInspectorSidebarActions(args: SidebarActionArgs, hasImage: boolean) {
  const controller = useEditorController();
  const { borderPresets, defaultBorderPresetId } = useBorderPresetsState();
  const { recentColors, rememberRecentColor } = useRecentColorsState();
  const selectionSettingsEnabled =
    args.selection.hasSelection && !args.selection.selectedObjectLocked;
  const historyPreview = useSelectionSettingsHistoryPreview({
    controller,
    selectionSettingsEnabled,
  });
  const syncBrowserFrame = useBrowserFrameSyncAction(args, controller);

  const patchStep = (patch: Parameters<typeof args.updateStepSettings>[0]) => {
    if (args.selection.selectedObjectType === 'step') {
      args.updateSelectionStepSettings(patch);
      controller.applyActiveSettingsToSelection();
    } else {
      args.updateStepSettings(patch);
      controller.refreshActiveToolSettingsPreview();
    }
  };
  const patchImage = (patch: Parameters<typeof args.updateImageSettings>[0]) => {
    if (
      args.selection.selectedObjectType === 'image' ||
      args.selection.selectedObjectType === 'source-image' ||
      args.selection.selectedObjectType === 'background'
    ) {
      args.updateSelectionImageSettings(patch);
      controller.applyActiveSettingsToSelection();
    } else {
      args.updateImageSettings(patch);
    }
  };
  const utility = buildSidebarUtilityActions({
    controller,
    confirmOpenLibrary: args.confirmOpenLibrary,
    defaultImagePresetId: args.defaultImagePresetId,
    hasImage,
    rememberRecentColor,
    savePresets: args.savePresets,
    setFrameDraft: args.setFrameDraft,
    syncBrowserFrame,
  });

  const selectionActions = {
    applyImagePatch: (patch: Parameters<typeof patchImage>[0]) => {
      patchImage(patch);
      if (selectionSettingsEnabled) controller.commitHistory();
    },
    previewImagePatch: (patch: Parameters<typeof patchImage>[0]) =>
      historyPreview.previewSelectionSettings(() => patchImage(patch)),
    applyStepPatch: (patch: Parameters<typeof patchStep>[0]) => {
      patchStep(patch);
      if (selectionSettingsEnabled) controller.commitHistory();
    },
    previewStepPatch: (patch: Parameters<typeof patchStep>[0]) =>
      historyPreview.previewSelectionSettings(() => patchStep(patch)),
    commitPendingSelectionSettings: historyPreview.commitPendingSelectionSettings,
    applyTextStyle: (command: Parameters<typeof controller.applyTextSelectionStyle>[0]) => {
      controller.applyTextSelectionStyle(command);
    },
  };
  const catalogActions = {
    applyWorkspaceColor: createWorkspaceColorActionForSidebar(args, rememberRecentColor),
    saveWorkspaceColorAsDefault: createWorkspaceDefaultSaveActionForSidebar(args),
    borderPresetOptions: borderPresets
      .filter((preset) => preset.enabled !== false)
      .map((preset) => ({ label: preset.name, value: preset.id })),
    borderPresets,
    defaultBorderPresetId,
    recentColors,
  };
  const editorActions = {
    copyRenderedImageDisabledReason: null,
    onApplyFrame: async () => {
      await controller.applyFrameSettings(args.frameDraft);
      useEditorStore.getState().setFreshImageBackgroundPending(false);
    },
    onCopyRenderedImage: async (options?: EditorRenderedImageOptions) => {
      if (!hasImage) return;
      try {
        await controller.copyRenderedImage(options);
      } catch (error) {
        toast.error(translate('editor.runtime.copyImageFailed'));
        throw error;
      }
    },
    insertOrUpdateBrowserFrame: async () => {
      if (hasImage) await controller.applyBrowserFrame(useEditorStore.getState().browserFrame);
    },
    syncBrowserFrame,
  };
  return {
    catalogActions,
    editorActions,
    selectionActions,
    staticOptions: createStaticSidebarOptions(),
    utilityActions: utility,
  };
}
