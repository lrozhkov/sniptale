import { useContext, useLayoutEffect, useMemo, useState } from 'react';
import {
  AudioLines,
  Captions,
  ChevronDown,
  Focus,
  Keyboard,
  Layers,
  Link2,
  Mouse,
  MousePointer2,
  Music,
  Palette,
  SlidersHorizontal,
  Sticker,
  Shapes,
  Type,
  Sparkles,
  Unlink2,
  Volume2,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { ClipLinkRow, ClipLinkState } from './inspector-timing-binding-field';
import { ReviewButton, reviewIconButtonClassName } from './controls';
import { SequenceDragPreview } from './sequence-drag-preview';
import { clipTimingItems } from '../../features/video/review/montage/clip-timing';
import { trackName } from './sequence-position';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { followsLayerAcrossGaps } from '../../features/video/review/montage/links';
import type {
  SequenceClip,
  SequenceRange,
  SequenceBinding,
} from '../../features/video/review/montage/model';
import { clipEnd, spanSegments } from '../../features/video/review/montage/clock';
import type { ClipPlacement, planClipPlacement } from '../../features/video/review/montage/clips';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { SequenceControlsContext, type Controls } from './use-sequence-controls';
import { indexSequenceOwners, projectBinding } from '../../features/video/review/montage/anchors';

type Plan = ReturnType<typeof planClipPlacement>;

export function PlacementField(props: {
  value: ClipPlacement;
  disabled: boolean;
  onChange(mode: ClipPlacement): void;
}) {
  const title = translate('gallery.videoReview.insertMode');
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="text-[var(--sniptale-color-text-secondary)]">{title}</span>
      <ProductSelect
        containerClassName="min-w-0 flex-1"
        aria-label={title}
        controlSize="sm"
        disabled={props.disabled}
        value={props.value}
        options={[
          { value: 'free', label: translate('gallery.videoReview.placeFree') },
          { value: 'shift', label: translate('gallery.videoReview.placeShift') },
          { value: 'overwrite', label: translate('gallery.videoReview.placeOverwrite') },
        ]}
        onChange={(mode) => {
          if (mode === 'free' || mode === 'shift' || mode === 'overwrite') props.onChange(mode);
        }}
      />
    </div>
  );
}

export function placementSummary(plan: Plan) {
  if (plan.protectedCut) return translate('gallery.videoReview.placeProtected');
  if (plan.conflict) return translate('gallery.videoReview.placeBlocked');
  if (plan.shift > 0) {
    return translate('gallery.videoReview.placeLater')
      .replace('{count}', String(plan.shifted.length))
      .replace('{duration}', formatPreciseTime(plan.shift));
  }
  if (plan.mode === 'overwrite' && plan.occupied.length) {
    return translate('gallery.videoReview.placeReplaced').replace(
      '{count}',
      String(plan.occupied.length)
    );
  }
  return translate('gallery.videoReview.placeNoShift');
}

/** Keep the playhead guide global. Only paint material on the destination row. */
export function PlacementFootprint({
  plan,
  controls,
  moving,
}: {
  plan: Plan;
  controls: Controls;
  moving?: boolean;
}) {
  const [row, setRow] = useState<HTMLDivElement>();
  const rows = controls.focus.placementRows;
  useLayoutEffect(() => {
    setRow(rows.current.get(plan.trackId));
  }, [rows, plan.trackId]);
  if (!row || row.dataset['placementOwner'] !== plan.trackId || !controls.duration) return null;
  const percent = (time: number) => (100 * time) / controls.duration + '%';
  const affected = plan.shift ? plan.shifted : plan.occupied;
  const plane =
    !moving && affected.length
      ? row.closest<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')
      : null;
  const track = controls.sequence.tracks.find((t) => t.id === plan.trackId);
  return createPortal(
    <>
      {plane && track && affected[0] && (
        <SequenceDragPreview
          intent="insert"
          plane={plane}
          controls={controls}
          track={track}
          destination={track}
          clip={affected[0]}
          group={undefined}
          delta={0}
          copying={false}
          conflict={!!plan.conflict}
          plan={plan}
          groupPlan={undefined}
        />
      )}
      {!moving && (
        <span
          data-review-placement={
            plan.conflict ? 'blocked' : plan.occupied.length ? plan.mode : 'free'
          }
          style={{ left: percent(plan.time), width: percent(plan.end - plan.time) }}
        />
      )}
      {affected.map((clip) => {
        const start = Math.max(plan.time, clip.start);
        const end = plan.shift ? clipEnd(clip) : Math.min(plan.end, clipEnd(clip));
        return (
          <span
            key={clip.id}
            data-review-impact={plan.conflict ? 'conflict' : plan.shift ? 'shift' : 'replace'}
            data-moving-impact={moving ? '' : undefined}
            style={{ left: percent(start), width: percent(end - start) }}
          />
        );
      })}
    </>,
    row
  );
}

