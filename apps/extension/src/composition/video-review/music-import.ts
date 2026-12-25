import { ReviewAudioContext } from './review-resources';
import { reviewInsertionTarget } from './range-placement';
import {
  reviewCommandInsertion,
  type ReviewCommandContext,
  type ReviewCommandPort,
} from './command-context';
import {
  anchorReviewVoiceover,
  projectReviewVoiceover,
} from '../../features/video/review/voiceover-edits';
import { useContext, useCallback, useEffect, useRef, useState } from 'react';
import { readLibraryAudioBindingSource } from '../persistence/projects/library-asset-binding';
import { readVideoWorkspace } from '../persistence/review-workspaces/store';
import { reviewWorkspaceHasAudioClip } from '../persistence/review-workspaces/asset-refs';
import type { MediaLibraryItem } from '../persistence/media-library/contracts';
import type { QuickEditAudioClip } from '../../features/video/review/advanced/types';
import { buildReviewAudioTimeMap, createReviewTimeMap } from '../../features/video/review/timeline';
import {
  createReviewMusicAttachment,
  type ReviewMusicSelection,
} from '../../workflows/video-review/music-library';
import {
  importedAudioClip,
  reviewAudioRestriction,
  UnsupportedAudioFileError,
} from '../../workflows/video-review/audio-import';
import { translate } from '../../platform/i18n';
import { z } from 'zod';
export const audioCommand = z.strictObject({
  kind: z.literal('audio'),
  upload: z.uuid().optional(),
  libraryId: z.string().min(1).max(512).optional(),
  drawer: z.literal(true).optional(),
  lane: z.enum(['voiceover', 'music']),
  clipId: z.string().regex(/^audio-[a-f0-9-]{36}$/),
  at: z.number().nonnegative(),
  end: z.number().positive().nullable(),
});
type Placement = Omit<z.infer<typeof audioCommand>, 'upload'>;
export type AudioAction = Placement & { file?: File; signal: AbortSignal; assertCurrent(): void };

type AudioSession = ReturnType<
  typeof import('../../workflows/video-review/session').createVideoReviewSession
> & {
  uploadAudio?: (input: AudioAction) => Promise<number>;
};

type ReviewAudioLane = Placement['lane'];
type MusicImportState = {
  session: AudioSession;
  commands: ReviewCommandPort;
  pause(): void;
  busy: boolean;
  canStart(): boolean;
  flushAdvanced(): Promise<void>;
  audio: {
    setSelectedId(id: string, lane: ReviewAudioLane, context: ReviewCommandContext): void;
    onPublished?(assetId: string): void;
  };
};
type Intent = {
  context: ReviewCommandContext;
  session: AudioSession;
  aggregateId: string;
  lane: ReviewAudioLane;
  sourceStart: number;
  sourceEnd: number | null;
  resultStart: number;
  resultEnd: number | null;
  controller: AbortController;
};
type Operation = {
  selection: ReviewMusicSelection;
  clipId: string;
  attachment: ReturnType<typeof createReviewMusicAttachment>;
};

/** Music insertion reserves only the free span after the captured playhead or selection start. */
export function reviewMusicPlacement(
  start: number | null,
  end: number,
  clips: readonly QuickEditAudioClip[]
) {
  if (
    start === null ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end - start < 0.05
  )
    throw new Error(translate('gallery.videoReview.musicNoSpace'));
  let limit = end;
  for (const clip of clips) {
    if (clip.timelineStart <= start && clip.timelineStart + clip.duration > start)
      throw new Error(translate('gallery.videoReview.musicNoSpace'));
    if (clip.timelineStart > start) limit = Math.min(limit, clip.timelineStart);
  }
  if (limit - start < 0.05) throw new Error(translate('gallery.videoReview.musicNoSpace'));
  return { start, end: limit };
}

function admissionMessage(reason: UnsupportedAudioFileError['reason']) {
  if (reason === 'type') return translate('gallery.videoReview.musicUnsupported');
  if (reason === 'size') return translate('gallery.videoReview.musicTooLarge');
  return translate('gallery.videoReview.musicTooLong');
}

