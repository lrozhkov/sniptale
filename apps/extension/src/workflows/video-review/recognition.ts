import { sequenceSpeechClocks } from '../../features/video/review/montage/audio';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { originalSpeechRanges } from '../../features/video/review/montage/material-time';
import { readReviewSequenceMaterial } from './source';
import type { VoiceProviderSelection } from '@sniptale/runtime-contracts/voice-input';
import {
  validAudioInputDuration,
  type AudioRecognitionOptions,
  type ReviewSpeechTarget,
} from '../../contracts/ai/audio';
import {
  createReviewTextDocument,
  reviewTextOrigins,
  type ReviewTextDocument,
} from '../../features/video/review/text-document';
import { parseReviewTextDocument } from '../../features/video/review/text-validation';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewVoiceover } from '../../features/video/review/voiceover-edits';
import {
  extractReviewSpeechWav,
  planReviewSpeechChunks,
  reviewSpeechWavIsSilent,
} from './speech-audio';
import { runReviewSpeechJob } from '../audio-jobs/client';
import {
  getReviewSpeechClip,
  getReviewSpeechTarget,
  reviewSpeechGeometry,
  reviewSpeechScope,
  type ReviewSpeechSession,
} from './speech-publication';
import { reviewSpeechPhrases } from './speech-transcription';
import type { ReviewOperation } from '../../features/video/review/types';

import {
  recognitionFragments,
  reviewRecognitionPhrases,
  type RecognitionChunk,
  type ReviewRecognitionGrouping,
} from './recognition-text';
export type { ReviewRecognitionGrouping } from './recognition-text';

/** Disposable completed chunks permit explicit retries, never hidden paid requests or durable text writes. */
export interface ReviewRecognitionJob {
  id: string;
  identity: string;
  workspaceId: string;
  workspaceRevision: number;
  geometry: string;
  documentBasis: string;
  target: ReviewSpeechTarget;
  occurrenceId?: string;
  sourceAssetId?: string;
  modelId: string;
  approvedProviderId: string;
  approvedSelection?: VoiceProviderSelection;
  grouping: ReviewRecognitionGrouping;
  recognition?: AudioRecognitionOptions;
  source: string | Blob;
  ranges: Array<{ start: number; end: number }>;
  chunks: RecognitionChunk[];
  relatedIds: string[];
}

/** Proposed text is editable independently of the captured accepted-document basis. */
export interface ReviewRecognitionProposal {
  job: ReviewRecognitionJob;
  document: ReviewTextDocument;
  receipt?: Extract<ReviewOperation, { target: 'advancedContent' }>;
  receiptBaseRevision?: number;
}

function textBasis(session: ReviewSpeechSession) {
  return JSON.stringify(
    session.getSnapshot().document.advancedContent.text ?? createReviewTextDocument()
  );
}

function mountedOriginal(
  session: ReviewSpeechSession,
  target: ReviewSpeechTarget,
  occurrenceId?: string
) {
  const sequence = session.getSnapshot().document.sequence;
  if (!sequence || target.kind !== 'original') {
    if (occurrenceId !== undefined) throw new Error('invalid-request');
    return;
  }
  const clocks = sequenceSpeechClocks(sequence);
  const id = occurrenceId ?? (clocks.size === 1 ? [...clocks.keys()][0] : undefined);
  const original = id && clocks.get(id);
  if (!id || !original) throw new Error('stale');
  return { ...original, occurrenceId: id };
}

function scopeDuration(session: ReviewSpeechSession) {
  const state = session.getSnapshot();
  return state.document.sequence
    ? sequenceDuration(state.document.sequence, state.document.advancedContent.audio)
    : state.snapshot.workspace.source.duration;
}

