import { changeMicrophoneSpeed, recordingSpeedTarget } from './recording-group';
import { webcamLayoutFor, preserveWebcamItems } from './webcam';
import {
  compositionTracks,
  removeCompositionTrack,
  updateCompositionPosition,
  validateComposition,
} from './composition';
import { sameReviewValue } from '../history-value';
import { MAX_QUICK_EDIT_SOURCE_STYLES } from '../advanced/source-style';
import { createQuickEditWebcam } from '../advanced/webcam';
import { isSequenceRate } from '../speed';
import type { ReviewTransitionSettings } from '../types';
import { parseSequenceSourceFacts } from '../source-identity';
import { parkRemovedTargets, retargetVisual, type TargetCommand } from './links';
import { validateBindingOwners } from './anchors';
import {
  validFragmentJoins,
  overrideAppearance,
  retainValidJoins,
  setJoin,
  setStyle,
  splitStyle,
} from './appearance';
import {
  detachSequenceSound,
  editSequenceSound,
  sequenceTrackHasAudio,
  setSequenceClipAudio,
  setSequenceGain,
  updateSequenceAudio,
  type SequenceAudioSettings,
  type SoundEdit,
} from './audio';
import {
  videoTrack,
  changeSpeed,
  cutMaterial,
  retainEmptyGaps,
  deleteClip,
  removeSelectedClips,
  divideClip,
  insertMaterial,
  placeClip,
  restoreMaterial,
  retimeTrack,
  trimClip,
  applyTrim,
  rollTrim,
} from './clips';
import { clipEnd, endsAt, spanDuration, spanSegments } from './clock';
import { editClipGroup, type RemoveClip, type MoveClip } from './clip-group';
import { editFraming, hasFramingPixels, type FramingCommand } from './framing';
import type {
  ReviewSequence,
  SequenceBinding,
  VideoOutputLane,
  SequenceClip,
  SequenceGain,
  SequenceHold,
  SequenceIds,
  SequenceMediaSpan,
  SequencePosition,
  SequencePositionKey,
  SequenceRange,
  SequenceSound,
  SequenceSource,
  SequenceStyle,
  SequenceTrack,
} from './model';
import {
  releasePlacementTarget,
  removeSequencePosition,
  setSequencePosition,
  validateSequencePositions,
} from './placement';

type BindingCommand = {
  kind: 'binding';
  clipId?: string;
  before: SequenceBinding | null;
  after: Omit<SequenceBinding, 'id'> | null;
};

type TrackCommand =
  | BindingCommand
  | { kind: 'split'; clipId: string; time: number }
  | { kind: 'trim'; partnerId?: string; clipId: string; edge: 'start' | 'end'; sourceTime: number }
  | RemoveClip
  | {
      kind: 'cut';
      sync?: readonly string[];
      range: SequenceRange;
      mode: 'ripple' | 'background';
      requested?: SequenceRange;
      discard?: boolean;
      cutId?: string;
    }
  | { kind: 'restore'; cutId: string }
  | { kind: 'hold'; clipId: string; hold: SequenceHold }
  | {
      kind: 'update-hold';
      clipId: string;
      holdId: string;
      patch: Partial<Pick<SequenceHold, 'duration' | 'shiftCamera' | 'shiftAudio' | 'at'>> | null;
    }
  | { kind: 'shift'; seconds: number }
  | { kind: 'clip-fade'; clipId: string; edge: 'start' | 'end'; seconds: number }
  | { kind: 'sync'; clipId: string; seconds: number }
  | { kind: 'hidden'; before: SequenceRange | null; after: SequenceRange | null }
  | { kind: 'layer-style'; value: NonNullable<SequenceTrack['layerStyle']> }
  | { kind: 'decoration'; value: NonNullable<SequenceTrack['decoration']> | null }
  | { kind: 'appearance'; clipId?: string; value: import('./model').AppearanceOverride }
  | { kind: 'style'; style: SequenceStyle; replace: boolean }
  | { kind: 'remove-style'; styleId: string }
  | { kind: 'split-style'; styleId: string; time: number }
  | { kind: 'join'; leftId: string; rightId: string; settings: ReviewTransitionSettings | null }
  | { kind: 'gain'; gain: SequenceGain }
  | { kind: 'remove-gain'; gainId: string }
  | { kind: 'track-audio'; audio: SequenceAudioSettings }
  | { kind: 'visibility'; visible: boolean; lane?: VideoOutputLane }
  | { kind: 'style-visibility'; visible: boolean }
  | { kind: 'lock'; locked: boolean };

