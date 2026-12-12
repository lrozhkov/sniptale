import { z } from 'zod';
const sequence = z.int().nonnegative();
export const reviewMessageSchema = z.strictObject({
  role: z.enum(['question', 'answer', 'clarification', 'summary', 'problem']),
  text: z.string().trim().min(1).max(4000),
});
const job = z.strictObject({
  id: z.string().min(1).max(256),
  created: sequence,
  revision: sequence,
  state: z.enum(['draft', 'queued', 'working', 'question', 'check', 'done']),
  sent: sequence,
  completed: sequence,
  messages: z.array(reviewMessageSchema).max(512),
  applied: z.array(z.uuid()).max(512),
  lastTime: z.number().nonnegative().optional(),
  missing: z.boolean().optional(),
  uncertain: z.boolean().optional(),
});
export const reviewLedgerSchema = z
  .strictObject({
    clock: sequence,
    jobs: z.array(job).max(10000),
  })
  .refine(
    ({ clock, jobs }) =>
      new Set(jobs.map((entry) => entry.id)).size === jobs.length &&
      jobs.filter((entry) => entry.state === 'working').length <= 1 &&
      jobs.every(
        (entry) => Math.max(entry.created, entry.sent, entry.completed, entry.revision) <= clock
      )
  );
export type ReviewLedger = z.infer<typeof reviewLedgerSchema>;
export type ReviewJob = ReviewLedger['jobs'][number];
