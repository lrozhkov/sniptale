import { resolveSourceVoiceoverNavigation } from '../../../features/video/project/source-voiceover-views';
import { WorkspacePanelHeader } from '../../../ui/workspace-panel-header';
import type { ProjectAssetUse } from '../../../features/video/project/media-usage';
import { VideoEditorWorkspaceHeaderActions } from '../floating/top-panels';
import { useWorkspaceTrackPresentation } from './track-presentation';
import React, { useContext, useEffect, useState } from 'react';
import { RuntimeProjectContext } from '../../runtime/controller/composition/contexts';
import { CompactSegmentedSelector } from '../../../ui/compact-inspector-controls/control-renderers';
import { FloatingChromePanel } from '@sniptale/ui/floating-chrome';
import { translate } from '../../../platform/i18n';
import { VideoEditorSourceViewer } from './source-viewer';
import type { VideoProjectAsset } from '../../../features/video/project/types';
import { ProjectTimeline } from '../../timeline/project';
import type { TimelineRevealRequest, TimelineRevealTarget } from '../../timeline/project/types';
import { PreviewStage } from '../../preview/stage';
import { VideoEditorMaterials } from './materials';
import type { VideoPreviewCanvasInsertKind } from '../../preview/stage/types';
import { VideoEditorWorkspaceEffectsLibrary } from './effects-library';
import type { WorkspaceEffectBundlesState } from './effect-bundles';
import { getProjectTimelineProps } from './timeline-props';
import type { VideoEditorEffectDocumentDragPayload } from '../../contracts/effect-document-drag';
import type { VideoEditorEffectApplicationTarget } from '../../contracts/effect-document-drag';
import type { EffectLibraryOperations } from '../../library/effects-dock/operations';
import type { VideoEditorEffectCatalogItem } from '../../library/effects-dock/types';
import type { EffectEditingPort } from '../../contracts/controller-store';
import { placeMaterialWithTelemetry } from '../../runtime/commands/material-placement';
import {
  getCurrentVideoEditorProjectSnapshot,
  getCurrentVideoEditorCurrentTime,
  subscribeVideoEditorPlaybackTime,
} from '../../runtime/controller/store';
import {
  VideoEditorWorkspaceHeader,
  VideoEditorLibraryNavigation,
  WorkspacePanelCloseButton,
} from '../floating';
import {
  WorkspacePanelDockToggle,
  WorkspacePanelResizeHandle,
  type WorkspacePanelResize,
} from '../floating/panel-layout';
import {
  useVideoEditorHeaderController,
  useWorkspacePreviewContext,
  useVideoEditorBlockingOverlayContext,
  useVideoEditorLayoutController,
  useVideoEditorPreviewController,
  useVideoEditorTimelineController,
} from '../../runtime/controller/composition/hooks';
import {
  useVideoEditorEffectEditingPort,
  useVideoEditorProjectLifecyclePort,
  useVideoEditorTimelineEditingPort,
} from '../../runtime/controller/store';

