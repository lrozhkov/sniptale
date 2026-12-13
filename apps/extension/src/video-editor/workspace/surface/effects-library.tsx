import { formatDuration } from '../../chrome/display';
import { LibraryPanelSearch } from '../../library/panel/search';
import { getVideoProjectActionPresentation } from '../../../features/video/project/action-presentation';
import { getVideoProjectUtilityLanes } from '../../../features/video/project/utility-lanes';
import { listProjectOriginalAudioTargets } from '../../../features/video/project/timeline/original-audio';
import type { VideoEditorTransitionTemplatePatch } from '../../contracts/commands/patches';
import { useState } from 'react';
import { visualCutDuration } from '../../../features/video/project/transition/rules';
import {
  Box,
  ZoomIn,
  Scan,
  Search,
  Frame,
  MousePointerClick,
  Type,
  Paintbrush,
  Volume2,
  Stamp,
  Clapperboard,
  MousePointer2,
  Palette,
} from 'lucide-react';
import { resolveMotionInsertion } from '../../../features/video/project/motion/placement';
import type { VideoEditorInsertionActions } from '../../runtime/controller/contracts/insertion';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate } from '../../../platform/i18n';
import { useCatalogToolDrag } from '../../chrome/effect-document-drag';
import type { SourceImageFilter } from '../../../features/image-filters/contract';
import {
  appendSourceFilter,
  SourceImageFilterPicker,
} from '../../../ui/source-image-filter-fields';
import { CompactSelect, SelectField } from '../../../ui/compact-inspector-controls';
import {
  glTransitionChoices,
  glTransitionChoiceValue,
  resolveGlTransitionChoice,
} from '../../../ui/gl-transition-choices';
import { useGlTransitionCatalog } from '../../../composition/gl-transition-presets/catalog';
import type { TimelineEditingPort } from '../../contracts/controller-store';
import type {
  VideoProject,
  VideoProjectClip,
  VideoProjectTransition,
} from '../../../features/video/project/types';
import {
  useVideoEditorPreviewController,
  useVideoEditorSelectionsContext,
} from '../../runtime/controller/composition/hooks';
import {
  useVideoEditorClipSelectionPort,
  useVideoEditorEffectEditingPort,
  useVideoEditorTimelineEditingPort,
} from '../../runtime/controller/store';
import { VideoEditorEffectsLibraryDock } from '../../library/effects-dock';
import type { WorkspaceEffectBundlesState } from './effect-bundles';
import { buildProjectTransitionSegments } from '../../../features/video/project/transition/project';
import { VideoProjectClipType } from '../../../features/video/project/types';
import type { EffectLibraryOperations } from '../../library/effects-dock/operations';