export type SequenceCommand =
  | FramingCommand
  | import('./structure').StructureCommand
  | { kind: 'composition'; value: NonNullable<ReviewSequence['composition']> }
  | TargetCommand
  | { kind: 'replace-source'; sourceId: string; source: SequenceSource }
  | { kind: 'sound'; soundId: string; edit: SoundEdit }
  | (import('./speed-layout').SpeedChange & {
      kind: 'speed';
      microphoneSourceIds?: readonly string[];
      trackIds: readonly string[];
    })
  | { kind: 'background'; range: SequenceRange }
  | ({ trackId: string } & (
      | TrackCommand
      | {
          kind: 'insert';
          sync?: readonly string[];
          overwrite?: true;
          still?: true;
          insertRange?: SequenceRange;
          source: SequenceSource;
          time: number;
          ripple: boolean;
          newTrack: boolean;
          mute?: boolean;
          camera?: boolean;
        }
      | MoveClip
      | { kind: 'order'; index: number }
      | { kind: 'add-track' }
      | { kind: 'rename-track'; name: string }
      | { kind: 'webcam-layout'; value: NonNullable<SequenceTrack['webcam']> }
      | { kind: 'delete-track' }
      | { kind: 'clip-audio'; clipId: string; patch: Parameters<typeof setSequenceClipAudio>[2] }
      | { kind: 'detach'; clipId: string; lane: SequenceSound['lane'] }
      | { kind: 'position'; value: SequencePosition | SequencePositionKey }
      | { kind: 'remove-position'; keyId: string }
    ));

export function isFramingCommand(command: SequenceCommand): command is FramingCommand {
  return (
    command.kind === 'clip-framing' ||
    command.kind === 'framing-default' ||
    command.kind === 'canvas-layout'
  );
}

function requireTrack(sequence: ReviewSequence, id: string) {
  const track = sequence.tracks.find((item) => item.id === id);
  if (!track) throw new RangeError('missing-track');
  return track;
}

function editable(track: SequenceTrack) {
  if (track.locked) throw new RangeError('track-locked');
  return track;
}

function requireClip(track: SequenceTrack, id: string) {
  const clip = track.clips.find((item) => item.id === id);
  if (!clip || clip.cut) throw new RangeError('missing-clip');
  return clip;
}

function replaceClip(track: SequenceTrack, updated: SequenceClip) {
  return { ...track, clips: track.clips.map((item) => (item.id === updated.id ? updated : item)) };
}

function withHolds(
  clip: SequenceClip,
  holds: SequenceHold[],
  map: (time: number) => number
): SequenceClip {
  const followers = clip.followers?.map((link) => ({
    ...link,
    at: Math.max(0, map(clip.start + link.at) - clip.start),
  }));
  return { ...clip, holds, ...(followers && { followers }) };
}

function addHold(track: SequenceTrack, clip: SequenceClip, hold: SequenceHold) {
  if (hold.duration < 0.04) throw new RangeError('invalid-hold');
  const holds = [...clip.holds, hold].sort((a, b) => a.at - b.at);
  const instant = spanSegments({ ...clip, holds }).find(
    (part) => part.freezeId === hold.id
  )!.resultStart;
  const project = (time: number, edge: 'start' | 'end' = 'start') =>
    time > instant || (time === instant && edge === 'start') ? time + hold.duration : time;
  const shifted = retimeTrack(track, project);
  const index = track.clips.indexOf(clip);
  return {
    ...shifted,
    clips: [
      ...track.clips.slice(0, index),
      withHolds(clip, holds, project),
      ...shifted.clips.slice(index + 1),
    ],
  };
}

/** Match by identity even when several consecutive holds repeat the same source frame. */
function updateHold(track: SequenceTrack, command: Extract<TrackCommand, { kind: 'update-hold' }>) {
  const clip = requireClip(track, command.clipId);
  const hold = clip.holds.find((item) => item.id === command.holdId);
  const segment = spanSegments(clip).find((item) => item.freezeId === command.holdId);
  if (!hold || !segment) throw new RangeError('missing-hold');
  const { patch } = command;
  if (patch?.duration !== undefined && !(patch.duration >= 0.04 && patch.duration <= 600))
    throw new RangeError('invalid-hold');
  const next = patch && { ...hold, ...patch };
  if (next && sameReviewValue(next, hold)) return track;
  const moves = !!next && next.at !== hold.at;
  const holds = clip.holds.flatMap((item) =>
    item !== hold ? [item] : next && !moves ? [next] : []
  );
  const duration = next && !moves ? next.duration : 0;
  const end = segment.resultStart + duration;
  const delta = duration - hold.duration;
  const project = (time: number) => (time < segment.resultEnd ? Math.min(time, end) : time + delta);
  const shifted = delta === 0 ? track : retimeTrack(track, project);
  const updated = withHolds(clip, holds, project);
  if (moves && next) return addHold(replaceClip(shifted, updated), updated, next);
  if (spanDuration(updated) > 0) return replaceClip(shifted, updated);
  // A cut inside a hold can leave a clip that contains no moving material.
  return { ...shifted, clips: shifted.clips.filter((item) => item.id !== clip.id) };
}

