import { timelineDragScroll, useTimelineDragScroll } from './timeline-geometry';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import {
  clearInternalDrag,
  getInternalDrag,
  hasBatchFilePayload,
  type BatchSourceInput,
  type TimelineDropRequest,
} from './batch-import';
import { Ban, Link2, Upload } from 'lucide-react';
import { previewSync } from './sequence-sync';
import { closingSteps, type RippleStep } from '../../features/video/review/montage/sequence-sync';
import type { SpeedLayout } from '../../features/video/review/montage/speed-layout';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { followerItems } from '../../features/video/review/montage/clip-followers';
import { createPortal } from 'react-dom';
import { indexSequenceOwners, projectBinding } from '../../features/video/review/montage/anchors';
import { clipEnd, spanDuration, spanSegments } from '../../features/video/review/montage/clock';
import { planClipGroup, type GroupPlacement } from '../../features/video/review/montage/clip-group';
import { planClipPlacement } from '../../features/video/review/montage/clips';
import { captureGapClocks } from '../../features/video/review/montage/materials';
import type {
  SequenceClip,
  SequenceRange,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import type { Controls } from './use-sequence-controls';
import type { Group } from './use-sequence-selection';

type Piece = SequenceRange & { anchorTime?: number; lane: string; pinned?: string; item?: string };
export type LinkConflict = SequenceRange & {
  trackId: string;
  lane: 'music' | 'voiceover' | 'text';
  itemId: string;
  delta: number;
  unavailable?: string | undefined;
};
export function LinkedConflictHint({
  reason,
  items,
}: {
  reason: 'start' | 'locked';
  items: LinkConflict[];
}) {
  const lanes = [...new Set(items.map((item) => item.lane))].map((lane) =>
    translate(
      lane === 'music'
        ? 'gallery.videoReview.audioMusic'
        : lane === 'text'
          ? 'gallery.videoReview.linkCaptions'
          : 'gallery.videoReview.audioVoiceover'
    )
  );
  const deficit = items.reduce((max, item) => Math.max(max, -item.start - item.delta), 0);
  return (
    <span className="flex flex-col gap-1">
      <strong className="font-medium text-[var(--sniptale-color-danger)]">
        {lanes.join(' · ')}
        {deficit > 1e-7 &&
          ' · ' +
            translate('gallery.videoReview.conflictShort').replace(
              '{time}',
              deficit < 0.0005 ? '< ' + formatPreciseTime(0.001) : formatPreciseTime(deficit)
            )}
      </strong>
      {translate(
        reason === 'locked'
          ? 'gallery.videoReview.linkedTrackLocked'
          : 'gallery.videoReview.linkedBeforeStart'
      )}
    </span>
  );
}
type Mark = Piece & {
  state:
    | 'conflict'
    | 'outside'
    | 'boundary'
    | 'detached'
    | 'linked'
    | 'origin'
    | 'landing'
    | 'removed';
};
type Lane = { node: HTMLElement; levels: Map<string, { top: number; height: number }> };
const key = (owner: string, lane: string) => JSON.stringify([owner, lane]);

// Resolve mounted rows once per gesture. Collapsed branches must stay collapsed.
function readRows(plane: HTMLElement) {
  const rows = new Map<string, Lane>();
  const labels = new Map<string, string>();
  const recorded = new Map<string, Piece[]>();
  for (const node of plane.querySelectorAll<HTMLElement>('[data-review-track-content]')) {
    const row = node.parentElement?.dataset;
    const lane = row?.['reviewDetail'] ?? row?.['reviewTrack'];
    if (!lane) continue;
    const levels: Lane['levels'] = new Map();
    if (lane === 'music' || lane === 'voiceover' || lane === 'text') {
      let top: number | undefined;
      for (const part of node.querySelectorAll<HTMLElement>(
        '[data-audio-id],[data-text-id],[data-review-sound]'
      )) {
        const id = part.dataset['audioId'] ?? part.dataset['textId'] ?? part.dataset['reviewSound'];
        if (!id || levels.has(id)) continue;
        top ??= node.getBoundingClientRect().top;
        const rect = part.getBoundingClientRect();
        if (rect.height > 0) levels.set(id, { top: rect.top - top, height: rect.height });
      }
    }
    if (lane === 'annotationEffects' || lane === 'zoom') {
      let top: number | undefined;
      const selector =
        lane === 'zoom' ? '[data-review-removal-key^="focus:"]' : '[data-annotation-effect-id]';
      for (const part of node.querySelectorAll<HTMLElement>(selector)) {
        const id = part.dataset['annotationEffectId'] ?? part.dataset['reviewRemovalKey']?.slice(6);
        if (!id) continue;
        top ??= node.getBoundingClientRect().top;
        const rect = part.getBoundingClientRect();
        levels.set(id, {
          top: rect.top - top,
          height: rect.height,
        });
      }
    }
    if (lane === 'annotationEffects' || lane === 'zoom') {
      for (const item of node.querySelectorAll<HTMLElement>(
        '[data-review-removal-key][data-review-hint]'
      )) {
        const name = item.dataset['reviewHint']?.split('\n')[0];
        const id = item.dataset['reviewRemovalKey']?.replace(/^[^:]+:/, '');
        if (name && id) labels.set(key(lane, id), name);
      }
    }
    rows.set(key(row?.['reviewOwner'] ?? '', lane), { node, levels });
    for (const event of node.querySelectorAll<HTMLElement>('[data-event-clip]')) {
      const id = event.dataset['eventClip']!;
      const entries = recorded.get(id) ?? [];
      entries.push({
        lane,
        start: Number(event.dataset['reviewSnapStart']),
        end: Number(event.dataset['reviewSnapEnd']),
      });
      recorded.set(id, entries);
    }
  }
  return { rows, recorded, labels };
}

export function SpeedImpact({ layout }: { layout: SpeedLayout }) {
  if (!layout.removed.length && !layout.count)
    return <span>{translate('gallery.videoReview.speedNoDisplacement')}</span>;
  return (
    <>
      {layout.count > 0 && (
        <span>
          {translate(
            layout.shift < 0
              ? 'gallery.videoReview.speedShiftLeft'
              : 'gallery.videoReview.placeLater'
          )
            .replace('{duration}', formatPreciseTime(Math.abs(layout.shift)))
            .replace('{count}', String(layout.count))}
        </span>
      )}
      {layout.removed.length > 0 && (
        <span className="text-[var(--sniptale-color-danger)]">
          {translate('gallery.videoReview.speedOverwriteImpact')
            .replace('{count}', String(layout.removed.length))
            .replace(
              '{duration}',
              formatPreciseTime(
                layout.removed.reduce((sum, part) => sum + part.end - part.start, 0)
              )
            )}
        </span>
      )}
    </>
  );
}

type Action = 'duplicate' | 'remove' | 'ripple';
type Intent = Action | 'linked' | 'insert';
type Request = {
  clipId: string;
  action: Action;
  interval?: SequenceRange[] | undefined;
  trigger: HTMLElement;
};

class ClipPreviewEvent extends CustomEvent<Request> {
  constructor(detail: Request) {
    super('clip-preview', { detail });
  }
}
export function clipPreviewEvents(
  controls: Controls,
  track: SequenceTrack,
  clip: SequenceClip,
  action: Action,
  interval?: SequenceRange[]
) {
  function show({ currentTarget: trigger }: { currentTarget: HTMLElement }) {
    controls.focus.placementRows.current
      .get(track.id)
      ?.dispatchEvent(new ClipPreviewEvent({ clipId: clip.id, action, trigger, interval }));
  }
  return { onPointerEnter: show, onFocus: show };
}

export function ClipSelectionPreview({
  controls,
  track,
}: {
  controls: Controls;
  track: SequenceTrack;
}) {
  const [plane, setPlane] = useState<HTMLElement | null>(null);
  const [request, setRequest] = useState<Request>();
  const rows = controls.focus.placementRows;
  useLayoutEffect(() => {
    const node = rows.current.get(track.id);
    if (!node) return;
    setPlane(node.closest<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]'));
    function preview(event: Event) {
      if (event instanceof ClipPreviewEvent) setRequest(event.detail);
    }
    node.addEventListener('clip-preview', preview);
    return () => node.removeEventListener('clip-preview', preview);
  }, [rows, track.id]);
  useLayoutEffect(() => {
    if (!request) return;
    const { trigger } = request;
    const clear = () => setRequest(undefined);
    const observer = new MutationObserver(() => {
      if (!trigger.isConnected) clear();
    });
    observer.observe(trigger.ownerDocument.body, { subtree: true, childList: true });
    const events = ['pointerleave', 'blur', 'click'];
    for (const name of events) trigger.addEventListener(name, clear);
    return () => {
      observer.disconnect();
      for (const name of events) trigger.removeEventListener(name, clear);
    };
  }, [request]);
  const clip = request
    ? track.clips.find((c) => c.id === request.clipId)
    : controls.track?.id === track.id
      ? controls.clip
      : undefined;
  if (!plane || !clip || clip.cut) return null;
  const group =
    !request?.interval && controls.clip && controls.focus.group?.selected.has(clip.id)
      ? controls.focus.group
      : undefined;
  const copying = request?.action === 'duplicate';
  if (request && (track.locked || group?.locked || controls.blocked)) return null;
  const time = group?.end ?? clipEnd(clip);
  const groupPlan =
    copying && group
      ? planClipGroup(
          controls.sequence,
          {
            kind: 'duplicate',
            trackId: track.id,
            clipId: clip.id,
            toTrackId: track.id,
            time,
            ripple: true,
          },
          group.ids
        )
      : undefined;
  const plan =
    copying && !group ? planClipPlacement(track, time, spanDuration(clip), 'shift') : undefined;
  return (
    <SequenceDragPreview
      controls={controls}
      plane={plane}
      track={track}
      clip={clip}
      group={group}
      destination={track}
      delta={time - (group?.start ?? clip.start)}
      plan={plan}
      groupPlan={groupPlan}
      copying={copying}
      conflict={!!(plan?.conflict || groupPlan?.conflict)}
      interval={request?.interval}
      intent={request?.action ?? 'linked'}
    />
  );
}

export function SequenceDragPreview({
  controls,
  plane,
  track,
  clip,
  group,
  destination,
  delta,
  plan,
  groupPlan,
  conflict,
  blockedLinks,
  limited,
  offerDelta,
  copying,
  speed,
  showClip,
  solo,
  intent,
  interval,
}: {
  intent?: Intent;
  interval?: SequenceRange[] | undefined;
  speed?: SpeedLayout | undefined;
  showClip?: boolean;
  solo?: boolean;
  copying: boolean;
  conflict: boolean;
  blockedLinks?: LinkConflict[] | undefined;
  limited?: boolean;
  offerDelta?: number | undefined;
  controls: Controls;
  plane: HTMLElement;
  track: SequenceTrack;
  clip: SequenceClip;
  group: Group | undefined;
  destination: SequenceTrack;
  delta: number;
  groupPlan: GroupPlacement | undefined;
  plan: ReturnType<typeof planClipPlacement> | undefined;
}) {
  const [layout, setLayout] = useState<ReturnType<typeof readRows>>();
  useLayoutEffect(() => {
    const refresh = () => setLayout(readRows(plane));
    refresh();
    if (!intent) return;
    const selector =
      '[data-review-track-content],[data-event-clip],[data-annotation-effect-id],[data-review-removal-key^="focus:"]';
    const observer = new MutationObserver((records) => {
      if (
        records.some((r) =>
          [...r.addedNodes, ...r.removedNodes].some(
            (n) => n instanceof Element && (n.matches(selector) || n.querySelector(selector))
          )
        )
      )
        refresh();
    });
    observer.observe(plane, { subtree: true, childList: true });
    return () => observer.disconnect();
  }, [plane, intent, controls.sequence]);
  const { duration } = controls;
  // Interval previews can split the owner's clip. Resolve links on those same pieces.
  const sequence = useMemo(
    () =>
      !showClip || controls.sequence.tracks.includes(track)
        ? controls.sequence
        : {
            ...controls.sequence,
            tracks: controls.sequence.tracks.map((row) => (row.id === track.id ? track : row)),
          },
    [controls.sequence, track, showClip]
  );
  const content = controls.resource.session.getSnapshot().document.advancedContent;
  const projection = useMemo(() => {
    if (!layout) return;
    const find = indexSequenceOwners(content);
    const presses = new Map(
      content?.interactionTimeline?.presses.map((item) => [item.id, item.family] as const)
    );
    const sources = new Set(
      sequence.sources.filter((source) => source.hasAudio).map((source) => source.id)
    );
    const cache = new Map<SequenceClip, Piece[]>();
    const followers = new Map<string, Piece[]>();
    const clips = new Map(
      sequence.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip] as const))
    );
    if (content)
      for (const entry of followerItems(
        sequence,
        content,
        new Set(clips.keys()),
        undefined,
        true
      )) {
        if (!entry.follow) continue;
        const member = clips.get(entry.ownerId)!;
        const link = member.followers?.find(
          (item) => item.kind === entry.kind && item.itemId === entry.itemId
        );
        const pieces = followers.get(member.id) ?? [];
        pieces.push({
          lane: entry.lane,
          start: entry.start,
          end: entry.end,
          item: entry.itemId,
          ...(link && { anchorTime: member.start + link.at }),
        });
        followers.set(member.id, pieces);
      }
    const graphicsLane = 'annotationEffects',
      captionLane = 'text';
    const lanes = {
      focus: 'zoom',
      shape: 'annotationEffects',
      effect: 'annotationEffects',
      label: graphicsLane,
      cursor: 'cursorMotion',
      caption: captionLane,
    };
    function linked(parent: SequenceClip | SequenceTrack): Piece[] {
      const material = 'sourceId' in parent ? parent : undefined;
      const segments = material && spanSegments(material);
      const pieces: Piece[] = [];
      for (const binding of parent.bindings ?? []) {
        if (material ? binding.time !== 'material' : !binding.anchor) continue;
        const item = find(binding);
        if (!item) continue;
        const lane = binding.kind === 'press' ? presses.get(item.id) : lanes[binding.kind];
        if (!lane) continue;
        for (const slice of projectBinding(binding, item, material, segments).slices) {
          pieces.push({
            lane,
            start: slice.start,
            end: slice.end,
            item: item.id,
            ...(binding.positionTrackId && { pinned: binding.positionTrackId }),
          });
        }
      }
      return pieces;
    }
    function parts(member: SequenceClip) {
      const cached = cache.get(member);
      if (cached) return cached;
      const pieces = [...linked(member), ...(followers.get(member.id) ?? [])];
      if (sources.has(member.sourceId) && !member.audio?.detached)
        pieces.push({ lane: 'originalAudio', start: member.start, end: clipEnd(member) });
      pieces.push(...(layout?.recorded.get(member.id) ?? []));
      cache.set(member, pieces);
      return pieces;
    }
    const shared = new Map<SequenceTrack, Piece[]>();
    function clocks(row: SequenceTrack) {
      if (!content || !row.bindings?.length) return [];
      const cached = shared.get(row);
      if (cached) return cached;
      const anchored = captureGapClocks(sequence, content, row.id, 0);
      const pieces = linked(anchored.tracks.find((track) => track.id === row.id) ?? row);
      shared.set(row, pieces);
      return pieces;
    }
    return { clocks, parts };
  }, [sequence, content, layout]);
  if (
    !projection ||
    !layout ||
    !duration ||
    (conflict && !blockedLinks?.length && offerDelta === undefined)
  )
    return null;
  const marks = new Map<Lane, Mark[]>();
  const hidden = new Map<Lane, 'conflict' | 'limit'>();
  function flag(owner: string, state: 'conflict' | 'limit') {
    const parent =
      layout?.rows.get(key(owner, 'source')) ?? layout?.rows.get(key(track.id, 'source'));
    if (parent && hidden.get(parent) !== 'conflict') hidden.set(parent, state);
  }

  function paint(owner: string, part: Piece, state: Mark['state'], offset = 0) {
    const row =
      layout?.rows.get(key(part.pinned ?? owner, part.lane)) ??
      (['text', 'music', 'voiceover'].includes(part.lane)
        ? layout?.rows.get(key('', part.lane))
        : undefined);
    if (!row) {
      if (state === 'conflict') flag(owner, 'conflict');
      if (state === 'landing' && limited && Math.abs(part.start + offset) < 0.5e-6)
        flag(part.pinned ?? owner, 'limit');
      return;
    }
    const list = marks.get(row) ?? [];
    list.push({ ...part, start: part.start + offset, end: part.end + offset, state });
    marks.set(row, list);
  }
  function paintConflict(item: LinkConflict) {
    const piece = { ...item, item: item.itemId };
    paint(item.trackId, piece, 'conflict');
    const start = item.start + item.delta;
    if (start >= -1e-7) return;
    const end = Math.min(duration, item.end + item.delta);
    if (end > 0) paint(item.trackId, { ...piece, start: 0, end }, 'outside');
    paint(item.trackId, { ...piece, start: 0, end: 0 }, 'boundary');
  }
  if (conflict) {
    for (const item of blockedLinks ?? []) paintConflict(item);
    if (offerDelta !== undefined)
      for (const member of group?.members ?? [{ track, clip }]) {
        const to =
          groupPlan?.rows.find((row) => row.source.id === member.track.id)?.destination.id ??
          (group
            ? sequence.tracks[
                sequence.tracks.indexOf(member.track) +
                  sequence.tracks.indexOf(destination) -
                  sequence.tracks.indexOf(track)
              ]?.id
            : destination.id);
        if (!to) continue;
        for (const part of projection.parts(member.clip)) {
          if (solo && part.item && (part.lane !== 'text' || part.anchorTime !== undefined))
            continue;
          paint(to, part, 'landing', offerDelta);
        }
      }
    return renderMarks();
  }
  let syncSteps: RippleStep[] = [];
  const excluded = new Set([track.id, destination.id]);
  for (const member of group?.members ?? []) excluded.add(member.track.id);
  if (intent === 'linked' || intent === 'remove' || intent === 'ripple') {
    const members = group?.members ?? [{ track, clip }];
    if (intent === 'linked') {
      for (const member of members)
        for (const part of projection.parts(member.clip)) paint(member.track.id, part, 'linked');
    } else
      for (const row of new Set(members.map((m) => m.track))) {
        const spans =
          interval ??
          members
            .filter((m) => m.track === row)
            .map(({ clip }) => ({ start: clip.start, end: clipEnd(clip) }));
        if (intent === 'ripple' && row.id === track.id) syncSteps = closingSteps(spans);
        // Split the projection on the same boundaries as the cut, including gaps.
        const project = (part: Piece) => {
          const anchor = part.anchorTime;
          if (anchor !== undefined) {
            if (spans.some((s) => s.start <= anchor && anchor < s.end)) {
              paint(row.id, part, 'detached');
              return;
            }
            if (intent !== 'ripple') return;
            const shift = spans.reduce(
              (sum, s) => (s.end <= anchor ? sum + s.start - s.end : sum),
              0
            );
            if (shift) {
              paint(row.id, part, 'origin');
              paint(row.id, part, 'landing', shift);
            }
            return;
          }
          let start = part.start,
            offset = 0;
          const kept = (end: number) => {
            if (offset && end > start) {
              const piece = { ...part, start, end };
              paint(row.id, piece, 'origin');
              paint(row.id, piece, 'landing', offset);
            }
          };
          for (const span of spans) {
            if (span.start >= part.end) break;
            kept(span.start);
            const left = Math.max(start, span.start),
              right = Math.min(part.end, span.end);
            if (right > left) paint(row.id, { ...part, start: left, end: right }, 'removed');
            start = Math.max(start, span.end);
            if (intent === 'ripple') offset -= span.end - span.start;
          }
          kept(part.end);
        };
        for (const member of row.clips) {
          if (member.cut) continue;
          project({ lane: 'source', start: member.start, end: clipEnd(member) });
          for (const part of projection.parts(member)) project(part);
        }
        if (intent === 'ripple') {
          for (const style of row.styles)
            if (style.binding !== 'timeline') project({ ...style, lane: 'style' });
          for (const gain of row.gains) project({ ...gain, lane: 'originalAudio' });
          for (const point of row.positions) {
            const p = { lane: 'source', start: point.time, end: point.time };
            const offset = spans.reduce(
              (sum, s) => (point.time >= s.end ? sum + s.start - s.end : sum),
              0
            );
            if (spans.some((s) => s.start <= point.time && point.time < s.end))
              paint(row.id, p, 'removed');
            else if (offset) {
              paint(row.id, p, 'origin');
              paint(row.id, p, 'landing', offset);
            }
          }
        }
      }
  } else if (speed) {
    const show = (part: Piece, map: (time: number, edge: 'start' | 'end') => number) => {
      const offset =
        part.anchorTime === undefined ? undefined : map(part.anchorTime, 'start') - part.anchorTime;
      const start = offset === undefined ? map(part.start, 'start') : part.start + offset;
      const end = offset === undefined ? map(part.end, 'end') : part.end + offset;
      if (start === part.start && end === part.end) return;
      paint(track.id, part, 'origin');
      paint(track.id, { ...part, start, end }, 'landing');
    };
    for (const member of track.clips) {
      const map = speed.clocks.get(member.id);
      if (!map) continue;
      if (showClip || member.id !== clip.id)
        show({ lane: 'source', start: member.start, end: clipEnd(member) }, map);
      for (const piece of projection.parts(member)) show(piece, map);
    }
    for (const { clip: other, start, end } of speed.removed) {
      paint(track.id, { lane: 'source', start, end }, 'removed');
      for (const piece of projection.parts(other)) {
        // Whole linked takes detach when the anchor is removed. They are never erased.
        if (piece.anchorTime !== undefined) continue;
        const left = Math.max(start, piece.start),
          right = Math.min(end, piece.end);
        if (right > left) paint(track.id, { ...piece, start: left, end: right }, 'removed');
      }
    }
    for (const style of track.styles)
      if (style.binding !== 'timeline') show({ ...style, lane: 'style' }, speed.map);
    for (const gain of track.gains) show({ ...gain, lane: 'originalAudio' }, speed.map);
    for (const key of track.positions)
      show({ lane: 'source', start: key.time, end: key.time }, (time) => speed.map(time, 'start'));
  } else if (intent !== 'insert')
    for (const member of group?.members ?? [{ track, clip }]) {
      const to =
        groupPlan?.rows.find((row) => row.source.id === member.track.id)?.destination.id ??
        destination.id;
      if (intent === 'duplicate')
        paint(
          to,
          { lane: 'source', start: member.clip.start, end: clipEnd(member.clip) },
          'landing',
          delta
        );
      if (!copying)
        paint(
          member.track.id,
          { lane: 'source', start: member.clip.start, end: clipEnd(member.clip) },
          'origin'
        );
      for (const piece of projection.parts(member.clip)) {
        if (solo && piece.item && (piece.lane !== 'text' || piece.anchorTime !== undefined)) {
          paint(member.track.id, piece, 'detached');
          continue;
        }
        if (piece.pinned && !delta) continue;
        if (!copying) paint(member.track.id, piece, 'origin');
        paint(to, piece, 'landing', delta);
      }
    }
  const targets =
    groupPlan?.rows.map((row) => ({
      owner: row.destination,
      steps: row.items.map((item) => item.step),
    })) ?? (plan ? [{ owner: destination, steps: [plan] }] : []);
  for (const target of targets) excluded.add(target.owner.id);
  if (targets.length) syncSteps = targets.find((t) => t.owner.id === destination.id)?.steps ?? [];
  const sync = previewSync(controls, excluded, syncSteps);
  if (sync) {
    for (const item of sync.items) {
      const part = { ...item, item: item.itemId };
      if (item.conflict) paintConflict({ ...item, trackId: '' });
      else if (!sync.blocked) {
        paint('', part, 'origin');
        paint('', part, 'landing', item.delta);
      }
    }
    for (const row of sync.tracks) {
      if (sync.blocked && sync.blocked !== row.id) continue;
      const impact = (part: Piece) => {
        if (sync.blocked) {
          for (const step of syncSteps) {
            const start = Math.max(part.start, Math.min(step.at, step.at + step.shift));
            const end = Math.min(part.end, Math.max(step.at, step.at + step.shift));
            if (end > start) paint(row.id, { ...part, start, end }, 'removed');
          }
          return;
        }
        if (part.anchorTime !== undefined) {
          const delta = sync.shiftAt(part.anchorTime);
          if (delta) {
            paint(row.id, part, 'origin');
            paint(row.id, part, 'landing', delta);
          }
          return;
        }
        const edges = [
          part.start,
          ...syncSteps.map((s) => s.at).filter((t) => t > part.start && t < part.end),
          part.end,
        ].sort((a, b) => a - b);
        for (let i = 1; i < edges.length; i++) {
          const start = edges[i - 1]!,
            end = edges[i]!,
            delta = sync.shiftAt(start);
          if (!delta) continue;
          paint(row.id, { ...part, start, end }, 'origin');
          paint(row.id, { ...part, start, end }, 'landing', delta);
        }
      };
      for (const c of row.clips)
        if (!c.cut) {
          impact({ lane: 'source', start: c.start, end: clipEnd(c) });
          projection.parts(c).forEach(impact);
        }
      for (const style of row.styles)
        if (style.binding !== 'timeline') impact({ ...style, lane: 'style' });
      for (const gain of row.gains) impact({ ...gain, lane: 'originalAudio' });
      projection.clocks(row).forEach(impact);
    }
  }
  for (const { owner, steps } of targets) {
    const id = owner.id;
    for (const step of steps) {
      if (step.mode !== 'overwrite') continue;
      for (const other of step.occupied) {
        const pieces = projection.parts(other);
        const affected = groupPlan
          ? [...pieces, { lane: 'source', start: other.start, end: clipEnd(other) }]
          : pieces;
        for (const piece of affected) {
          if (piece.anchorTime !== undefined) continue;
          const start = Math.max(piece.start, step.time);
          const end = Math.min(piece.end, step.end);
          if (end > start) paint(id, { ...piece, start, end }, 'removed');
        }
      }
    }
    const shifts = steps.filter((step) => step.shift > 0);
    const first = shifts[0];
    if (!first) continue;
    // Partition a neighbour once on the pre-edit clock. A later piece can
    // receive the cumulative shift of several group members on the same row.
    const impact = (piece: Piece) => {
      if (piece.anchorTime !== undefined) {
        const at = piece.anchorTime;
        const delta = shifts.reduce(
          (sum, step) => sum + (step.at <= at + 1e-7 ? step.shift : 0),
          0
        );
        if (delta) {
          paint(id, piece, 'origin');
          paint(id, piece, 'landing', delta);
        }
        return;
      }
      if (piece.end <= first.at) return;
      let offset = 0;
      for (let i = 0; i < shifts.length; i++) {
        const step = shifts[i]!;
        if (step.at >= piece.end) break;
        offset += step.shift;
        const start = Math.max(step.at, piece.start);
        const end = Math.min(shifts[i + 1]?.at ?? Infinity, piece.end);
        if (end <= start) continue;
        const range = { ...piece, start, end };
        paint(id, range, 'origin');
        paint(id, range, 'landing', offset);
      }
    };
    for (const other of first.shifted) {
      impact({ lane: 'source', start: other.start, end: clipEnd(other) });
      projection.parts(other).forEach(impact);
    }
    projection.clocks(owner).forEach(impact);
    for (const gain of owner.gains) impact({ ...gain, lane: 'originalAudio' });
    const shiftAt = (time: number, include: boolean) =>
      shifts.reduce(
        (sum, step) => sum + (step.at < time || (include && step.at === time) ? step.shift : 0),
        0
      );
    for (const style of owner.styles) {
      if (style.binding === 'timeline' || style.end <= first.at) continue;
      const piece = { lane: 'style', start: style.start, end: style.end };
      const start = style.start + shiftAt(style.start, true);
      const end = style.end + shiftAt(style.end, false);
      if (start !== style.start) paint(id, piece, 'origin');
      paint(id, { ...piece, start: start === style.start ? style.end : start, end }, 'landing');
    }
    for (const position of owner.positions) {
      if (position.time < first.at) continue;
      const point = { lane: 'source', start: position.time, end: position.time };
      paint(id, point, 'origin');
      paint(id, point, 'landing', shiftAt(position.time, true));
    }
  }
  return renderMarks();
  function renderMarks() {
    if (!layout) return null;
    const percent = (value: number) => (100 * value) / duration + '%';
    const alerts = [...hidden].map(([row, state], index) =>
      createPortal(
        <span data-review-hidden-issue={state} role="status">
          <span>
            <b aria-hidden>{state === 'limit' ? '⇤' : '!'}</b>
            {translate(
              state === 'limit'
                ? 'gallery.videoReview.limitHidden'
                : 'gallery.videoReview.hiddenConflict'
            )}
          </span>
        </span>,
        row.node,
        'hidden-' + index
      )
    );
    return [
      ...alerts,
      ...[...marks].map(([row, items], index) =>
        createPortal(
          <div aria-hidden="true" data-review-drag-projection={intent ?? 'drag'}>
            {items.map((mark, i) => {
              const level = mark.item ? row.levels.get(mark.item) : undefined;
              const name =
                mark.state === 'landing' &&
                mark.item &&
                layout.labels.get(key(mark.lane, mark.item));
              return (
                <span
                  key={i}
                  data-review-drag-mark={mark.state}
                  style={{
                    left: percent(mark.start),
                    width: percent(mark.end - mark.start),
                    ...(level && { top: level.top, height: level.height }),
                  }}
                >
                  {mark.state === 'linked' && <Link2 size={12} aria-hidden="true" />}
                  {name && <span>{name}</span>}
                </span>
              );
            })}
          </div>,
          row.node,
          String(index)
        )
      ),
    ];
  }
}