/** Recognition depends on sample identity and placement; playback gain never changes the captured speech. */
function recognitionGeometry(
  session: ReviewSpeechSession,
  target: ReviewSpeechTarget,
  occurrenceId?: string
) {
  const mounted = mountedOriginal(session, target, occurrenceId);
  if (mounted) return JSON.stringify(mounted);
  if (target.kind === 'original') return reviewSpeechGeometry(session, target);
  const clip = getReviewSpeechClip(session, target.clipId);
  return JSON.stringify([
    target,
    {
      id: clip.id,
      assetId: clip.assetId,
      timelineStart: clip.timelineStart,
      sourceOffset: clip.sourceOffset,
      duration: clip.duration,
      tempo: clip.tempo ?? 1,
      sourceAnchor: clip.sourceAnchor ?? null,
      dormant: clip.dormant ?? false,
    },
    session.getSnapshot().document.edits,
  ]);
}

function assertRecognitionBasis(session: ReviewSpeechSession, job: ReviewRecognitionJob) {
  if (
    session.getSnapshot().snapshot.workspace.aggregateId !== job.workspaceId ||
    recognitionGeometry(session, job.target, job.occurrenceId) !== job.geometry ||
    textBasis(session) !== job.documentBasis
  )
    throw new Error('stale');
}

function recognitionRanges(
  session: ReviewSpeechSession,
  target: ReviewSpeechTarget,
  selection?: { start: number; end: number },
  mounted?: ReturnType<typeof mountedOriginal>
) {
  const state = session.getSnapshot();
  const duration = scopeDuration(session);
  if (
    selection &&
    (target.kind !== 'original' ||
      !Number.isFinite(selection.start) ||
      !Number.isFinite(selection.end) ||
      selection.start < 0 ||
      selection.end <= selection.start ||
      selection.end > duration)
  )
    throw new Error('invalid-request');
  if (mounted)
    return selection
      ? originalSpeechRanges(mounted.segments, selection)
      : [{ start: 0, end: mounted.source.duration }];
  const map = buildReviewTimeMap(duration, state.document.edits);
  if (target.kind === 'voiceover' && getReviewSpeechClip(session, target.clipId).dormant) return [];
  const ranges =
    target.kind === 'original'
      ? [{ start: selection?.start ?? 0, end: selection?.end ?? duration }]
      : projectReviewVoiceover([getReviewSpeechClip(session, target.clipId)], map).map((slice) => ({
          start: slice.sourceOffset,
          end: slice.sourceOffset + slice.duration * (slice.playbackRate ?? 1),
        }));
  if (target.kind !== 'original') return ranges;
  const continuous: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const previous = continuous.at(-1);
    if (previous && Math.abs(previous.end - range.start) < 1e-7) previous.end = range.end;
    else continuous.push(range);
  }
  return continuous;
}