function replaceBinding<T extends SequenceTrack | SequenceClip>(
  owner: T,
  command: BindingCommand,
  ids: SequenceIds
): T {
  const { before, after } = command;
  const bindings = [...(owner.bindings ?? [])];
  const index = before ? bindings.findIndex((value) => value.id === before.id) : bindings.length;
  if (before && !sameReviewValue(bindings[index], before)) throw new RangeError('before-mismatch');
  if (!before && !after) throw new RangeError('missing-binding');
  if (after) {
    if (before && sameReviewValue({ ...after, id: before.id }, before)) return owner;
    bindings[index] = { ...after, id: ids() };
  } else {
    bindings.splice(index, 1);
  }
  const next = { ...owner };
  if (bindings.length) next.bindings = bindings;
  else delete next.bindings;
  return next;
}

function editTrack(track: SequenceTrack, command: TrackCommand, ids: SequenceIds): SequenceTrack {
  if (command.kind === 'lock') return { ...track, locked: command.locked };
  editable(track);
  switch (command.kind) {
    case 'binding':
      return command.clipId === undefined
        ? replaceBinding(track, command, ids)
        : replaceClip(track, replaceBinding(requireClip(track, command.clipId), command, ids));
    case 'split':
      return divideClip(track, command.clipId, command.time, ids);
    case 'trim':
      if (command.partnerId !== undefined) {
        const { changed, other } = rollTrim(
          track,
          requireClip(track, command.clipId),
          command.edge,
          command.sourceTime,
          command.partnerId,
          ids
        );
        const trimmed = applyTrim(track, changed, command.edge, ids);
        return applyTrim(trimmed, other, command.edge === 'start' ? 'end' : 'start', ids);
      }
      return applyTrim(
        track,
        trimClip(requireClip(track, command.clipId), command.edge, command.sourceTime, ids),
        command.edge,
        ids
      );
    case 'remove':
      return removeSelectedClips(track, [requireClip(track, command.clipId)], command.ripple, ids);
    case 'cut':
      return cutMaterial(
        command.cutId === undefined ? track : restoreMaterial(track, command.cutId),
        command.range,
        command.mode,
        ids,
        command
      );
    case 'restore':
      return restoreMaterial(track, command.cutId);
    case 'hold':
      if (requireClip(track, command.clipId).still) throw new RangeError('still-frame');
      if (command.hold.origin) throw new RangeError('invalid-hold-origin');
      return addHold(track, requireClip(track, command.clipId), command.hold);
    case 'update-hold':
      if (requireClip(track, command.clipId).still) throw new RangeError('still-frame');
      return updateHold(track, command);
    case 'shift':
      return retimeTrack(track, (time) => time + command.seconds);
    case 'clip-fade': {
      const current = requireClip(track, command.clipId);
      const field = command.edge === 'start' ? 'fadeIn' : 'fadeOut';
      const seconds = command.seconds;
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 172800)
        throw new RangeError('invalid-clip-fade');
      if ((current[field] ?? 0) === seconds) return track;
      const clip = { ...current };
      if (seconds === 0) delete clip[field];
      else clip[field] = seconds;
      return replaceClip(track, clip);
    }
    case 'sync': {
      const clip: SequenceClip = {
        ...requireClip(track, command.clipId),
        syncOffset: command.seconds,
      };
      if (command.seconds === 0) delete clip.syncOffset;
      return replaceClip(track, clip);
    }
    case 'hidden': {
      const { before, after } = command;
      const hidden = [...track.hidden];
      if (before) {
        const index = hidden.findIndex((item) => sameReviewValue(item, before));
        if (index < 0) throw new RangeError('missing-hidden');
        hidden.splice(index, 1);
      }
      if (after) hidden.push(after);
      return { ...track, hidden: hidden.sort((a, b) => a.start - b.start) };
    }
    case 'layer-style': {
      const replacement = { ...track };
      if (command.value.mask || command.value.blend) replacement.layerStyle = command.value;
      else delete replacement.layerStyle;
      return replacement;
    }
    case 'decoration': {
      const replacement = { ...track };
      if (command.value) replacement.decoration = command.value;
      else delete replacement.decoration;
      return replacement;
    }
    case 'appearance': {
      const previous =
        command.clipId === undefined
          ? track.appearance
          : requireClip(track, command.clipId).appearance;
      if (
        command.value.background?.enabled &&
        !sameReviewValue(command.value.background, previous?.background)
      )
        throw new RangeError('composition-background');
      if (command.clipId === undefined) {
        if (!command.value.background) throw new RangeError('missing-background');
        const appearance = overrideAppearance(
          { background: command.value.background },
          command.value
        );
        return sameReviewValue(appearance, track.appearance) ? track : { ...track, appearance };
      }
      const current = requireClip(track, command.clipId);
      const clip = { ...current };
      if (Object.keys(command.value).length) clip.appearance = command.value;
      else delete clip.appearance;
      return sameReviewValue(current, clip) ? track : replaceClip(track, clip);
    }
    case 'style': {
      const fill = command.style.appearance.background;
      if (
        fill?.enabled &&
        !sameReviewValue(
          fill,
          track.styles.find((entry) => entry.id === command.style.id)?.appearance.background
        )
      )
        throw new RangeError('composition-background');
      return setStyle(track, command.style, ids, command.replace);
    }
    case 'remove-style': {
      const styles = track.styles.filter((item) => item.id !== command.styleId);
      if (styles.length === track.styles.length) throw new RangeError('missing-style');
      return { ...track, styles };
    }
    case 'split-style':
      return splitStyle(track, command.styleId, command.time, ids);
    case 'join':
      return setJoin(track, command.leftId, command.rightId, command.settings);
    case 'gain':
      return { ...track, gains: setSequenceGain(track.gains, command.gain) };
    case 'remove-gain': {
      const gains = track.gains.filter((gain) => gain.id !== command.gainId);
      if (gains.length === track.gains.length) throw new RangeError('missing-audio-gain');
      return { ...track, gains };
    }
    case 'track-audio':
      return { ...track, audio: updateSequenceAudio(track.audio, command.audio) };
    case 'style-visibility': {
      if (!command.visible) return { ...track, styleHidden: true };
      const { styleHidden: _hidden, ...shown } = track;
      return shown;
    }
    case 'visibility': {
      if (!command.lane) return { ...track, visible: command.visible };
      const { hiddenLanes, ...rest } = track;
      const hidden = new Set(hiddenLanes);
      if (command.visible) hidden.delete(command.lane);
      else hidden.add(command.lane);
      return hidden.size ? { ...rest, hiddenLanes: [...hidden] } : rest;
    }
  }
}

