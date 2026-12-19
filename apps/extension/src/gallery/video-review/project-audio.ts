import type { ReviewMusicRole } from '../../features/video/review/advanced/types';
import { updateQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { createReviewMusicAttachment } from '../../workflows/video-review/music-library';
import { commitMusicClip } from '../../composition/video-review/music-import';
import type { AudioAction } from '../../composition/video-review/music-import';
export { audioCommand, type AudioAction } from '../../composition/video-review/music-import';
import { buildReviewAudioTimeMap, buildReviewTimeMap } from '../../features/video/review/timeline';
import { importReviewAudio, importedAudioClip } from '../../workflows/video-review/audio-import';
import { appendReviewAudioClip } from '../../composition/video-review/use-review-audio';

type Placement = Omit<AudioAction, 'file' | 'signal' | 'assertCurrent'>;
export async function attachProjectAudio(
  session: ReturnType<
    typeof import('../../workflows/video-review/session').createVideoReviewSession
  >,
  input: Placement & {
    role?: ReviewMusicRole;
    binding?: 'timeline' | 'recording' | undefined;
    volume?: number | undefined;
    fadeIn?: number | undefined;
    fadeOut?: number | undefined;
  },
  file: File | undefined,
  assertCurrent: () => void,
  run = importReviewAudio
) {
  assertCurrent();
  const {
    document,
    snapshot: { workspace },
  } = session.getSnapshot();
  const before = document.advancedContent;
  const { clipId, lane, at, end } = input;
  if ([...before.audio.voiceover, ...before.audio.music].some((c) => c.id === clipId))
    throw Error('stale');
  const duration = workspace.source.duration;
  if (workspace.advanced.ui.mode !== 'advanced') throw Error('invalid');
  if (input.drawer) {
    const selection =
      file && !input.libraryId
        ? { kind: 'file' as const, file }
        : input.libraryId && !file
          ? { kind: 'library' as const, id: input.libraryId }
          : null;
    if (!selection) throw Error('invalid');
    const target = {
      session,
      aggregateId: workspace.aggregateId,
      lane,
      resultStart: at,
      resultEnd: end,
    };
    const attachment = createReviewMusicAttachment({
      selection,
      clipId,
      aggregateId: workspace.aggregateId,
      signal: new AbortController().signal,
      assertCurrentTarget: assertCurrent,
      hasDurableReference: (assetId) => session.hasRetainedVoiceoverClip(clipId, assetId),
      attach: (assetId, length) =>
        commitMusicClip({
          target,
          clipId,
          assetId,
          duration: length,
          sourceDuration: duration,
          assertCurrent,
          assertCommit: assertCurrent,
          flushAdvanced: async () => {},
        }),
    });
    return (await attachment.run()).duration;
  }
  if (!file || end === null || input.libraryId) throw Error('invalid');
  const segments = buildReviewTimeMap(duration, document.edits);
  const limit = Math.min(end, segments.at(-1)?.resultEnd ?? 0);
  if (at >= limit) throw Error('invalid');
  const audioTimeline = buildReviewAudioTimeMap(duration, document.edits, segments);
  let committed = false;
  let seconds = 0;
  try {
    await run({
      file,
      signal: new AbortController().signal,
      assertCurrentTarget: assertCurrent,
      ...(lane === 'voiceover'
        ? { requiredReview: { aggregateId: workspace.aggregateId, clipId } }
        : {}),
      hasDurableReference: (assetId) => session.hasRetainedAssetReference(assetId),
      async attach(assetId, length) {
        assertCurrent();
        const clip = updateQuickEditAudioClip(
          {
            ...importedAudioClip(assetId, length, at, limit),
            id: clipId,
            timeDomain: 'result' as const,
            binding: input.binding ?? 'timeline',
            ...(input.role ? { role: input.role } : {}),
          },
          { volume: input.volume ?? 1, fadeIn: input.fadeIn ?? 0, fadeOut: input.fadeOut ?? 0 }
        );
        const audio = appendReviewAudioClip(before.audio, clip, lane, {
          audioTimeline,
          sourceDuration: duration,
          timelineDuration: limit,
          edits: document.edits,
        });
        await session.commitDurable(
          {
            id: crypto.randomUUID(),
            at: Date.now(),
            target: 'advancedContent',
            before,
            after: { ...before, audio },
          },
          assertCurrent
        );
        seconds = length;
        committed = true;
      },
    });
    if (!committed) throw Error('unknown-result');
    return seconds;
  } catch (error) {
    if (committed) throw Error('unknown-result', { cause: error });
    throw error;
  }
}
