import { AutosaveControl } from '@sniptale/ui/autosave-control';
import { ToolbarSeparator } from './separator';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProjectMenu } from './project-menu';
import { Redo2, Undo2, Magnet } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate } from '../../../../platform/i18n';
import {
  useVideoEditorAutosaveController,
  useVideoEditorHistoryController,
  useVideoEditorHeaderController,
} from '../../../runtime/controller/composition/hooks';
import { toolbarIconButtonClassName } from './sections/constants/button';
import { ProjectTimelinePlaybackSummary } from './sections/playback-summary';
import { ProjectTimelineToolbarLeadingControls } from './sections/leading';
import { ProjectTimelineToolbarTrailingActions } from './sections/trailing';
import type { ProjectTimelineToolbarProps } from './types';
import { requestVideoEditorSaveRetry } from '../../../runtime/session/save-retry';

type ToolbarTrailingControlsInput = Pick<
  ProjectTimelineToolbarProps,
  | 'fitSelectionDuration'
  | 'pixelsPerSecond'
  | 'zoomContext'
  | 'onFitProject'
  | 'onFitSelection'
  | 'onTimelinePreviewSuspendedChange'
  | 'onZoomChange'
>;

function createToolbarLeadingControlsProps({
  historyActions,
  historySelected,
  historyVisible,
  hasHistory,
  canAddMotionRegion,
  canAddSpatialRegion,
  canDuplicateSelection,
  canDeleteSelectedClip,
  canEditSelectedClip,
  insertion,
  canSplitSelectedClip,
  selectedClip,
  onDeleteSelectedClip,
  onDuplicateSelectedClip,
  onSplitSelectedClip,
}: Pick<
  ProjectTimelineToolbarProps,
  | 'historyActions'
  | 'historySelected'
  | 'historyVisible'
  | 'hasHistory'
  | 'canAddMotionRegion'
  | 'canAddSpatialRegion'
  | 'canDuplicateSelection'
  | 'canDeleteSelectedClip'
  | 'canEditSelectedClip'
  | 'insertion'
  | 'canSplitSelectedClip'
  | 'selectedClip'
  | 'onDeleteSelectedClip'
  | 'onDuplicateSelectedClip'
  | 'onSplitSelectedClip'
>) {
  return {
    ...(historyActions ? { historyActions } : {}),
    historySelected: historySelected ?? false,
    historyVisible: historyVisible ?? false,
    hasHistory: hasHistory ?? false,
    canAddMotionRegion,
    canAddSpatialRegion: canAddSpatialRegion ?? true,
    canDuplicateSelection,
    canDeleteSelectedClip,
    canEditSelectedClip,
    insertion,
    canSplitSelectedClip,
    selectedClip,
    onDeleteSelectedClip,
    onDuplicateSelectedClip,
    onSplitSelectedClip,
  };
}

function createToolbarTrailingControlsProps({
  fitSelectionDuration,
  pixelsPerSecond,
  zoomContext,
  onFitProject,
  onFitSelection,
  onTimelinePreviewSuspendedChange,
  onZoomChange,
}: ToolbarTrailingControlsInput) {
  return {
    fitSelectionDuration,
    pixelsPerSecond,
    zoomContext,
    onFitProject,
    onFitSelection,
    onTimelinePreviewSuspendedChange,
    onZoomChange,
  };
}

