import { durationOf } from '../../features/video/review/document';
import { z } from 'zod';
import { advanceReviewJob, reviewDraft } from '../../features/video/review/jobs';
import { parseReviewAnnotation } from '../../features/video/review/validation';
type Session = ReturnType<
  typeof import('../../workflows/video-review/session').createVideoReviewSession
>;
const counter = z.int().nonnegative();
export const reviewInput = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('write'),
    id: z.uuid(),
    after: z.unknown(),
    before: z.unknown(),
    revision: counter,
    auto: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('action'),
    id: z.string().min(1).max(256),
    revision: counter,
    created: counter,
    sent: counter,
    action: z.union([
      z.strictObject({ kind: z.enum(['submit', 'withdraw', 'retry', 'stop', 'reopen', 'remove']) }),
      z.strictObject({
        kind: z.enum(['clarification', 'answer']),
        text: z.string().trim().min(1).max(4000),
      }),
    ]),
  }),
]);
export type ReviewInput = z.infer<typeof reviewInput>;
export function writeReviewTask(
  session: Session,
  input: ReviewInput,
  check: () => boolean,
  admitted?: () => void
) {
  return session.changeReview((ledger, document) => {
    if (!check()) throw Error('review-closed');
    if (input.type === 'action') {
      const entry = ledger.jobs.find((job) => job.id === input.id);
      const note = document.annotations.find((item) => item.id === input.id);
      if (!entry || !note) throw Error('stale-review');
      const same =
        input.action.kind === 'clarification' &&
        entry.state === 'working' &&
        entry.sent === input.sent &&
        entry.created === input.created;
      advanceReviewJob(
        ledger,
        input.id,
        same ? entry.revision : input.revision || entry.revision,
        input.action
      );
      admitted?.();
      if (input.action.kind === 'remove')
        return {
          id: crypto.randomUUID(),
          at: Date.now(),
          target: 'annotation',
          before: note,
          after: null,
        };
      return undefined;
    }
    const state = session.getSnapshot();
    const duration = durationOf(state.document, state.snapshot.workspace.source);
    const before = parseReviewAnnotation(input.before, duration);
    const after = parseReviewAnnotation(input.after, duration);
    if (!after || (!before && input.before !== null) || after.id !== (before?.id ?? input.id))
      throw Error('invalid');
    if (before) {
      const entry = ledger.jobs.find((job) => job.id === before.id);
      if (
        !entry ||
        !['draft', 'check'].includes(entry.state) ||
        (input.revision && input.revision !== entry.revision)
      )
        throw Error('stale-review');
      entry.state = 'draft';
      delete entry.missing;
      delete entry.uncertain;
      entry.revision = ++ledger.clock;
    } else {
      const entry = reviewDraft(ledger, input.id);
      if (input.auto) advanceReviewJob(ledger, input.id, entry.revision, { kind: 'submit' });
    }
    return { id: input.id, at: Date.now(), target: 'annotation', before, after };
  });
}

/** Public identity changes on attach. A browser never gets the agent's lease or attach request. */