function musicFailureMessage(failure: unknown) {
  if (failure instanceof UnsupportedAudioFileError) return admissionMessage(failure.reason);
  if (failure instanceof Error) {
    const actionable = [
      translate('gallery.videoReview.musicNoSpace'),
      translate('gallery.videoReview.musicChanged'),
      translate('gallery.videoReview.musicRetryPrevious'),
    ];
    if (actionable.includes(failure.message)) return failure.message;
  }
  return translate('gallery.videoReview.musicFailed');
}

/** A retained publication can resume only the same explicit insertion. */
function retainedMusicOperation(previous: Operation | null, selection: ReviewMusicSelection) {
  if (!previous?.attachment.hasRetainedAsset()) return null;
  const existing = previous.selection;
  if (existing.kind === 'library' && selection.kind === 'library' && existing.id === selection.id)
    return previous;
  if (existing.kind === 'file' && selection.kind === 'file' && existing.file === selection.file)
    return previous;
  throw new Error(translate('gallery.videoReview.musicRetryPrevious'));
}

function createMusicOperation(
  target: Intent,
  selection: ReviewMusicSelection,
  assertCurrent: (target: Intent) => void,
  attachmentContext: () => Pick<
    Parameters<typeof commitMusicClip>[0],
    'sourceDuration' | 'flushAdvanced'
  >
): Operation {
  const clipId = `audio-${crypto.randomUUID()}`;
  return {
    selection,
    clipId,
    attachment: createReviewMusicAttachment({
      selection,
      aggregateId: target.aggregateId,
      clipId,
      signal: target.controller.signal,
      assertCurrentTarget: () => assertCurrent(target),
      attach: (assetId, duration) =>
        commitMusicClip({
          ...attachmentContext(),
          target,
          clipId,
          assetId,
          duration,
          assertCurrent,
        }),
      hasDurableReference: (assetId) => hasDurableMusicClip(target, clipId, assetId),
    }),
  };
}

async function restoreAttachedMusic(target: Intent, clipId: string, assetId: string) {
  const clips = target.session.getSnapshot().document.advancedContent.audio[target.lane];
  if (!clips.some((clip) => clip.id === clipId && clip.assetId === assetId))
    await target.session.reload();
}

