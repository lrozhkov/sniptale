import { evaluateCompositionJoin } from '../../project/scene/composition-join';
import { MAX_QUICK_EDIT_SOURCE_STYLES } from '../advanced/source-style';
import {
  parseQuickEditSourceStyleTransition,
  resolveQuickEditSourceStyleTransitionAtTime,
} from '../advanced/source-style-transitions';
import type { QuickEditSourceAppearance } from '../advanced/types';
import { parseReviewTransitionSettings } from '../transition-edit';
import type { ReviewTransitionSettings } from '../types';
import { clipEnd, endsAt, previousInstant, trackClock } from './clock';
import type {
  AppearanceOverride,
  SequenceClip,
  SequenceIds,
  SequenceJoin,
  SequenceRange,
  SequenceStyle,
  SequenceTrack,
} from './model';

function stylePiece(style: SequenceStyle, start: number, end: number, id: string): SequenceStyle {
  const phaseIn = (style.phaseIn ?? 0) + (start - style.start);
  const phaseOut = (style.phaseOut ?? 0) + (style.end - end);
  return {
    ...style,
    start,
    end,
    id,
    ...(phaseIn ? { phaseIn } : {}),
    ...(phaseOut ? { phaseOut } : {}),
  };
}

function withStyles(track: SequenceTrack, styles: SequenceStyle[]): SequenceTrack {
  if (styles.length > MAX_QUICK_EDIT_SOURCE_STYLES) throw new RangeError('style-limit');
  const used = new Set<string>();
  for (const style of styles) {
    if (!style.id.trim() || used.has(style.id)) throw new RangeError('style-id');
    used.add(style.id);
  }
  return { ...track, styles };
}

/** Split only the style. Both pieces retain the enter/exit clock of the unsplit effect. */
export function splitStyle(
  track: SequenceTrack,
  styleId: string,
  time: number,
  ids: SequenceIds
): SequenceTrack {
  if (track.locked) throw new RangeError('track-locked');
  const index = track.styles.findIndex((style) => style.id === styleId);
  const style = track.styles[index];
  if (!style) throw new RangeError('missing-style');
  if (!(style.start < time && time < style.end)) throw new RangeError('style-split');
  return withStyles(track, [
    ...track.styles.slice(0, index),
    stylePiece(style, style.start, time, style.id),
    stylePiece(style, time, style.end, ids()),
    ...track.styles.slice(index + 1),
  ]);
}

/** Replace just the requested families. Uncovered gaps use the new style's own clock. */
function replaceFamilies(
  styles: readonly SequenceStyle[],
  change: SequenceStyle,
  ids: SequenceIds
) {
  const pieces: SequenceStyle[] = [];
  let cursor = change.start;
  const append = (end: number, previous?: SequenceStyle) => {
    const id = cursor === change.start ? change.id : ids();
    const piece = stylePiece(previous ?? change, cursor, end, id);
    pieces.push({
      ...piece,
      appearance: { ...previous?.appearance, ...change.appearance },
    });
    cursor = end;
  };
  for (const style of styles) {
    if (style.end <= change.start || style.start >= change.end) {
      pieces.push(style);
      continue;
    }
    const before = style.start < change.start;
    if (before) pieces.push(stylePiece(style, style.start, change.start, style.id));
    if (cursor < style.start) append(style.start);
    append(Math.min(change.end, style.end), style);
    if (style.end > change.end)
      pieces.push(stylePiece(style, change.end, style.end, before ? ids() : style.id));
  }
  if (cursor < change.end) append(change.end);
  return pieces;
}

/** A matching ID edits a whole style. Replacing families inside existing styles requires confirmation. */
export function setStyle(
  track: SequenceTrack,
  style: SequenceStyle,
  ids: SequenceIds,
  replace = false
): SequenceTrack {
  if (track.locked) throw new RangeError('track-locked');
  const { start, end, phaseIn = 0, phaseOut = 0 } = style;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= end ||
    !Number.isFinite(phaseIn) ||
    !Number.isFinite(phaseOut) ||
    phaseIn < 0 ||
    phaseOut < 0 ||
    (!track.styles.some(
      (prior) => prior.id === style.id && prior.start === start && prior.end === end
    ) &&
      !track.clips.some((clip) => !clip.cut && clip.start < end && clipEnd(clip) > start))
  )
    throw new RangeError('style-range');
  if (
    (style.enter !== undefined && !parseQuickEditSourceStyleTransition(style.enter)) ||
    (style.exit !== undefined && !parseQuickEditSourceStyleTransition(style.exit))
  )
    throw new RangeError('style-transition');
  const others = track.styles.filter((item) => item.id !== style.id);
  if (replace && others.length !== track.styles.length) throw new RangeError('style-id');
  if (!replace && others.some((item) => item.start < end && start < item.end))
    throw new RangeError('style-occupied');
  const styles = replace ? replaceFamilies(others, style, ids) : [...others, style];
  return withStyles(
    track,
    styles.sort((a, b) => a.start - b.start)
  );
}

export function overrideAppearance(
  base: QuickEditSourceAppearance,
  override: AppearanceOverride | undefined
): QuickEditSourceAppearance {
  if (!override) return base;
  const {
    background = base.background,
    windowHeader = base.windowHeader,
    sourceFilters = base.sourceFilters,
  } = override;
  return {
    background,
    ...(windowHeader ? { windowHeader } : {}),
    ...(sourceFilters ? { sourceFilters } : {}),
  };
}