type BindingFamily = SequenceBinding['kind'] | 'keyboard' | 'mouse';
type ScopeRow = { icon: LucideIcon; label: string; count: number };

function ScopeList({
  rows,
  linked,
  group,
  editable,
}: {
  rows: ScopeRow[];
  linked: boolean;
  group: boolean;
  editable: boolean;
}) {
  if (!rows.length) return null;
  return (
    <ul className="m-0 list-none p-0">
      {rows.map(({ icon: Icon, label, count }) => (
        <li key={label} className="flex min-h-9 min-w-0 items-center gap-2 px-2 text-xs">
          <Icon
            aria-hidden
            size={16}
            className="shrink-0 text-[var(--sniptale-color-text-secondary)]"
          />
          <span className="min-w-0 flex-1 text-[13px] leading-5">
            {label}{' '}
            <span className="text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]">
              ×{count}
            </span>
          </span>
          {editable && <ClipLinkState linked={linked} group={group} />}
        </li>
      ))}
    </ul>
  );
}

type TimingItems = ReturnType<typeof clipTimingItems>;
function timingLabel(item: TimingItems[number]) {
  switch (item.kind) {
    case 'caption':
      return { icon: Captions, label: translate('gallery.videoReview.linkCaptions') };
    case 'sound':
    case 'music':
    case 'voiceover':
      return item.lane === 'music'
        ? { icon: Music, label: translate('gallery.videoReview.audioMusic') }
        : { icon: AudioLines, label: translate('gallery.videoReview.audioVoiceover') };
    case 'focus':
      return { icon: Focus, label: translate('gallery.videoReview.linkFocus') };
    case 'label':
      return { icon: Type, label: translate('gallery.videoReview.timingText') };
    case 'shape':
      return { icon: Shapes, label: translate('gallery.videoReview.timingShape') };
    case 'effect':
      return { icon: Sparkles, label: translate('gallery.videoReview.timingEffect') };
    case 'cursor':
      return { icon: MousePointer2, label: translate('gallery.videoReview.linkCursor') };
    case 'press':
      return item.lane === 'keyboard'
        ? { icon: Keyboard, label: translate('gallery.videoReview.historyKeyboard') }
        : { icon: Mouse, label: translate('gallery.videoReview.historyMouse') };
  }
}

