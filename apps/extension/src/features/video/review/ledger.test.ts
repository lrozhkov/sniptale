import { expect, it } from 'vitest';
import { reviewLedgerSchema, type ReviewLedger } from './ledger';
import { reviewDraft } from './jobs';

it('rejects imported duplicate task identities and parallel claims', () => {
  const ledger: ReviewLedger = { clock: 0, jobs: [] };
  const first = reviewDraft(ledger, 'a');
  const second = reviewDraft(ledger, 'b');
  first.state = 'working';
  expect(reviewLedgerSchema.safeParse(ledger).success).toBe(true);
  second.state = 'working';
  expect(reviewLedgerSchema.safeParse(ledger).success).toBe(false);
  second.state = 'draft';
  second.id = first.id;
  expect(reviewLedgerSchema.safeParse(ledger).success).toBe(false);
});