function replaceTrack(sequence: ReviewSequence, next: SequenceTrack): ReviewSequence {
  return {
    ...sequence,
    tracks: sequence.tracks.map((item) => (item.id === next.id ? next : item)),
  };
}

function insert(
  sequence: ReviewSequence,
  command: Extract<SequenceCommand, { kind: 'insert' }>,
  ids: SequenceIds
) {
  const source = sequence.sources.find((item) => item.id === command.source.id);
  if (source && !sameReviewValue(source, command.source)) throw new RangeError('changed-source');
  const existing = command.newTrack ? undefined : editable(requireTrack(sequence, command.trackId));
  if (command.camera && existing) throw new RangeError('invalid-insert-camera');
  if (command.mute && existing) throw new RangeError('invalid-insert-mute');
  const defaultFit = command.camera || existing?.webcam?.enabled ? undefined : sequence.defaultFit;
  const created = insertMaterial(existing, command.source, command, ids, defaultFit);
  const sources = source ? sequence.sources : [...sequence.sources, command.source];
  if (existing) return replaceTrack({ ...sequence, sources }, created);
  const layer = command.mute ? { ...created, audio: { ...created.audio, muted: true } } : created;
  if (command.camera) {
    const scene =
      sequence.sources.find((source) => source.width && source.height) ?? command.source;
    const camera = createQuickEditWebcam(command.source.assetId, command.source, scene);
    layer.webcam = webcamLayoutFor(camera);
  }
  return { ...sequence, sources, tracks: [...sequence.tracks, layer] };
}

/** A replacement has its own identity and events. Keep all existing clocks and bindings. */
export function compatibleSequenceSource(
  current: SequenceSource,
  next: Pick<SequenceSource, 'id' | 'duration' | 'width' | 'height' | 'hasAudio'>
) {
  return (
    current.id !== next.id &&
    current.width === next.width &&
    current.height === next.height &&
    current.hasAudio === next.hasAudio &&
    current.duration <= next.duration
  );
}

