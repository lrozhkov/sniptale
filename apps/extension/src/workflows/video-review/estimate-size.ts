import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { videoExportSampleWindows } from '../../features/video/project/export/size-estimate';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { measureReviewExportSize } from './measure-export-size';
import { resolveReviewOutputProfile } from './render-settings';
import { writeReviewFrames } from './render-export';
import { reviewCheckpointFrameCount } from './export-checkpoints';

// Preserve inter-frame history at the selected rate rather than spending the HD60
// budget on isolated forced keyframes. Limit high-resolution probe work separately.
const REVIEW_ESTIMATE_PIXEL_FRAMES = 200_000_000;
const MAX_SAMPLE_FRAMES = 135;

function checkpointKeyframes(duration: number, fps: number) {
  const frames = Math.max(1, Math.ceil(duration * fps - 1e-6));
  const chunkFrames = reviewCheckpointFrameCount(fps);
  const gop = Math.max(1, Math.round(fps * 2));
  return (
    Math.floor(frames / chunkFrames) * Math.ceil(chunkFrames / gop) +
    Math.ceil((frames % chunkFrames) / gop)
  );
}

/** Samples the export composition through its existing renderer; no writer or publication is used. */
export async function estimateReviewExportSize(
  args: Omit<Parameters<typeof writeReviewFrames>[0], 'writer' | 'frameProbe' | 'onProgress'>
) {
  if (args.renderSettings?.frameRateMode === 'adaptive')
    throw new Error('Adaptive export size estimate is unavailable.');
  const profile = resolveReviewOutputProfile(args.index, args.advanced, args.renderSettings);
  if (!profile.codec || !profile.dimensionsSupported) throw new Error('Size estimate unavailable');
  const segments = buildReviewTimeMap(args.index.duration, args.edits);
  const mainDuration = segments.at(-1)?.resultEnd ?? 0;
  const effective = resolveQuickEditEffectiveState(args.advanced, args.cursorFacts);
  let duration = mainDuration;
  if (effective.presentation) {
    const sequence = planReviewPresentationSequence({
      settings: effective.presentation,
      mainDuration,
      fragmentOffset: args.fragmentOffset,
      includeBookends: args.includeBookends ?? true,
      rate: profile.rate,
    });
    if (!sequence.ok)
      throw new Error('Presentation cannot be represented on the output frame lattice');
    duration = sequence.plan.totalDurationUs / 1_000_000;
  }
  const frameBudget = Math.min(
    MAX_SAMPLE_FRAMES,
    Math.floor(REVIEW_ESTIMATE_PIXEL_FRAMES / (profile.width * profile.height))
  );
  const count = Math.max(3, Math.min(9, Math.floor(frameBudget / Math.max(15, profile.fps / 3))));
  const framesPerWindow = Math.max(
    8,
    Math.min(Math.max(15, Math.ceil(profile.fps / 2)), Math.floor(frameBudget / count))
  );
  const windows = videoExportSampleWindows(duration, profile.fps, { count, framesPerWindow });
  // Bookend metadata has no audio-presence field; budget configured video sound conservatively.
  const bookendAudio =
    args.includeBookends !== false &&
    effective.presentation &&
    [effective.presentation.intro, effective.presentation.outro].some(
      (slot) => slot.mode === 'video' && !slot.video.audio.muted && slot.video.audio.gain > 0
    );

  const hasAudio =
    !!bookendAudio ||
    !!args.index.audioCodec ||
    !!args.exportAudio?.action ||
    !!args.exportAudio?.recordingAction ||
    (effective.actionsApplied &&
      args.advanced.actionAudio?.some(
        (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
      )) ||
    [...effective.voiceover, ...effective.music].some((clip) => !clip.muted && clip.volume > 0);
  return measureReviewExportSize({
    profile: { ...profile, codec: profile.codec, quality: args.renderSettings?.quality ?? 'HIGH' },
    duration,
    windows,
    audioBitrate: hasAudio ? 128_000 : 0,
    keyframeRate:
      (effective.presentation
        ? checkpointKeyframes(duration, profile.fps)
        : segments
            .filter((segment) => segment.resultEnd > segment.resultStart)
            .reduce(
              (count, segment) =>
                count + checkpointKeyframes(segment.resultEnd - segment.resultStart, profile.fps),
              0
            )) / duration,
    signal: args.signal,
    async render(encode) {
      await writeReviewFrames({
        ...args,
        writer: {
          writeAt: async () => {
            throw new Error('Size probe must not write output');
          },
        },
        frameProbe: {
          windows,
          async add(sample) {
            const frame = sample.toVideoFrame();
            try {
              await encode(frame);
            } finally {
              frame.close();
            }
          },
        },
      });
    },
  });
}
