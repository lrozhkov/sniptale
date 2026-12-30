import { sameReviewValue } from '../history-equality';
import type {
  CompositionItem,
  CompositionPoint,
  CompositionScene,
  ReviewSequence,
  SequenceComposition,
  SequencePosition,
  SequencePositionKey,
  SequenceTrack,
} from './model';
import {
  arrangementMembers,
  arrangementOrder,
  validateSequencePositions,
  withoutPartner,
} from './placement';

export const defaultCompositionDuration = { layout: 0.6, carousel: 1.5 } as const;

export const defaultBackgroundTransition = { type: 'ease-in-out', duration: 0.3 } as const;

function visualValues<T extends { id: string }>(values: readonly T[] | undefined) {
  return values?.map(({ id: _id, ...value }) => value);
}

function visiblePaint(background: CompositionScene['background']) {
  if (!background?.enabled) return null;
  const { motion, type } = background;
  const keys = motion?.keys;
  if (type === 'solid')
    return { type, color: background.color, solidColor: visualValues(keys?.solidColor) };
  const surface = {
    blur: background.layout.blur ?? 0,
    motion:
      motion && motion.mode !== 'none' && motion.speed > 0 && motion.intensity > 0
        ? [motion.mode, motion.speed, motion.intensity]
        : null,
  };
  return type === 'image'
    ? { ...surface, type, assetId: background.assetId, imageFit: background.imageFit }
    : {
        ...surface,
        type,
        gradient: { ...background.gradient, stops: visualValues(background.gradient.stops) },
        first: visualValues(keys?.firstColor),
        last: visualValues(keys?.lastColor),
        angle: background.gradient.type === 'radial' ? undefined : visualValues(keys?.angle),
      };
}

export function changesBackground(
  composition: SequenceComposition,
  index: number,
  base: CompositionScene['background']
) {
  const previous = composition.points[index - 1] ?? composition.initial;
  const from = previous.background ?? base;
  const to = composition.points[index]?.background ?? base;
  return from !== to && !sameReviewValue(visiblePaint(from), visiblePaint(to));
}

const legacyScenes = new WeakMap<ReviewSequence, SequenceComposition>();

// Each scene can allocate one position per participant, even when its items are sparse.
function checkSceneSize(participants: number, keys: number) {
  if (participants * (keys + 1) > 100_000) throw new RangeError('composition-size');
}

function legacyKeys(sequence: ReviewSequence) {
  const times = new Map<number, SequencePositionKey>();
  for (const track of sequence.tracks)
    for (const point of track.positions) times.set(point.time, point);
  checkSceneSize(sequence.tracks.length, times.size);
  return times;
}

/** Read old private keys without writing on open. Coincident changes share one marker. */
export function compositionOf(sequence: ReviewSequence): SequenceComposition {
  if (sequence.composition) return sequence.composition;
  const cached = legacyScenes.get(sequence);
  if (cached) return cached;
  const times = legacyKeys(sequence);
  const used = new Set(
    sequence.tracks.flatMap((track) =>
      track.clips.flatMap((clip) => clip.cut?.saved?.positions.map((point) => point.id) ?? [])
    )
  );
  const points = [...times.values()]
    .sort((a, b) => a.time - b.time)
    .map((key) => {
      let id = key.id;
      for (let i = 1; used.has(id); i++) id = 'composition-' + i;
      used.add(id);
      const items = sequence.tracks.flatMap((track) => {
        const current = track.positions.findLast((item) => item.time <= key.time);
        if (!current) return [];
        const { id: _id, time: _time, transition: _transition, ...position } = current;
        return [{ id: track.id, position }];
      });
      return { id, time: key.time, transition: key.transition, items };
    });
  const value = { initial: { items: [] }, points };
  legacyScenes.set(sequence, value);
  return value;
}

function compositionScene(value: SequenceComposition, id: string | null | undefined) {
  const scene = id == null ? value.initial : value.points.find((point) => point.id === id);
  if (!scene) throw new RangeError('placement-key');
  return scene;
}

export function compositionPadding(
  value: SequenceComposition | undefined,
  scene: CompositionScene | undefined
) {
  return scene?.edges ?? scene?.padding ?? value?.initial.edges ?? value?.initial.padding ?? 0;
}