function replaceSource(
  sequence: ReviewSequence,
  { sourceId, source }: Extract<SequenceCommand, { kind: 'replace-source' }>,
  ids: SequenceIds,
  lockedAudio: ReadonlySet<SequenceSound['lane']>
): ReviewSequence {
  const previous = sequence.sources.find((item) => item.id === sourceId);
  if (!previous || !compatibleSequenceSource(previous, source))
    throw new RangeError('incompatible-source');
  const existing = sequence.sources.find((item) => item.id === source.id);
  if (
    (existing && !sameReviewValue(source, existing)) ||
    (source.mediaId &&
      sequence.sources.some((item) => item.mediaId === source.mediaId && item.id !== source.id))
  )
    throw new RangeError('changed-source');
  // Event edits and recognized words belong to a recording occurrence. Keep split pieces
  // together, without transferring those identities to the replacement or changing its overlays.
  const taken = new Set(
    sequence.tracks.flatMap((track) => track.clips.map((clip) => clip.occurrenceId))
  );
  const replaced = new Map<string, string>();
  const swap = (clip: SequenceClip) => {
    if (clip.sourceId !== sourceId) return clip;
    let occurrenceId = replaced.get(clip.occurrenceId);
    if (!occurrenceId) {
      occurrenceId = ids();
      if (taken.has(occurrenceId) || occurrenceId === 'initial-occurrence')
        throw new RangeError('duplicate-occurrence');
      taken.add(occurrenceId);
      replaced.set(clip.occurrenceId, occurrenceId);
    }
    return { ...clip, sourceId: source.id, occurrenceId };
  };
  const tracks = sequence.tracks.map((track) => {
    if (!track.clips.some((clip) => clip.sourceId === sourceId)) return track;
    editable(track);
    return { ...track, clips: track.clips.map(swap) };
  });
  const sounds = sequence.sounds.map((sound) => {
    if (sound.sourceId !== sourceId) return sound;
    if (lockedAudio.has(sound.lane)) throw new RangeError('track-locked');
    return { ...sound, sourceId: source.id };
  });
  const sources = existing
    ? sequence.sources.filter((item) => item !== previous)
    : sequence.sources.map((item) => (item === previous ? source : item));
  const swapScene = <T extends import('./model').CompositionScene>(scene: T) => ({
    ...scene,
    items: scene.items.map((item) => {
      const fragment = item.fragment;
      if (!fragment) return item;
      const montage = fragment.montage;
      if (
        fragment.sourceId !== sourceId &&
        !montage?.clips.some((clip) => clip.sourceId === sourceId)
      )
        return item;
      return {
        ...item,
        fragment: {
          ...fragment,
          sourceId: fragment.sourceId === sourceId ? source.id : fragment.sourceId,
          ...(montage
            ? {
                montage: {
                  ...montage,
                  clips: montage.clips.map((clip) =>
                    clip.sourceId === sourceId ? { ...clip, sourceId: source.id } : clip
                  ),
                },
              }
            : {}),
        },
      };
    }),
  });
  const composition = sequence.composition;
  return {
    ...sequence,
    tracks,
    sounds,
    sources,
    ...(composition
      ? {
          composition: {
            ...composition,
            initial: swapScene(composition.initial),
            points: composition.points.map(swapScene),
          },
        }
      : {}),
  };
}