function TimingControls({
  items,
  controls,
  clips,
}: {
  items: TimingItems;
  controls: Controls;
  clips: readonly SequenceClip[];
}) {
  const available = items.filter((item) => !item.unavailable);
  const disabled = controls.blocked || controls.timingPending;
  function change(targets: TimingItems, follow: boolean) {
    if (disabled || !targets.length) return;
    controls.apply({
      kind: 'clip-timing',
      clips: clips.map((clip) => clip.id),
      follow,
      items: targets.map(({ kind, itemId }) => ({ kind, itemId })),
    });
  }
  return (
    <div className="space-y-1.5">
      <div className="flex min-h-8 items-center justify-between gap-1 pl-2">
        <span className="text-xs font-medium text-[var(--sniptale-color-text-secondary)]">
          {translate('gallery.videoReview.timingOnMove')}
        </span>
        {available.length > 1 && (
          <div className="flex shrink-0 items-center">
            {([true, false] as const).map((follow) => {
              const targets = available.filter((item) => item.follow !== follow);
              const Icon = follow ? Link2 : Unlink2;
              const label = translate(
                follow ? 'gallery.videoReview.timingLinkAll' : 'gallery.videoReview.timingFixAll'
              );
              return (
                <ReviewButton
                  label={label}
                  title={label}
                  key={String(follow)}
                  disabled={disabled || !targets.length}
                  className={reviewIconButtonClassName}
                  onClick={() => change(targets, follow)}
                >
                  <Icon size={16} aria-hidden />
                </ReviewButton>
              );
            })}
          </div>
        )}
      </div>
      <ul className="m-0 list-none space-y-0.5 p-0">
        {items.map((item) => {
          const { icon: Icon, label } = timingLabel(item);
          const name = item.kind === 'caption' && item.caption?.trim() ? item.caption : label;
          const reason =
            item.unavailable &&
            translate(
              item.unavailable === 'locked'
                ? 'gallery.videoReview.trackEditBlocked'
                : item.unavailable === 'clock'
                  ? 'gallery.videoReview.timingClock'
                  : 'gallery.videoReview.timingPartial'
            );
          const time = formatPreciseTime(item.start) + ' – ' + formatPreciseTime(item.end);
          const context =
            controls.sequence.tracks.length > 1
              ? time + ' · ' + trackName(controls, item.trackId)
              : time;
          return (
            <li key={JSON.stringify([item.kind, item.itemId])} className="text-xs">
              <ClipLinkRow
                icon={Icon}
                name={name}
                detail={context}
                group={clips.length > 1}
                linked={item.follow}
                disabled={disabled}
                reason={reason}
                onChange={() => change([item], !item.follow)}
              />
            </li>
          );
        })}
      </ul>
      {controls.timingFailed && (
        <p role="alert" className="text-xs">
          {translate('gallery.videoReview.timingFailed')}
        </p>
      )}
    </div>
  );
}

