import type { QuickEditWebcam } from '../advanced/types';
import { DEFAULT_CAMERA_APPEARANCE, interpolateCameraCrop } from '../../project/camera/appearance';
import {
  cameraSplitPanels,
  FULL_CAMERA_PANEL,
  interpolateCameraScreen,
} from '../../project/camera/split';
import type {
  CompositionScene,
  SequenceComposition,
  ReviewSequence,
  SequencePosition,
  SequenceTrack,
  WebcamLayout,
} from './model';
import { compositionTracks, removeCompositionTrack } from './composition';
import { shrinkPanel, withoutPartner } from './placement';

export function webcamLayoutFor(
  camera: Pick<QuickEditWebcam, 'appearance' | 'placement' | 'mirrored'>
): WebcamLayout {
  return {
    enabled: true,
    position: { layout: { kind: 'window' }, placement: camera.placement },
    positions: [],
    decoration: { appearance: camera.appearance, mirrored: camera.mirrored },
  };
}

export function webcamTrack(track: SequenceTrack): SequenceTrack {
  const role = track.webcam;
  return role?.enabled
    ? { ...track, position: role.position, positions: role.positions, decoration: role.decoration }
    : track;
}

const screenViews = new WeakMap<ReviewSequence, ReviewSequence>();

// Resolve a view without the presenters. The source timeline and sound always retain all tracks.
export function screenSequence(sequence: ReviewSequence): ReviewSequence {
  const cached = screenViews.get(sequence);
  if (cached) return cached;
  const cameras = sequence.tracks.filter((track) => track.webcam?.enabled);
  if (!cameras.length) {
    screenViews.set(sequence, sequence);
    return sequence;
  }
  let result = sequence;
  for (const camera of cameras) {
    const tracks = result.tracks
      .filter((track) => track.id !== camera.id)
      .map((track) => {
        const position = withoutPartner(track.position, camera.id);
        const positions = track.positions.map((key) => withoutPartner(key, camera.id));
        return position === track.position &&
          positions.every((key, i) => key === track.positions[i])
          ? track
          : { ...track, position, positions };
      });
    const scene = result.composition;
    result = {
      ...result,
      tracks,
      ...(scene
        ? { composition: removeCompositionTrack(scene, camera.id, compositionTracks(result)) }
        : {}),
    };
  }
  screenViews.set(sequence, result);
  return result;
}

function view(position: SequencePosition, role: WebcamLayout) {
  const pair =
    position.split && !position.cameraHidden && position.layout.kind !== 'full'
      ? cameraSplitPanels(position.split, 'shrink', position.splitFraming)
      : undefined;
  const full = position.layout.kind === 'full';
  const { zoom, panX, panY } = role.decoration.appearance;
  return {
    placement: full ? FULL_CAMERA_PANEL : (pair?.camera ?? position.placement),
    screen: pair?.screen ?? FULL_CAMERA_PANEL,
    crop: position.crop ?? { zoom, panX, panY },
    opacity: position.cameraHidden ? 0 : 1,
    window: !full && !pair,
  };
}

// A key is the arrival time, exactly like a composition point. Seeking needs no previous frame.
export function webcamAt(role: WebcamLayout, time: number) {
  const index = role.positions.findLastIndex((key) => key.time <= time);
  const previous = role.positions[index];
  const next = role.positions[index + 1];
  const a = view(previous ?? role.position, role);
  const start = next
    ? Math.max(previous?.time ?? 0, next.time - next.transition.duration)
    : Infinity;
  const t =
    next && time > start && next.transition.type !== 'none'
      ? (time - start) / (next.time - start)
      : 0;
  const weight = t * t * (3 - 2 * t);
  const b = next && t ? view(next, role) : a;
  // Hidden poses only animate opacity and the space reserved for the screen.
  const from = a.opacity ? a : b;
  const to = b.opacity ? b : a;
  const rounded = (from.window ? 1 : 0) * (1 - weight) + (to.window ? 1 : 0) * weight;
  const appearance = role.decoration.appearance;
  const placement = interpolateCameraScreen(from.placement, to.placement, weight);
  return {
    placement: next?.transition.type === 'shrink' ? shrinkPanel(placement, t) : placement,
    screen: interpolateCameraScreen(a.screen, b.screen, weight),
    crop: interpolateCameraCrop(from.crop, to.crop, weight),
    opacity: a.opacity + (b.opacity - a.opacity) * weight,
    decoration:
      rounded === 1
        ? role.decoration
        : {
            mirrored: role.decoration.mirrored,
            appearance: { ...DEFAULT_CAMERA_APPEARANCE, roundness: appearance.roundness * rounded },
          },
  };
}

export function moveWebcamWindow(
  role: WebcamLayout,
  keyId: string | undefined,
  placement: SequencePosition['placement']
): WebcamLayout {
  return keyId
    ? {
        ...role,
        positions: role.positions.map((key) => (key.id === keyId ? { ...key, placement } : key)),
      }
    : { ...role, position: { ...role.position, placement } };
}

// Editing the screen must not orphan media referenced by a temporarily detached participant.
export function preserveWebcamItems(
  sequence: ReviewSequence,
  next: SequenceComposition
): SequenceComposition {
  const before = sequence.composition;
  if (!before || !sequence.tracks.some((track) => track.webcam?.enabled)) return next;
  const detached = new Set(
    sequence.tracks.filter((track) => track.webcam?.enabled).map((track) => track.id)
  );
  const points = new Map(before.points.map((point) => [point.id, point]));
  function retain<T extends CompositionScene>(scene: T, previous?: CompositionScene): T {
    if (!previous) return scene;
    const present = new Set(scene.items.map((item) => item.id));
    const extra = previous.items
      .filter((item) => detached.has(item.id) && !present.has(item.id))
      .map((item) => {
        const position = item.position;
        if (!position || position.layout.kind === 'full' || position.layout.kind === 'window')
          return item;
        return { ...item, position: { ...position, layout: { kind: 'full' as const } } };
      });
    return extra.length ? { ...scene, items: [...scene.items, ...extra] } : scene;
  }
  return {
    ...next,
    initial: retain(next.initial, before.initial),
    points: next.points.map((point) => retain(point, points.get(point.id))),
  };
}