export function VideoEditorWorkspaceEffectsLibrary(props: {
  effectBundles: WorkspaceEffectBundlesState;
  effectOperations: EffectLibraryOperations;
  isOpen: boolean;
  onRevealEffect?: (groupId: string, token: string) => void;
  kind: 'standalone' | 'targetEffect' | 'transition';
}): React.JSX.Element | null {
  const preview = useVideoEditorPreviewController(props.isOpen);
  const selections = useVideoEditorSelectionsContext();
  const editorSelection = useVideoEditorClipSelectionPort((port) => port.selection);
  const selectScene = useVideoEditorClipSelectionPort((port) => port.selectScene);
  const selectClip = useVideoEditorClipSelectionPort((port) => port.selectClip);
  const selectTransition = useVideoEditorClipSelectionPort((port) => port.selectTransition);
  const onApplyEffect = useVideoEditorEffectEditingPort((port) => port.applyEffectDocument);
  const commands = useVideoEditorTimelineEditingPort((port) => ({
    editMediaClip: port.editMediaClip,
    updateTransitionTemplate: port.updateTransitionTemplate,
    createTransitionAtCut: port.createTransitionAtCut,
  }));
  if (!preview) return null;
  const selectedEffectTarget =
    editorSelection.kind === 'effect-instance'
      ? preview.project.effectInstances?.find(
          (instance) => instance.id === editorSelection.effectInstanceId
        )?.target
      : undefined;
  const selectedClip = preview.project.clips.find(
    ({ id }) =>
      id ===
      (selectedEffectTarget?.kind === 'clip'
        ? selectedEffectTarget.clipId
        : preview.selection.selectedClipId)
  );
  const selectedTransitionId =
    selectedClip && !selections.selectedTransition
      ? null
      : resolveEffectTransitionTargetId(
          preview.project,
          preview.transport.currentTime,
          selections.selectedTransition?.id ?? null
        );
  return (
    <VideoEditorEffectsLibraryDock
      effectTarget={selectedEffectTarget ?? null}
      catalogs={props.effectBundles.catalogs}
      kind={props.kind}
      currentTime={preview.transport.currentTime}
      appendTime={Math.max(
        0,
        ...preview.project.clips
          .filter((clip) =>
            selections.selectedTrack?.kind === 'PRIMARY' &&
            selections.selectedTrack.role !== 'CAMERA'
              ? clip.trackId === selections.selectedTrack.id
              : true
          )
          .map((clip) => clip.startTime + clip.duration)
      )}
      content={
        props.kind === 'targetEffect' ? (
          <NativeEffectsCatalog
            selection={preview.transport.playbackRange}
            editing={preview.editing}
            onReveal={(id, scene) => {
              if (scene) selectScene();
              props.onRevealEffect?.(id, crypto.randomUUID());
            }}
            onClipDetail={(id, detail) => {
              selectClip(id);
              props.onRevealEffect?.(detail, crypto.randomUUID());
            }}
            onApplied={(id, filterId) => {
              selectClip(id);
              props.onRevealEffect?.('filters', filterId);
            }}
            key={preview.project.id}
            project={preview.project}
            clip={selectedClip ?? null}
            currentTime={preview.transport.currentTime}
            selectedClipId={preview.selection.selectedClipId}
            disabled={props.effectOperations.disabled}
            commands={commands}
          />
        ) : props.kind === 'transition' ? (
          <NativeGlLibrary
            onApplied={(id) => {
              selectTransition(id);
              props.onRevealEffect?.('general', crypto.randomUUID());
            }}
            key={selectedTransitionId ?? selectedClip?.id ?? 'empty'}
            clip={selectedClip}
            project={preview.project}
            transition={
              preview.project.transitions?.find((entry) => entry.id === selectedTransitionId) ??
              null
            }
            disabled={props.effectOperations.disabled}
            commands={commands}
          />
        ) : undefined
      }
      showImport={props.kind === 'standalone'}
      errorCode={props.kind === 'standalone' ? props.effectBundles.errorCode : null}
      isLoading={props.kind === 'standalone' && props.effectBundles.isLoading}
      isOpen={props.isOpen}
      operations={props.effectOperations}
      onApplyEffect={onApplyEffect}
      onDeleteEffectBundle={props.effectBundles.onDeleteEffectBundle}
      onImportEffectFiles={props.effectBundles.onImportEffectFiles}
      onSetEffectBundleEnabled={props.effectBundles.onSetEffectBundleEnabled}
      selectedTrackId={
        selections.selectedTrack?.kind === 'PRIMARY' && selections.selectedTrack.role !== 'CAMERA'
          ? selections.selectedTrack.id
          : null
      }
      selectedClipId={
        selectedClip && selectedClip.type !== VideoProjectClipType.AUDIO ? selectedClip.id : null
      }
      selectedTransitionId={selectedTransitionId}
    />
  );
}

export function resolveEffectTransitionTargetId(
  project: NonNullable<ReturnType<typeof useVideoEditorPreviewController>>['project'],
  currentTime: number,
  selectedTransitionId: string | null
): string | null {
  const segments = buildProjectTransitionSegments(project);
  if (selectedTransitionId && segments.some(({ id }) => id === selectedTransitionId)) {
    return selectedTransitionId;
  }
  const active = segments.find(({ end, start }) => currentTime >= start && currentTime < end);
  if (active) return active.id;
  return segments.length === 1 ? segments[0]!.id : null;
}

type LibraryCommands = Pick<
  TimelineEditingPort,
  'editMediaClip' | 'updateTransitionTemplate' | 'createTransitionAtCut'
>;

