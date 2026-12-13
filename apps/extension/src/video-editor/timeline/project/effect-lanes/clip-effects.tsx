import type { ProjectTimelineProps } from '../types';
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pin, PinOff } from 'lucide-react';
import { translate } from '../../../../platform/i18n';
import { getEffectInstanceLabel } from '../../../../features/video/project/effect-instance/presentation';
import type { VideoProject, VideoProjectClip } from '../../../../features/video/project/types';
import {
  canAddMotionKey,
  canMoveMotionKey,
  linkedMotionParts,
  motionKeyPosition,
  supportsMotionKeys,
} from '../../../project/operations/motion-keys';
import {
  getCurrentVideoEditorProjectSnapshot,
  useVideoEditorClipSelectionPort,
  useVideoEditorEffectEditingPort,
  useVideoEditorPlaybackPort,
  useVideoEditorTimelineEditingPort,
} from '../../../runtime/controller/store';
import { TIMELINE_OBJECT_MARKER_PROPS } from '../canvas/hover-preview';
import { projectTimelineInterval, type TimelineProjection } from '../interaction-state/projection';
import {
  ClipEffectContext,
  clipIntervals,
  FX_ROW_HEIGHT,
  type ClipInterval,
} from './clip-intervals';

export function TimelineEffects(
  props: Pick<ProjectTimelineProps, 'project' | 'selectedClipId' | 'onRevealEffect'> & {
    children: React.ReactNode;
  }
) {
  const { project, selectedClipId, onRevealEffect } = props;
  const [opened, open] = useState<string | null>(null);
  const [pinned, setPins] = useState<ReadonlySet<string>>(new Set());
  const groups = useMemo(() => clipIntervals(project), [project]);
  const expanded = useMemo(() => {
    const visible = new Map<string, ClipInterval[]>();
    for (const clip of project.clips) {
      const group = groups.get(clip.id);
      if (!group || (clip.id !== opened && !pinned.has(clip.id))) continue;
      const list = visible.get(clip.trackId) ?? [];
      list.push(...group);
      visible.set(clip.trackId, list);
    }
    return visible;
  }, [project, groups, opened, pinned]);
  const effects = useMemo(() => {
    function toggle(id: string) {
      if (pinned.has(id)) setPins(new Set([...pinned].filter((value) => value !== id)));
      open(opened === id || pinned.has(id) ? null : id);
    }
    function pin(id: string) {
      const next = new Set(pinned);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setPins(next);
      open(id);
    }
    return { groups, visible: expanded, pinned, toggle, pin, reveal: onRevealEffect };
  }, [expanded, groups, opened, pinned, onRevealEffect]);
  const [previousSelection, rememberSelection] = useState(selectedClipId);
  if (previousSelection !== selectedClipId) {
    rememberSelection(selectedClipId);
    if (selectedClipId && opened && selectedClipId !== opened) open(null);
  }
  return <ClipEffectContext.Provider value={effects}>{props.children}</ClipEffectContext.Provider>;
}

export function useClipEffectsToggle(clipId: string) {
  const effects = useContext(ClipEffectContext);
  if (!effects?.groups.has(clipId)) return null;
  const expanded = [...effects.visible.values()].some((items) =>
    items.some((item) => item.clipId === clipId)
  );
  return {
    expanded,
    toggle: () => effects.toggle(clipId),
    label: translate(
      expanded
        ? 'videoEditor.effectsLibrary.collapseTimelineEffects'
        : 'videoEditor.effectsLibrary.showTimelineEffects'
    ),
    pinned: effects.pinned.has(clipId),
    pin: () => effects.pin(clipId),
  };
}

