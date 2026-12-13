import { z } from 'zod';
import { parseVoiceProviderSelection } from '@sniptale/runtime-contracts/voice-input';
import { parseAudioRecognitionOptions, parseReviewSpeechTarget } from '../../contracts/ai/audio';
import { parseReviewTextDocument } from '../../features/video/review/text-validation';
import {
  prepareReviewRecognition,
  runReviewRecognition,
  applyReviewRecognition,
  reviewRecognitionWasApplied,
  type ReviewRecognitionJob,
  type ReviewRecognitionProposal,
} from '../../workflows/video-review/recognition';

const request = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('start'),
    approved: z.unknown(),
    target: z.unknown(),
    recognition: z.unknown().optional(),
    grouping: z.enum(['sentences', 'sentences-pauses']),
    selection: z
      .strictObject({ start: z.number().nonnegative(), end: z.number().positive() })
      .optional(),
  }),
  z.strictObject({
    type: z.literal('apply'),
    id: z.uuid(),
    mode: z.enum(['add', 'replace']),
    document: z.unknown(),
  }),
  z.strictObject({ type: z.literal('discard'), id: z.uuid() }),
]);

/** Retain the source, completed chunks and write receipt on the owning session only. */
export function projectRecognition(
  session: ReturnType<
    typeof import('../../workflows/video-review/session').createVideoReviewSession
  >,
  source: () => import('../../workflows/video-review/original-source').ReviewOriginal
) {
  let previous: ReviewRecognitionJob | undefined;
  let proposal: ReviewRecognitionProposal | undefined;
  let accepted = false;
  function view() {
    if (!proposal) return null;
    const {
      job: { id, relatedIds, target },
      document,
      receipt,
    } = proposal;
    return {
      remote: true as const,
      job: { id, relatedIds, target },
      document,
      receipt: !!receipt,
      accepted,
    };
  }
  async function run(
    raw: unknown,
    signal: AbortSignal,
    progress: (done: number, total: number) => void
  ) {
    const input = request.parse(raw);
    if (input.type === 'start') {
      if (proposal?.receipt && !accepted) {
        if (!(await reviewRecognitionWasApplied(session, proposal, signal))) throw Error('stale');
        accepted = true;
        return;
      }
      const approved = parseVoiceProviderSelection(input.approved);
      const target = parseReviewSpeechTarget(input.target);
      const recognition = parseAudioRecognitionOptions(input.recognition);
      if (!target || !approved || (input.recognition && !recognition)) throw Error('invalid');
      const file = source();
      if ('url' in file) throw Error('invalid');
      const job = await prepareReviewRecognition(
        session,
        target,
        approved.modelId,
        approved.approvedProviderId,
        signal,
        {
          grouping: input.grouping,
          approvedSelection: approved,
          ...(target.kind === 'original'
            ? {
                original: {
                  file,
                  sourceAssetId: session.getSnapshot().snapshot.workspace.sourceAssetId,
                },
              }
            : {}),
          ...(input.selection ? { selection: input.selection } : {}),
          ...(recognition ? { recognition } : {}),
          ...(previous && !proposal ? { previous } : {}),
        }
      );
      accepted = false;
      previous = job;
      proposal = undefined;
      proposal = await runReviewRecognition(session, job, signal, progress);
      return;
    }
    if (!proposal || proposal.job.id !== input.id) throw Error('stale');
    if (input.type === 'discard') {
      if (proposal.receipt && !accepted) throw Error('stale');
      proposal = undefined;
      previous = undefined;
      return;
    }
    if (accepted) return;
    if (!proposal.receipt) {
      const document = parseReviewTextDocument(input.document);
      if (!document?.fragments.length) throw Error('invalid');
      proposal.document = document;
    }
    await applyReviewRecognition(session, proposal, signal, input.mode);
    accepted = true;
  }
  return { run, view };
}
export type RecognitionView = ReturnType<ReturnType<typeof projectRecognition>['view']>;