/** Freezes source/text, saves the whole intended buffer once, then prepares original native intervals independently of Cuts. */
export async function prepareReviewRecognition(
  session: ReviewSpeechSession,
  target: ReviewSpeechTarget,
  modelId: string,
  approvedProviderId: string,
  signal: AbortSignal,
  options: {
    occurrenceId?: string;
    original?: { file: Blob; sourceAssetId: string };
    selection?: { start: number; end: number };
    grouping?: ReviewRecognitionGrouping;
    recognition?: AudioRecognitionOptions;
    previous?: ReviewRecognitionJob;
    approvedSelection?: VoiceProviderSelection;
  } = {}
): Promise<ReviewRecognitionJob> {
  signal.throwIfAborted();
  if (!modelId.trim() || !approvedProviderId.trim()) throw new Error('invalid-request');
  const mounted = mountedOriginal(session, target, options.occurrenceId);
  const source = mounted?.source ?? getReviewSpeechTarget(session, target);
  if (
    target.kind === 'original' &&
    !mounted &&
    (!options.original || options.original.sourceAssetId !== source.assetId)
  )
    throw new Error('stale');
  const ranges = recognitionRanges(session, target, options.selection, mounted);
  if (!ranges.length) throw new Error('invalid-request');
  if (options.recognition && ranges.length !== 1) throw new Error('invalid-request');
  if (options.recognition && !validAudioInputDuration(ranges[0]!.end - ranges[0]!.start))
    throw new Error('too-large');
  const geometry = recognitionGeometry(session, target, mounted?.occurrenceId);
  const documentBasis = textBasis(session);
  const grouping = options.grouping ?? 'sentences-pauses';
  const identity = JSON.stringify([
    session.getSnapshot().snapshot.workspace.aggregateId,
    geometry,
    documentBasis,
    modelId,
    approvedProviderId,
    grouping,
    options.selection,
    options.recognition,
    options.approvedSelection,
  ]);
  const saved = await session.saveBuffered();
  signal.throwIfAborted();
  const previous = options.previous?.identity === identity ? options.previous : undefined;
  let audio = previous?.source;
  if (!audio && mounted) {
    if (
      geometry !== recognitionGeometry(session, target, mounted.occurrenceId) ||
      documentBasis !== textBasis(session)
    )
      throw new Error('stale');
    if (!mounted.source.mediaId) throw new Error('stale');
    const material = await readReviewSequenceMaterial(
      mounted.source.mediaId,
      signal,
      mounted.source
    );
    signal.throwIfAborted();
    if ('url' in material.file) throw new Error('invalid-request');
    audio = material.file;
  }
  const job: ReviewRecognitionJob = {
    id: previous?.id ?? crypto.randomUUID(),
    identity,
    workspaceId: saved.workspace.aggregateId,
    workspaceRevision: saved.workspace.revision,
    geometry,
    documentBasis,
    target: structuredClone(target),
    modelId,
    approvedProviderId,
    ...(options.approvedSelection
      ? { approvedSelection: structuredClone(options.approvedSelection) }
      : {}),
    grouping,
    ...(options.recognition ? { recognition: structuredClone(options.recognition) } : {}),
    ...(mounted
      ? { occurrenceId: mounted.occurrenceId, sourceAssetId: mounted.source.assetId }
      : {}),
    source: audio ?? (target.kind === 'original' ? options.original!.file : source.assetId),
    ranges,
    chunks: previous?.chunks ?? [],
    relatedIds: [],
  };
  assertRecognitionBasis(session, job);
  job.relatedIds = (session.getSnapshot().document.advancedContent.text?.fragments ?? [])
    .filter(
      (fragment) =>
        reviewTextOrigins(fragment).length > 0 &&
        reviewTextOrigins(fragment).every(
          (origin) =>
            origin.kind === target.kind &&
            (target.kind === 'original'
              ? origin.occurrenceId === job.occurrenceId
              : origin.clipId === target.clipId) &&
            ranges.some((range) => origin.start >= range.start && origin.end <= range.end)
        )
    )
    .map((fragment) => fragment.id);
  if (!previous)
    for (const [range, interval] of ranges.entries()) {
      const chunks = options.recognition
        ? [interval]
        : await planReviewSpeechChunks(job.source, [interval], signal);
      job.chunks.push(...chunks.map((chunk) => ({ ...chunk, range })));
    }
  signal.throwIfAborted();
  assertRecognitionBasis(session, job);
  return job;
}

