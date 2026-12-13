import {
  reviewVoiceoverSourceAtOffset,
  reviewVoiceoverSampleDelta,
} from '../../features/video/review/voiceover-timing';
import type { AudioTrimRange } from '../../composition/audio-recording/session-types';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import {
  anchorIndependentAudioClip,
  anchorReviewVoiceover,
  anchorReviewVoiceoverAtSource,
} from '../../features/video/review/voiceover-edits';
import {
  importReviewAudio,
  importedAudioClip,
  type PreparedReviewAudio,
} from '../../workflows/video-review/audio-import';
import type { LoadedReview } from './use-session';
import type { useReviewAudio } from './use-review-audio';
import type { ReviewCommandContext } from './command-context';

type ReviewSession = LoadedReview['session'];

/** Publishes a retained take and adds its clip to the review exactly once. */
export async function saveReviewVoiceoverTake(args: {
  file: File;
  trim: AudioTrimRange;
  signal: AbortSignal;
  take: Blob;
  onRetained?: () => void;
  context?: ReviewCommandContext;
  sourceStart: number;
  sourceEnd?: number;
  resultStart?: number;
  resultEnd?: number;
  segments: readonly ReviewTimeSegment[];
  audioTimeline?: readonly ReviewTimeSegment[];
  audio: Pick<ReturnType<typeof useReviewAudio>, 'markImported'>;
  session: ReviewSession;
  takeIds: WeakMap<Blob, string>;
  preparedTakes: WeakMap<Blob, PreparedReviewAudio>;
  isCurrent(): boolean;
  flushAdvanced(): Promise<void>;
}): Promise<void> {
  if (args.signal.aborted) return;
  let clipId = args.takeIds.get(args.take);
  if (!clipId) {
    clipId = `audio-${crypto.randomUUID()}`;
    args.takeIds.set(args.take, clipId);
  }
  if (!args.isCurrent()) throw new Error('Recording review changed');
  const snapshot = () => args.session.getSnapshot();
  const attached = (assetId?: string) =>
    snapshot().document.advancedContent.audio.voiceover.some(
      (clip) => clip.id === clipId && (!assetId || clip.assetId === assetId)
    );
  const markAttached = (assetId: string, duration: number) => {
    const clip = snapshot().document.advancedContent.audio.voiceover.find(
      (item) => item.id === clipId && item.assetId === assetId
    );
    if (clip && !args.signal.aborted && args.isCurrent())
      args.audio.markImported(
        clip,
        duration,
        args.file.name,
        ...(args.context ? ([args.context] as const) : ([] as const))
      );
  };
  if (args.session.uploadAudio) {
    if (attached()) {
      args.onRetained?.();
      return;
    }
    if (args.resultStart === undefined) throw Error('invalid-placement');
    await args.flushAdvanced();
    const duration = await args.session.uploadAudio({
      kind: 'audio',
      lane: 'voiceover',
      file: args.file,
      clipId,
      signal: args.signal,
      at: args.resultStart + args.trim.trimStart,
      end: args.resultEnd ?? args.segments.at(-1)?.resultEnd ?? 0,
      assertCurrent() {
        if (!args.isCurrent()) throw Error('stale');
      },
    });
    const clip = snapshot().document.advancedContent.audio.voiceover.find(
      (item) => item.id === clipId
    );
    if (!clip) throw Error('unknown-result');
    args.onRetained?.();
    markAttached(clip.assetId, duration);
    return;
  }
  if (attached()) {
    const prepared = args.preparedTakes.get(args.take);
    if (!prepared || !attached(prepared.assetId))
      throw new Error('Recording publication cannot be resumed');
    if (args.onRetained && (await args.session.hasDurableVoiceoverClip(clipId, prepared.assetId)))
      args.onRetained();
    await prepared.publish();
    markAttached(prepared.assetId, prepared.duration);
    args.preparedTakes.delete(args.take);
    return;
  }
  await args.flushAdvanced();
  await importReviewAudio({
    file: args.file,
    signal: args.signal,
    requiredReview: {
      aggregateId: snapshot().snapshot.workspace.aggregateId,
      clipId,
    },
    assertCurrentTarget: () => {
      if (!args.isCurrent()) throw new Error('Recording review changed');
    },
    hasDurableReference: (assetId) =>
      attached(assetId) || args.session.hasDurableVoiceoverClip(clipId, assetId),
    onPrepared: (prepared) => args.preparedTakes.set(args.take, prepared),
    attach: (assetId, duration) =>
      commitRecordedClip(
        args.session,
        clipId,
        assetId,
        duration,
        args.sourceStart,
        args,
        args.trim.trimStart,
        args.onRetained,
        args.sourceEnd,
        args.resultStart,
        args.resultEnd
      ),
  });
  const prepared = args.preparedTakes.get(args.take);
  if (prepared) {
    markAttached(prepared.assetId, prepared.duration);
    args.preparedTakes.delete(args.take);
  }
}

async function commitRecordedClip(
  session: ReviewSession,
  clipId: string,
  assetId: string,
  duration: number,
  placement: number,
  time: { segments: readonly ReviewTimeSegment[]; audioTimeline?: readonly ReviewTimeSegment[] },
  trimOffset: number,
  onRetained?: () => void,
  sourceEnd?: number,
  resultStart?: number,
  resultEnd?: number
): Promise<void> {
  const { segments, audioTimeline } = time;
  const before = session.getSnapshot().document.advancedContent;
  if (before.audio.voiceover.some((clip) => clip.id === clipId && clip.assetId === assetId)) {
    if (onRetained && (await session.hasDurableVoiceoverClip(clipId, assetId))) onRetained();
    return;
  }
  const trimmedStart = reviewVoiceoverSourceAtOffset(placement, trimOffset, 1, segments);
  const at = resultStart === undefined ? placement : resultStart + trimOffset;
  const limit =
    resultStart === undefined
      ? placement +
        (sourceEnd === undefined
          ? duration
          : Math.min(duration, reviewVoiceoverSampleDelta(trimmedStart, sourceEnd, 1, segments)))
      : Math.min(at + duration, resultEnd ?? segments.at(-1)?.resultEnd ?? at + duration);
  if (limit <= at) throw new Error('Recording is outside the insertion interval');
  const clip = { ...importedAudioClip(assetId, duration, at, limit), id: clipId };
  const authored =
    resultStart === undefined
      ? anchorReviewVoiceoverAtSource(clip, segments, trimOffset)
      : { ...clip, timeDomain: 'result' as const };
  const anchored = audioTimeline ? anchorIndependentAudioClip(authored, audioTimeline) : authored;
  const voiceoverSegments = before.audio.voiceoverSegments ?? [...segments];
  try {
    await session.commitDurable({
      id: crypto.randomUUID(),
      at: Date.now(),
      target: 'advancedContent',
      before,
      after: {
        ...before,
        audio: {
          ...before.audio,
          voiceoverSegments,
          voiceover: [
            ...before.audio.voiceover.map((item) =>
              anchorReviewVoiceover(item, audioTimeline ?? voiceoverSegments)
            ),
            anchored,
          ],
        },
      },
    });
  } catch (error) {
    if (await session.hasDurableVoiceoverClip(clipId, assetId)) {
      onRetained?.();
      await session.reload();
    }
    throw error;
  }
  onRetained?.();
}