interface BatchDropPreviewState {
  time: number;
  duration: number;
  spanDuration?: number | undefined;
  label: string;
  blocked?: string | undefined;
}

type MediaDropPoint = Pick<DragEvent<HTMLDivElement>, 'currentTarget' | 'clientX' | 'altKey'>;
type MediaDropHover = Omit<BatchDropPreviewState, 'duration'>;

function fileDropLabel(files: FileList) {
  if (files.length === 1 && files[0]) return files[0].name;
  return files.length > 1
    ? translate('gallery.videoReview.batchSelectedCount').replace('{count}', String(files.length))
    : translate('gallery.videoReview.batchDropFilesTitle');
}

/** Each lane owns its clock, compatible items and destination. Hover is local to the drop target. */
export function useTimelineMediaDrop(lane: {
  duration: number;
  blocked: boolean;
  computeTime(point: MediaDropPoint): number;
  inspect(items: readonly BatchSourceInput[]): Pick<MediaDropHover, 'spanDuration' | 'blocked'>;
  onDrop(request: TimelineDropRequest & { time: number }): void;
}) {
  const [hover, setHover] = useState<MediaDropHover | null>(null);
  const depth = useRef(0);
  const reset = useCallback(() => {
    depth.current = 0;
    setHover(null);
  }, []);

  const hovering = hover !== null;
  useEffect(() => {
    if (!hovering) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') reset();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', reset);
    window.addEventListener('dragend', reset);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', reset);
      window.removeEventListener('dragend', reset);
    };
  }, [hovering, reset]);

  const scrollDrop = useMediaDropScroll(hovering, (point) => {
    const time = lane.computeTime(point);
    setHover((value) => (value && value.time !== time ? { ...value, time } : value));
  });
  const evaluate = (event: DragEvent<HTMLDivElement>): MediaDropHover | null => {
    const internal = getInternalDrag();
    if (!internal && !hasBatchFilePayload(event.dataTransfer)) return null;
    const time = lane.computeTime(event);
    if (lane.blocked) {
      return {
        time,
        label: internal?.label ?? translate('gallery.videoReview.batchDropFilesTitle'),
        blocked: translate('gallery.videoReview.trackEditBlocked'),
      };
    }
    return internal
      ? { time, label: internal.label, ...lane.inspect(internal.items) }
      : { time, label: fileDropLabel(event.dataTransfer.files) };
  };
  const updateHover = (event: DragEvent<HTMLDivElement>, entering: boolean) => {
    const state = evaluate(event);
    if (!state) return;
    event.preventDefault();
    event.stopPropagation();
    if (entering) depth.current += 1;
    else event.dataTransfer.dropEffect = state.blocked ? 'none' : 'copy';
    scrollDrop(event);
    setHover(state);
  };
  const handlers = {
    'data-review-drop-scope': '',
    onDragEnter: (event: DragEvent<HTMLDivElement>) => updateHover(event, true),
    onDragOver: (event: DragEvent<HTMLDivElement>) => updateHover(event, false),
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      if (depth.current === 0) return;
      event.preventDefault();
      depth.current -= 1;
      if (depth.current === 0) setHover(null);
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      const state = evaluate(event);
      if (!state) return;
      event.preventDefault();
      event.stopPropagation();
      const internal = getInternalDrag();
      const files = Array.from(event.dataTransfer.files);
      reset();
      if (internal) clearInternalDrag();
      if (state.blocked) return;
      if (internal) lane.onDrop({ kind: 'inspector', items: internal.items, time: state.time });
      else if (files.length) lane.onDrop({ kind: 'files', files, time: state.time });
    },
  };
  const overlay = hover ? <BatchDropOverlay {...hover} duration={lane.duration} /> : null;
  return { handlers, overlay, reset, active: hovering && !hover.blocked };
}

