import { projectSpeech } from '../../features/video/review/montage/material-time';
import { durationOf } from '../../features/video/review/document';
import {
  addReviewTextFragment,
  createReviewTextDocument,
  type ReviewTextFragment,
  type ReviewVoiceTextSnapshot,
} from '../../features/video/review/text-document';
import { projectReviewTextFragment } from '../../features/video/review/text-projection';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { anchorReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { withVoiceoverAttachmentLock } from '../../composition/persistence/projects/voiceover-publication-lock';
import { importReviewAudio, importedAudioClip, type PreparedReviewAudio } from './audio-import';
import type { createVideoReviewSession } from './session';

type Session = ReturnType<typeof createVideoReviewSession>;

export interface ReviewTextTakeOptions {
  muteSource?: boolean;
  volume?: number;
  sourceAudioAvailable?: (() => boolean) | undefined;
  /** A direct batch shares one insertion point and optional upper bound in result seconds. */
  direct?: { at: number; end?: number | undefined; subtitles: boolean };
}

export interface ReviewTextTakePreview {
  clipId: string;
  textSnapshot: ReviewVoiceTextSnapshot;
  /** Unapplied direct speech has no authored fragment in the workspace. */
  draft?: { workspaceId: string; workspaceGeneration: string | null };
  geometry: string;
  duration: number;
  resultStart: number;
  blob: Blob;
  url: string;
  expiresAt: number;
  publication?: PreparedReviewAudio;
}

/** Source identity and edits determine the placement clock, independently of profile or capture. */
export function reviewTextTakeGeometry(session: Session): string {
  const state = session.getSnapshot();
  return JSON.stringify([
    state.snapshot.workspace.aggregateId,
    ...(state.document.sequence
      ? [
          state.document.sequence.tracks.map((track) =>
            track.clips.map((clip) => [
              clip.id,
              clip.occurrenceId,
              clip.sourceId,
              clip.start,
              clip.sourceStart,
              clip.sourceEnd,
              clip.rate,
              clip.holds,
              clip.cut?.mode,
              clip.audio?.offset,
              clip.audio?.detached,
            ])
          ),
          state.document.sequence.sources.map((item) => [item.id, item.assetId]),
          durationOf(state.document, state.snapshot.workspace.source),
        ]
      : [state.snapshot.workspace.sourceAssetId]),
    state.snapshot.workspace.source,
    state.document.edits,
  ]);
}

export function readReviewTextTakeFragment(session: Session, id: string): ReviewTextFragment {
  const fragment = session
    .getSnapshot()
    .document.advancedContent.text?.fragments.find((entry) => entry.id === id);
  if (!fragment) throw new Error('stale');
  return fragment;
}

/** Read-only capture; callers own the explicit Save or human recording gesture. */
export function captureReviewTextTakeBasis(session: Session, id: string) {
  const fragment = structuredClone(readReviewTextTakeFragment(session, id));
  if (!fragment.text.trim()) throw new Error('invalid-request');
  const state = session.getSnapshot();
  const map = buildReviewTimeMap(
    durationOf(state.document, state.snapshot.workspace.source),
    state.document.edits
  );
  const placed = projectSpeech(state.document.sequence)(fragment);
  const projection = projectReviewTextFragment(placed, map);
  const resultDuration = map.at(-1)?.resultEnd ?? 0;
  const clockLimit = placed.materialTime
    ? placed.materialTime.reduce((limit, part) => Math.max(limit, part.sourceEnd), 0)
    : resultDuration;
  if (
    projection.excludedFromResult ||
    fragment.end >
      (placed.materialTime || fragment.timeDomain !== 'source'
        ? clockLimit
        : state.snapshot.workspace.source.duration)
  )
    throw new Error('duration');
  return {
    fragment,
    geometry: reviewTextTakeGeometry(session),
    resultStart: projection.ranges[0]!.start,
    resultDuration,
  };
}

/** Every kind retains the same immutable text/placement basis; only AI retains a profile. */
export function assertReviewTextTakeBasis(
  session: Session,
  preview: Pick<ReviewTextTakePreview, 'expiresAt' | 'geometry' | 'textSnapshot' | 'draft'>
) {
  const snapshot = preview.textSnapshot;
  if (Date.now() >= preview.expiresAt || preview.geometry !== reviewTextTakeGeometry(session))
    throw new Error('stale');
  if (preview.draft) {
    const { workspace } = session.getSnapshot().snapshot;
    if (
      preview.draft.workspaceId !== workspace.aggregateId ||
      preview.draft.workspaceGeneration !== (workspace.generation ?? null) ||
      !Number.isFinite(preview.expiresAt) ||
      snapshot.kind !== 'ai' ||
      !snapshot.profile ||
      !snapshot.text.trim() ||
      snapshot.revision !== 0 ||
      snapshot.timingRevision !== 0 ||
      snapshot.timeDomain !== 'result' ||
      snapshot.start !== 0
    )
      throw new Error('stale');
    return;
  }
  const fragment = readReviewTextTakeFragment(session, snapshot.textId);
  if (
    fragment.revision !== snapshot.revision ||
    fragment.timingRevision !== snapshot.timingRevision ||
    fragment.start !== snapshot.start ||
    fragment.end !== snapshot.end ||
    fragment.timeDomain !== snapshot.timeDomain ||
    fragment.text !== snapshot.text
  )
    throw new Error('stale');
}

/** Ordinary clip publication shared by AI, microphone and Gallery, with independent byte/clip admission. */
export async function applyReviewTextTake(args: {
  session: Session;
  preview: ReviewTextTakePreview;
  signal: AbortSignal;
  filename: string;
  preparation?: NonNullable<Parameters<typeof importReviewAudio>[0]['preparation']>;
  onRetained?: (() => void) | undefined;
  options?: ReviewTextTakeOptions | undefined;
}) {
  const { session, preview, signal } = args;
  signal.throwIfAborted();
  if (preview.draft || args.options?.direct) throw new Error('invalid-request');
  const previous = preview.publication;
  if (previous) {
    const accepted = await withVoiceoverAttachmentLock(previous.assetId, async () => {
      if (await session.hasRetainedVoiceoverClip(preview.clipId, previous.assetId)) {
        args.onRetained?.();
        await previous.publish();
        return true;
      }
      if (!(await session.hasRetainedAssetReference(previous.assetId))) {
        await previous.cancel();
        delete preview.publication;
      }
      return false;
    });
    if (accepted) return;
  }
  await session.flush();
  assertReviewTextTakeBasis(session, preview);
  if (args.options?.muteSource && !args.options.sourceAudioAvailable?.())
    throw new Error('invalid-request');
  const workspaceId = session.getSnapshot().snapshot.workspace.aggregateId;
  const preparation =
    args.preparation ??
    (preview.publication
      ? {
          assetId: preview.publication.assetId,
          prepare: async () => preview.publication!,
        }
      : undefined);
  await importReviewAudio({
    file: new File([preview.blob], args.filename, { type: preview.blob.type }),
    signal,
    ...(preparation ? { preparation } : {}),
    requiredReview: { aggregateId: workspaceId, clipId: preview.clipId },
    assertCurrentTarget: () => assertReviewTextTakeBasis(session, preview),
    onPrepared: (prepared) => {
      preview.publication = prepared;
    },
    hasDurableReference: (assetId) => session.hasRetainedAssetReference(assetId),
    attach: (assetId, duration) => commitReviewTextTake(args, assetId, duration),
  });
}

/** This is the only authored-take history writer; playback and text neighbors remain unchanged. */
async function commitReviewTextTake(
  args: Parameters<typeof applyReviewTextTake>[0],
  assetId: string,
  duration: number
) {
  const { session, preview, signal } = args;
  signal.throwIfAborted();
  const content = prepareReviewTextTakeContent(
    session,
    [{ preview, assetId, duration }],
    args.options
  );
  try {
    await session.commitDurable({
      id: crypto.randomUUID(),
      at: Date.now(),
      target: 'advancedContent',
      ...content,
    });
  } catch (error) {
    if (await session.hasRetainedVoiceoverClip(preview.clipId, assetId).catch(() => false))
      args.onRetained?.();
    throw error;
  }
  args.onRetained?.();
}

/** Shared take geometry and mute assembly; callers retain transaction/publication ownership. */
export function prepareReviewTextTakeContent(
  session: Session,
  entries: readonly { preview: ReviewTextTakePreview; assetId: string; duration: number }[],
  options?: ReviewTextTakeOptions
) {
  for (const { preview } of entries) assertReviewTextTakeBasis(session, preview);
  const state = session.getSnapshot();
  const before = state.document.advancedContent;
  if (
    !entries.length ||
    before.audio.voiceover.length + entries.length > 512 ||
    (options?.muteSource &&
      (!options.sourceAudioAvailable?.() ||
        (before.audio.original.mutes?.length ?? 0) + entries.length > 512))
  )
    throw new Error('invalid-request');
  const map = buildReviewTimeMap(
    durationOf(state.document, state.snapshot.workspace.source),
    state.document.edits
  );
  const end = map.at(-1)?.resultEnd ?? 0;
  const direct = options?.direct;
  const limit = direct?.end ?? end;
  let cursor = direct?.at;
  let text = direct?.subtitles ? (before.text ?? createReviewTextDocument()) : undefined;
  const textIds = new Set(before.text?.fragments.map((fragment) => fragment.id));
  const ids = new Set(before.audio.voiceover.map((clip) => clip.id));
  const clips = entries.map(({ preview, assetId, duration }) => {
    const start = cursor ?? preview.resultStart;
    const stop = start + duration;
    if (
      !Number.isFinite(preview.duration) ||
      !Number.isFinite(duration) ||
      !Number.isFinite(start) ||
      Math.abs(duration - preview.duration) > 0.001 ||
      // Allow only floating point noise when adding adjacent result-time intervals.
      stop > limit + (direct ? 1e-9 : 0)
    )
      throw new Error('duration');
    if (ids.has(preview.clipId)) throw new Error('stale');
    ids.add(preview.clipId);
    const textSnapshot = structuredClone(preview.textSnapshot);
    delete textSnapshot.occurrenceId;
    if (direct) {
      if (textIds.has(textSnapshot.textId)) throw new Error('stale');
      textIds.add(textSnapshot.textId);
      textSnapshot.start = start;
      textSnapshot.end = stop;
      cursor = stop;
      if (text) {
        const added = addReviewTextFragment(text, {
          id: textSnapshot.textId,
          text: textSnapshot.text,
          start,
          end: stop,
        });
        if (!added.ok) throw new Error('invalid-request');
        text = added.document;
      }
    } else {
      const origin = readReviewTextTakeFragment(session, textSnapshot.textId).origin;
      if (state.document.sequence && origin?.kind === 'original' && origin.occurrenceId)
        textSnapshot.occurrenceId = origin.occurrenceId;
    }
    return {
      ...importedAudioClip(assetId, duration, start, end),
      // Keep the decoded duration even if end - start loses a fraction of a sample.
      ...(direct ? { duration } : {}),
      ...(options?.volume !== undefined ? { volume: options.volume } : {}),
      id: preview.clipId,
      binding: 'timeline' as const,
      timeDomain: 'result' as const,
      textSnapshot,
    };
  });
  return {
    before,
    after: {
      ...before,
      ...(text ? { text } : {}),
      audio: {
        ...before.audio,
        ...(options?.muteSource
          ? {
              original: {
                ...before.audio.original,
                mutes: [
                  ...(before.audio.original.mutes ?? []),
                  ...entries.map(({ preview }) => ({
                    id: direct ? `mute-${preview.clipId}` : crypto.randomUUID(),
                    kind: 'take' as const,
                    clipId: preview.clipId,
                  })),
                ],
              },
            }
          : {}),
        voiceoverSegments: [...map],
        voiceover: [
          ...before.audio.voiceover.map((item) => anchorReviewVoiceover(item, map)),
          ...clips,
        ],
      },
    },
  };
}

/** Disposes audition data; current/history/recovery and ambiguous authority preserve publication claims. */
export async function cleanupReviewTextTakePreview(
  session: Session,
  preview: ReviewTextTakePreview
) {
  URL.revokeObjectURL(preview.url);
  const prepared = preview.publication;
  if (prepared)
    await withVoiceoverAttachmentLock(prepared.assetId, async () => {
      if (!(await session.hasRetainedAssetReference(prepared.assetId))) await prepared.cancel();
    });
}