/** Completed chunks remain disposable for explicit retry; nothing is written until Apply. */
export async function runReviewRecognition(
  session: ReviewSpeechSession,
  job: ReviewRecognitionJob,
  signal: AbortSignal,
  onProgress?: (completed: number, total: number) => void
): Promise<ReviewRecognitionProposal> {
  for (const chunk of job.chunks) {
    signal.throwIfAborted();
    assertRecognitionBasis(session, job);
    const state = session.getSnapshot();
    if (state.dirty || state.snapshot.workspace.revision !== job.workspaceRevision)
      throw new Error('stale');
    if (!chunk.result) {
      const result = await runReviewSpeechJob(
        {
          type: 'start',
          operation: 'transcription',
          requestId: crypto.randomUUID(),
          modelId: job.modelId,
          approvedProviderId: job.approvedProviderId,
          ...(job.approvedSelection ? { approvedSelection: job.approvedSelection } : {}),
          ...(job.recognition ? { recognition: job.recognition } : {}),
          scope: {
            ...reviewSpeechScope(session, job.target, chunk.start, chunk.end),
            ...(job.sourceAssetId ? { assetId: job.sourceAssetId } : {}),
          },
        },
        {
          signal,
          prepareInput: async (active) => {
            const wav = await extractReviewSpeechWav(job.source, chunk.start, chunk.end, active);
            return (await reviewSpeechWavIsSilent(wav, active)) ? null : wav;
          },
        }
      );
      signal.throwIfAborted();
      assertRecognitionBasis(session, job);
      if (result.type !== 'transcript') throw new Error('invalid-response');
      reviewSpeechPhrases(result.result, chunk.start, chunk.end);
      chunk.result = structuredClone(result.result);
    }
    onProgress?.(
      job.chunks.filter((entry) => entry.result !== undefined).length,
      job.chunks.length
    );
  }
  signal.throwIfAborted();
  assertRecognitionBasis(session, job);
  const document = parseReviewTextDocument({
    version: 1,
    fragments: recognitionFragments(
      job,
      reviewRecognitionPhrases(job.chunks, job.grouping),
      job.target.kind === 'voiceover'
        ? projectReviewVoiceover(
            [getReviewSpeechClip(session, job.target.clipId)],
            buildReviewTimeMap(scopeDuration(session), session.getSnapshot().document.edits)
          )
        : []
    ),
  });
  if (!document) throw new Error('too-large');
  return { job, document };
}

/** Canonical recovery precedes any flush and preserves unrelated uncommitted editor actions. */
export async function reviewRecognitionWasApplied(
  session: ReviewSpeechSession,
  proposal: ReviewRecognitionProposal,
  signal: AbortSignal
): Promise<boolean> {
  signal.throwIfAborted();
  if (session.getSnapshot().snapshot.workspace.aggregateId !== proposal.job.workspaceId)
    throw new Error('stale');
  if (!proposal.receipt || proposal.receiptBaseRevision === undefined) return false;
  const accepted = await session.recoverDurableOperation(
    proposal.receipt,
    proposal.receiptBaseRevision,
    { kind: 'text' }
  );
  signal.throwIfAborted();
  return accepted;
}

/** One explicit durable history operation; retrying its acknowledgement never repeats recognition. */
export async function applyReviewRecognition(
  session: ReviewSpeechSession,
  proposal: ReviewRecognitionProposal,
  signal: AbortSignal,
  mode: 'add' | 'replace' = 'add'
): Promise<void> {
  signal.throwIfAborted();
  const job = proposal.job;
  if (session.getSnapshot().snapshot.workspace.aggregateId !== job.workspaceId)
    throw new Error('stale');
  if (await reviewRecognitionWasApplied(session, proposal, signal)) return;
  assertRecognitionBasis(session, job);
  const before = structuredClone(session.getSnapshot().document.advancedContent);
  // Canonical authority confirmed absence at this receipt's attempted revision above. Keep its accepted text intent,
  // and refresh only unrelated content so a buffered gain edit cannot trap a failed Apply.
  if (proposal.receipt) {
    const text = proposal.receipt.after.text;
    if (!text) throw new Error('stale');
    proposal.receipt = {
      ...proposal.receipt,
      before,
      after: { ...before, text },
    };
  } else {
    const related = new Set(mode === 'replace' ? job.relatedIds : []);
    const text = parseReviewTextDocument({
      version: 1,
      fragments: [
        ...(before.text?.fragments ?? []).filter((fragment) => !related.has(fragment.id)),
        ...proposal.document.fragments,
      ],
    });
    if (!text) throw new Error('too-large');
    proposal.receipt = {
      id: crypto.randomUUID(),
      at: Date.now(),
      target: 'advancedContent',
      before,
      after: { ...before, text },
    };
  }
  await session.commitDurable(proposal.receipt, (revision) => {
    proposal.receiptBaseRevision = revision;
  });
}