export function VideoEditorWorkspaceCanvas(props: VideoEditorWorkspaceCanvasProps) {
  const [revealRequest, setRevealRequest] = useState<TimelineRevealRequest>();
  const layout = useVideoEditorLayoutController();
  const projectId = useVideoEditorProjectLifecyclePort((port) => port.project?.id);
  const viewer = useWorkspacePreviewContext();
  const previewHeight = props.previewHeightStyle.height ?? '60%';
  return (
    <div data-ui="video-editor.workspace.canvas-shell" className="min-h-0 min-w-0 flex-1 p-3">
      <div
        ref={layout.workspaceSplitRef}
        className="grid h-full min-h-0 min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] gap-0"
        data-materials-dock={props.materialsPanel.fullHeight ? 'full' : 'viewer'}
        data-inspector-dock={props.inspectorFullHeight ? 'full' : 'viewer'}
        style={{
          gridTemplateRows: `minmax(0, min(${previewHeight}, calc(100% - 228px))) 8px minmax(220px, 1fr)`,
        }}
      >
        <div data-ui="video-editor.workspace.upper" className="contents">
          <VideoEditorWorkspaceUpper
            key={projectId ?? 'empty'}
            {...props}
            onRevealTarget={(target) =>
              setRevealRequest((previous) => ({ ...target, serial: (previous?.serial ?? 0) + 1 }))
            }
          />
        </div>
        <div
          className="col-start-3 row-start-1 flex min-h-0 min-w-0"
          style={{ gridRowEnd: props.inspectorFullHeight ? 4 : 2 }}
        >
          {props.inspector}
        </div>
        <div
          className="col-start-1 row-start-2"
          style={{
            gridColumnStart: props.materialsPanel.fullHeight ? 2 : 1,
            gridColumnEnd: props.inspectorFullHeight ? 3 : 4,
          }}
        >
          <VideoEditorWorkspaceResizeHandle
            onPointerDown={layout.handleStartVerticalResize}
            onDoubleClick={viewer.resetPaneHeight}
            onKeyDown={viewer.handleVerticalResizeKeyDown}
          />
        </div>
        <div
          className="col-start-1 row-start-3 flex min-h-0 min-w-0"
          onPointerDownCapture={() => viewer.setSourceViewerActive(false)}
          onFocusCapture={() => viewer.setSourceViewerActive(false)}
          style={{
            gridColumnStart: props.materialsPanel.fullHeight ? 2 : 1,
            gridColumnEnd: props.inspectorFullHeight ? 3 : 4,
          }}
        >
          <VideoEditorWorkspaceTimeline {...props} revealRequest={revealRequest} />
        </div>
      </div>
    </div>
  );
}

interface VideoEditorWorkspaceCanvasProps {
  onRevealWatermark: () => void;
  onRevealEffect?: (groupId: string, token: string) => void;
  onRevealBookends: () => void;
  inspectorPanel: { isOpen: boolean; onToggle: () => void };
  onMaterialsOpenChange: (open: boolean) => void;
  materialsPanel: { resize: WorkspacePanelResize; fullHeight: boolean; onToggle: () => void };
  inspectorFullHeight?: boolean;
  materialsOpen?: boolean;
  inspector: React.ReactNode;
  activeInsertKind: VideoPreviewCanvasInsertKind | null;
  effectBundles: WorkspaceEffectBundlesState;
  effectOperations: EffectLibraryOperations;
  effectsLibraryDockOpen: boolean;
  effectKind?: 'standalone' | 'targetEffect' | 'transition';
  previewHeightStyle: React.CSSProperties;
  onClearActiveInsertKind: () => void;
  onEffectsLibraryDockOpenChange: (
    open: boolean,
    kind?: 'standalone' | 'targetEffect' | 'transition'
  ) => void;
}

