import { ReviewButton } from './controls';
import { useVisibleClipEdges } from './timeline-magnets';
import { useReviewResizeBoundary } from './timeline-resize-guide';
import { ContentPopoverAdapter } from '@sniptale/ui/content-popover-adapter';
import {
  useLayoutEffect,
  useEffectEvent,
  useState,
  useRef,
  useMemo,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { ReviewAnnotation } from '../../features/video/review/types';
import { useReviewInbox, reviewAgentHint } from './review-inbox';
import { GripVertical, Flag, Clapperboard, Plus, Rows3, Scissors } from 'lucide-react';
import { clipEnd } from '../../features/video/review/montage/clock';
import type { ProjectMarker } from '../../features/video/review/montage/structure';
import { sceneCreation, useStructure, story, stamp, type StoryModel } from './project-structure';
import { MarkerForm, Tool, SceneButton, Poster } from './structure-panel';

export function StructureTools() {
  const m = useStructure();
  const inbox = useReviewInbox();
  const jobs = inbox?.session.getSnapshot().snapshot.workspace.advanced.ui.review?.jobs;
  if (!m) return null;
  return (
    <span data-structure-tools="" className="contents">
      <ReviewButton
        label={story('title')}
        toolbarLabel={story('title')}
        toolbarPriority={4}
        aria-pressed={!!m.panel || m.tasksActive}
        onClick={() => m.show(m.panel || m.tasksActive ? null : 'scenes')}
      >
        <span
          className={inbox?.connection ? 'review-bot' : 'inline-flex'}
          title={inbox?.connection ? reviewAgentHint(inbox) : undefined}
          data-working={jobs?.some((j) => j.state === 'working')}
          data-question={jobs?.some((j) => j.state === 'question') && (!m.tasksActive || !!m.panel)}
        >
          <Clapperboard size={16} />
        </span>
      </ReviewButton>
    </span>
  );
}
function markerGroups(items: readonly ProjectMarker[], distance: number) {
  const rows: ProjectMarker[][] = [];
  for (const item of items) {
    const last = rows.at(-1);
    if (last && item.time - last[0]!.time < distance) last.push(item);
    else rows.push([item]);
  }
  return rows;
}
export function RailDragOrigin({ origin }: { origin: CSSProperties }) {
  return (
    <span
      aria-hidden
      data-range={origin.width !== undefined ? '' : undefined}
      className="story-drag-origin"
      style={origin}
    />
  );
}
type Gesture = {
  clipEdges?: number[];
  markerId?: string;
  boundary?: { left?: string | undefined; right?: string | undefined };
  origin?: CSSProperties;
  x: number;
  time: number;
  min: number;
  max: number;
  finish: (t: number) => void;
  pointer: number;
  trailing?: boolean;
  snap?: number;
  last?: number;
};
export function snapStructureTime(
  m: NonNullable<ReturnType<typeof useStructure>>,
  g: Pick<Gesture, 'clipEdges' | 'min' | 'max' | 'time' | 'snap' | 'trailing'>,
  raw: number,
  step: number,
  alt: boolean,
  span = 0
) {
  const duration = m.duration;
  const targets = [
    0,
    duration,
    m.current(),
    ...(m.hidden ? [] : m.scenes.flatMap((v) => [v.start, v.end])),
    ...m.railMarkers.map((p) => p.time),
    ...(g.clipEdges ?? []),
  ];
  const nearest = (span ? targets.flatMap((t) => [t, t - span]) : targets)
    .filter((t) => t !== g.time && t >= g.min && t <= g.max)
    .sort((a, b) => Math.abs(a - raw) - Math.abs(b - raw))[0];
  if (m.magnet === alt) delete g.snap;
  else if (g.snap === undefined || Math.abs(raw - g.snap) > step * 11) {
    if (nearest !== undefined && Math.abs(raw - nearest) < step * 7) {
      g.snap = nearest;
      g.trailing = span > 0 && !targets.includes(nearest);
    } else delete g.snap;
  }
  return Math.max(g.min, Math.min(g.max, g.snap ?? raw));
}
type RailLayout = {
  groups: ProjectMarker[][];
  positions: number[];
  occupied?: number[];
  captions?: { offset: number; size: number }[];
};
type PointsProps = {
  layout?: RailLayout;
  duration?: number;
  onSeek?: ((time: number, snap?: boolean) => void) | undefined;
  width: number;
  anchors: readonly ReviewAnnotation[] | undefined;
  tasks: ReactNode;
  children: ReactNode;
  busy: boolean | undefined;
};
export function StructurePointRail({
  duration,
  onSeek,
  layout,
  width,
  anchors,
  tasks,
  children,
  busy,
}: PointsProps) {
  const m = useStructure();
  if (!tasks && !m?.railMarkers.length) return null;
  return (
    <div
      data-review-task-rail=""
      className="relative isolate h-6"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (
          busy ||
          e.button !== 0 ||
          !duration ||
          (e.target instanceof Element && e.target.closest('button'))
        )
          return;
        const box = e.currentTarget.getBoundingClientRect();
        const time =
          duration * Math.min(1, Math.max(0, (e.clientX - box.left) / (box.width || width)));
        if (onSeek) onSeek(time, false);
        else m?.jump(time);
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {tasks && (
        <div inert={busy} className="story-task-layer absolute inset-x-0 top-full">
          {tasks}
        </div>
      )}
      <StructureStrip width={width} points anchors={anchors} layout={layout} />
      {children}
    </div>
  );
}
// The flag pole is at x=4 in the 24-unit Lucide viewBox.
const flagSize = 14;
const poleOffset = (flagSize * (12 - 4)) / 24;
function flagOffset(x: number, width: number) {
  return Math.max(8 - x, Math.min(width - 8 - x, poleOffset));
}
function flagPositions(
  groups: ProjectMarker[][],
  anchors: PointsProps['anchors'],
  duration: number,
  width: number
) {
  const occupied = new Set<number>();
  function reserve(x: number, radius: number) {
    const center = Math.round(x);
    for (let i = center - radius; i <= center + radius; i++) occupied.add(i);
  }
  for (const { anchor } of anchors ?? []) {
    if (anchor.kind === 'point')
      reserve(Math.max(9, Math.min(width - 9, (anchor.time * width) / duration)), 17);
    if (anchor.kind === 'range')
      reserve(((anchor.start + anchor.end) * width) / (2 * duration), 15);
  }
  return groups.map((row) => {
    const x = (row[0]!.time * width) / duration;
    const offset = flagOffset(x, width);
    const ideal = x + offset;
    let at = ideal;
    for (let step = 0; step <= 36; step++) {
      if (ideal + step <= width - 8 && !occupied.has(Math.round(ideal + step))) {
        at = ideal + step;
        break;
      }
      if (ideal - step >= 8 && !occupied.has(Math.round(ideal - step))) {
        at = ideal - step;
        break;
      }
    }
    reserve(at, 14);
    return at === ideal ? offset : at - x;
  });
}
export function useRailLayout(width: number, anchors: PointsProps['anchors'], enabled = true) {
  const m = useStructure();
  const markers = enabled ? m?.railMarkers : undefined;
  const duration = enabled ? (m?.duration ?? 0) : 0;
  const scenes = enabled && !m?.hidden ? m?.scenes : undefined;
  return useMemo(() => {
    const groups = markerGroups(markers ?? [], (duration * 15) / Math.max(1, width));
    const positions = duration ? flagPositions(groups, anchors, duration, width) : [];
    const occupied = groups.map((row, i) => (row[0]!.time * width) / duration + positions[i]!);
    if (duration) {
      for (const { anchor } of anchors ?? []) {
        if (anchor.kind === 'point')
          occupied.push(Math.max(9, Math.min(width - 9, (anchor.time * width) / duration)));
      }
    }
    const layout: RailLayout = { groups, positions };
    if (!duration || !scenes?.length || anchors?.some(({ anchor }) => anchor.kind === 'range'))
      return layout;
    occupied.sort((a, b) => a - b);
    let first = 0;
    const captions = [];
    for (const scene of scenes) {
      const start = (scene.start * width) / duration;
      const px = ((scene.end - scene.start) * width) / duration;
      while (first < occupied.length && occupied[first]! < start - 11) first++;
      const space = captionSpace(start, px, occupied, first);
      // Reserve the whole row if a point would crowd the name or the scene number.
      if (space.size < Math.min(px, 36 + scene.title.length * 7)) return layout;
      captions.push(space);
    }
    layout.occupied = occupied;
    layout.captions = captions;
    return layout;
  }, [markers, duration, width, anchors, scenes]);
}

// Keep the first readable gap, or the largest fragment on a short scene.
// Only the caption moves. Scene hit targets and snap times stay unchanged.
function captionSpace(start: number, width: number, occupied: number[], first: number) {
  let left = 0;
  let best = { offset: 0, size: 0 };
  for (let i = first; ; i++) {
    const x = (occupied[i] ?? Infinity) - start;
    const size = Math.min(width, x - 11) - left;
    if (size > best.size) best = { offset: left, size };
    if (size >= 96 || x >= width || left >= width) return best;
    left = Math.max(left, x + 11);
  }
}

export function StructureStrip({
  width,
  points = false,
  layout,
  anchors,
}: {
  width: number;
  points?: boolean;
  layout?: PointsProps['layout'];
  anchors?: PointsProps['anchors'];
}) {
  const m = useStructure();
  const visibleClipEdges = useVisibleClipEdges();
  const [guide, preview] = useState<number>();
  const gesture = useRef<Gesture | null>(null);
  const [landing, setLanding] = useState<{
    scenes: StoryModel['scenes'];
    next: StoryModel['scenes'];
  }>();
  useLayoutEffect(() => {
    if (landing && m?.scenes !== landing.scenes) setLanding(undefined);
  }, [landing, m?.scenes]);
  const commitBoundary = useReviewResizeBoundary(gesture.current, guide ?? null);
  const rail = useRef<HTMLDivElement>(null);
  const [popupAnchor, setPopupAnchor] = useState<HTMLButtonElement | null>(null);
  const suppress = useRef(false);
  const fallback = useRailLayout(width, anchors, points && !layout);
  const { groups, positions, captions } = layout ?? fallback;
  const duration = m?.duration ?? 0;
  if (!m || !duration || (points ? !groups.length : !m.scenes.length || m.hidden)) return null;
  const scenes = points ? [] : m.scenes;
  const percent = (time: number) => (100 * time) / duration + '%';
  function start(e: PointerEvent<HTMLButtonElement>, details: Omit<Gesture, 'pointer' | 'x'>) {
    if (e.button !== 0 || (m!.busy && !e.currentTarget.hasAttribute('data-structure-marker')))
      return;
    e.stopPropagation();
    suppress.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = {
      ...details,
      clipEdges: visibleClipEdges(),
      x: e.clientX,
      pointer: e.pointerId,
    };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId || (!suppress.current && Math.abs(e.clientX - g.x) < 3))
      return;
    suppress.current = true;
    const step = duration / Math.max(1, rail.current?.clientWidth ?? width);
    const raw = g.time + (e.clientX - g.x) * step;
    g.last = snapStructureTime(m!, g, raw, step, e.altKey);
    preview(g.last);
  }
  function end(cancel = false) {
    const g = gesture.current;
    gesture.current = null;
    preview(undefined);
    if (!cancel && g?.last !== undefined && g.last !== g.time) {
      g.finish(g.last);
      commitBoundary(g);
    }
  }
  function handle(i: number, side: 'start' | 'end') {
    const s = scenes[i]!,
      left = side === 'start' ? scenes[i - 1] : s,
      right = side === 'end' ? scenes[i + 1] : s;
    if (side === 'start' && left?.end === s.start) return null;
    const shared = left?.end === right?.start;
    const min = side === 'end' || shared ? left!.start + m!.frame : (left?.end ?? 0);
    const max = side === 'start' || shared ? right!.end - m!.frame : (right?.start ?? duration);
    function resize(t: number) {
      const next = scenes.map((scene) =>
        scene === left && (side === 'end' || shared)
          ? { ...scene, end: t }
          : scene === right && (side === 'start' || shared)
            ? { ...scene, start: t }
            : scene
      );
      // Keep geometry local until the authoritative structure replaces this revision.
      const draft = { scenes, next };
      setLanding(draft);
      void m!.save({ scenes: next }).then((accepted) => {
        if (!accepted) setLanding((current) => (current === draft ? undefined : current));
      });
    }
    return (
      <button
        type="button"
        className={'story-grip ' + side}
        title={story('resize')}
        aria-label={story('resize') + ' ' + stamp(s[side])}
        disabled={max <= min || m!.busy}
        data-resizing={(guide !== undefined && gesture.current?.time === s[side]) || undefined}
        onPointerDown={(e) =>
          start(e, {
            time: s[side],
            min,
            max,
            finish: resize,
            boundary: {
              left: side === 'end' || shared ? left?.id : undefined,
              right: side === 'start' || shared ? right?.id : undefined,
            },
          })
        }
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            e.stopPropagation();
            resize(
              Math.min(max, Math.max(min, s[side] + (e.key === 'ArrowRight' ? 1 : -1) * m!.frame))
            );
          }
        }}
      />
    );
  }
  return (
    <div
      ref={rail}
      className="story-rail"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (
          e.target === e.currentTarget ||
          (e.target instanceof Element && e.target.matches('.story-slots,.story-flags'))
        )
          m.jump(
            ((e.clientX - e.currentTarget.getBoundingClientRect().left) / Math.max(1, width)) *
              duration
          );
      }}
      onPointerMove={move}
      onPointerUp={() => end()}
      onPointerCancel={() => end(true)}
      onLostPointerCapture={(event) => {
        if (gesture.current?.pointer === event.pointerId) end(true);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && (gesture.current || (!points && m.chosen.length))) {
          event.preventDefault();
          event.stopPropagation();
          if (gesture.current) end(true);
          else m.clearScenes();
        }
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {!!scenes.length && (
        <div className="story-slots">
          {scenes.map((s, i) => {
            const accepted = landing?.scenes === scenes ? landing.next[i] : undefined;
            const edge = gesture.current?.boundary;
            const resizing = guide !== undefined && (edge?.left === s.id || edge?.right === s.id);
            const start =
              guide !== undefined && edge?.right === s.id ? guide : (accepted?.start ?? s.start);
            const end =
              guide !== undefined && edge?.left === s.id ? guide : (accepted?.end ?? s.end);
            const px = ((end - start) * width) / duration;
            const { offset, size } =
              (resizing || accepted) && layout?.occupied
                ? captionSpace((start * width) / duration, px, layout.occupied, 0)
                : (captions?.[i] ?? { offset: 0, size: px });
            // Keep the captured handle mounted even when the draft shrinks to one frame.
            const hasHandles = ((s.end - s.start) * width) / duration >= 17;
            return (
              <div
                key={s.id}
                className="story-slot"
                data-resizing={resizing || undefined}
                data-moving={!!m.drag && m.selected.includes(s.id)}
                data-review-snap-start={s.start}
                data-review-snap-end={s.end}
                data-excluded={s.excluded}
                data-selected={m.selected.includes(s.id)}
                data-current={m.activeScene === s}
                style={{ left: percent(start), width: percent(end - start) }}
              >
                <SceneButton
                  model={m}
                  scene={s}
                  type="button"
                  className="story-slot-name"
                  style={
                    size < px && size > 22
                      ? {
                          paddingInlineStart: offset + 5,
                          paddingInlineEnd: px - offset - size + 5,
                        }
                      : undefined
                  }
                  title={s.title + ' · ' + stamp(s.end - s.start) + ' · ' + story('reorder')}
                  aria-label={s.title}
                  onDoubleClick={() => m.fit(s)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    m.inspect(s);
                  }}
                >
                  {size > 22 && <small aria-hidden="true">{i + 1}</small>}
                  {size > 48 && <span>{s.title}</span>}
                </SceneButton>
                {hasHandles && handle(i, 'start')}
                {hasHandles && handle(i, 'end')}
              </div>
            );
          })}
        </div>
      )}
      {!points && m.drag && (
        <div
          className="story-drop"
          data-valid={m.destination !== undefined}
          style={{ left: 'clamp(0px,' + percent(m.drag.at) + ',calc(100% - 2px))' }}
        >
          <span style={{ transform: m.drag.at > duration / 2 ? 'translateX(-100%)' : undefined }}>
            {m.moveLabel}
            {m.destination !== undefined && <small>{m.scopeLabel}</small>}
          </span>
        </div>
      )}
      {points && groups.length > 0 && (
        <div className="story-flags">
          {groups.map((row, index) => {
            const item = row.find((v) => m.marker === v) ?? row[0]!;
            const moving = guide !== undefined && gesture.current?.markerId === item.id;
            const origin = {
              left: percent(row[0]!.time),
              marginLeft: positions[index] ?? poleOffset,
            };
            const x = moving ? (guide * width) / duration : 0;
            const marginLeft = moving ? flagOffset(x, width) : origin.marginLeft;
            const shift = marginLeft - poleOffset;
            return (
              <button
                type="button"
                key={row[0]!.id}
                ref={m.popup === item.id ? setPopupAnchor : undefined}
                className="story-flag"
                data-structure-marker={item.id}
                data-ink={item.color}
                data-review-snap-start={item.time}
                data-review-snap-end={item.time}
                aria-pressed={m.popup === item.id}
                aria-label={item.title || story('marker')}
                data-review-hint={row
                  .map((v) => (v.title || story('marker')) + ' · ' + stamp(v.time))
                  .join('\n')}
                data-moving={moving}
                style={moving ? { left: percent(guide), marginLeft } : origin}
                onPointerDown={(e) =>
                  start(e, {
                    markerId: item.id,
                    origin,
                    time: item.time,
                    min: 0,
                    max: duration,
                    finish: (t) => {
                      const detach =
                        item.clipId &&
                        !m.sequence.tracks.some((track) =>
                          track.clips.some(
                            (c) => c.id === item.clipId && c.start <= t && t < clipEnd(c)
                          )
                        );
                      m.updateMarker(item.id, { time: t, ...(detach && { clipId: null }) });
                    },
                  })
                }
                onClick={(event) => {
                  if (suppress.current && event.detail) return;
                  // Keyboard activation edits directly. The first pointer click already sought.
                  if (event.detail === 1) m.jump(item.time);
                  else if (event.detail <= 2) m.openMarker(item, event.detail === 0, true);
                }}
              >
                {Math.abs(shift) > 2 && (
                  <span
                    aria-hidden
                    className="story-flag-leader"
                    style={{
                      left: 'calc(50% + ' + Math.min(-poleOffset, -marginLeft) + 'px)',
                      width: Math.abs(shift),
                    }}
                  />
                )}
                <Flag size={flagSize} fill="currentColor" />
                {row.length > 1 && <sup>{row.length}</sup>}
              </button>
            );
          })}
        </div>
      )}
      {points && popupAnchor && m.marker && m.marker.id === m.popup && (
        <MarkerPopup
          key={m.popup}
          m={m}
          item={m.marker}
          group={groups.find((g) => g.includes(m.marker!)) ?? []}
          anchor={popupAnchor}
        />
      )}
      {guide !== undefined && gesture.current?.origin && (
        <RailDragOrigin origin={gesture.current.origin} />
      )}
    </div>
  );
}