function reduce(
  sequence: ReviewSequence,
  command: Exclude<SequenceCommand, FramingCommand>,
  ids: SequenceIds,
  lockedAudio: ReadonlySet<SequenceSound['lane']>
): ReviewSequence {
  if (command.kind === 'structure') throw new RangeError('structure-requires-history');
  if (command.kind === 'composition') {
    const tracks = sequence.tracks.map((track) =>
      track.positions.length ? { ...track, positions: [] } : track
    );
    return { ...sequence, tracks, composition: preserveWebcamItems(sequence, command.value) };
  }
  if (command.kind === 'target') return retargetVisual(sequence, command, ids);
  if (command.kind === 'sound')
    return editSequenceSound(sequence, command.soundId, command.edit, ids, lockedAudio);
  if (command.kind === 'insert') return insert(sequence, command, ids);
  if (command.kind === 'replace-source') return replaceSource(sequence, command, ids, lockedAudio);
  if (command.kind === 'background') {
    return { ...sequence, backgrounds: [...sequence.backgrounds, { ...command.range, id: ids() }] };
  }
  if (command.kind === 'speed') {
    const selected = new Set(command.trackIds);
    if (!selected.size) throw new RangeError('missing-track');
    for (const id of selected) editable(requireTrack(sequence, id));
    const primary = requireTrack(sequence, command.trackIds[0]!);
    let aligned = sequence;
    for (const sourceId of new Set(command.microphoneSourceIds))
      aligned = changeMicrophoneSpeed(aligned, primary, sourceId, command, ids, lockedAudio);
    const sound = command.audio && {
      mode: command.audio,
      sources: new Set(
        sequence.sources.filter((source) => source.hasAudio).map((source) => source.id)
      ),
    };
    return {
      ...aligned,
      tracks: aligned.tracks.map((track) => {
        if (!selected.has(track.id)) return track;
        const { range, ramp, recordingEdge } = recordingSpeedTarget(
          sequence,
          primary,
          track,
          command
        );
        return changeSpeed(
          track,
          range,
          command.rate,
          ids,
          sound,
          command.anchorEnd,
          command.spacing,
          ramp,
          recordingEdge
        );
      }),
    };
  }
  if (command.kind === 'add-track')
    return { ...sequence, tracks: [...sequence.tracks, videoTrack(command.trackId)] };
  const track = requireTrack(sequence, command.trackId);
  if (command.kind === 'webcam-layout') {
    const next = { ...editable(track), webcam: command.value };
    return replaceTrack(sequence, next);
  }
  if (command.kind === 'rename-track') {
    const next = { ...editable(track) };
    const name = command.name.trim();
    if (name.length > 256 || /[\r\n]/.test(name)) throw new RangeError('track-name');
    if (name) next.name = name;
    else delete next.name;
    return replaceTrack(sequence, next);
  }
  if (
    (command.kind === 'move' || command.kind === 'duplicate') &&
    command.overwrite &&
    (command.kind !== 'move' || command.closeGap || command.ripple)
  )
    throw new RangeError('invalid-placement');
  if (
    (command.kind === 'remove' || command.kind === 'duplicate' || command.kind === 'move') &&
    command.group
  )
    return editClipGroup(sequence, command, command.group, ids);
  if (
    (command.kind === 'gain' || command.kind === 'track-audio') &&
    !sequenceTrackHasAudio(sequence, track)
  )
    throw new RangeError('missing-audio-source');
  switch (command.kind) {
    case 'move':
    case 'duplicate': {
      const clip = requireClip(editable(track), command.clipId);
      const copy = command.kind === 'duplicate';
      if (command.closeGap && (copy || !command.ripple || command.toTrackId !== track.id))
        throw new RangeError('invalid-reorder');
      const next = copy
        ? sequence
        : replaceTrack(sequence, deleteClip(track, clip, !!command.closeGap, ids));
      const target = editable(requireTrack(next, command.toTrackId));
      return replaceTrack(
        next,
        placeClip(target, clip, command.time, copy, command.ripple, ids, command.overwrite)
      );
    }
    case 'order': {
      editable(track);
      const tracks = sequence.tracks.filter((item) => item !== track);
      if (!Number.isInteger(command.index) || command.index < 0 || command.index > tracks.length)
        throw new RangeError('invalid-layer');
      tracks.splice(command.index, 0, track);
      return { ...sequence, tracks };
    }
    case 'delete-track':
      return releasePlacementTarget(
        {
          ...sequence,
          ...(sequence.composition
            ? {
                composition: removeCompositionTrack(
                  sequence.composition,
                  track.id,
                  compositionTracks(sequence)
                ),
              }
            : {}),
          tracks: sequence.tracks.filter((item) => item !== track),
        },
        track
      );
    case 'clip-audio': {
      const clip = requireClip(track, command.clipId);
      if (!sequence.sources.find((source) => source.id === clip.sourceId)?.hasAudio)
        throw new RangeError('missing-audio-source');
      return replaceTrack(sequence, setSequenceClipAudio(track, command.clipId, command.patch));
    }
    case 'detach':
      return detachSequenceSound(sequence, track.id, command.clipId, command.lane, ids);
    case 'position':
      if (sequence.composition) {
        editable(track);
        return {
          ...sequence,
          composition: updateCompositionPosition(sequence, track.id, command.value),
        };
      }
      return setSequencePosition(sequence, track.id, command.value);
    case 'remove-position':
      if (sequence.composition) {
        editable(track);
        const points = sequence.composition.points.filter((point) => point.id !== command.keyId);
        if (points.length === sequence.composition.points.length)
          throw new RangeError('placement-key');
        return { ...sequence, composition: { ...sequence.composition, points } };
      }
      return removeSequencePosition(sequence, track.id, command.keyId);
    case 'binding':
    case 'split':
    case 'trim':
    case 'remove':
    case 'cut':
    case 'restore':
    case 'hold':
    case 'update-hold':
    case 'shift':
    case 'clip-fade':
    case 'sync':
    case 'hidden':
    case 'layer-style':
    case 'decoration':
    case 'appearance':
    case 'style':
    case 'remove-style':
    case 'split-style':
    case 'join':
    case 'gain':
    case 'remove-gain':
    case 'track-audio':
    case 'visibility':
    case 'style-visibility':
    case 'lock':
      return replaceTrack(sequence, editTrack(track, command, ids));
  }
}

function unique<T extends { id: string }>(items: readonly T[]) {
  const ids = new Map<string, T>();
  for (const item of items) {
    if (!item.id.trim() || ids.has(item.id)) throw new RangeError('duplicate-identity');
    ids.set(item.id, item);
  }
  return ids;
}