function NativeEffectsCatalog(props: {
  onApplied: (clipId: string, filterId: string) => void;
  onClipDetail: (id: string, detail: string) => void;
  onReveal: (id: string, scene?: boolean) => void;
  project: VideoProject;
  clip: VideoProjectClip | null;
  currentTime: number;
  selectedClipId: string | null;
  selection: import('../../interaction/playback/range').VideoEditorPlaybackRange | null;
  editing: Pick<
    VideoEditorInsertionActions,
    'onAddMotionRegion' | 'onAddActionEvent' | 'onAddTextOverlay'
  >;
  disabled: boolean;
  commands: LibraryCommands;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const matches = (label: string) => label.toLocaleLowerCase().includes(term);
  const { project, editing } = props;
  const selected = props.clip;
  const outside =
    selected &&
    (props.currentTime < selected.startTime ||
      props.currentTime >= selected.startTime + selected.duration);
  const time = outside ? selected.startTime : props.currentTime;
  const insertion = resolveMotionInsertion(
    project,
    time,
    selected?.id ?? props.selectedClipId,
    props.selection
  );
  const clip = selected ?? insertion?.clip;
  const video = clip?.type === VideoProjectClipType.VIDEO ? clip : null;
  const track = project.tracks.find((item) => item.id === video?.trackId);
  const locked = !video || track?.locked !== false;
  const available = video && insertion?.clip.id === video.id ? insertion : null;
  type MotionTool = NonNullable<Parameters<VideoEditorInsertionActions['onAddMotionRegion']>[1]>;
  const applyMotion = (effect: MotionTool, clipId: string, at: number) => {
    editing.onAddMotionRegion(at, effect, clipId, props.selection);
    props.onReveal('zoom');
  };
  const motion = (effect: MotionTool) => {
    if (video) applyMotion(effect, video.id, time);
  };
  const applyFilters = (id: string, stack: ReturnType<typeof appendSourceFilter> | undefined) => {
    const added = stack?.filters.at(-1);
    if (!added || !stack || props.disabled) return;
    props.commands.editMediaClip(id, { kind: 'source-filters', stack });
    props.onApplied(id, added.id);
  };
  const startDrag = useCatalogToolDrag<MotionTool | { filter: SourceImageFilter['kind'] }>(
    'clipTool',
    (tool, target, at) => {
      if (props.disabled || target.kind !== 'clip') return null;
      const owner = project.clips.find((item) => item.id === target.clipId);
      if (
        owner?.type !== 'VIDEO' ||
        project.tracks.find((track) => track.id === owner.trackId)?.locked !== false
      )
        return null;
      if (typeof tool !== 'string') {
        if ((owner.sourceFilters?.filters.length ?? 0) >= 16) return null;
        return {
          interval: { startTime: owner.startTime, duration: owner.duration },
          apply: () => applyFilters(owner.id, appendSourceFilter(owner.sourceFilters, tool.filter)),
        };
      }
      const candidate = resolveMotionInsertion(project, at, owner.id, props.selection);
      const range =
        tool === '3d'
          ? candidate?.spatial
          : tool === 'zoom'
            ? candidate?.zoom
            : candidate?.appearance;
      return range ? { interval: range, apply: () => applyMotion(tool, owner.id, at) } : null;
    }
  );
  const toolSettings = (id: string) => {
    switch (id) {
      case 'zoom':
      case '3d':
      case 'border':
      case 'spotlight':
      case 'lens': {
        const interval =
          id === 'zoom'
            ? available?.zoom
            : id === '3d'
              ? available?.spatial
              : available?.appearance;
        const stamp = interval
          ? `${formatDuration(interval.startTime)} – ${formatDuration(interval.startTime + interval.duration)}`
          : undefined;
        return { drag: props.disabled ? {} : startDrag(id), stamp };
      }
      default:
        return { drag: {}, stamp: undefined };
    }
  };
  const camera = track?.role === 'CAMERA';
  const groups = [
    [
      translate('videoEditor.effectsLibrary.motionGroup'),
      [
        [
          'zoom',
          translate('videoEditor.timeline.addZoomRegion'),
          ZoomIn,
          !available?.zoom,
          () => motion('zoom'),
        ],
        [
          '3d',
          translate('gallery.videoReview.focus3d'),
          Box,
          !available?.spatial,
          () => motion('3d'),
        ],
      ],
    ],
    [
      translate('videoEditor.effectsLibrary.emphasisGroup'),
      [
        [
          'spotlight',
          translate('gallery.videoReview.focusSpotlight'),
          Scan,
          !available?.appearance,
          () => motion('spotlight'),
        ],
        [
          'lens',
          translate('gallery.videoReview.focusLens'),
          Search,
          !available?.appearance,
          () => motion('lens'),
        ],
        [
          'border',
          translate('gallery.videoReview.focusBorder'),
          Frame,
          !available?.appearance,
          () => motion('border'),
        ],
      ],
    ],
    [
      translate('videoEditor.effectsLibrary.appearanceGroup'),
      [
        [
          'source-styles',
          translate('videoEditor.sidebar.sourceStyleIntervals'),
          Palette,
          locked || camera,
          () => video && props.onClipDetail(video.id, 'source-styles'),
        ],
        [
          'source-cursor',
          translate('gallery.videoReview.cursorMotionTrack'),
          MousePointer2,
          locked || camera,
          () => video && props.onClipDetail(video.id, 'source-cursor'),
        ],
      ],
    ],
    [
      translate('videoEditor.effectsLibrary.appearanceGroup'),
      [
        [
          'background',
          translate('videoEditor.sidebar.inspectorGroupBackground'),
          Paintbrush,
          false,
          () => props.onReveal('background', true),
        ],
        [
          'watermark',
          translate('gallery.videoReview.watermark'),
          Stamp,
          false,
          () => props.onReveal('watermark', true),
        ],
        [
          'edges',
          translate('videoEditor.sidebar.sceneEdges'),
          Clapperboard,
          false,
          () => props.onReveal('scene-edges', true),
        ],
      ],
    ],
    [
      translate('videoEditor.effectsLibrary.graphicsGroup'),
      [
        [
          'text',
          translate('videoEditor.stage.addText'),
          Type,
          false,
          () => {
            if (editing.onAddTextOverlay()) props.onReveal('general');
          },
        ],
      ],
    ],
    [
      translate('videoEditor.effectsLibrary.cursorGroup'),
      [
        [
          'click',
          translate('videoEditor.timeline.historyAddClick'),
          MousePointerClick,
          getVideoProjectUtilityLanes(project).actions.locked ||
            project.duration <= props.currentTime,
          () => editing.onAddActionEvent(getVideoProjectActionPresentation(project).clickPreset),
        ],
      ],
    ],
    [
      translate('videoEditor.sidebar.inspectorGroupAudio'),
      [
        [
          'audio',
          translate('videoEditor.sidebar.sourceAudio'),
          Volume2,
          !project.sourceAudioDocuments?.length && !listProjectOriginalAudioTargets(project).length,
          () => props.onReveal('audio', true),
        ],
      ],
    ],
  ] as const;
  const sections = groups.map(([title, items]) => ({
    title,
    items: items.filter(([, label]) => matches(title) || matches(label)),
  }));
  const sceneSections = sections.slice(3).filter(({ items }) => items.length);
  const hasCommands = sections.some(({ items }) => items.length);
  const commandClass = [
    'disabled:pointer-events-none !min-h-8 !max-w-full !rounded-[var(--sniptale-radius-sm)]',
    '!px-2 !gap-1.5 hover:!bg-[var(--sniptale-color-surface-hover)]',
  ].join(' ');
  const renderGroup = ({ title, items }: (typeof sections)[number]) =>
    items.length ? (
      <section key={title} aria-label={title} className="space-y-1">
        <h4 className="!px-2 text-xs font-medium text-[var(--sniptale-color-text-secondary)]">
          {title}
        </h4>
        <div className="flex flex-wrap gap-1">
          {items.map(([id, label, Icon, disabled, run]) => {
            const { drag, stamp } = toolSettings(id);
            return (
              <span className="max-w-full" key={id} {...drag}>
                <ContentToolbarButton
                  className={commandClass}
                  type="button"
                  dataUi={`video-editor.effects-library.add-${id}`}
                  disabled={props.disabled || disabled}
                  aria-description={stamp}
                  onClick={run}
                >
                  <Icon size={14} aria-hidden="true" />
                  <span className="flex flex-col items-start">
                    {label}
                    {stamp && (
                      <span
                        aria-hidden="true"
                        className="text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]"
                      >
                        {stamp}
                      </span>
                    )}
                  </span>
                </ContentToolbarButton>
              </span>
            );
          })}
        </div>
      </section>
    ) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="!p-2">
        <LibraryPanelSearch query={query} onQueryChange={setQuery} />
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto !px-2 !pb-3">
        <section
          data-ui={video ? 'video-editor.effects-library.source-filters' : undefined}
          className="space-y-3"
        >
          {video ? (
            <div className="!px-2 text-xs font-medium">
              <p className="truncate" title={video.name}>
                {video.name}
              </p>
              {track?.locked ? (
                <p role="status">
                  {track.name} · {translate('videoEditor.sidebar.lockedTrackTitle')}
                </p>
              ) : null}
            </div>
          ) : (
            <p role="status" className="!px-2 text-xs text-[var(--sniptale-color-text-secondary)]">
              {translate('videoEditor.effectsLibrary.selectClipTarget')}
            </p>
          )}
          {sections.slice(0, 3).map(renderGroup)}
          <SourceImageFilterPicker
            key={video?.id}
            value={video?.sourceFilters}
            disabled={props.disabled || locked}
            {...(term
              ? {
                  renderAdd: ({ options, disabled, add }) => {
                    const choices = options.filter(
                      (item) =>
                        matches(item.label) ||
                        matches(translate('videoEditor.sidebar.sourceFiltersTitle'))
                    );
                    if (!choices.length)
                      return hasCommands ? null : (
                        <p role="status" className="!px-2 text-xs">
                          {translate('videoEditor.effectsLibrary.noMatches')}
                        </p>
                      );
                    return (
                      <div className="flex flex-col items-start gap-1">
                        {choices.map(({ value, label }) => (
                          <span
                            className="max-w-full"
                            key={value}
                            {...startDrag({ filter: value })}
                          >
                            <ContentToolbarButton
                              className={commandClass}
                              disabled={disabled}
                              onClick={() => add(value)}
                            >
                              {label}
                            </ContentToolbarButton>
                          </span>
                        ))}
                      </div>
                    );
                  },
                }
              : {})}
            onChange={(stack) => {
              if (video && !locked) applyFilters(video.id, stack);
            }}
          />
        </section>
        {sceneSections.length > 0 && (
          <div className="space-y-3 border-t border-[var(--sniptale-color-border-soft)] !pt-2">
            <h3 className="!px-2 text-xs font-medium">
              {translate('videoEditor.effectsLibrary.sceneGroup')}
            </h3>
            {sceneSections.map(renderGroup)}
          </div>
        )}
      </div>
    </div>
  );
}