function MarkerPopup({
  m,
  item,
  group,
  anchor,
}: {
  m: StoryModel;
  item: ProjectMarker;
  group: ProjectMarker[];
  anchor: HTMLButtonElement;
}) {
  const input = useRef<HTMLInputElement>(null);
  const save = () => m.finishMarker(item, input.current?.value.trim() ?? item.title);
  const confirm = () => {
    save();
    anchor.focus({ preventScroll: true });
  };
  const cancel = () => m.finishMarker(item);
  const close = () => {
    cancel();
    anchor.focus({ preventScroll: true });
  };
  return (
    <RailPopover
      anchor={anchor}
      dataUi="gallery.videoReview.markerEditor"
      label={story('marker')}
      dismiss={save}
      cancel={cancel}
    >
      {group.length > 1 && (
        <div className="story-group" role="group" aria-label={story('markers')}>
          {group.map((v) => (
            <button
              type="button"
              className="story-row"
              key={v.id}
              aria-pressed={v === item}
              onClick={() => {
                if (item === v) return;
                save();
                m.openMarker(v, true, true);
              }}
            >
              <Flag size={12} fill="currentColor" data-ink={v.color} />
              <span>{v.title || story('marker')}</span>
              <time>{stamp(v.time)}</time>
            </button>
          ))}
        </div>
      )}
      <div className="story-line story-meta">
        <Flag size={13} fill="currentColor" data-ink={item.color} />
        <time>{stamp(item.time)}</time>
      </div>
      <MarkerForm model={m} item={item} input={input} confirm={confirm} cancel={close} />
    </RailPopover>
  );
}