function VideoEditorWorkspaceUpper(
  props: VideoEditorWorkspaceCanvasProps & {
    onRevealTarget: (target: TimelineRevealTarget) => void;
  }
) {
  const recordingLayout = useVideoEditorLayoutController();
  const recording = useContext(RuntimeProjectContext)?.recordingLeave;
  const header = useVideoEditorHeaderController();
  const preview = useVideoEditorPreviewController(false);
  const viewer = useWorkspacePreviewContext();
  const blocking = useVideoEditorBlockingOverlayContext();
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const renameAsset = useVideoEditorTimelineEditingPort((port) => port.renameAsset);
  const removeUnusedAssets = useVideoEditorTimelineEditingPort((port) => port.removeUnusedAssets);
  const appendMaterial = useVideoEditorTimelineEditingPort((port) => port.appendMaterial);
  const insertMaterial = useVideoEditorTimelineEditingPort((port) => port.insertMaterial);
  const overlayMaterial = useVideoEditorTimelineEditingPort((port) => port.overlayMaterial);
  const setSourceActive = viewer.setSourceViewerActive;
  useEffect(() => () => setSourceActive(false), [setSourceActive]);
  const source = preview?.project.assets.find(({ id }) => id === selectedAssetId) ?? null;
  useEffect(() => {
    if (!source) setSourceActive(false);
  }, [source, setSourceActive]);
  if (!preview) return <div className="min-h-0 min-w-0 flex-1" />;
  const sourceActive = viewer.sourceViewerActive && source !== null;
  const showSource = () => {
    preview.transport.onPausePlayback();
    setSourceActive(true);
  };
  const viewerHeading = (
    <VideoEditorWorkspaceHeader
      libraryOpen={Boolean(props.materialsOpen || props.effectsLibraryDockOpen)}
      onOpenLibraryPanel={() => props.onMaterialsOpenChange(true)}
      onOpenEffectsPanel={(kind) => props.onEffectsLibraryDockOpenChange(true, kind)}
    >
      {source && (
        <WorkspaceViewerHeading
          source={source}
          onClose={() => {
            setSourceActive(false);
            setSelectedAssetId(null);
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>('[data-ui="video-editor.workspace.viewer"]')
                ?.focus()
            );
          }}
          sourceActive={sourceActive}
          onChange={(active) => (active ? showSource() : setSourceActive(false))}
        />
      )}
    </VideoEditorWorkspaceHeader>
  );
  return (
    <>
      <WorkspaceLibraryPanel {...props}>
        {props.materialsOpen && (
          <VideoEditorMaterials
            onRecordAudio={recordingLayout.openAudioRecordingDialog}
            onShowUse={(use) => {
              const pausedTime = preview.transport.onPausePlayback();
              setSourceActive(false);
              setSelectedAssetId(null);
              revealWorkspaceMaterial(use, preview, props.onRevealTarget, pausedTime);
              if (use.kind === 'watermark') props.onRevealWatermark();
              if (use.kind === 'bookend-preset' || use.kind === 'composition-join')
                props.onRevealBookends();
            }}
            onRename={renameAsset}
            onRemoveUnused={removeUnusedAssets}
            onOpenLibrary={() => header?.onOpenLibraryPanel()}
            project={preview.project}
            onImport={preview.onImport}
            selectedAssetId={selectedAssetId}
            onSelect={(asset) => {
              setSelectedAssetId(asset.id);
              showSource();
            }}
          />
        )}
        <VideoEditorWorkspaceEffectsLibrary
          onRevealEffect={(groupId, token) => {
            setSourceActive(false);
            setSelectedAssetId(null);
            props.onRevealEffect?.(groupId, token);
          }}
          effectBundles={props.effectBundles}
          effectOperations={props.effectOperations}
          isOpen={props.effectsLibraryDockOpen}
          kind={props.effectKind ?? 'targetEffect'}
        />
      </WorkspaceLibraryPanel>
      <div
        className="col-start-2 row-start-1 flex min-h-0 min-w-0 flex-col"
        tabIndex={-1}
        data-ui="video-editor.workspace.viewer"
        data-viewer={sourceActive ? 'source' : 'montage'}
      >
        <WorkspacePreviewStage
          mutePreviewAudio={
            recordingLayout.audioRecordingDialogOpen || (recording?.capturing ?? false)
          }
          headerContent={viewerHeading}
          headerActions={
            <VideoEditorWorkspaceHeaderActions
              inspectorOpen={props.inspectorPanel.isOpen}
              onOpenInspector={props.inspectorPanel.onToggle}
            />
          }
          alternateView={{
            active: sourceActive,
            content: (
              <VideoEditorSourceViewer
                asset={source}
                assetUrl={source ? preview.assetUrls[source.id] : undefined}
                active={sourceActive && !blocking}
                fps={preview.project.fps}
                onAppend={(assetId, range, signal) =>
                  placeMaterialWithTelemetry({
                    assetId,
                    range,
                    signal,
                    getProject: getCurrentVideoEditorProjectSnapshot,
                    getCurrentTime: getCurrentVideoEditorCurrentTime,
                    place: appendMaterial,
                  })
                }
                onInsert={(assetId, range, signal) =>
                  placeMaterialWithTelemetry({
                    assetId,
                    range,
                    signal,
                    getProject: getCurrentVideoEditorProjectSnapshot,
                    getCurrentTime: getCurrentVideoEditorCurrentTime,
                    place: insertMaterial,
                  })
                }
                onOverlay={(assetId, range, signal) =>
                  placeMaterialWithTelemetry({
                    assetId,
                    range,
                    signal,
                    getProject: getCurrentVideoEditorProjectSnapshot,
                    getCurrentTime: getCurrentVideoEditorCurrentTime,
                    place: overlayMaterial,
                  })
                }
                onPlaced={() => setSourceActive(false)}
              />
            ),
          }}
          {...createWorkspacePreviewProps(props, preview)}
        />
      </div>
    </>
  );
}