type VisualBoundary = {
  leadingClipId: string;
  trailingClipId: string;
  transition?: Extract<VideoProjectTransition, { kind: 'gl' }>;
};

function clipBoundaries(project: VideoProject, clip: VideoProjectClip) {
  const edges: VisualBoundary[] = [];
  for (const other of project.clips) {
    if (other.trackId !== clip.trackId || other.id === clip.id) continue;
    const [leading, trailing] = other.startTime < clip.startTime ? [other, clip] : [clip, other];
    const duration = visualCutDuration(project, leading, trailing);
    if (duration !== null && duration >= 1 / project.fps)
      edges.push({ leadingClipId: leading.id, trailingClipId: trailing.id });
  }
  for (const join of project.transitions ?? []) {
    if (join.kind === 'gl' && (join.leadingClipId === clip.id || join.trailingClipId === clip.id))
      edges.push({
        leadingClipId: join.leadingClipId,
        trailingClipId: join.trailingClipId,
        transition: join,
      });
  }
  return edges.sort(
    (a, b) => Number(b.leadingClipId === clip.id) - Number(a.leadingClipId === clip.id)
  );
}

function NativeGlLibrary(props: {
  clip: VideoProjectClip | undefined;
  onApplied: (transitionId: string) => void;
  project: VideoProject;
  transition: VideoProjectTransition | null;
  disabled: boolean;
  commands: LibraryCommands;
}) {
  const catalog = useGlTransitionCatalog();
  const [picked, setPicked] = useState<string>();
  const [failed, setFailed] = useState(false);
  const edges: VisualBoundary[] = props.clip ? clipBoundaries(props.project, props.clip) : [];
  const edge = edges.find((item) => item.leadingClipId === picked) ?? edges[0];
  const transition = props.transition?.kind === 'gl' ? props.transition : edge?.transition;
  const target = transition ?? edge;
  const [query, setQuery] = useState('');
  const clips = target
    ? [target.leadingClipId, target.trailingClipId].map((id) =>
        props.project.clips.find((clip) => clip.id === id)
      )
    : [];
  const disabled =
    !target ||
    props.disabled ||
    clips.some(
      (clip) =>
        !clip || props.project.tracks.find((track) => track.id === clip.trackId)?.locked !== false
    );
  const update = (
    selection: VideoEditorTransitionTemplatePatch['selection'],
    boundary: VisualBoundary
  ) => {
    if (props.disabled || catalog.loading || catalog.error) return;
    const patch = { selection, presetId: null };
    if (boundary.transition) {
      props.commands.updateTransitionTemplate(boundary.transition.id, patch);
      props.onApplied(boundary.transition.id);
      return;
    }
    const created = props.commands.createTransitionAtCut(
      boundary.leadingClipId,
      boundary.trailingClipId,
      patch
    );
    setFailed(!created);
    if (created) props.onApplied(created);
  };
  const applyChoice = (name: string) => {
    const selection = resolveGlTransitionChoice(catalog, name);
    if (selection && target && !disabled)
      update(selection, transition ? { ...transition, transition } : target);
  };
  const startDrag = useCatalogToolDrag<string>('cutTool', (name, drop) => {
    if (drop.kind === 'clip' || props.disabled || catalog.loading || catalog.error) return null;
    const join =
      drop.kind === 'transition'
        ? props.project.transitions?.find((item) => item.id === drop.transitionId)
        : null;
    const pair = drop.kind === 'junction' ? drop : join;
    if (!pair) return null;
    const leading = props.project.clips.find((clip) => clip.id === pair.leadingClipId);
    const trailing = props.project.clips.find((clip) => clip.id === pair.trailingClipId);
    if (
      !leading ||
      !trailing ||
      props.project.tracks.find((track) => track.id === leading.trackId)?.locked !== false
    )
      return null;
    if (
      join
        ? join.kind !== 'gl'
        : (visualCutDuration(props.project, leading, trailing) ?? 0) < 1 / props.project.fps
    )
      return null;
    const selection = resolveGlTransitionChoice(catalog, name);
    return selection
      ? {
          apply: () =>
            update(selection, {
              leadingClipId: leading.id,
              trailingClipId: trailing.id,
              ...(join?.kind === 'gl' ? { transition: join } : {}),
            }),
        }
      : null;
  });
  const options = glTransitionChoices(catalog, transition?.selection);
  const matches = options.filter((item) =>
    item.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  );
  return (
    <section
      data-ui="video-editor.effects-library.gl"
      className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2"
    >
      {catalog.loading && (
        <p role="status" className="text-xs">
          {translate('videoEditor.effectsLibrary.catalogLoading')}
        </p>
      )}
      {catalog.error && (
        <div role="alert" className="space-y-1 text-xs">
          <p>{translate('videoEditor.effectsLibrary.catalogLoadFailed')}</p>
          <ContentToolbarButton
            onClick={() => {
              void catalog.reload();
            }}
          >
            {translate('common.actions.retry')}
          </ContentToolbarButton>
        </div>
      )}
      {!target ? (
        <p role="status" className="p-3 text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('videoEditor.effectsLibrary.selectTransitionTarget')}
        </p>
      ) : edges.length > 1 ? (
        <SelectField
          label={translate('videoEditor.sidebar.inspectorGroupTransition')}
          value={target.leadingClipId}
          options={edges.map(({ leadingClipId, trailingClipId }) => ({
            value: leadingClipId,
            label: [leadingClipId, trailingClipId]
              .map((id) => props.project.clips.find((clip) => clip.id === id)?.name)
              .join(' → '),
          }))}
          onChange={(value) => {
            setPicked(value);
            setFailed(false);
          }}
        />
      ) : (
        <p className="break-words px-2 text-xs font-medium">
          {clips.map((clip) => clip?.name).join(' → ')}
        </p>
      )}
      {failed && <p role="alert">{translate('videoEditor.effectsLibrary.applyFailed')}</p>}
      <CompactSelect
        aria-label={translate('videoEditor.sidebar.transitionKindLabel')}
        placeholder={translate('videoEditor.sidebar.transitionKindLabel')}
        value={transition ? glTransitionChoiceValue(catalog, transition.selection) : ''}
        options={options}
        disabled={disabled || catalog.loading || catalog.error}
        onChange={applyChoice}
      />
      <LibraryPanelSearch query={query} onQueryChange={setQuery} />
      <div className="flex flex-col items-start gap-1">
        {matches.map((option) => (
          <span className="max-w-full" key={option.value} {...startDrag(option.value)}>
            <ContentToolbarButton
              className="!min-h-8 !max-w-full !px-2 disabled:pointer-events-none"
              disabled={disabled || catalog.loading || catalog.error || !!option.disabled}
              onClick={() => applyChoice(option.value)}
            >
              {option.label}
            </ContentToolbarButton>
          </span>
        ))}
        {!matches.length && !catalog.loading && !catalog.error && (
          <p role="status">{translate('videoEditor.effectsLibrary.noMatches')}</p>
        )}
      </div>
    </section>
  );
}
