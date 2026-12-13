import { z } from 'zod';
import type { ReviewAgent } from './review-agent';
import { reviewInput } from './review-write';
type Connection = NonNullable<ReturnType<ReviewAgent['getSnapshot']>>;
export type ReviewPresence = Omit<Connection, 'requestId'>;
export const reviewCommand = z.strictObject({
  kind: z.literal('review'),
  presence: z.uuid(),
  input: z.union([
    reviewInput,
    z.strictObject({ type: z.literal('detach') }),
    z.strictObject({
      type: z.literal('configure'),
      change: z.strictObject({
        auto: z.boolean().optional(),
        paused: z.boolean().optional(),
        retry: z.int().nonnegative().optional(),
      }),
    }),
  ]),
});
type Command = z.infer<typeof reviewCommand>;
export function projectReview(agent: ReviewAgent) {
  let lease: string | undefined;
  let id = crypto.randomUUID();
  function presence(): ReviewPresence | null {
    const connection = agent.getSnapshot();
    if (!connection) return null;
    if (connection.id !== lease) {
      lease = connection.id;
      id = crypto.randomUUID();
    }
    const { client, auto, paused, delivery, retry, expired } = connection;
    return { id, client, auto, paused, delivery, retry, ...(expired ? { expired } : {}) };
  }
  async function apply({ presence: expected, input }: Command) {
    if (presence()?.id !== expected || !lease) throw Error('review-closed');
    if (input.type === 'detach') return agent.detach();
    if (input.type === 'configure') {
      const { auto, paused, retry } = input.change;
      return agent.configure({
        ...(auto !== undefined ? { auto } : {}),
        ...(paused !== undefined ? { paused } : {}),
        ...(retry !== undefined ? { retry } : {}),
      });
    }
    await agent.change(lease, input);
  }
  return { presence, apply };
}

export type ReviewControls = Pick<
  ReviewAgent,
  'onIntent' | 'target' | 'subscribe' | 'configure' | 'detach' | 'change'
> & {
  getSnapshot(): ReviewPresence | null;
};

export function connectedReviewControls(
  initial: ReviewPresence | null,
  send: (change: Command) => Promise<unknown>
) {
  let active = initial;
  const listeners = new Set<() => void>();
  const intentions = new Set<Parameters<ReviewAgent['onIntent']>[0]>();
  const controls: ReviewControls = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => active,
    onIntent(listener) {
      intentions.add(listener);
      return () => {
        intentions.delete(listener);
      };
    },
    target(intent) {
      for (const callback of intentions) callback(intent);
    },
    configure(change) {
      if (active)
        void send({
          kind: 'review',
          presence: active.id,
          input: { type: 'configure', change },
        }).catch(() => undefined);
    },
    detach() {
      if (active)
        void send({ kind: 'review', presence: active.id, input: { type: 'detach' } }).catch(
          () => undefined
        );
    },
    async change(presence, input, admitted) {
      if (!presence || presence !== active?.id) throw Error('review-closed');
      await send({ kind: 'review', presence, input });
      admitted?.();
    },
  };
  return {
    controls,
    replace(next: ReviewPresence | null) {
      if (JSON.stringify(next) === JSON.stringify(active)) return;
      active = next;
      for (const listener of listeners) listener();
    },
  };
}