export function compositionSolo(value: SequenceComposition, scene: CompositionScene) {
  if (scene.carousel) return null;
  return scene.soloId === undefined ? value.initial.soloId : scene.soloId;
}

export function compositionAutomatic(value: SequenceComposition, scene: CompositionScene) {
  return !!(
    !scene.carousel &&
    !compositionSolo(value, scene) &&
    (scene.automatic ?? value.initial.automatic)
  );
}

export function compositionItem(value: SequenceComposition, scene: CompositionScene, id: string) {
  return {
    id,
    ...value.initial.items.find((item) => item.id === id),
    ...scene.items.find((item) => item.id === id),
  };
}

/** The marker controls reuse the same result clock for every selected participant. */
export function compositionTrack(value: SequenceComposition, track: SequenceTrack): SequenceTrack {
  const position = compositionItem(value, value.initial, track.id).position ?? track.position;
  return {
    ...track,
    position,
    positions: value.points.map(({ id, time, transition, items }) => ({
      ...(items.find((item) => item.id === track.id)?.position ?? position),
      id,
      time,
      transition,
    })),
  };
}

export function withScene(
  value: SequenceComposition,
  id: string | null | undefined,
  patch: Partial<CompositionScene>
) {
  if (id == null) return { ...value, initial: { ...value.initial, ...patch } };
  compositionScene(value, id);
  return {
    ...value,
    points: value.points.map((point) => (point.id === id ? { ...point, ...patch } : point)),
  };
}

export function withItem(
  value: SequenceComposition,
  key: string | null | undefined,
  ids: readonly string[],
  patch: Partial<Omit<CompositionItem, 'id'>>
) {
  const scene = compositionScene(value, key);
  const items = new Map(scene.items.map((item) => [item.id, item]));
  for (const id of ids) items.set(id, { id, ...items.get(id), ...patch });
  return withScene(value, key, { items: [...items.values()] });
}

export function updateCompositionPosition(
  sequence: ReviewSequence,
  trackId: string,
  input: SequencePosition | SequencePositionKey,
  chooseLayout = false
) {
  const value = compositionOf(sequence);
  let next = value;
  let key: string | null = null;
  let position: SequencePosition;
  if ('id' in input) {
    const { id, time, transition, ...rest } = input;
    const existing = value.points.find((point) => point.id === id);
    if (!existing && value.points.some((point) => point.time === time))
      throw new RangeError('placement-time');
    const prior = value.points.findLast((point) => point.time <= time);
    const point: CompositionPoint = { items: [], ...(existing ?? prior), id, time, transition };
    if (!existing) {
      delete point.backgroundTransition;
      if (!prior && value.initial.carousel) point.carousel = value.initial.carousel;
    }
    next = {
      ...value,
      points: [...value.points.filter((item) => item !== existing), point].sort(
        (a, b) => a.time - b.time
      ),
    };
    key = id;
    position = rest;
  } else position = input;
  const scene = compositionScene(next, key);
  const participants = compositionTracks({ ...sequence, composition: next });
  const selected = participants.find((track) => track.id === trackId);
  if (!selected) throw new RangeError('placement-track');
  const current = compositionItem(next, scene, trackId).position ?? selected.position;
  if (!chooseLayout && sameReviewValue(position, current)) return next;
  if (chooseLayout || !sameReviewValue(position.layout, current.layout)) {
    if (scene.carousel) {
      const { carousel: _carousel, ...rest } = scene;
      next =
        key === null
          ? { ...next, initial: rest }
          : {
              ...next,
              points: next.points.map((point) => {
                if (point.id !== key) return point;
                const { carousel: _removed, ...kept } = point;
                return kept;
              }),
            };
    }
    next = withScene(next, key, {
      automatic: false,
      soloId: position.layout.kind === 'full' ? trackId : null,
    });
    const members = arrangementMembers(trackId, position.layout);
    const manual = position.layout.kind === 'window';
    const base =
      manual &&
      participants.find((track) => {
        const item = compositionItem(next, scene, track.id);
        return (
          track.id !== trackId &&
          (!item.hidden || !!compositionSolo(value, scene)) &&
          (item.position ?? track.position).layout.kind !== 'window'
        );
      });
    for (const track of participants) {
      const item = compositionItem(next, scene, track.id);
      const old = item.position ?? track.position;
      const hidden = manual
        ? track.id !== trackId && track !== base && (old.layout.kind !== 'window' || !!item.hidden)
        : !members.includes(track.id);
      const independent = old.layout.kind === 'full' || old.layout.kind === 'window';
      const released: SequencePosition = independent ? old : { ...old, layout: { kind: 'full' } };
      next = withItem(next, key, [track.id], {
        hidden,
        ...(track.id !== trackId ? { position: released } : {}),
      });
    }
  }
  if (chooseLayout && position.layout.kind === 'window') {
    const ids = scene.order ?? next.initial.order ?? participants.map((entry) => entry.id);
    next = withScene(next, key, { order: [...ids.filter((id) => id !== trackId), trackId] });
  }
  return withItem(next, key, [trackId], { position });
}