function WorkspaceLibraryPanel(
  props: VideoEditorWorkspaceCanvasProps & {
    children: React.ReactNode;
  }
) {
  const libraryNavigation = (
    <VideoEditorLibraryNavigation
      active={
        props.effectsLibraryDockOpen
          ? props.effectKind === 'standalone'
            ? 'annotations'
            : props.effectKind === 'transition'
              ? 'transitions'
              : 'effects'
          : 'materials'
      }
      onChange={(active) =>
        active === 'materials'
          ? props.onMaterialsOpenChange(true)
          : props.onEffectsLibraryDockOpenChange(
              true,
              active === 'annotations'
                ? 'standalone'
                : active === 'transitions'
                  ? 'transition'
                  : 'targetEffect'
            )
      }
    />
  );
  const libraryActions = (
    <div className="flex shrink-0 items-center gap-1">
      <WorkspacePanelDockToggle
        fullHeight={props.materialsPanel.fullHeight}
        onToggle={props.materialsPanel.onToggle}
        dataUi="video-editor.materials.dock-toggle"
      />
      <WorkspacePanelCloseButton
        dataUi="video-editor.materials.close"
        title={translate('common.actions.close')}
        onClose={() => props.onMaterialsOpenChange(false)}
      />
    </div>
  );
  return (
    <>
      {(props.materialsOpen || props.effectsLibraryDockOpen) && (
        <div
          className="col-start-1 row-start-1 flex min-h-0 min-w-0"
          style={{ gridRowEnd: props.materialsPanel.fullHeight ? 4 : 2 }}
        >
          <div
            className="@container/library min-h-0 min-w-0"
            style={{ width: props.materialsPanel.resize.width }}
          >
            <FloatingChromePanel
              className="flex h-full min-h-0 flex-col overflow-hidden"
              dataUi="video-editor.library.panel"
            >
              <WorkspacePanelHeader actions={libraryActions}>
                {libraryNavigation}
              </WorkspacePanelHeader>
              <div className="min-h-0 flex-1">{props.children}</div>
            </FloatingChromePanel>
          </div>
          <WorkspacePanelResizeHandle
            resize={props.materialsPanel.resize}
            label={translate('videoEditor.app.resizeMaterials')}
            dataUi="video-editor.materials.resize"
          />
        </div>
      )}
    </>
  );
}

const noTimeSubscription = () => () => {};
const readPlayingTime = () => null;