export function RailPopover({
  anchor,
  label,
  dataUi,
  dismiss,
  cancel,
  children,
}: {
  anchor: HTMLElement;
  label: string;
  dataUi: string;
  dismiss: () => void;
  cancel: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onDismiss = useEffectEvent(dismiss);
  useLayoutEffect(() => {
    if (!anchor) return;
    const field = ref.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      'input,textarea'
    );
    field?.focus({ preventScroll: true });
    if (field instanceof HTMLInputElement && field.value) field.select();
    const closeOutside = () => {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && ref.current?.contains(active)) active.blur();
      onDismiss();
    };
    const outside = (e: Event) => {
      if (
        e.target instanceof Node &&
        !ref.current?.contains(e.target) &&
        !anchor.contains(e.target)
      )
        closeOutside();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', closeOutside);
    };
  }, [anchor]);
  if (!anchor) return null;
  const margin = 12;
  const gap = 6;
  const bounds = anchor.getBoundingClientRect();
  const width = Math.min(280, Math.max(200, window.innerWidth - margin * 2));
  const availAbove = bounds.top - margin - gap;
  const availBelow = window.innerHeight - bounds.bottom - margin - gap;
  const above = availAbove >= availBelow;
  const maxHeight = Math.max(
    96,
    Math.min(window.innerHeight - margin * 2, Math.floor(above ? availAbove : availBelow))
  );
  const top = above
    ? Math.max(margin + maxHeight, Math.min(bounds.top - gap, window.innerHeight - margin))
    : Math.max(margin, Math.min(bounds.bottom + gap, window.innerHeight - margin - 96));
  const clampedMaxHeight = above
    ? Math.min(maxHeight, Math.max(96, top - margin))
    : Math.min(maxHeight, Math.max(96, window.innerHeight - top - margin));
  const center = bounds.left + bounds.width / 2;
  const left = Math.max(margin, Math.min(center - width / 2, window.innerWidth - width - margin));
  return (
    <ContentPopoverAdapter
      isOpen
      anchorEl={anchor}
      portalTarget={anchor.closest<HTMLElement>('dialog') ?? document.body}
      popoverRef={ref}
      dataUi={dataUi}
      className={[
        'story-popover sniptale-compact-workspace sniptale-content-popover--compact sniptale-parameter-menu',
        '!rounded-[var(--sniptale-control-radius)] !bg-[var(--sniptale-color-surface-panel)]',
      ].join(' ')}
      style={{
        position: 'fixed',
        width,
        left,
        top,
        transform: above ? 'translateY(-100%)' : undefined,
        zIndex: 2147483647,
      }}
    >
      <div
        role="dialog"
        aria-label={label}
        style={{
          overflowY: 'auto',
          maxHeight: clampedMaxHeight,
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            e.stopPropagation();
            dismiss();
            anchor.focus({ preventScroll: true });
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancel();
            anchor.focus({ preventScroll: true });
          }
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </ContentPopoverAdapter>
  );
}
export function StructureOverview() {
  const m = useStructure();
  const board = !!(m?.board && m.scenes.length);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!board) return;
    const previous = document.activeElement;
    back.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [board]);
  if (!m?.scenes.length) return null;
  if (!m.board) return null;
  const create = sceneCreation(m);
  return (
    <div
      className="story-board"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          if (m.chosen.length) m.clearScenes();
          else m.storyboard(false);
        }
      }}
    >
      <div className="story-line story-board-head">
        <button
          ref={back}
          type="button"
          className="story-action"
          onClick={() => m.storyboard(false)}
        >
          <Rows3 size={15} />
          {story('timeline')}
        </button>
        {m.drag ? (
          <>
            <strong>{m.moveLabel}</strong>
            {m.scopeLabel}
          </>
        ) : (
          story('orderHint')
        )}
      </div>
      {m.scenes.map((s) => (
        <SceneButton
          model={m}
          scene={s}
          type="button"
          key={s.id}
          className="story-card"
          data-review-hint={s.title + ' · ' + stamp(s.start) + ' – ' + stamp(s.end)}
          data-selected={m.selected.includes(s.id)}
          data-before={m.destination !== undefined && m.drag?.at === s.start}
          data-after={m.destination !== undefined && m.drag?.at === s.end}
          data-moving={!!m.drag && m.selected.includes(s.id)}
          data-excluded={s.excluded}
          onDoubleClick={() => m.fit(s)}
        >
          <Poster s={s} model={m} />
          <span>
            <GripVertical size={13} aria-hidden />

            {s.title}
          </span>
          <time>{stamp(s.end - s.start)}</time>
        </SceneButton>
      ))}
      <Tool label={create.label} disabled={create.disabled} onClick={() => void create.run()}>
        {create.split ? <Scissors size={18} /> : <Plus size={18} />}
      </Tool>
    </div>
  );
}
export function SceneDragPreview() {
  const m = useStructure();
  if (!m?.duration || m.board || !m.drag || m.destination === undefined) return null;
  return (
    <div className="story-ghosts" aria-hidden>
      <div
        className="story-destination"
        style={{ left: 'clamp(0px,' + (100 * m.drag.at) / m.duration + '%,calc(100% - 2px))' }}
      />
    </div>
  );
}
