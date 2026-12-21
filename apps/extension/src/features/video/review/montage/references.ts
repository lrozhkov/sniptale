import type { QuickEditBackgroundSettings } from '../advanced/types';
import type { SequenceChange } from './history';
import type {
  ReviewSequence,
  SequenceComposition,
  SequenceClip,
  SequenceSource,
  SequenceStyle,
  SequenceTrack,
} from './model';

/** Physical file IDs and authored project-asset references have separate owners and remap tables. */
export type SequenceReferenceKind = 'asset' | 'projectAsset' | 'media' | 'recording' | 'group';
type Lookup = (kind: SequenceReferenceKind, id: string) => string | undefined;
type Reason = 'current' | 'baseline' | `before:${number}` | `after:${number}`;
type Reasons = Map<string, Set<Reason>>;

/** Source IDs, occurrence IDs and layer IDs are local, even when they match an external key. */
function mapper(lookup: Lookup) {
  function resolve(kind: SequenceReferenceKind, id: string): string {
    const mapped = lookup(kind, id);
    if (!mapped?.trim()) throw new RangeError(`missing-${kind}-mapping`);
    return mapped;
  }

  function source(item: SequenceSource): SequenceSource {
    const assetId = resolve('asset', item.assetId);
    const mediaId = item.mediaId === undefined ? undefined : resolve('media', item.mediaId);
    let recording = item.recording;
    if (recording) {
      // sharedAudioId identifies a stream within this group. It has no separate asset.
      const id = resolve('recording', recording.id);
      const groupId = resolve('group', recording.groupId);
      if (id !== recording.id || groupId !== recording.groupId)
        recording = { ...recording, id, groupId };
    }
    if (assetId === item.assetId && mediaId === item.mediaId && recording === item.recording)
      return item;
    return {
      ...item,
      assetId,
      ...(mediaId !== undefined ? { mediaId } : {}),
      ...(recording ? { recording } : {}),
    };
  }

  function appearance<T extends { background?: QuickEditBackgroundSettings }>(item: T): T {
    const background = item.background;
    if (!background) return item;
    let next = background;
    if (background.enabled && background.type === 'image') {
      const assetId = resolve('projectAsset', background.assetId);
      if (assetId !== background.assetId) next = { ...background, assetId };
    }
    if (background.rememberedImage) {
      const image = background.rememberedImage;
      const assetId = resolve('projectAsset', image.assetId);
      if (assetId !== image.assetId) next = { ...next, rememberedImage: { ...image, assetId } };
    }
    return next === background ? item : { ...item, background: next };
  }

  function style(item: SequenceStyle): SequenceStyle {
    const value = appearance(item.appearance);
    return value === item.appearance ? item : { ...item, appearance: value };
  }

  function clip(item: SequenceClip): SequenceClip {
    let next = item;
    if (item.appearance) {
      const value = appearance(item.appearance);
      if (value !== item.appearance) next = { ...next, appearance: value };
    }
    const cut = item.cut;
    if (cut?.saved) {
      const styles = mapped(cut.saved.styles, style);
      if (styles !== cut.saved.styles)
        next = { ...next, cut: { ...cut, saved: { ...cut.saved, styles } } };
    }
    return next;
  }

  function properties<T extends Pick<SequenceTrack, 'appearance'>>(item: T): T {
    const value = appearance(item.appearance);
    return value === item.appearance ? item : { ...item, appearance: value };
  }

  function track(item: SequenceTrack): SequenceTrack {
    const next = properties(item);
    const clips = mapped(item.clips, clip);
    const styles = mapped(item.styles, style);
    return clips === item.clips && styles === item.styles ? next : { ...next, clips, styles };
  }
  function composition(value: SequenceComposition): SequenceComposition {
    const initial = appearance(value.initial);
    const points = mapped(value.points, (point) => appearance(point));
    return initial === value.initial && points === value.points
      ? value
      : { ...value, initial, points };
  }
  return { source, track, properties, clip, style, composition };
}