/** Live frames receive the transport directly. Paused navigation uses the editor time store. */
function WorkspacePreviewStage(
  props: Omit<React.ComponentProps<typeof PreviewStage>, 'currentTime'>
) {
  const live = props.isPlaying;
  const readTime = live ? readPlayingTime : getCurrentVideoEditorCurrentTime;
  const pausedTime = React.useSyncExternalStore<number | null>(
    live ? noTimeSubscription : subscribeVideoEditorPlaybackTime,
    readTime,
    readTime
  );
  const playStart = React.useMemo(getCurrentVideoEditorCurrentTime, [live, props.project.id]);
  const currentTime = pausedTime ?? playStart;
  return <PreviewStage {...props} currentTime={currentTime} />;
}

function createWorkspacePreviewProps(
  props: VideoEditorWorkspaceCanvasProps,
  preview: NonNullable<ReturnType<typeof useVideoEditorPreviewController>>
): Omit<React.ComponentProps<typeof PreviewStage>, 'currentTime'> {
  return {
    activeInsertKind: props.activeInsertKind,
    assetUrls: preview.assetUrls,
    grid: preview.grid,
    isPlaying: preview.transport.isPlaying,
    playbackRange: preview.transport.playbackRange,
    placementMode: preview.selection.placementMode,
    project: preview.project,
    previewRenderer: preview.preferences.renderer,
    previewPreferencesSaveFailed: preview.preferences.saveFailed,
    previewShowFrameRate: preview.preferences.showFrameRate,
    onPreviewShowFrameRateChange: preview.preferences.onShowFrameRateChange,
    previewFrameRate: preview.preferences.frameRate,
    previewRasterPreset: preview.preferences.rasterPreset,
    previewZoom: preview.preferences.zoom,
    registerPreviewRuntime: preview.transport.registerPreviewRuntime,
    selectedActionOccurrence: preview.selection.selectedActionOccurrence,
    selectedClipId: preview.selection.selectedClipId,
    selectedEffectInstanceId: preview.selection.selectedEffectInstanceId,
    selectedMotionRegion: preview.selection.selectedMotionRegion,
    onClearActiveInsertKind: props.onClearActiveInsertKind,
    ...preview.editing,
    onImport: preview.onImport,
    ...createWorkspacePreviewActions(preview),
  };
}

/** Explicit material-use navigation preserves authored data and uses the paused playhead. */
export function revealWorkspaceMaterial(
  use: ProjectAssetUse,
  preview: Pick<
    NonNullable<ReturnType<typeof useVideoEditorPreviewController>>,
    'project' | 'selection' | 'transport'
  >,
  onRevealTarget: (target: TimelineRevealTarget) => void,
  pausedTime: number
) {
  if (
    use.kind === 'scene' ||
    use.kind === 'watermark' ||
    use.kind === 'bookend-preset' ||
    use.kind === 'composition-join' ||
    use.kind === 'source-audio'
  )
    preview.selection.onSelectScene();
  if (use.kind === 'composition-join') {
    const join = preview.project.compositionJoins?.find((item) => item.id === use.joinId);
    const clip = join?.clipId
      ? preview.project.clips.find((item) => item.id === join.clipId)
      : undefined;
    if (clip && join) {
      preview.transport.onSeek(clip.startTime + (join.edge === 'end' ? clip.duration : 0));
      onRevealTarget({ kind: 'clip', clipId: clip.id });
    }
    return;
  }
  if (use.kind === 'source-voiceover') {
    const document = preview.project.sourceVoiceoverDocuments?.find(
      (item) => item.id === use.documentId
    );
    if (!document) return;
    preview.selection.onSelectSourceVoiceover(document.id);
    const { nearest } = resolveSourceVoiceoverNavigation(preview.project, document.id, pausedTime);
    if (nearest) {
      preview.transport.onSeek(nearest.clip.timelineStart);
      onRevealTarget({
        kind: 'source-voiceover',
        documentId: document.id,
        viewId: nearest.clip.id,
      });
    }
    return;
  }
  if (use.kind !== 'clip') return;
  const clip = preview.project.clips.find((clip) => clip.id === use.clipId);
  if (!clip) return;
  preview.selection.onSelectClip(clip.id);
  preview.transport.onSeek(clip.startTime);
  onRevealTarget({ kind: 'clip', clipId: clip.id });
}