/** Both admitted style intervals and the derived join windows are sorted and disjoint. */
function firstEndingAfter(ranges: readonly SequenceRange[], time: number) {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (ranges[middle]!.end <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}

function styleTransition(styles: readonly SequenceStyle[], active: SequenceStyle, time: number) {
  if (!active.enter && !active.exit) return null;
  const start = active.start - (active.phaseIn ?? 0);
  const end = active.end + (active.phaseOut ?? 0);
  const slice = (style: SequenceStyle) => ({
    style,
    styleId: style.id,
    start: style.start,
    end: style.end,
  });
  const previous = styles[firstEndingAfter(styles, start) - 1];
  const next = styles[firstEndingAfter(styles, end)];
  return resolveQuickEditSourceStyleTransitionAtTime(
    [
      ...(previous?.end === start ? [slice(previous)] : []),
      { ...slice(active), start, end },
      ...(next?.start === end ? [slice(next)] : []),
    ],
    time
  );
}

/** Resolve each family against this clip, including explicit Off and animated style edges. */
export function resolveAppearance(
  track: SequenceTrack,
  clip: SequenceClip | undefined,
  time: number
) {
  if (track.styleHidden)
    return {
      style: undefined,
      appearance: { background: { enabled: false } } as QuickEditSourceAppearance,
      transition: null,
    };
  const base = overrideAppearance(track.appearance, clip?.appearance);
  const candidate = track.styles[firstEndingAfter(track.styles, time)];
  const style = candidate && candidate.start <= time ? candidate : undefined;
  const transition = style && styleTransition(track.styles, style, time);
  // Retain legacy paint in the document for history, never on a video surface.
  const video = (override: AppearanceOverride | undefined) => {
    const appearance = overrideAppearance(base, override);
    return appearance.background.enabled
      ? { ...appearance, background: { enabled: false as const } }
      : appearance;
  };
  return {
    style,
    appearance: video(style?.appearance),
    transition: transition
      ? {
          effect: transition.transition,
          edge: transition.window.edge,
          progress: transition.progress,
          fadeOpacity: transition.fadeOpacity,
          beforeMidpoint: transition.beforeMidpoint,
          from: video(transition.fromSlice?.style.appearance),
          to: video(transition.toSlice?.style.appearance),
        }
      : null,
  };
}

interface JoinWindow {
  join: SequenceJoin;
  left: SequenceClip;
  right: SequenceClip;
  start: number;
  end: number;
}

export function joinWindows(track: Pick<SequenceTrack, 'clips' | 'joins'>) {
  const windows: JoinWindow[] = [];
  if (!track.joins.length) return windows;
  const byLeft = new Map(track.joins.map((join) => [join.leftId, join]));
  let left: SequenceClip | undefined;
  for (const right of track.clips) {
    if (right.cut?.mode === 'ripple') continue;
    if (left && !left.cut && !right.cut && endsAt(left, right.start)) {
      const join = byLeft.get(left.id);
      if (join?.rightId === right.id) {
        const start = right.start - join.settings.before;
        const end = right.start + join.settings.after;
        if (
          start < end &&
          start <= right.start &&
          end >= right.start &&
          start >= left.start &&
          end <= clipEnd(right) &&
          start >= (windows.at(-1)?.end ?? 0)
        )
          windows.push({ join, left, right, start, end });
      }
    }
    left = right;
  }
  return windows;
}

export function validFragmentJoins(track: Pick<SequenceTrack, 'clips' | 'joins'>) {
  return joinWindows(track).length === track.joins.length;
}

/** Keep only still-adjacent pairs with admissible wings after editing the clips. */
export function retainValidJoins(track: SequenceTrack): SequenceTrack {
  const windows = joinWindows(track);
  return windows.length === track.joins.length
    ? track
    : { ...track, joins: windows.map(({ join }) => join) };
}

/** A direct join has no stored effect. A change targets an ordered pair, never a timestamp alone. */
export function setJoin(
  track: SequenceTrack,
  leftId: string,
  rightId: string,
  settings: ReviewTransitionSettings | null
): SequenceTrack {
  if (track.locked) throw new RangeError('track-locked');
  const joins = track.joins.filter((join) => join.leftId !== leftId || join.rightId !== rightId);
  if (settings === null) {
    if (joins.length === track.joins.length) throw new RangeError('missing-join');
    return { ...track, joins };
  }
  const parsed = parseReviewTransitionSettings(settings);
  if (!parsed) throw new RangeError('join-settings');
  joins.push({ leftId, rightId, settings: parsed });
  const windows = joinWindows({ ...track, joins });
  if (windows.length !== joins.length) throw new RangeError('join-unavailable');
  return { ...track, joins: windows.map(({ join }) => join) };
}

/** Keep the moving side on the track clock and read only the opposite fixed endpoint. */
export function createTrackJoinSampler(
  track: Pick<SequenceTrack, 'clips' | 'joins'>,
  sample = trackClock(track.clips)
) {
  const windows = joinWindows(track);
  return function sampleJoin(time: number, current = sample(time)) {
    const window = windows[firstEndingAfter(windows, time)];
    if (!window || time < window.start) return null;
    const { join, right } = window;
    const seam = right.start;
    const settings = join.settings;
    const blend = evaluateCompositionJoin(
      time,
      seam,
      settings.before,
      settings.after,
      settings.type === 'gl' ? settings.easing : 'LINEAR'
    );
    if (!blend) return null;
    const outgoing = blend.beforeSeam ? current : sample(previousInstant(seam));
    const incoming = blend.beforeSeam ? sample(seam) : current;
    if (outgoing?.clip.id !== join.leftId || incoming?.clip.id !== join.rightId)
      throw new RangeError('join-sample');
    return { join, seam, blend, left: outgoing, right: incoming };
  };
}
