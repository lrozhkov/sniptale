import type { QuickEditAdvancedContent } from '../advanced/types';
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
import type { ReviewSequence, SequenceClip, SequenceTrack } from './model';
import { sequencePlacementsAt } from './placement';

type TrackSample = NonNullable<ReturnType<ReturnType<typeof prepareTrackClock>['sample']>>;

/** Prepare once per admitted snapshot. Reading a time never advances a shared cursor. */
export function createSequenceProjection(
  sequence: ReviewSequence,
  content?: QuickEditAdvancedContent
) {
  const duration = sequenceDuration(sequence, content?.audio);
  const owners = indexSequenceOwners(content);
  const sources = new Map(sequence.sources.map((source) => [source.id, source]));
  const clips = new Map<string, SequenceClip>();
  const tracks = sequence.tracks.map((track) => {
    for (const clip of track.clips) {
      if (!sources.has(clip.sourceId)) throw new RangeError('missing-source');
      clips.set(clip.id, clip);
    }
    const clock = prepareTrackClock(track.clips);
    const bindings = prepareTrackBindings(track, clock, owners);
    const sampleJoin = createTrackJoinSampler(track, clock.sample);
    return { track, sample: clock.sample, sampleJoin, bindings };
  });
  const incoming = new Map<string, typeof tracks>();
  for (const entry of tracks) {
    const targets = new Set(
      entry.track.clips.flatMap((clip) => clip.bindings?.map((item) => item.positionTrackId) ?? [])
    );
    for (const id of targets) {
      if (!id || entry.track.id === id) continue;
      const list = incoming.get(id) ?? [];
      list.push(entry);
      incoming.set(id, list);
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
    return {
      ...sample,
      source: sources.get(sample.clip.sourceId)!,
      bindings: [
        ...input.bindings.layer(sample.clip, sample.time, time),
        ...(incoming
          .get(input.track.id)
          ?.flatMap((entry) => entry.bindings.attachedTo(input.track.id, time)) ?? []),
      ],
      ...resolveAppearance(input.track, sample.clip, time),
    };
  }

  function frameAt(time: number) {
    if (!Number.isFinite(time) || time < 0) throw new RangeError('invalid-frame-time');
    const available = new Set<string>();
    const backgrounds = new Map<string, SequenceTrack['appearance']['background']>();
    const samples = tracks.map(({ track, sample }) => {
      const current = physical(sample(time));
      if (current) available.add(track.id);
      else if (track.gaps?.some((gap) => gap.start <= time && time < gap.end)) {
        const { background } = resolveAppearance(track, undefined, time).appearance;
        if (background.enabled) {
          available.add(track.id);
          backgrounds.set(track.id, background);
        }
      }
      return current;
    });
    const placements = sequencePlacementsAt(sequence, time, available);
    const layers = placements.flatMap((placement, index) => {
      const current = samples[index];
      if (!placement.visible || !current) return [];
      const input = tracks[index]!;
      const { track, sampleJoin } = input;
      const value = describe(input, current, time);
      const join = sampleJoin(time, current);
      // Only the opposite media sample is fixed. The track's style clock keeps moving.
      const side = (sample: TrackSample) => {
        if (sample === current) return value;
        const other = physical(sample);
        return other ? describe(input, other, time) : null;
      };
      const left = join && side(join.left);
      const right = join && side(join.right);
      return [
        {
          ...placement,
          ...value,
          decoration: track.decoration,
          join: join && left && right ? { ...join, left, right } : null,
        },
      ];
    });
    const canvasBindings = tracks.flatMap(({ bindings }) => bindings.canvas(time));
    // A gap participates in compositing, never in media requests, filtering or audio.
    const paintOrder = backgrounds.size
      ? placements
          .filter((item) => item.visible)
          .map(({ trackId, placement }) => {
            const background = backgrounds.get(trackId);
            return background ? { placement, background } : trackId;
          })
      : undefined;
    return { time, layers, canvasBindings, ...(paintOrder && { paintOrder }) };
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
