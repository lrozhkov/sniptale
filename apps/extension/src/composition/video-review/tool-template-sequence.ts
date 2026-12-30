import type {
  QuickEditAdvancedContent,
  QuickEditSourceStyle,
} from '../../features/video/review/advanced/types';
import { clipEnd } from '../../features/video/review/montage/clock';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import { planSequenceEdit } from '../../features/video/review/montage/history';
import type {
  ReviewSequence,
  SequenceStyle,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import type { TemplateTarget } from '../../features/video/review/templates/contract';
import { sameReviewValue } from '../../features/video/review/history-equality';
import { inheritedAppearance, styleItems, timelineStyle } from './sequence-styles';

export type TemplateStyleCommand = Extract<SequenceCommand, { kind: 'style' | 'appearance' }>;

type StyleOwner = 'clip' | 'range' | 'track';

function styles(track: SequenceTrack, owner: 'clip' | 'track'): readonly SequenceStyle[] {
  if (owner === 'clip')
    return track.clips
      .filter((clip) => !clip.cut)
      .map((clip) => ({
        id: clip.id,
        start: clip.start,
        end: clipEnd(clip),
        appearance: clip.appearance ?? {},
      }));
  const { windowHeader, sourceFilters, background } = track.appearance;
  return [
    {
      id: track.id,
      start: 0,
      end: 1,
      appearance: {
        background,
        windowHeader: windowHeader ?? null,
        sourceFilters: sourceFilters ?? null,
      },
    },
  ];
}

// Range IDs are local to each track. The template selection carries only the range ID.
export function uniqueTemplateStyleIds(sequence: ReviewSequence) {
  const unique = new Set<string>();
  const seen = new Set<string>();
  for (const track of sequence.tracks) {
    for (const { id } of track.styles) {
      if (seen.has(id)) unique.delete(id);
      else {
        seen.add(id);
        unique.add(id);
      }
    }
  }
  return unique;
}

/** Range, clip and track overrides share one editable appearance model. It stays local to the inspector. */
export function templateStyleProjection(
  sequence: ReviewSequence,
  owner: StyleOwner,
  trackId?: string
) {
  const sources = new Map<string, { track: SequenceTrack; original: SequenceStyle }>();
  const entries: QuickEditSourceStyle[] = [];
  const unique = owner === 'range' ? uniqueTemplateStyleIds(sequence) : undefined;
  for (const track of sequence.tracks) {
    if (owner === 'track' && track.id !== trackId) continue;
    const rows =
      owner === 'range'
        ? track.styles.filter((style) => unique!.has(style.id))
        : styles(track, owner);
    for (const original of rows) sources.set(original.id, { track, original });
    entries.push(...styleItems({ ...track, styles: rows }));
  }
  const targets = (target: TemplateTarget): TemplateTarget => {
    if (target.selection.kind !== 'source-style') return target;
    const id = target.selection.id;
    const source = sources.get(id);
    if (!source) return target;
    const { track, original } = source;
    const groups = Object.fromEntries(
      Object.entries(target.snapshot.groups).filter(
        ([key]) =>
          key === 'sourceFilters' ||
          key === 'windowHeader' ||
          (owner === 'range' && key !== 'background')
      )
    );
    const header = (
      owner === 'range' ? inheritedAppearance(track, original.start) : track.appearance
    ).windowHeader;
    return {
      ...target,
      selection: owner === 'track' ? { kind: 'none' } : target.selection,
      locked: track.locked,
      lane: 'track:' + track.id,
      snapshot: { ...target.snapshot, groups },
      apply(content, snapshot) {
        if (
          Object.keys(snapshot.groups).some((key) => !Object.hasOwn(groups, key)) ||
          (owner === 'track' && Object.values(snapshot.groups).includes('inherit'))
        )
          return null;
        const item = content.sourceStyles?.find((row) => row.id === id);
        if (!item) return null;
        // Intervals on other tracks can legitimately overlap this one.
        const { windowHeader: _global, ...base } = content;
        const isolated = {
          ...base,
          sourceStyles: [item],
          ...(header ? { windowHeader: header } : {}),
        };
        const proposed = target.apply(isolated, snapshot);
        if (!proposed || !proposed.sourceStyles?.[0]) return null;
        if (proposed === isolated) return content;
        const next = proposed.sourceStyles[0];
        return {
          ...content,
          sourceStyles: content.sourceStyles!.map((row) => (row === item ? next : row)),
        };
      },
    };
  };
  const propose = (after: QuickEditAdvancedContent, commands?: TemplateStyleCommand[]) => {
    let next = sequence;
    const changed = after.sourceStyles ?? [];
    for (const [index, item] of changed.entries()) {
      if (item === entries[index] || sameReviewValue(item, entries[index])) continue;
      const source = sources.get(item.id);
      if (!source) return null;
      const { track, original } = source;
      const style = timelineStyle(item, original);
      const command: TemplateStyleCommand =
        owner === 'range'
          ? { kind: 'style', trackId: track.id, style, replace: false }
          : {
              kind: 'appearance',
              trackId: track.id,
              value: style.appearance,
              ...(owner === 'clip' ? { clipId: item.id } : {}),
            };
      const planned = planSequenceEdit(next, command, () => crypto.randomUUID());
      if (!planned) return null;
      commands?.push(command);
      next = planned.after;
    }
    return next;
  };
  return { entries, targets, propose, owner };
}