/** Count an item only once across split pieces of the same occurrence. */
export function LinkedScope({
  clips,
  range,
  compact,
  heading,
  ripple,
}: {
  ripple?: { trackId: string; from: number } | undefined;
  compact?: boolean;
  heading?: string;
  clips: readonly SequenceClip[];
  range?: SequenceRange;
}) {
  const controls = useContext(SequenceControlsContext);
  const snapshot = controls?.resource.session.getSnapshot();
  const content = snapshot?.document.advancedContent;
  const editable = !!controls && !compact && !range && !ripple && controls.cuts?.mode !== 'basic';
  const sequence = controls?.sequence;
  const locks = snapshot?.snapshot?.workspace.advanced.ui.lockedTracks;

  const timing = useMemo(
    () =>
      editable && sequence && content
        ? clipTimingItems(
            sequence,
            content,
            clips.map((clip) => clip.id),
            locks
          )
        : [],
    [editable, clips, sequence, content, locks]
  );
  const manageable = new Set(timing.map((item) => JSON.stringify([item.kind, item.itemId])));
  const find = useMemo(() => content && indexSequenceOwners(content), [content]);
  const presses = useMemo(
    () =>
      new Map(content?.interactionTimeline?.presses.map((item) => [item.id, item.family] as const)),
    [content]
  );
  const families = new Map<BindingFamily, Set<string>>();
  function add(link: SequenceBinding, occurrence: string) {
    const kind = link.kind === 'press' ? (presses.get(link.itemId) ?? 'press') : link.kind;
    const ids = families.get(kind) ?? new Set<string>();
    ids.add(JSON.stringify([occurrence, link.itemId]));
    families.set(kind, ids);
  }
  const count = (kind: BindingFamily) => families.get(kind)?.size ?? 0;
  // Split clips share the original binding list. Only show links with surviving samples.
  for (const clip of clips) {
    if (!clip.bindings?.length) continue;
    const segments = spanSegments(clip);
    for (const link of clip.bindings) {
      if (link.time !== 'material' || manageable.has(JSON.stringify([link.kind, link.itemId])))
        continue;
      const owner = find?.(link);
      if (
        owner &&
        !projectBinding(link, owner, clip, segments).slices.some(
          (part) => !range || (part.start < range.end && part.end > range.start)
        )
      )
        continue;
      if (!find || owner) add(link, clip.occurrenceId);
    }
  }
  const track = ripple && controls?.sequence.tracks.find((row) => row.id === ripple.trackId);
  const from = ripple?.from ?? Infinity;
  for (const link of track?.bindings ?? []) {
    const owner = find?.(link);
    if (!owner || owner.binding === 'timeline') continue;
    if (
      link.anchor
        ? link.anchor.some((part) => part.end > from)
        : owner.end > from &&
          (followsLayerAcrossGaps(link.kind) ||
            (link.kind === 'cursor' && owner.binding === 'recording'))
    )
      add(link, track?.id ?? '');
  }
  const audio = new Set(
    clips
      .filter(
        (clip) =>
          !clip.audio?.detached &&
          controls?.sequence.sources.some(
            (source) => source.id === clip.sourceId && source.hasAudio
          )
      )
      .map((clip) => clip.occurrenceId)
  );
  const rows: ScopeRow[] = [
    { icon: Volume2, label: translate('gallery.videoReview.linkSound'), count: audio.size },
    { icon: Focus, label: translate('gallery.videoReview.linkFocus'), count: count('focus') },
    {
      icon: Sticker,
      label: translate('gallery.videoReview.linkGraphics'),
      count: count('shape') + count('label') + count('effect'),
    },
    {
      icon: MousePointer2,
      label: translate('gallery.videoReview.linkCursor'),
      count: count('cursor'),
    },
    { icon: Mouse, label: translate('gallery.videoReview.historyMouse'), count: count('mouse') },
    {
      icon: Keyboard,
      label: translate('gallery.videoReview.historyKeyboard'),
      count: count('keyboard'),
    },
    { icon: Mouse, label: translate('gallery.videoReview.linkActions'), count: count('press') },
    {
      icon: Captions,
      label: translate('gallery.videoReview.linkCaptions'),
      count: count('caption'),
    },
    {
      icon: Palette,
      label: translate('gallery.videoReview.linkStyles'),
      count:
        track?.styles.filter((item) => item.binding !== 'timeline' && item.end > from).length ?? 0,
    },
    {
      icon: Waypoints,
      label: translate('gallery.videoReview.linkPositionKeys'),
      count: track?.positions.filter((key) => key.time >= from).length ?? 0,
    },
    {
      icon: SlidersHorizontal,
      label: translate('gallery.videoReview.linkGain'),
      count: track?.gains.filter((item) => item.end > from).length ?? 0,
    },
  ].filter((row) => row.count > 0);
  const fixed: ScopeRow[] = [];
  if (!compact && !ripple && controls) {
    const spans = range
      ? [range]
      : clips.map((clip) => ({ start: clip.start, end: clipEnd(clip) }));
    const overlaps = (start: number, end: number) =>
      spans.some((part) => start < part.end && end > part.start);
    if (!editable)
      for (const lane of ['voiceover', 'music'] as const) {
        const ids = new Set<string>();
        for (const take of content?.audio[lane] ?? []) {
          if (
            !take.dormant &&
            take.binding !== 'recording' &&
            overlaps(take.timelineStart, take.timelineStart + take.duration)
          )
            ids.add(take.id);
        }
        for (const sound of controls.sequence.sounds) {
          if (sound.lane === lane && overlaps(sound.start, clipEnd(sound))) ids.add(sound.id);
        }
        if (ids.size)
          fixed.push({
            icon: lane === 'music' ? Music : AudioLines,
            label: translate(
              lane === 'music'
                ? 'gallery.videoReview.audioMusic'
                : 'gallery.videoReview.audioVoiceover'
            ),
            count: ids.size,
          });
      }
    const selected = new Set(clips.map((clip) => clip.id));
    const onTimeline = new Set<string>();
    for (const row of controls.sequence.tracks) {
      if (!row.clips.some((item) => selected.has(item.id))) continue;
      for (const style of row.styles) {
        if (style.binding === 'timeline' && overlaps(style.start, style.end))
          onTimeline.add(style.id);
      }
      for (const link of row.bindings ?? []) {
        if (manageable.has(JSON.stringify([link.kind, link.itemId]))) continue;
        const owner = find?.(link);
        if (owner?.binding === 'timeline' && overlaps(owner.start, owner.end))
          onTimeline.add(link.id);
      }
    }
    if (onTimeline.size)
      fixed.push({
        icon: Unlink2,
        label: translate('gallery.videoReview.fixedTimeline'),
        count: onTimeline.size,
      });
    const graphics = content?.annotationEffects;
    const canvas = [
      ...(graphics?.instances ?? []),
      ...(graphics?.textClips ?? []),
      ...(graphics?.shapeClips ?? []),
    ].filter((item) => item.graphicTrack === null && overlaps(item.start, item.end));
    if (canvas.length)
      fixed.push({
        icon: Layers,
        label: translate('gallery.videoReview.linkCanvas'),
        count: canvas.length,
      });
  }
  if (!timing.length && !rows.length && !fixed.length) return null;
  const title = heading ?? translate('gallery.videoReview.clipLinks');
  const kinds = new Map<string, ScopeRow>();
  for (const item of timing) {
    const row = timingLabel(item);
    kinds.set(row.label, { ...row, count: 1 + (kinds.get(row.label)?.count ?? 0) });
  }
  const summary = [...kinds.values(), ...rows, ...fixed];
  const Icon = timing.some((item) => item.follow) || rows.length ? Link2 : Unlink2;
  const fixedTitle = translate('gallery.videoReview.scopeFixed');
  return (
    <details className="sniptale-disclosure" data-level="group" data-variant="structural">
      <summary>
        <Icon size={15} aria-hidden />
        <span className="flex min-w-0 items-center justify-between gap-2">
          <span className="truncate">
            {editable || timing.length || rows.length ? title : fixedTitle}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {summary.slice(0, 4).map(({ icon: ItemIcon, label, count }) => (
              <span
                key={label}
                title={label + ' · ' + count}
                className="inline-flex items-center gap-0.5"
              >
                <ItemIcon size={14} aria-hidden />
                <span className="sr-only">
                  {label} {count}
                </span>
              </span>
            ))}
            {summary.length > 4 && (
              <span className="text-[11px] tabular-nums">+{summary.length - 4}</span>
            )}
          </span>
        </span>
        <ChevronDown size={14} aria-hidden />
      </summary>
      <div className="space-y-2 px-2 py-1">
        {timing.length > 0 && controls && (
          <TimingControls items={timing} controls={controls} clips={clips} />
        )}
        {editable && !timing.length && (
          <div className="px-2 text-xs font-medium text-[var(--sniptale-color-text-secondary)]">
            {translate('gallery.videoReview.timingOnMove')}
          </div>
        )}
        <ScopeList rows={rows} linked group={clips.length > 1} editable={editable} />
        {!editable && fixed.length > 0 && rows.length > 0 && (
          <div className="px-2 text-xs font-medium text-[var(--sniptale-color-text-secondary)]">
            {fixedTitle}
          </div>
        )}
        <ScopeList rows={fixed} linked={false} group={clips.length > 1} editable={editable} />
      </div>
    </details>
  );
}