/** One disposable drawer owns its retained attachment retry and local preview resources. */
export function useReviewMusicImport(state: MusicImportState) {
  const current = useRef(state);
  current.current = state;
  const intent = useRef<Intent | null>(null);
  const operation = useRef<Operation | null>(null);
  const pending = useRef(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { releasePreview, stopPreview, listen, playingId, loadingId, getPreviewAudio } =
    useMusicLibraryPreview({
      target: () => intent.current,
      assertCurrent: (target) => assertCurrent(target),
      pauseMain: () => current.current.pause(),
      setError,
    });
  const cancel = useCallback(() => {
    intent.current?.controller.abort();
    intent.current = null;
    operation.current = null;
    releasePreview();
  }, [releasePreview]);
  const close = () => {
    cancel();
    setAnchor(null);
    stopPreview();
    setError(null);
  };
  useEffect(() => {
    setAnchor(null);
    stopPreview();
    return cancel;
  }, [state.session, stopPreview, cancel]);
  const assertCurrent = (target: Intent) => {
    target.controller.signal.throwIfAborted();
    if (
      intent.current !== target ||
      current.current.session !== target.session ||
      !current.current.commands.isCurrent(target.context, 'temporal') ||
      target.session.getSnapshot().snapshot.workspace.aggregateId !== target.aggregateId
    )
      throw new Error(translate('gallery.videoReview.musicChanged'));
  };
  const submit = async (selection: ReviewMusicSelection) => {
    const target = intent.current;
    if (!target || pending.current) return;
    pending.current = true;
    setError(null);
    stopPreview();
    try {
      assertCurrent(target);
      if (target.session.uploadAudio) {
        await current.current.flushAdvanced();
        assertCurrent(target);
        const clipId = 'audio-' + crypto.randomUUID();
        await target.session.uploadAudio({
          kind: 'audio',
          lane: target.lane,
          clipId,
          at: target.resultStart,
          end: target.resultEnd,
          drawer: true,
          signal: target.controller.signal,
          assertCurrent: () => assertCurrent(target),
          ...(selection.kind === 'file' ? { file: selection.file } : { libraryId: selection.id }),
        });
        if (intent.current === target) {
          const clip = target.session
            .getSnapshot()
            .document.advancedContent.audio[target.lane].find((item) => item.id === clipId);
          if (clip) current.current.audio.onPublished?.(clip.assetId);
          current.current.audio.setSelectedId(clipId, target.lane, target.context);
          close();
        }
        return;
      }
      const active =
        retainedMusicOperation(operation.current, selection) ??
        createMusicOperation(target, selection, assertCurrent, () => ({
          sourceDuration: target.context.scope.sourceDuration,
          flushAdvanced: current.current.flushAdvanced,
        }));
      operation.current = active;
      const asset = await active.attachment.run();
      assertCurrent(target);
      await restoreAttachedMusic(target, active.clipId, asset.assetId);
      assertCurrent(target);
      current.current.audio.onPublished?.(asset.assetId);
      current.current.audio.setSelectedId(active.clipId, target.lane, target.context);
      close();
    } catch (failure) {
      if (intent.current === target && !target.controller.signal.aborted)
        setError(musicFailureMessage(failure));
      throw failure;
    } finally {
      pending.current = false;
    }
  };
  return {
    open: (trigger: HTMLElement, lane: ReviewAudioLane = 'music') => {
      if (current.current.busy || !current.current.canStart() || pending.current) return;
      const latest = current.current;
      const context = latest.commands.capture();
      if (!context) return;
      const source = reviewCommandInsertion(context, 'source');
      const result = reviewCommandInsertion(context, 'result');
      if (!source || !result) return;
      const sourceRange = reviewInsertionTarget(source.time, source.range);
      const resultRange = reviewInsertionTarget(result.time, result.range);
      latest.commands.admit(context, () => {
        if (current.current.busy || pending.current) return;
        close();
        intent.current = {
          context,
          session: latest.session,
          aggregateId: latest.session.getSnapshot().snapshot.workspace.aggregateId,
          lane,
          sourceStart: sourceRange?.start ?? source.time,
          sourceEnd: sourceRange?.end ?? null,
          resultStart: resultRange?.start ?? result.time,
          resultEnd: resultRange?.end ?? null,
          controller: new AbortController(),
        };
        setAnchor(trigger);
      });
    },
    drawer: anchor
      ? {
          anchor,
          lane: intent.current?.lane ?? ('music' as ReviewAudioLane),
          onClose: close,
          onSelect: (id: string) => submit({ kind: 'library', id }),
          onUpload: (file: File) => submit({ kind: 'file', file }),
          onPreview: listen,
          onStopPreview: stopPreview,
          onRetry: operation.current ? () => submit(operation.current!.selection) : undefined,
          playingId,
          loadingId,
          getPreviewAudio,
          error,
          unavailable: (item: MediaLibraryItem) => {
            const reason = reviewAudioRestriction(item);
            return reason ? admissionMessage(reason) : null;
          },
        }
      : null,
  };
}

type ImportTarget = Pick<Intent, 'aggregateId' | 'session' | 'resultStart' | 'resultEnd' | 'lane'>;
async function hasDurableMusicClip(target: ImportTarget, clipId: string, assetId: string) {
  const saved = await readVideoWorkspace(target.aggregateId);
  return !!saved && reviewWorkspaceHasAudioClip(saved.workspace, clipId, assetId);
}

export async function commitMusicClip<T extends ImportTarget>(args: {
  target: T;
  clipId: string;
  assetId: string;
  duration: number;
  sourceDuration: number;
  assertCurrent(target: T): void;
  assertCommit?: () => void;
  flushAdvanced(): Promise<void>;
}) {
  const { target, clipId, assetId, duration, assertCurrent } = args;
  assertCurrent(target);
  await args.flushAdvanced();
  assertCurrent(target);
  if (await hasDurableMusicClip(target, clipId, assetId)) {
    await target.session.reload();
    assertCurrent(target);
    return;
  }
  assertCurrent(target);
  const snapshot = target.session.getSnapshot();
  const before = snapshot.document.advancedContent;
  if (before.audio[target.lane].some((clip) => clip.id === clipId))
    throw new Error(translate('gallery.videoReview.musicChanged'));
  const map = createReviewTimeMap(args.sourceDuration, snapshot.document.edits);
  const segments = [...map.getSegments()];
  const audioTimeline = buildReviewAudioTimeMap(
    args.sourceDuration,
    snapshot.document.edits,
    segments
  );
  const placement = reviewMusicPlacement(
    target.resultStart,
    Math.min(target.resultEnd ?? map.getDuration(), map.getDuration()),
    target.lane === 'music'
      ? projectReviewVoiceover(before.audio.music, audioTimeline ?? segments, 'fill')
      : []
  );
  if (
    target.resultEnd !== null &&
    placement.end < Math.min(target.resultStart + duration, target.resultEnd)
  )
    throw new Error(translate('gallery.videoReview.musicNoSpace'));
  const clip = {
    binding: 'timeline' as const,
    ...importedAudioClip(assetId, duration, placement.start, placement.end),
    id: clipId,
    timeDomain: 'result' as const,
  };
  try {
    await target.session.commitDurable(
      {
        id: crypto.randomUUID(),
        at: Date.now(),
        target: 'advancedContent',
        before,
        after: {
          ...before,
          audio:
            target.lane === 'voiceover'
              ? {
                  ...before.audio,
                  voiceoverSegments: before.audio.voiceoverSegments ?? segments,
                  voiceover: [
                    ...before.audio.voiceover.map((item) =>
                      anchorReviewVoiceover(
                        item,
                        audioTimeline ?? before.audio.voiceoverSegments ?? segments
                      )
                    ),
                    clip,
                  ],
                }
              : {
                  ...before.audio,
                  ...((clip.sourceAnchor || clip.freezePlacement) && !before.audio.voiceoverSegments
                    ? { voiceoverSegments: segments }
                    : {}),
                  music: [...before.audio.music, clip],
                },
        },
      },
      ...(args.assertCommit ? ([args.assertCommit] as const) : ([] as const))
    );
  } catch (failure) {
    if (await hasDurableMusicClip(target, clipId, assetId)) await target.session.reload();
    throw failure;
  }
}

/** Preview owns exactly one native audio node, URL and stale-read generation. */
function useMusicLibraryPreview(args: {
  target(): Intent | null;
  assertCurrent(target: Intent): void;
  pauseMain(): void;
  setError(message: string | null): void;
}) {
  const connection = useContext(ReviewAudioContext);
  const preview = useRef<{ node: HTMLAudioElement; url: string } | null>(null);
  const previewGeneration = useRef(0);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const getPreviewAudio = useCallback(() => preview.current?.node ?? null, []);
  const releasePreview = useCallback(() => {
    previewGeneration.current += 1;
    const active = preview.current;
    preview.current = null;
    if (active) {
      active.node.pause();
      active.node.removeAttribute('src');
      active.node.load();
      URL.revokeObjectURL(active.url);
    }
  }, []);
  const stopPreview = useCallback(() => {
    releasePreview();
    setPlayingId(null);
    setLoadingId(null);
  }, [releasePreview]);
  const listen = async (id: string) => {
    stopPreview();
    const target = args.target();
    if (!target) return;
    const generation = previewGeneration.current;
    args.pauseMain();
    setLoadingId(id);
    args.setError(null);
    try {
      const source = connection
        ? await connection.preview(id)
        : (await readLibraryAudioBindingSource(id)).file;
      if (generation !== previewGeneration.current || args.target() !== target) return;
      args.assertCurrent(target);
      const reason = reviewAudioRestriction({ mimeType: source.type, size: source.size });
      if (reason) throw new UnsupportedAudioFileError(reason);
      const url = 'url' in source ? source.url : URL.createObjectURL(source);
      const node = new Audio(url);
      preview.current = { node, url };
      node.onended = () => {
        if (generation === previewGeneration.current) stopPreview();
      };
      node.onerror = () => {
        if (generation === previewGeneration.current) {
          stopPreview();
          args.setError(translate('gallery.videoReview.musicFailed'));
        }
      };
      await node.play();
      if (generation !== previewGeneration.current) {
        node.pause();
        return;
      }
      setPlayingId(id);
      setLoadingId(null);
    } catch (failure) {
      if (generation === previewGeneration.current) {
        stopPreview();
        args.setError(
          failure instanceof UnsupportedAudioFileError
            ? admissionMessage(failure.reason)
            : translate('gallery.videoReview.musicFailed')
        );
      }
      throw failure;
    }
  };
  return { releasePreview, stopPreview, listen, playingId, loadingId, getPreviewAudio };
}