export function ClipEffectsToggle({ clip, width }: { clip: VideoProjectClip; width: number }) {
  const action = useClipEffectsToggle(clip.id);
  if (!action || width < 64) return null;
  const pin = translate(
    action.pinned
      ? 'videoEditor.effectsLibrary.unpinTimelineEffects'
      : 'videoEditor.effectsLibrary.pinTimelineEffects'
  );
  return (
    <div
      className={
        'absolute right-3 z-30 flex items-center rounded-sm ' +
        'bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)] shadow-sm'
      }
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {action.expanded && width >= 82 && (
        <button
          type="button"
          className="grid size-5 place-items-center"
          title={pin}
          aria-label={pin}
          aria-pressed={action.pinned}
          onClick={action.pin}
        >
          {action.pinned ? <PinOff size={12} /> : <Pin size={12} />}
        </button>
      )}
      <button
        type="button"
        className="h-5 px-1 text-[10px] font-semibold aria-expanded:text-[var(--sniptale-color-accent)]"
        data-clip-effects={clip.id}
        aria-expanded={action.expanded}
        aria-label={action.label}
        title={action.label}
        onClick={action.toggle}
      >
        FX
      </button>
    </div>
  );
}

type RowProps = {
  project: VideoProject;
  pixelsPerSecond: number;
  projection?: TimelineProjection | undefined;
};

export function ClipEffectRows(
  props: RowProps & { trackId: string; top: number; collapsed: boolean }
) {
  const effects = useContext(ClipEffectContext);
  const rows = effects?.visible.get(props.trackId);
  if (!rows || props.collapsed) return null;
  return rows.map((item, index) => (
    <ClipEffectRow
      key={JSON.stringify([item.clipId, item.kind, item.id])}
      {...props}
      item={item}
      top={props.top + index * FX_ROW_HEIGHT}
    />
  ));
}

function labelFor(project: VideoProject, item: ClipInterval) {
  if (item.kind === 'instance') return getEffectInstanceLabel(project, item.id);
  if (item.kind === 'filters') return translate('videoEditor.sidebar.sourceFiltersTitle');
  if (item.kind !== 'motion') return translate('videoEditor.sidebar.sourceStyleIntervals');
  const region = item.region;
  return translate(
    region.effect === '3d'
      ? 'gallery.videoReview.focus3d'
      : region.border
        ? 'gallery.videoReview.focusBorder'
        : region.spotlight?.effect === 'magnify'
          ? 'gallery.videoReview.focusLens'
          : region.spotlight
            ? 'gallery.videoReview.focusSpotlight'
            : 'videoEditor.timeline.motionSegment'
  );
}