/** A read-only inventory reuses the admitted runs without copying every historical clip. */
function mapped<T>(items: readonly T[], transform: (item: T) => T): readonly T[] {
  let next: T[] | undefined;
  for (const [index, item] of items.entries()) {
    const value = transform(item);
    if (value !== item) {
      next ??= [...items];
      next[index] = value;
    }
  }
  return next ?? items;
}

type Mapper = ReturnType<typeof mapper>;

function mapSequence(sequence: ReviewSequence, map: Mapper): ReviewSequence {
  const sources = mapped(sequence.sources, map.source);
  const tracks = mapped(sequence.tracks, map.track);
  // Detached sounds address sources through their local sourceId like video clips.
  const composition = sequence.composition && map.composition(sequence.composition);
  return sources === sequence.sources &&
    tracks === sequence.tracks &&
    composition === sequence.composition
    ? sequence
    : { ...sequence, sources, tracks, ...(composition ? { composition } : {}) };
}

function mapChange(change: SequenceChange, before: Mapper, after: Mapper): SequenceChange {
  function run<T>(
    value: { index: number; before: readonly T[]; after: readonly T[] } | null,
    left: (item: T) => T,
    right: (item: T) => T
  ) {
    if (!value) return null;
    const previous = mapped(value.before, left);
    const next = mapped(value.after, right);
    return previous === value.before && next === value.after
      ? value
      : { ...value, before: previous, after: next };
  }
  return {
    ...change,
    ...(change.composition
      ? { composition: run(change.composition, before.composition, after.composition) }
      : {}),
    sources: run(change.sources, before.source, after.source),
    removed: change.removed.map(before.track),
    added: change.added.map(after.track),
    updates: change.updates.map((update) => ({
      ...update,
      properties: run(update.properties, before.properties, after.properties),
      clips: run(update.clips, before.clip, after.clip),
      styles: run(update.styles, before.style, after.style),
    })),
  };
}

/** A transfer supplies the complete external ID table for the document and every retained change. */
export function remapSequenceReferences(value: ReviewSequence, lookup: Lookup): ReviewSequence;
export function remapSequenceReferences(value: SequenceChange, lookup: Lookup): SequenceChange;
export function remapSequenceReferences(value: ReviewSequence | SequenceChange, lookup: Lookup) {
  const map = mapper(lookup);
  return 'tracks' in value ? mapSequence(value, map) : mapChange(value, map, map);
}

/** Count placements only on the current document. Retain all references on both sides of the cursor. */
export function collectSequenceReferences(
  current: ReviewSequence,
  baseline?: ReviewSequence,
  history: Iterable<SequenceChange> = []
) {
  const retained: Record<SequenceReferenceKind, Reasons> = {
    asset: new Map(),
    projectAsset: new Map(),
    media: new Map(),
    recording: new Map(),
    group: new Map(),
  };
  function retain(reason: Reason) {
    return mapper((kind, id) => {
      const table = retained[kind];
      const reasons = table.get(id) ?? new Set<Reason>();
      reasons.add(reason);
      table.set(id, reasons);
      return id;
    });
  }
  mapSequence(current, retain('current'));
  if (baseline) mapSequence(baseline, retain('baseline'));
  let index = 0;
  for (const change of history) {
    mapChange(change, retain(`before:${index}`), retain(`after:${index}`));
    index++;
  }

  const active = new Map<string, { clips: number; sounds: number }>();
  const sources = new Map(current.sources.map((item) => [item.id, item]));
  function count(sourceId: string, placement: 'clips' | 'sounds') {
    const source = sources.get(sourceId);
    if (!source) throw new RangeError('missing-source');
    if (!source.mediaId) return;
    const totals = active.get(source.mediaId) ?? { clips: 0, sounds: 0 };
    totals[placement]++;
    active.set(source.mediaId, totals);
  }
  for (const track of current.tracks) {
    for (const clip of track.clips) if (!clip.cut) count(clip.sourceId, 'clips');
  }
  for (const sound of current.sounds) count(sound.sourceId, 'sounds');
  return { active, retained };
}