export function removeCompositionTrack(
  value: SequenceComposition,
  id: string,
  tracks: readonly SequenceTrack[]
): SequenceComposition {
  const remaining = tracks.filter((track) => track.id !== id);
  const removed = tracks.find((track) => track.id === id);
  function clean<T extends CompositionScene>(scene: T): T {
    const items = new Map<string, CompositionItem>();
    for (const item of scene.items) {
      if (item.id === id) continue;
      items.set(
        item.id,
        item.position ? { ...item, position: withoutPartner(item.position, id) } : item
      );
    }
    const layout = (compositionItem(value, scene, id).position ?? removed?.position)?.layout;
    if (
      layout &&
      (layout.kind === 'grid' || layout.kind === 'column') &&
      layout.partnerIds.length > 1
    ) {
      const owner = remaining.find((track) => track.id === layout.partnerIds[0]);
      if (owner) {
        const position = compositionItem(value, scene, owner.id).position ?? owner.position;
        items.set(owner.id, {
          id: owner.id,
          ...items.get(owner.id),
          position: {
            ...position,
            layout: arrangementOrder(layout.kind, owner.id, layout.partnerIds),
          },
        });
      }
    }
    const first = remaining[0];
    if (
      first &&
      remaining.every((track) => compositionItem(value, scene, track.id).hidden) &&
      !compositionItem(value, scene, id).hidden
    ) {
      items.set(first.id, { id: first.id, ...items.get(first.id), hidden: false });
    }
    const retained = { ...scene };
    if (scene.carousel?.ids.includes(id)) {
      const ids = scene.carousel.ids.filter((item) => item !== id);
      if (ids.length)
        retained.carousel = {
          ...scene.carousel,
          ids,
          centerId: scene.carousel.centerId === id ? ids[0]! : scene.carousel.centerId,
        };
      else delete retained.carousel;
    }
    return {
      ...retained,
      ...(scene.soloId === id ? { soloId: first?.id ?? null } : {}),
      ...(scene.order ? { order: scene.order.filter((item) => item !== id) } : {}),
      items: [...items.values()],
    };
  }
  return {
    ...value,
    ...(value.slots ? { slots: value.slots.filter((slot) => slot !== id) } : {}),
    initial: clean(value.initial),
    points: value.points.map(clean),
  };
}

export function compositionTracks(sequence: ReviewSequence): readonly SequenceTrack[] {
  const slots = sequence.composition?.slots;
  if (!slots?.length) return sequence.tracks;
  const existing = new Set(sequence.tracks.map((track) => track.id));
  return [
    ...sequence.tracks,
    ...slots
      .filter((id) => !existing.has(id))
      .map((id): SequenceTrack => ({
        id,
        visible: true,
        locked: false,
        clips: [],
        joins: [],
        styles: [],
        hidden: [],
        positions: [],
        gains: [],
        audio: { muted: true, volume: 1 },
        appearance: { background: { enabled: false } },
        position: { layout: { kind: 'full' }, placement: { x: 0, y: 0, width: 1, height: 1 } },
      })),
  ];
}