function ClipEffectRow({
  project,
  item,
  top,
  projection,
  pixelsPerSecond,
}: RowProps & { item: ClipInterval; top: number }) {
  const effects = useContext(ClipEffectContext);
  const selection = useVideoEditorClipSelectionPort((port) => ({
    clip: port.selectClip,
    motion: port.selectMotionRegion,
  }));
  const selectInstance = useVideoEditorEffectEditingPort((port) => port.selectEffectInstance);
  const update = useVideoEditorTimelineEditingPort((port) => port.updateMotionRegion);
  const playback = useVideoEditorPlaybackPort((port) => ({
    stop: port.setPlaying,
    seek: port.setCurrentTime,
    playing: port.isPlaying,
  }));
  const node = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; time: number; project: VideoProject } | null>(
    null
  );
  const dragging = drag !== null;
  useLayoutEffect(() => {
    if (!dragging) return;
    function cancel(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setDrag(null);
    }
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [dragging]);
  const region = item.kind === 'motion' ? item.region : undefined;
  const range = projection
    ? projectTimelineInterval(projection, item.start, item.end)
    : {
        left: item.start * pixelsPerSecond,
        width: (item.end - item.start) * pixelsPerSecond,
        offsetSeconds: 0,
      };
  useLayoutEffect(() => {
    if (!node.current || !node.current.parentElement) return;
    if (node.current.parentElement.querySelector('[data-clip-fx]') === node.current) {
      node.current.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }, []);
  if (!range) return null;
  const start = item.start + range.offsetSeconds;
  const label = labelFor(project, item);
  const toTime = (x: number) =>
    start + (x - node.current!.getBoundingClientRect().left) / pixelsPerSecond;
  function show(time: number, key?: string) {
    playback.stop(false);
    playback.seek(time);
    if (item.kind === 'instance') selectInstance(item.id);
    else if (item.kind === 'motion') {
      selection.motion(item.id);
      effects?.reveal?.('zoom', key ?? crypto.randomUUID());
    } else {
      selection.clip(item.clipId);
      effects?.reveal?.(item.kind, item.id);
    }
  }
  const motion = region && supportsMotionKeys(region) ? region : null;
  const title = motion ? label + ' · ' + translate('videoEditor.effectsLibrary.addKeyHere') : label;
  const parts = motion ? linkedMotionParts(project, motion) : [];
  return (
    <div
      {...TIMELINE_OBJECT_MARKER_PROPS}
      ref={node}
      data-clip-fx={item.id}
      data-fx-kind={item.kind}
      className={
        'pointer-events-auto absolute rounded-sm border ' +
        'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-hover)]'
      }
      style={{
        top: top + 1,
        left: range.left,
        width: Math.max(2, range.width),
        height: FX_ROW_HEIGHT - 2,
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        title={title}
        className="h-full w-full truncate !px-4 text-left text-[11px] hover:text-[var(--sniptale-color-accent)]"
        onClick={(event) =>
          show(
            event.detail
              ? Math.min(item.end, Math.max(item.start, toTime(event.clientX)))
              : item.start
          )
        }
        onDoubleClick={(event) => {
          event.stopPropagation();
          const time = toTime(event.clientX);
          if (!motion || playback.playing || !canAddMotionKey(project, motion, time)) return;
          const id = crypto.randomUUID();
          update(item.id, { keyEdit: { kind: 'add', id, time } });
          show(time, id);
        }}
      >
        {label}
      </button>
      {motion?.keys?.map((key, index) => {
        const position = motionKeyPosition(project, parts, key.at);
        if (!position || position.part.id !== item.id) return null;
        const editing = drag?.id === key.id && drag.project === project;
        const time = editing ? drag.time : position.time;
        const x = (time - start) * pixelsPerSecond;
        if (x < -1 || x > range.width + 1) return null;
        const keyLabel = translate('gallery.videoReview.focusKey').replace(
          '{number}',
          String(index + 1)
        );
        return (
          <button
            key={key.id}
            type="button"
            data-fx-key={key.id}
            title={keyLabel}
            aria-label={keyLabel}
            className={
              'absolute top-0 grid h-full w-4 -translate-x-1/2 touch-none place-items-center ' +
              'text-[var(--sniptale-color-accent)]'
            }
            style={{ left: Math.max(6, Math.min(x, range.width - 6)) }}
            onClick={(event) => {
              if (!event.detail) show(position.seekTime, key.id);
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ id: key.id, time: position.time, project });
            }}
            onPointerMove={(event) => {
              if (
                !editing ||
                !event.currentTarget.hasPointerCapture(event.pointerId) ||
                playback.playing
              )
                return;
              const candidate = toTime(event.clientX);
              if (
                candidate >= item.start &&
                candidate < item.end &&
                canMoveMotionKey(project, motion, key.id, candidate)
              )
                setDrag({ id: key.id, time: candidate, project });
            }}
            onLostPointerCapture={() => setDrag(null)}
            onPointerCancel={() => setDrag(null)}
            onPointerUp={() => {
              setDrag(null);
              if (!editing || getCurrentVideoEditorProjectSnapshot() !== project) return;
              if (
                time !== position.time &&
                !playback.playing &&
                canMoveMotionKey(project, motion, key.id, time)
              ) {
                update(item.id, { keyEdit: { kind: 'move', id: key.id, time } });
                show(time, key.id);
              } else show(position.seekTime, key.id);
            }}
          >
            <span className="size-2 rotate-45 rounded-[1px] bg-current" />
          </button>
        );
      })}
    </div>
  );
}