function createWorkspacePreviewActions(
  preview: NonNullable<ReturnType<typeof useVideoEditorPreviewController>>
): Pick<
  React.ComponentProps<typeof PreviewStage>,
  | 'onClearPlacementMode'
  | 'onPausePlayback'
  | 'onPreviewRendererChange'
  | 'onPreviewPreferencesRetry'
  | 'onPreviewFrameRateChange'
  | 'onPreviewRasterPresetChange'
  | 'onPreviewZoomChange'
  | 'onSeek'
  | 'onSelectClip'
  | 'onSelectScene'
  | 'onTogglePlay'
  | 'onUpdateActionEventDetails'
  | 'onUpdateMotionRegion'
  | 'onPreviewMotion'
  | 'motionProject'
  | 'onUpsertObjectTrackCorrectionAnchor'
> {
  return {
    onClearPlacementMode: preview.pointAuthoring.onClearPlacementMode,
    onPausePlayback: preview.transport.onPausePlayback,
    onPreviewRendererChange: preview.preferences.onRendererChange,
    onPreviewPreferencesRetry: preview.preferences.onRetrySave,
    onPreviewFrameRateChange: preview.preferences.onFrameRateChange,
    onPreviewRasterPresetChange: preview.preferences.onRasterPresetChange,
    onPreviewZoomChange: preview.preferences.onZoomChange,
    onSeek: preview.transport.onSeek,
    onSelectClip: preview.selection.onSelectClip,
    onSelectScene: preview.selection.onSelectScene,
    onTogglePlay: preview.transport.onTogglePlay,
    onUpdateActionEventDetails: preview.pointAuthoring.onUpdateActionEventDetails,
    onUpdateMotionRegion: preview.pointAuthoring.onUpdateMotionRegion,
    onPreviewMotion: preview.pointAuthoring.onPreviewMotion,
    motionProject: preview.pointAuthoring.motionProject,
    onUpsertObjectTrackCorrectionAnchor: preview.pointAuthoring.onUpsertObjectTrackCorrectionAnchor,
  };
}

function VideoEditorWorkspaceTimeline(
  props: VideoEditorWorkspaceCanvasProps & {
    revealRequest: TimelineRevealRequest | undefined;
  }
): React.JSX.Element {
  const controller = useVideoEditorTimelineController();
  const presentation = useWorkspaceTrackPresentation();
  const onApplyEffectDocument = useVideoEditorEffectEditingPort((port) => port.applyEffectDocument);
  if (!controller || !presentation) return <div className="min-h-[220px] min-w-0 flex-1" />;
  return (
    <div className="min-h-[220px] min-w-0 flex-1">
      <ProjectTimeline
        onRevealEffect={props.onRevealEffect}
        onOpenEffects={() => props.onEffectsLibraryDockOpenChange(true, 'targetEffect')}
        revealRequest={props.revealRequest}
        panelPrefs={presentation.panelPrefs}
        {...getProjectTimelineProps(
          controller,
          (payload, target, startTime, trackId, timelineLaneId) =>
            void applyDroppedEffectDocument({
              catalogs: props.effectBundles.catalogs,
              onApplyEffectDocument,
              operations: props.effectOperations,
              payload,
              startTime,
              target,
              ...(trackId === undefined ? {} : { trackId }),
              ...(timelineLaneId === undefined ? {} : { timelineLaneId }),
            })
        )}
      />
    </div>
  );
}

interface ApplyDroppedEffectDocumentArgs {
  catalogs: readonly VideoEditorEffectCatalogItem[];
  onApplyEffectDocument: EffectEditingPort['applyEffectDocument'];
  operations: EffectLibraryOperations;
  payload: VideoEditorEffectDocumentDragPayload;
  startTime: number;
  target: VideoEditorEffectApplicationTarget;
  trackId?: string;
  timelineLaneId?: string | null;
}