export function validateComposition(sequence: ReviewSequence, before?: ReviewSequence) {
  const value = sequence.composition;
  if (!value) {
    legacyKeys(sequence);
    return;
  }
  checkSceneSize(sequence.tracks.length + (value.slots?.length ?? 0), value.points.length);
  const participants = compositionTracks(sequence);
  const ids = new Set(participants.map((track) => track.id));
  const sources = new Map(sequence.sources.map((source) => [source.id, source]));
  if (new Set(value.slots).size !== (value.slots?.length ?? 0))
    throw new RangeError('composition-slot');
  for (const scene of [value.initial, ...value.points]) {
    if (
      scene.items.some(({ fragment }) => {
        if (!fragment) return false;
        if (fragment.montage) return fragment.sourceId !== fragment.montage.clips[0]?.sourceId;
        const source = sources.get(fragment.sourceId);
        return (
          !source ||
          !source.width ||
          !source.height ||
          !(fragment.start >= 0 && fragment.end > fragment.start && fragment.end <= source.duration)
        );
      }) ||
      scene.carousel?.ids.some((id) => !ids.has(id)) ||
      (scene.soloId != null && !ids.has(scene.soloId)) ||
      scene.order?.some((id) => !ids.has(id)) ||
      scene.items.some((item) => !ids.has(item.id)) ||
      new Set(scene.items.map((item) => item.id)).size !== scene.items.length ||
      !Number.isFinite(scene.padding ?? 0) ||
      (scene.padding ?? 0) < 0 ||
      (scene.padding ?? 0) > 0.45 ||
      !Number.isFinite(scene.gap ?? 0) ||
      (scene.gap ?? 0) < 0 ||
      (scene.gap ?? 0) > 0.25
    )
      throw new RangeError('composition-scene');
  }
  const tracks = participants.map((track) => compositionTrack(value, track));
  validateSequencePositions({ ...sequence, tracks });
  if (!before || before.composition === value) return;
  const previous = compositionOf(before);
  for (const track of before.tracks) {
    if (!track.locked || track.webcam?.enabled) continue;
    const footprint = (input: SequenceComposition) =>
      [input.initial, ...input.points].map((scene, index) => ({
        time: input.points[index - 1]?.time,
        transition: input.points[index - 1]?.transition,
        carousel: scene.carousel,
        automatic: compositionAutomatic(input, scene),
        excluded: !!compositionSolo(input, scene) && compositionSolo(input, scene) !== track.id,
        padding: scene.padding,
        edges: scene.edges,
        gap: scene.gap,
        rowGap: scene.rowGap,
        order: scene.order?.indexOf(track.id),
        self: compositionItem(input, scene, track.id),
        owners: before.tracks.flatMap((other) => {
          const pose = compositionItem(input, scene, other.id).position ?? other.position;
          return arrangementMembers(other.id, pose.layout).includes(track.id)
            ? [other.id, pose]
            : [];
        }),
      }));
    if (!sameReviewValue(footprint(previous), footprint(value)))
      throw new RangeError('track-locked');
  }
}

/** Margins are fractions of the short edge. Each interior boundary contributes half a gutter. */
export function compositionBounds(
  box: SequencePosition['placement'],
  size: { width: number; height: number },
  padding: number | NonNullable<CompositionScene['edges']>,
  spacing: number,
  rowGap = spacing
) {
  const scale = Math.min(size.width, size.height);
  const edges =
    typeof padding === 'number'
      ? { left: padding, right: padding, top: padding, bottom: padding }
      : padding;
  function axis(
    origin: number,
    extent: number,
    length: number,
    before: number,
    after: number,
    between: number
  ) {
    const inset = (before * scale) / length;
    const available = 1 - ((before + after) * scale) / length;
    const gap = Math.min((between * scale) / length, available * extent * 0.9);
    const start = origin > 1e-9 ? gap / 2 : 0;
    const end = origin + extent < 1 - 1e-9 ? gap / 2 : 0;
    return { start: inset + origin * available + start, extent: extent * available - start - end };
  }
  const x = axis(box.x, box.width, size.width, edges.left, edges.right, spacing);
  const y = axis(box.y, box.height, size.height, edges.top, edges.bottom, rowGap);
  return { x: x.start, y: y.start, width: x.extent, height: y.extent };
}

export function compositionCrops(sequence: ReviewSequence, id: string) {
  const value = sequence.composition;
  if (!value) return [];
  return [value.initial, ...value.points].flatMap((scene) => {
    const item = scene.items.find((candidate) => candidate.id === id);
    return [item?.position?.crop, item?.decoration?.appearance].filter(
      (crop) => crop && crop.zoom > 1
    );
  });
}
