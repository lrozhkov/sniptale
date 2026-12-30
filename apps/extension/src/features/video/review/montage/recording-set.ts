import { createQuickEditWebcam } from '../advanced/webcam';
import { videoTrack } from './clips';
import type { ReviewSequence, SequenceIds, SequenceSound, SequenceSource } from './model';
import { webcamLayoutFor } from './webcam';

type Run = readonly [number, number, number, number];

interface RecordingLayer {
  source: SequenceSource;
  runs: readonly Run[];
  audioRuns: readonly Run[];
}

function span(source: SequenceSource, [start, , from, to]: Run) {
  return {
    sourceId: source.id,
    start: start / 1_000_000,
    sourceStart: from / 1_000_000,
    sourceEnd: to / 1_000_000,
    holds: [],
    rate: 1,
  };
}

/** The active session, including any leading and trailing background, owns time zero. */
export function recordingSetSequence(
  layers: readonly RecordingLayer[],
  durationUs: number,
  ids: SequenceIds
): ReviewSequence {
  const base = layers[0]?.source;
  if (!base || base.recording?.role !== 'display') throw new RangeError('recording-basis');
  const sounds: SequenceSound[] = [];
  let cameras = 0;
  const tracks = layers.map(({ source, runs, audioRuns }, order) => {
    const occurrenceId = ids();
    const detached =
      source.hasAudio &&
      (audioRuns.length !== runs.length ||
        audioRuns.some((run, i) => run.some((point, j) => point !== runs[i]![j])));
    if (detached) {
      for (const run of audioRuns)
        sounds.push({
          ...span(source, run),
          id: ids(),
          lane: 'voiceover',
          offset: 0,
          audio: { muted: false, volume: 1 },
          gains: [],
        });
    }
    const track = videoTrack(ids());
    track.visible = order === 0;
    track.clips = runs.map((run) => ({
      ...span(source, run),
      id: ids(),
      occurrenceId,
      ...(detached ? { audio: { detached: true } } : {}),
    }));
    const end = runs.at(-1)![1];
    if (order === 0 && end < durationUs) {
      track.gaps = [{ start: end / 1_000_000, end: durationUs / 1_000_000 }];
    }
    if (source.recording?.role === 'camera') {
      const camera = createQuickEditWebcam(source.assetId, source, base);
      const placement = { ...camera.placement };
      if (cameras === 1) placement.x = 0.03;
      if (cameras === 2) placement.y = 0.03;
      cameras++;
      track.webcam = webcamLayoutFor({ ...camera, placement });
    }
    return track;
  });
  return {
    canvasLayout: true,
    tracks,
    sounds,
    sources: layers.map((layer) => layer.source),
    backgrounds: [],
  };
}