export function ProjectTimelineToolbar(controlsProps: ProjectTimelineToolbarProps) {
  const history = useVideoEditorHistoryController();
  const header = useVideoEditorHeaderController();
  const editingDisabled =
    controlsProps.playback.isPlaying || Boolean(controlsProps.playback.isPreparingPlayback);
  return (
    <div
      data-ui="video-editor.timeline.toolbar"
      className={[
        'grid grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)] items-center gap-2 border-b',
        'border-[color:var(--sniptale-color-border-soft)] px-3 py-2',
        '@max-[1000px]/timeline:px-2 @max-[1000px]/timeline:py-1',
        '[--timeline-control-height:36px] [--timeline-control-width:36px] [--timeline-control-gap:6px]',
        '@max-[1400px]/timeline:[--timeline-control-height:32px]',
        '@max-[1400px]/timeline:[--timeline-control-width:32px]',
        '@max-[1400px]/timeline:[--timeline-control-gap:4px]',
        '@max-[1000px]/timeline:[--timeline-control-height:28px]',
        '@max-[1000px]/timeline:[--timeline-control-width:24px]',
        '@max-[1000px]/timeline:[--timeline-control-gap:2px]',
        '[&_svg]:size-4',
      ].join(' ')}
    >
      <fieldset
        disabled={editingDisabled}
        className="m-0 flex min-w-0 shrink-0 items-center justify-center gap-[var(--timeline-control-gap)] border-0 p-0"
      >
        <ProjectTimelineToolbarLeadingControls
          {...createToolbarLeadingControlsProps(controlsProps)}
        />
      </fieldset>
      <ProjectTimelinePlaybackSummary {...controlsProps.playback} />
      <div className="flex items-center justify-end gap-[var(--timeline-control-gap)]">
        <ContentToolbarButton
          tone="utility"
          className={toolbarIconButtonClassName}
          title={`${translate('videoEditor.app.undo')} (${translate('videoEditor.app.undoShortcut')})`}
          disabled={editingDisabled || !history.canUndo}
          onClick={history.onUndo}
          dataUi="video-editor.timeline.toolbar.undo"
        >
          <Undo2 aria-hidden="true" />
        </ContentToolbarButton>
        <ContentToolbarButton
          tone="utility"
          className={toolbarIconButtonClassName}
          title={`${translate('videoEditor.app.redo')} (${translate('videoEditor.app.redoShortcut')})`}
          disabled={editingDisabled || !history.canRedo}
          onClick={history.onRedo}
          dataUi="video-editor.timeline.toolbar.redo"
        >
          <Redo2 aria-hidden="true" />
        </ContentToolbarButton>
        <ToolbarSeparator />
        <TimelineAutosaveControl />
        <ToolbarSeparator />
        <ProjectTimelineToolbarTrailingActions
          {...createToolbarTrailingControlsProps(controlsProps)}
        />
        {header && (
          <ContentToolbarButton
            className={toolbarIconButtonClassName}
            title={translate('videoEditor.app.magnetButton')}
            active={header.grid.magnetEnabled}
            aria-pressed={header.grid.magnetEnabled}
            onClick={header.grid.onToggleMagnet}
            dataUi="video-editor.timeline.toolbar.magnet"
          >
            <Magnet aria-hidden="true" />
          </ContentToolbarButton>
        )}
        <ToolbarSeparator />
        {header && (
          <ProjectMenu projectName={header.projectName} onExport={header.onOpenExportDialog} />
        )}
      </div>
    </div>
  );
}

function TimelineAutosaveControl() {
  const autosave = useVideoEditorAutosaveController();
  const header = useVideoEditorHeaderController();
  if (!header) return null;
  return (
    <AutosaveControl
      {...autosave}
      openOnError
      actions={
        header.saveStateMeta.state === 'conflict' ? (
          <ProductActionButton compact tone="secondary" onClick={() => window.location.reload()}>
            {translate('editor.documentActions.reloadLatest')}
          </ProductActionButton>
        ) : header.saveStateMeta.state === 'error' ? (
          <ProductActionButton compact tone="secondary" onClick={requestVideoEditorSaveRetry}>
            {translate('common.actions.retry')}
          </ProductActionButton>
        ) : null
      }
      state={
        header.saveStateMeta.state === 'idle' ? 'dirty' : (header.saveStateMeta.state ?? 'saved')
      }
      labels={{
        title: translate('editor.documentActions.autosaveTitle'),
        switch: translate('editor.documentActions.autosaveSwitch'),
        errorDescription: translate('editor.documentActions.autosaveErrorDescription'),
        on: translate('editor.documentActions.autosaveOnDescription'),
        off: translate('editor.documentActions.autosaveOffDescription'),
        paused: translate('editor.documentActions.autosaveOffStatus'),
        dirty: translate('common.states.dirty'),
        saving: translate('common.states.saving'),
        saved: translate('common.states.saved'),
        error: translate('editor.documentActions.saveErrorTitle'),
        conflict: translate('editor.documentActions.autosaveConflict'),
        close: translate('common.actions.close'),
      }}
    />
  );
}