/** Visual drop feedback for OS files and inspector drags on a timeline lane. */
function BatchDropOverlay(props: BatchDropPreviewState) {
  const { time, duration, spanDuration, label, blocked } = props;
  const ratio = duration > 0 ? Math.max(0, Math.min(1, time / duration)) : 0;
  const spanPct =
    !blocked && spanDuration && spanDuration > 0 && duration > 0
      ? Math.max(0.5, Math.min(100 - ratio * 100, (spanDuration / duration) * 100))
      : null;

  return (
    <div
      data-ui="gallery.videoReview.batchDropOverlay"
      data-drop-blocked={blocked ? 'true' : undefined}
      role="status"
      aria-live="polite"
      className={
        'pointer-events-none absolute inset-0 z-30 rounded-[var(--sniptale-radius-sm)] border-2 border-dashed ' +
        (blocked
          ? 'border-[var(--sniptale-color-danger)] ' +
            'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_10%,transparent)]'
          : 'border-[var(--sniptale-color-border-accent-strong)] ' +
            'bg-[color:color-mix(in_srgb,var(--sniptale-color-accent)_10%,transparent)]')
      }
    >
      {spanPct !== null && (
        <span
          aria-hidden="true"
          data-review-batch-footprint=""
          className="absolute inset-y-0.5 rounded-[2px] border border-[var(--sniptale-color-accent)]
            bg-[color:color-mix(in_srgb,var(--sniptale-color-accent)_22%,transparent)]"
          style={{ left: `${ratio * 100}%`, width: `${spanPct}%` }}
        />
      )}
      {!blocked && duration > 0 && (
        <span
          aria-hidden="true"
          data-review-batch-line=""
          className="absolute inset-y-0 w-0.5 bg-[var(--sniptale-color-accent)]"
          style={{ left: `${ratio * 100}%` }}
        />
      )}
      <span
        className={
          'absolute top-0.5 left-1.5 inline-flex max-w-[calc(100%-12px)] items-center gap-1 ' +
          'rounded px-1.5 py-0.5 text-[11px] font-medium shadow-sm ' +
          (blocked
            ? 'bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-danger)]'
            : 'bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)]')
        }
      >
        {blocked ? <Ban size={12} aria-hidden /> : <Upload size={12} aria-hidden />}
        <span className="truncate">{blocked ?? label}</span>
        {!blocked && (
          <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-secondary)]">
            · {formatPreciseTime(time)}
          </span>
        )}
      </span>
    </div>
  );
}

/** Dragover can be infrequent at a viewport edge. Refresh against the scrolled lane. */
function useMediaDropScroll(active: boolean, update: (point: MediaDropPoint) => void) {
  const drag = useRef<{
    scroll: ReturnType<typeof timelineDragScroll>;
    currentTarget: HTMLDivElement;
    clientX: number;
    altKey: boolean;
  } | null>(null);
  useTimelineDragScroll(active ? drag.current?.scroll : undefined, () => {
    if (drag.current) update(drag.current);
  });
  useLayoutEffect(() => {
    if (!active) drag.current = null;
  }, [active]);
  return ({ currentTarget, clientX, altKey }: DragEvent<HTMLDivElement>) => {
    const scroll = drag.current?.scroll ?? timelineDragScroll(currentTarget, clientX);
    if (scroll) scroll.clientX = clientX;
    drag.current = { scroll, currentTarget, clientX, altKey };
  };
}