function checkSpan(
  span: SequenceMediaSpan & Pick<SequenceClip, 'framing'>,
  source: SequenceSource | undefined
) {
  if (
    !source ||
    !(
      span.start >= 0 &&
      span.sourceStart >= 0 &&
      span.sourceEnd <= source.duration &&
      (!span.ramp || span.ramp.sourceEnd <= source.duration) &&
      span.sourceStart <= span.sourceEnd &&
      spanDuration(span) > 0 &&
      Number.isFinite(span.start + spanDuration(span))
    ) ||
    !isSequenceRate(span.rate)
  )
    throw new RangeError('invalid-span');
  if (span.framing && !hasFramingPixels(span.framing, source))
    throw new RangeError('invalid-clip-framing');
  unique(span.holds);
  let at = span.sourceStart;
  for (const hold of span.holds) {
    if (!(
      hold.at >= at &&
      hold.at <= span.sourceEnd &&
      hold.duration > 0 &&
      hold.duration <= 600 &&
      hold.frameDuration > 0 &&
      hold.frameDuration <= 172800 &&
      hold.frameTime >= 0 &&
      hold.frameTime < source.duration
    ))
      throw new RangeError('invalid-hold');
    at = hold.at;
  }
}

function checkRanges(ranges: readonly SequenceRange[]) {
  let end = 0;
  for (const item of ranges) {
    if (!(item.start >= end && item.end > item.start && Number.isFinite(item.end)))
      throw new RangeError('invalid-interval');
    end = item.end;
  }
}

function checkMuteLinks(
  audio: SequenceTrack['audio'],
  sounds: ReadonlyMap<string, SequenceSound>,
  ownerId?: string
) {
  for (const mute of audio.mutes ?? []) {
    if (
      mute.kind === 'take' &&
      (mute.clipId === ownerId || sounds.get(mute.clipId)?.lane !== 'voiceover')
    )
      throw new RangeError('invalid-mute-binding');
  }
}

/** Internal graph invariants, after typed parsing or construction of an edit candidate. */
export function validateSequence(sequence: ReviewSequence, before?: ReviewSequence) {
  const sources = unique(sequence.sources);
  for (const source of sources.values()) {
    if (!source.assetId.trim() || !parseSequenceSourceFacts(source))
      throw new RangeError('invalid-source');
  }
  const trackIds = unique(sequence.tracks);
  if (sequence.composition?.slots?.some((id) => trackIds.has(id)))
    throw new RangeError('duplicate-identity');
  unique(sequence.tracks.flatMap((track) => track.clips));
  const sounds = unique(sequence.sounds);
  unique(sequence.backgrounds);
  const followers = new Set<string>();
  const occurrences = new Map<string, string>();
  const cuts = new Set<string>();
  for (const track of sequence.tracks) {
    checkMuteLinks(track.audio, sounds);
    let previous: SequenceClip | undefined;
    for (const clip of track.clips) {
      for (const link of clip.followers ?? []) {
        const key = link.kind + ':' + link.itemId;
        if (followers.has(key) || !Number.isFinite(link.at) || link.at < 0)
          throw new RangeError('invalid-binding');
        followers.add(key);
      }
      const source = sources.get(clip.sourceId);
      checkSpan(clip, source);
      if (
        source &&
        clip.bindings?.some((link) =>
          link.anchor?.some((span) => span.ramp && span.ramp.sourceEnd > source.duration)
        )
      )
        throw new RangeError('invalid-binding');
      if (
        clip.still &&
        (clip.ramp ||
          clip.rate !== 1 ||
          clip.sourceStart !== 0 ||
          clip.sourceEnd !== 0 ||
          clip.syncOffset !== undefined ||
          source?.hasAudio ||
          clip.holds.some((hold) => hold.frameTime !== 0))
      )
        throw new RangeError('invalid-still');
      if (!source?.width || !source.height) throw new RangeError('missing-video-source');
      if (clip.audio && !source?.hasAudio) throw new RangeError('missing-audio-source');
      if (clip.syncOffset !== undefined && !(Math.abs(clip.syncOffset) <= 86400))
        throw new RangeError('invalid-sync-offset');
      if (clip.cut) {
        const first = previous?.cut?.id !== clip.cut.id;
        const { requested } = clip.cut;
        if (
          requested &&
          (!first ||
            !(
              requested.start >= 0 &&
              requested.end > requested.start &&
              Number.isFinite(requested.end)
            ))
        )
          throw new RangeError('invalid-cut');
        if (
          (first && cuts.has(clip.cut.id)) ||
          (!first && (previous?.cut?.mode !== clip.cut.mode || !endsAt(previous, clip.start))) ||
          Boolean(clip.cut.saved) !== (first && clip.cut.mode === 'ripple')
        )
          throw new RangeError('invalid-cut');
        cuts.add(clip.cut.id);
      }
      const material = occurrences.get(clip.occurrenceId);
      if (!clip.occurrenceId.trim() || (material && material !== clip.sourceId))
        throw new RangeError('invalid-occurrence');
      occurrences.set(clip.occurrenceId, clip.sourceId);
      if (previous && clip.start < clipEnd(previous) && !endsAt(previous, clip.start))
        throw new RangeError('clip-overlap');
      previous = clip;
    }
    if (track.styles.length > MAX_QUICK_EDIT_SOURCE_STYLES) throw new RangeError('style-limit');
    checkRanges(track.styles);
    checkRanges(track.gains);
    checkRanges(track.hidden);
    if (track.gaps) checkRanges(track.gaps);
    if (retainValidJoins(track) !== track) throw new RangeError('invalid-join');
  }
  for (const sound of sequence.sounds) {
    const source = sources.get(sound.sourceId);
    checkMuteLinks(sound.audio, sounds, sound.id);
    checkSpan(sound, source);
    if (!source?.hasAudio) throw new RangeError('missing-audio-source');
    if (
      sound.audioEnd !== undefined &&
      !(sound.audioEnd >= sound.sourceEnd && sound.audioEnd <= source.duration)
    )
      throw new RangeError('invalid-sound-boundary');
    checkRanges(sound.gains);
  }
  for (const gap of sequence.backgrounds) checkRanges([gap]);
  if (sequence.composition)
    for (const scene of [sequence.composition.initial, ...sequence.composition.points]) {
      for (const { fragment } of scene.items) {
        const montage = fragment?.montage;
        if (!montage) continue;
        unique(montage.clips);
        let end = 0;
        for (const clip of montage.clips) {
          const source = sources.get(clip.sourceId);
          checkSpan(clip, source);
          if (!source?.width || !source.height || clip.start < end - 1e-9)
            throw new RangeError('fragment-source');
          end = clipEnd(clip);
        }
        if (
          !validFragmentJoins(montage) ||
          !montage.clips.some((clip) => clip.start < fragment.end && clipEnd(clip) > fragment.start)
        )
          throw new RangeError('fragment-range');
      }
    }
  validateComposition(sequence, before);
  validateSequencePositions(sequence, before);
  validateBindingOwners(sequence);
}