export async function applyDroppedEffectDocument(
  args: ApplyDroppedEffectDocumentArgs
): Promise<void> {
  const item = args.catalogs.find(
    (candidate) =>
      candidate.status === 'ready' &&
      candidate.catalog.enabled &&
      candidate.catalog.packId === args.payload.packId
  );
  const catalog = item?.status === 'ready' ? item.catalog : null;
  const document = catalog?.documents.find(
    ({ id, kind, enabled }) =>
      enabled !== false && id === args.payload.documentId && kind === args.payload.kind
  );
  if (!catalog || !document || !doesEffectKindMatchTarget(document.kind, args.target)) return;
  await args.operations.run('apply', () =>
    args.onApplyEffectDocument({
      catalog,
      documentId: document.id,
      ...(args.payload.controlPresetId ? { controlPresetId: args.payload.controlPresetId } : {}),
      startTime: args.startTime,
      target: args.target,
      ...(args.trackId === undefined ? {} : { trackId: args.trackId }),
      ...(args.timelineLaneId === undefined ? {} : { timelineLaneId: args.timelineLaneId }),
    })
  );
}

function doesEffectKindMatchTarget(
  kind: VideoEditorEffectDocumentDragPayload['kind'],
  target: VideoEditorEffectApplicationTarget
): boolean {
  return (
    (kind === 'standalone' && target.kind === 'scene') ||
    (kind === 'targetEffect' &&
      (target.kind === 'clip' || target.kind === 'track' || target.kind === 'video-group')) ||
    (kind === 'transition' && (target.kind === 'transition' || target.kind === 'junction'))
  );
}

function VideoEditorWorkspaceResizeHandle({
  onPointerDown,
  onDoubleClick,
  onKeyDown,
}: {
  onPointerDown: React.PointerEventHandler<HTMLDivElement>;
  onDoubleClick: () => void;
  onKeyDown: React.KeyboardEventHandler<HTMLDivElement>;
}): React.JSX.Element {
  return (
    <div
      data-ui="video-editor.workspace.timeline-resize-zone"
      role="separator"
      aria-orientation="horizontal"
      aria-label={translate('videoEditor.app.resizeTimeline')}
      tabIndex={0}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      className="h-2 shrink-0 cursor-row-resize"
    />
  );
}

function WorkspaceViewerHeading({
  source,
  onClose,
  sourceActive,
  onChange,
}: {
  source: VideoProjectAsset;
  onClose: () => void;
  sourceActive: boolean;
  onChange: (source: boolean) => void;
}) {
  return (
    <div className="flex h-9 min-w-0 items-center gap-2">
      {source ? (
        <CompactSegmentedSelector
          columns={2}
          ariaLabel={translate('videoEditor.app.viewerSwitch')}
          value={sourceActive ? 'source' : 'montage'}
          options={[
            { value: 'source', label: translate('videoEditor.app.sourceViewer') },
            { value: 'montage', label: translate('videoEditor.app.montageViewer') },
          ]}
          onChange={(id) => onChange(id === 'source')}
        />
      ) : (
        <span className="text-sm leading-5 font-semibold">
          {translate('videoEditor.app.montageViewer')}
        </span>
      )}
      {sourceActive ? (
        <span
          className="min-w-0 truncate text-xs text-[var(--sniptale-color-text-muted)]"
          title={source.name}
        >
          {source.name}
          <span className="ml-2">
            {source.metadata.width && source.metadata.height
              ? `${source.metadata.width} × ${source.metadata.height}`
              : source.metadata.mimeType}
          </span>
        </span>
      ) : null}
      <WorkspacePanelCloseButton
        dataUi="video-editor.source.close"
        title={translate('videoEditor.app.closeSource')}
        onClose={onClose}
      />
    </div>
  );
}
