import { fragmentClock, type FragmentSample } from './composition-media';
import { carouselCard, carouselMotion, mixCard } from './carousel';
import {
  changesBackground,
  defaultBackgroundTransition,
  compositionBounds,
  compositionItem,
  compositionSolo,
  compositionTrack,
  compositionTracks,
} from './composition';
import type { QuickEditAdvancedContent } from '../advanced/types';
import { sameReviewValue } from '../history-equality';
import { indexSequenceOwners, prepareTrackBindings } from './anchors';
import { createTrackJoinSampler, resolveAppearance } from './appearance';
import { createSequenceAudioPlan } from './audio';
import {
  previousInstant,
  resultAtAddress,
  sequenceDuration,
  prepareTrackClock,
  type ClipAddress,
} from './clock';
import { resolveDecoratedMediaFrame } from '../../project/window-geometry';
import { interpolateCameraCrop } from '../../project/camera/appearance';
import { interpolateCameraScreen } from '../../project/camera/split';
import type { CompositionScene, CompositionItem, ReviewSequence, SequenceClip } from './model';
import { arrangementMembers, sequencePlacementsAt, shrinkPanel } from './placement';

type TrackSample = FragmentSample;

/** Prepare once per admitted snapshot. Reading a time never advances a shared cursor. */
export function createSequenceProjection(
  sequence: ReviewSequence,
  content?: QuickEditAdvancedContent,
  canvas = { width: sequence.sources[0]?.width ?? 1, height: sequence.sources[0]?.height ?? 1 }
) {
  const composition = sequence.composition;
  const starts = composition?.points.map((point, index) => {
    const previous = composition.points[index - 1];
    const scene = previous ?? composition.initial;
    const start = (duration: number) => Math.max(previous?.time ?? 0, point.time - duration);
    const background = point.backgroundTransition ?? defaultBackgroundTransition;
    const sameLayout =
      sameReviewValue(scene.carousel, point.carousel) &&
      scene.soloId === point.soloId &&
      scene.padding === point.padding &&
      scene.gap === point.gap &&
      scene.rowGap === point.rowGap &&
      sameReviewValue(scene.edges, point.edges) &&
      sameReviewValue(scene.order, point.order) &&
      sameReviewValue(scene.items, point.items);
    return {
      video:
        point.transition.type === 'none' || sameLayout
          ? Infinity
          : start(point.transition.duration),
      background:
        background.type === 'none' || !changesBackground(composition, index, content?.background)
          ? Infinity
          : start(background.duration),
    };
  });
  const participants = compositionTracks(sequence);
  const arranged = composition
    ? { ...sequence, tracks: participants.map((track) => compositionTrack(composition, track)) }
    : sequence;
  const duration = sequenceDuration(sequence, content?.audio);
  const owners = indexSequenceOwners(content);
  const sources = new Map(sequence.sources.map((source) => [source.id, source]));
  const clips = new Map<string, SequenceClip>();
  const used = new Set(sequence.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
  const tracks = participants.map((track) => {
    for (const clip of track.clips) {
      if (!sources.has(clip.sourceId)) throw new RangeError('missing-source');
      clips.set(clip.id, clip);
    }
    const clock = prepareTrackClock(track.clips);
    const bindings = prepareTrackBindings(track, clock, owners);
    const sampleJoin = createTrackJoinSampler(track, clock.sample);
    return {
      track,
      sample: clock.sample,
      sampleJoin,
      bindings,
      fragment: fragmentClock(composition, track.id, duration, used),
    };
  });
  const incomingBindings = new Map<string, typeof tracks>();
  for (const entry of tracks) {
    const targets = new Set(
      entry.track.clips.flatMap((clip) => clip.bindings?.map((item) => item.positionTrackId) ?? [])
    );
    for (const id of targets) {
      if (!id || entry.track.id === id) continue;
      const list = incomingBindings.get(id) ?? [];
      list.push(entry);
      incomingBindings.set(id, list);
    }
  }
  const audioAt = createSequenceAudioPlan(sequence);

  // The track clock stays editable even if the corrected picture has no frame at this instant.
  function physical(sample: TrackSample | undefined) {
    const offset = sample?.clip.syncOffset;
    if (!sample || !offset) return sample;
    const duration = sources.get(sample.clip.sourceId)!.duration;
    let sourceTime = sample.address.sourceTime - offset;
    const end = sample.segment.sourceEnd - offset;
    if (sample.segment.kind !== 'freeze' && end > 0 && sourceTime >= end)
      sourceTime = previousInstant(end);
    if (sourceTime < 0 || sourceTime >= duration) return;
    return { ...sample, address: { ...sample.address, sourceTime } };
  }

  function describe(input: (typeof tracks)[number], sample: TrackSample, time: number) {
    // A composition fragment supplies pixels, never the identity or clock of the
    // receiving track's edits. Ordinary join partners retain their own endpoints.
    const fragment = !clips.has(sample.clip.id);
    const lane = fragment ? physical(input.sample(time)) : sample;
    const style = resolveAppearance(input.track, lane?.clip ?? sample.clip, time);
    return {
      ...sample,
      eventTrackId: input.track.id,
      ...(fragment
        ? { laneSample: lane ? { ...lane, source: sources.get(lane.clip.sourceId)! } : null }
        : {}),
      source: sources.get(sample.clip.sourceId)!,
      ...(input.track.hiddenLanes ? { hiddenLanes: input.track.hiddenLanes } : {}),
      bindings: [
        ...input.bindings.layer(lane?.clip ?? sample.clip, lane?.time ?? time, time),
        ...(incomingBindings
          .get(input.track.id)
          ?.flatMap((entry) => entry.bindings.attachedTo(input.track.id, time)) ?? []),
      ],
      ...style,
    };
  }

  function cellsAt(
    time: number,
    scene: CompositionScene | undefined,
    available: ReadonlySet<string>,
    travel = 0
  ) {
    const placements = sequencePlacementsAt(arranged, time, available);
    const hidden = new Set<string>();
    if (composition && scene && !scene.carousel)
      for (const track of participants) {
        const position = compositionItem(composition, scene, track.id).position ?? track.position;
        if (position.layout.kind === 'column' && position.columnLimit) {
          for (const id of arrangementMembers(track.id, position.layout).slice(
            position.columnLimit + 1
          ))
            hidden.add(id);
        }
      }
    const solo = composition && scene && compositionSolo(composition, scene);
    const grouped = !!composition && placements.some((cell) => cell.ownerId !== cell.trackId);
    const padding =
      scene?.edges ??
      scene?.padding ??
      composition?.initial.edges ??
      composition?.initial.padding ??
      0;
    const gap = scene?.gap ?? composition?.initial.gap ?? 0;
    return placements.map((placement) => {
      const { trackId } = placement;
      const card = scene?.carousel && carouselCard(scene.carousel, trackId, canvas, travel);
      const box: typeof placement.placement = card?.box ?? placement.placement;
      const shared =
        !scene?.carousel &&
        (placement.ownerId !== trackId ||
          placements.some((other) => other.ownerId === trackId && other.trackId !== trackId));
      const spacing = shared ? gap : 0;
      const rowGap = shared
        ? (scene?.rowGap ?? scene?.gap ?? composition?.initial.rowGap ?? gap)
        : 0;
      const mapped = composition
        ? {
            ...box,
            ...compositionBounds(
              box,
              canvas,
              padding,
              box.clip ? 0 : spacing,
              box.clip ? 0 : rowGap
            ),
            ...(box.clip
              ? { clip: compositionBounds(box.clip, canvas, padding, spacing, rowGap) }
              : {}),
          }
        : box;
      const item = composition && scene ? compositionItem(composition, scene, trackId) : undefined;
      const included = scene?.carousel
        ? !!card
        : solo
          ? solo === trackId
          : hidden.has(trackId)
            ? false
            : grouped
              ? shared
              : !item?.hidden;
      return {
        ...placement,
        ownerId: card ? trackId : placement.ownerId,
        card: card?.effect,
        shared,
        placement: mapped,
        item,
        included,
      };
    });
  }

  function frameAt(time: number) {
    if (!Number.isFinite(time) || time < 0) throw new RangeError('invalid-frame-time');
    const index = composition?.points.findLastIndex((point) => point.time <= time) ?? -1;
    const previous = composition?.points[index];
    const scene = previous ?? composition?.initial;
    const next = composition?.points[index + 1];
    const timing = starts?.[index + 1];
    const backgroundStart = timing?.background ?? Infinity;
    const fade =
      next && time > backgroundStart ? (time - backgroundStart) / (next.time - backgroundStart) : 0;
    const start = timing?.video ?? Infinity;
    const incoming = next && time > start ? next : undefined;
    const progress = incoming ? (time - start) / (incoming.time - start) : 0;

    const solo = composition && scene && compositionSolo(composition, scene);
    const available = new Set<string>();
    const arriving = new Set<string>();
    const samples = tracks.map(({ track, sample, fragment }) => {
      if (!incoming && solo && track.id !== solo) return undefined;
      const override = fragment(index, time);
      const current = physical(override === undefined ? sample(time) : (override ?? undefined));
      if (!current && incoming) {
        const entering = physical(fragment(index + 1, time) ?? undefined);
        if (entering) {
          available.add(track.id);
          arriving.add(track.id);
          return entering;
        }
      }
      if (current) available.add(track.id);
      return current ?? undefined;
    });
    const motion = carouselMotion(
      scene?.carousel,
      incoming?.carousel,
      solo,
      composition && incoming && compositionSolo(composition, incoming),
      progress
    );
    const eased = motion.blend;
    const placements = cellsAt(time, scene, available, motion.start);
    const targets = incoming && cellsAt(incoming.time, incoming, available, motion.end);
    const layers = placements.flatMap((cell, index) => {
      const current = samples[index];
      const target = targets?.[index];
      if (arriving.has(cell.trackId)) cell.included = false;
      if (!cell.visible || !current || (!cell.included && !target?.included)) return [];
      const input = tracks[index]!;
      const { track, sampleJoin } = input;
      const entering = !cell.included;
      const leaving = target && !target.included;
      const card =
        !entering && target?.included && (cell.card || target.card)
          ? mixCard(cell.card, target.card, eased)
          : entering
            ? target?.card
            : cell.card;
      const slide = entering ? incoming?.carousel : leaving ? scene?.carousel : undefined;
      const presence = entering ? eased : leaving ? 1 - eased : 1;
      const opacity = (slide ? 1 : presence) * (card?.opacity ?? 1);
      if (card && opacity <= 0) return [];
      const value = describe(input, current, time);
      const active = entering ? target! : cell;
      const { card: _card, shared: _shared, included: _included, item, ...pose } = active;
      // The target contributes geometry only. Visibility and media samples use the current clock.
      pose.visible = cell.visible;
      if (slide) {
        const axis = slide.vertical ? 'y' : 'x';
        const length = slide.vertical ? pose.placement.height : pose.placement.width;
        const origin = pose.placement[axis];
        const center = origin + length / 2;
        const positive =
          Math.abs(center - 0.5) < 1e-6
            ? entering !== (slide.direction === 'backward')
            : center > 0.5;
        const outside = positive ? 1.1 : -length - 0.1;
        pose.placement = {
          ...pose.placement,
          [axis]: origin + (outside - origin) * (1 - presence),
        };
      }
      const fitOf = (entry: typeof cell) =>
        entry.item?.fit ??
        (entry.shared || (!entry.card && track.decoration)
          ? ('cover' as const)
          : ('contain' as const));
      let fit = fitOf(active);
      if (incoming && target?.included && cell.included) {
        const toFit = fitOf(target);
        // Interpolate the actual painted windows when fit changes, not their empty letterboxes.
        const window = (entry: typeof cell) => {
          const box = entry.placement;
          if (fit === toFit || fitOf(entry) === 'cover') return box;
          const source = value.source;
          const rect = resolveDecoratedMediaFrame({
            frame: {
              x: box.x * canvas.width,
              y: box.y * canvas.height,
              width: box.width * canvas.width,
              height: box.height * canvas.height,
            },
            sourceWidth: source.width,
            sourceHeight: source.height,
            contentWidth: source.width,
            contentHeight: source.height,
            ...(value.appearance.windowHeader
              ? { windowHeader: value.appearance.windowHeader }
              : {}),
            fit: 'contain',
          });
          return {
            ...box,
            x: rect.x / canvas.width,
            y: rect.y / canvas.height,
            width: rect.width / canvas.width,
            height: rect.height / canvas.height,
          };
        };
        const panel = interpolateCameraScreen(window(cell), window(target), eased);
        if (fit !== toFit) fit = 'cover';
        pose.placement =
          incoming.transition.type === 'shrink' &&
          (!sameReviewValue(cell.placement, target.placement) ||
            !sameReviewValue(cell.crop, target.crop) ||
            fitOf(cell) !== toFit)
            ? shrinkPanel(panel, motion.phase)
            : panel;
        pose.crop = interpolateCameraCrop(cell.crop, target.crop, eased);
      }
      const join =
        current.fragmentJoin ?? (clips.has(current.clip.id) ? sampleJoin(time, current) : null);
      // Only the opposite media sample is fixed. The track's style clock keeps moving.
      const side = (sample: TrackSample) => {
        if (sample.clip === current.clip) return value;
        const other = physical(sample);
        return other ? describe(input, other, time) : null;
      };
      const left = join && side(join.left);
      const right = join && side(join.right);
      const element: CompositionItem | undefined =
        item ??
        (value.appearance.windowHeader ||
        value.transition?.from.windowHeader ||
        value.transition?.to.windowHeader ||
        left?.appearance.windowHeader ||
        right?.appearance.windowHeader
          ? { id: track.id }
          : undefined);
      return [
        {
          ...pose,
          ...(card ? { card } : {}),
          opacity,
          ...(element
            ? {
                element: {
                  ...element,
                  fit,
                },
              }
            : {}),
          ...value,
          decoration:
            item?.decoration === undefined ? track.decoration : (item.decoration ?? undefined),
          join: join && left && right ? { ...join, left, right } : null,
        },
      ];
    });
    const order = (solo && incoming ? incoming.order : scene?.order) ?? composition?.initial.order;
    if (order) {
      const rank = new Map(order.map((id, index) => [id, index]));
      layers.sort(
        (a, b) => (rank.get(a.trackId) ?? order.length) - (rank.get(b.trackId) ?? order.length)
      );
    }
    // A joining or departing pane stays behind the moving video, never across its face.
    if (
      targets &&
      !layers.some((layer) => layer.placement.cameraOverlay) &&
      (placements.some((cell) => cell.shared) || targets.some((cell) => cell.shared))
    )
      layers.sort((a, b) => Number(a.opacity === 1) - Number(b.opacity === 1));
    if (scene?.carousel || incoming?.carousel)
      layers.sort((a, b) => (a.card?.rank ?? 0) - (b.card?.rank ?? 0));
    const canvasBindings = tracks.flatMap(({ track, bindings }) =>
      solo && track.id !== solo ? [] : bindings.canvas(time)
    );
    return {
      time,
      layers,
      canvasBindings,
      ...(scene?.background ? { backdrop: scene.background } : {}),
      ...(next && fade > 0
        ? { backdropTransition: { to: next.background, opacity: fade * fade * (3 - 2 * fade) } }
        : {}),
    };
  }

  return {
    duration,
    frameAt,
    audioAt,
    resultAtAddress(address: ClipAddress) {
      const clip = clips.get(address.clipId);
      if (
        !clip ||
        address.sourceTime < 0 ||
        address.sourceTime >= sources.get(clip.sourceId)!.duration
      )
        return;
      return resultAtAddress(clip, address, clip.syncOffset);
    },
  };
}