/** No host writes or media lookups. The caller publishes this whole candidate or discards it. */
export function editSequence(
  sequence: ReviewSequence,
  command: SequenceCommand,
  ids: SequenceIds,
  lockedAudio: ReadonlySet<SequenceSound['lane']> = new Set()
): ReviewSequence {
  if (isFramingCommand(command)) {
    const next = editFraming(sequence, command);
    if (sameReviewValue(next, sequence)) return sequence;
    validateSequence(next, sequence);
    return next;
  }
  if (command.kind === 'detach' && lockedAudio.has(command.lane))
    throw new RangeError('track-locked');
  const next = reduce(sequence, command, ids, lockedAudio);
  let tracks = next.tracks.map((track) => retainValidJoins(retainEmptyGaps(track)));
  if (command.kind === 'move' && command.solo) {
    const selected = new Set(command.group ?? [command.clipId]);
    const origins = new Map(
      sequence.tracks.flatMap((track) =>
        track.clips.map((clip) => [clip.id, { clip, track }] as const)
      )
    );
    tracks = tracks.map((track) => {
      if (!track.clips.some((c) => selected.has(c.id) && c.bindings)) return track;
      return {
        ...track,
        clips: track.clips.map((clip) => {
          if (!selected.has(clip.id) || !clip.bindings) return clip;
          const origin = origins.get(clip.id)!;
          const delta = origin.clip.start - clip.start;
          if (!delta && origin.track.id === track.id) return clip;
          return {
            ...clip,
            bindings: clip.bindings.map((binding) => {
              if (binding.time !== 'material' || binding.kind === 'caption') return binding;
              const updated = {
                ...binding,
                id: ids(),
                timingOffset: (binding.timingOffset ?? 0) + delta,
              };
              if (Math.abs(updated.timingOffset) < 1e-9)
                Reflect.deleteProperty(updated, 'timingOffset');
              if (
                origin.track.id !== track.id &&
                binding.position === 'layer' &&
                !binding.positionTrackId
              )
                updated.positionTrackId = origin.track.id;
              return updated;
            }),
          };
        }),
      };
    });
  }
  const used = new Set(tracks.flatMap((track) => track.clips.map((clip) => clip.sourceId)));
  for (const sound of next.sounds) used.add(sound.sourceId);
  if (next.composition)
    for (const scene of [next.composition.initial, ...next.composition.points])
      for (const { fragment } of scene.items)
        if (fragment) {
          used.add(fragment.sourceId);
          for (const clip of fragment.montage?.clips ?? []) used.add(clip.sourceId);
        }
  const current = {
    ...next,
    tracks,
    sources: next.sources.filter((source) => used.has(source.id)),
  };
  const result =
    command.kind === 'remove' ||
    command.kind === 'delete-track' ||
    ((command.kind === 'move' || command.kind === 'insert') && command.overwrite) ||
    (command.kind === 'speed' && command.spacing === 'overwrite') ||
    (command.kind === 'cut' && command.discard)
      ? parkRemovedTargets(sequence, current)
      : current;
  validateSequence(result, sequence);
  return sameReviewValue(result, sequence) ? sequence : result;
}
