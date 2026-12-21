import { writeReviewTask, type ReviewInput } from './review-write';
import { createLogger } from '@sniptale/platform/observability/logger';
import { z } from 'zod';
import type { EditingRequest } from '@sniptale/runtime-contracts/video/editing';
import {
  advanceReviewJob,
  reviewOrder,
  reviewTargets,
  type ReviewLedger,
} from '../../features/video/review/jobs';
import type {
  ReviewAnchor,
  ReviewAnnotation,
  ReviewDocument,
  ReviewOperation,
} from '../../features/video/review/types';

function taskContext(
  anchor: import('../../features/video/review/types').ReviewNoteContext,
  document: ReviewDocument
) {
  return anchor.kind === 'project'
    ? anchor
    : {
        ...anchor,
        timeDomain: anchor.kind === 'element' || document.sequence ? 'result' : 'source',
      };
}
type Request = Extract<EditingRequest, { type: `review.${string}` }>;
type Attach = Extract<Request, { type: 'review.attach' }>;
type Assignment = Extract<Request, { type: 'review.resolve' }>['review'];
type Session = ReturnType<
  typeof import('../../workflows/video-review/session').createVideoReviewSession
>;
const heartbeatSchema = z.strictObject({
  connectionId: z.uuid(),
  delivery: z.enum(['wait', 'automatic', 'offline', 'denied', 'unknown']),
});
type Delivery = z.infer<typeof heartbeatSchema>['delivery'];
type Connection = {
  client: Attach['client'];
  requestId: string;
  id: string;
  paused: boolean;
  auto: boolean;
  delivery: Delivery;
  retry: number;
  expired?: boolean;
};

function unavailable(connection: Connection) {
  return connection.delivery === 'offline' || connection.delivery === 'denied';
}

/** One lease for one mounted project. Never store its capability in a workspace or backup. */
export function createReviewAgent(session: Session) {
  let active: Connection | null = null;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let deadline = 0;
  let attaching = false;
  let notice = 0;
  let notified = false;
  const claiming = new Set<string>();
  let draining: { id: string; retry: number; until: number } | undefined;
  const retired = new Set<string>();
  type Intent =
    | import('../../features/video/review/types').ReviewNoteContext
    | 'active'
    | { kind: 'compose'; anchor: ReviewAnchor; telemetryRef?: ReviewAnnotation['telemetryRef'] };
  const intentions = new Set<(intent: Intent) => void>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const callback of [...listeners]) callback();
  };
  const agentLog = createLogger({ namespace: 'agent' });
  const deliveryLog = createLogger({ namespace: 'delivery' });
  const publish = (connection: Connection | null) => {
    if (active?.id !== connection?.id) agentLog.info(connection ? 'attached' : 'detached');
    if (
      connection &&
      (connection.delivery !== active?.delivery || connection.expired !== active?.expired)
    ) {
      const code = connection.expired ? 'expired' : connection.delivery;
      if (unavailable(connection) || code === 'unknown') deliveryLog.warn(code);
      else deliveryLog.info(code);
    }
    if (connection && active && connection.retry !== active.retry) deliveryLog.info('retry');
    active = connection;
    notify();
  };
  function detach() {
    clearTimeout(expiry);
    if (active) retired.add(active.requestId);
    deadline = 0;
    notified = false;
    draining = undefined;
    publish(null);
  }
  function expire() {
    if (!active || active.expired) return;
    clearTimeout(expiry);
    retired.add(active.requestId);
    deadline = 0;
    publish({ ...active, expired: true, delivery: 'offline', paused: true, auto: false });
  }
  function renew() {
    clearTimeout(expiry);
    deadline = Date.now() + 120000;
    expiry = setTimeout(expire, 120000);
  }
  function heartbeat(raw: unknown, version: () => string) {
    const parsed = heartbeatSchema.safeParse(raw);
    if (!parsed.success) throw new Error('invalid-request');
    const { connectionId, delivery } = parsed.data;
    const connection = authorized(connectionId);
    renew();
    if (delivery !== connection.delivery) publish({ ...connection, delivery });
    const state = status(connectionId, version);
    if (claiming.has(connectionId)) return { ...state, signal: 0 };
    // Between resolve and the next claim the current turn already owns the queue.
    if (
      draining?.id === connectionId &&
      draining.retry === connection.retry &&
      Date.now() < draining.until
    )
      return { ...state, signal: 0 };
    // A wake belongs to the connection. Withdrawing the head must not enqueue a second wake.
    if (!state.signal) return state;
    if (!notified) {
      notice = Math.max(notice + 1, state.signal);
      notified = true;
    }
    return { ...state, signal: notice };
  }
  function authorized(id: string) {
    if (!active || active.id !== id || deadline <= Date.now()) throw new Error('review-closed');
    return active;
  }
  function guard(
    assignment: Assignment | undefined,
    ledger = session.getSnapshot().snapshot.workspace.advanced.ui.review,
    closing = false
  ) {
    if (!assignment) {
      if (active && !active.expired) throw new Error('review-required');
      return;
    }
    const connection = authorized(assignment.connectionId);
    const job = ledger?.jobs.find((item) => item.id === assignment.noteId);
    if (
      connection.paused ||
      unavailable(connection) ||
      job?.state !== 'working' ||
      job.revision !== assignment.revision ||
      (job.missing && !closing)
    )
      throw new Error('stale-review');
    renew();
  }
  function status(id: string, version: () => string) {
    const connection = authorized(id);
    const { snapshot, document, dirty, error, pending, saving } = session.getSnapshot();
    const ledger = snapshot.workspace.advanced.ui.review;
    const job = ledger?.jobs.find((item) => item.state === 'working');
    const note = document.annotations.find((item) => item.id === job?.id);
    const ready =
      !dirty && !error && !pending && !saving && !connection.paused && !unavailable(connection);
    const next = ready && ledger && !job ? reviewOrder(ledger)[0] : undefined;
    const automatic = connection.delivery === 'automatic';
    return {
      version: version(),
      connectionId: id,
      paused: connection.paused || unavailable(connection),
      signal: next?.sent ?? 0,
      retry: connection.retry,
      wakeIdle: automatic,
      steerBusy: false,
      waitOnly: !automatic,
      assignment:
        ready && job && note
          ? {
              connectionId: id,
              noteId: job.id,
              revision: job.revision,
              text: note.text,
              messages: job.messages,
              applied: job.applied,
              context: taskContext(note.anchor, document),
              resultSlices: reviewTargets(document, snapshot.workspace.source.duration)(note.anchor)
                .slices,
            }
          : null,
    };
  }
  async function attach(request: Attach, version: () => string) {
    if (active && deadline <= Date.now()) expire();
    if (active?.expired) {
      if (retired.has(request.requestId)) throw new Error('review-closed');
      if (request.version !== version()) throw new Error('stale');
      detach();
    }
    if (active && (active.requestId !== request.requestId || active.client !== request.client))
      throw new Error('review-in-use:' + active.client);
    if (retired.has(request.requestId)) throw new Error('review-closed');
    if (attaching) throw new Error('busy');
    if (!active) {
      if (request.version !== version()) throw new Error('stale');
      attaching = true;
      try {
        const working = session
          .getSnapshot()
          .snapshot.workspace.advanced.ui.review?.jobs.find((item) => item.state === 'working');
        if (working)
          await session.changeReview((ledger) => {
            advanceReviewJob(ledger, working.id, working.revision, { kind: 'interrupt' });
            return undefined;
          });
        version();
        const ledger = session.getSnapshot().snapshot.workspace.advanced.ui.review;
        const paused = Boolean(!request.resume && ledger && reviewOrder(ledger).length);
        renew();
        publish({
          client: request.client,
          id: crypto.randomUUID(),
          requestId: request.requestId,
          delivery: 'wait',
          paused,
          auto: false,
          retry: 0,
        });
      } finally {
        attaching = false;
      }
    } else if (active.paused && request.resume) publish({ ...active, paused: false });
    renew();
    if (!active) throw new Error('review-closed');
    return status(active.id, version);
  }
  function wait(id: string, ms: number, version: () => string) {
    return new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        listeners.delete(check);
        unsubscribe();
        resolve();
      };
      const check = () => {
        if (active?.id !== id || active.delivery !== 'wait') return finish();
        try {
          const state = status(id, version);
          if (state.assignment || state.signal || state.paused) finish();
        } catch {
          finish();
        }
      };
      const timer = setTimeout(finish, ms);
      const unsubscribe = session.subscribe(check);
      listeners.add(check);
      check();
    });
  }
  async function execute(request: Request, version: () => string) {
    if (request.type === 'review.list') {
      const { document, snapshot } = session.getSnapshot();
      const jobs = new Map(snapshot.workspace.advanced.ui.review?.jobs.map((job) => [job.id, job]));
      const resolve = reviewTargets(document, snapshot.workspace.source.duration);
      const offset = request.offset ?? 0;
      const tasks = document.annotations
        .slice(offset, offset + (request.limit ?? 20))
        .map((note) => {
          const job = jobs.get(note.id);
          const target = resolve(note.anchor);
          const missing = Boolean(job?.missing || target.missing);
          return {
            noteId: note.id,
            text: note.text,
            state: job?.state ?? 'draft',
            context: taskContext(note.anchor, document),
            missing,
            resultSlices: missing ? [] : target.slices,
            messages: job?.messages ?? [],
          };
        });
      return { version: version(), total: document.annotations.length, tasks };
    }
    if (request.type === 'review.attach') return attach(request, version);
    const id =
      request.type === 'review.resolve' ? request.review.connectionId : request.connectionId;
    authorized(id);
    if (request.type === 'review.detach') {
      detach();
      return { version: version(), detached: true };
    }
    renew();
    if (request.type === 'review.read') return status(id, version);
    if (request.type === 'review.resolve') {
      const state = session.getSnapshot();
      if (state.dirty || state.error || state.saving) throw new Error('save-required');
      await session.changeReview((ledger) => {
        guard(request.review, ledger, request.outcome !== 'question');
        if (version() !== request.version) throw new Error('stale');
        advanceReviewJob(ledger, request.review.noteId, request.review.revision, {
          kind: request.outcome,
          text: request.text,
        });
        // Bound the handoff by one lease even if the agent goes away before review.next.
        draining = { id, retry: authorized(id).retry, until: Date.now() + 120000 };
        return undefined;
      });
      return status(id, version);
    }
    if (request.waitMs) await wait(id, request.waitMs, version);
    const current = status(id, version);
    if (!current.signal) {
      if (!current.assignment && !claiming.has(id)) {
        notified = false;
        draining = undefined;
      }
      return current;
    }
    if (claiming.has(id)) throw new Error('busy');
    claiming.add(id);
    try {
      await session.changeReview((ledger) => {
        const owner = authorized(id);
        if (owner.paused || unavailable(owner)) throw new Error('review-required');
        const first = reviewOrder(ledger)[0];
        if (!first || first.sent !== current.signal) throw new Error('stale-review');
        advanceReviewJob(ledger, first.id, first.revision, { kind: 'claim' });
        return undefined;
      });
      if (active?.id === id) notified = false;
    } finally {
      claiming.delete(id);
    }
    return status(id, version);
  }
  async function commit(
    assignment: Assignment,
    requestId: string,
    basis: ReviewDocument,
    available: () => boolean,
    operation: ReviewOperation
  ) {
    await session.changeReview((ledger: ReviewLedger, document) => {
      guard(assignment, ledger);
      if (document !== basis || !available()) throw new Error('stale');
      const state = session.getSnapshot();
      if (state.error || state.dirty || state.snapshot.draft) throw new Error('save-required');
      const job = advanceReviewJob(ledger, assignment.noteId, assignment.revision, {
        kind: 'applied',
        requestId,
      });
      // Only a deletion in this exact operation may still receive a summary.
      const anchor = document.annotations.find((note) => note.id === assignment.noteId)?.anchor;
      if (
        anchor?.kind === 'element' &&
        anchor.type === 'text' &&
        operation.target === 'advancedContent' &&
        operation.before.text?.fragments.some((fragment) => fragment.id === anchor.id) &&
        !operation.after.text?.fragments.some((fragment) => fragment.id === anchor.id)
      ) {
        job.missing = true;
      }
      return { ...operation, id: requestId };
    });
  }
  return {
    execute,
    async change(expected: string | undefined, input: ReviewInput, admitted?: () => void) {
      await writeReviewTask(session, input, () => active?.id === expected, admitted);
    },
    heartbeat,
    guard,
    guardDirect(id: string) {
      const owner = authorized(id);
      const ledger = session.getSnapshot().snapshot.workspace.advanced.ui.review;
      if (
        owner.paused ||
        unavailable(owner) ||
        (ledger &&
          (reviewOrder(ledger).length || ledger.jobs.some((job) => job.state === 'working')))
      )
        throw Error('review-required');
    },
    commit,
    detach,
    onIntent(listener: (intent: Intent) => void) {
      intentions.add(listener);
      return () => {
        intentions.delete(listener);
      };
    },
    target(intent: Intent) {
      for (const callback of intentions) callback(intent);
    },
    health() {
      const jobs = session.getSnapshot().snapshot.workspace.advanced.ui.review?.jobs ?? [];
      return {
        project: true,
        client: active?.client ?? null,
        delivery: active?.expired ? 'expired' : (active?.delivery ?? null),
        paused: !!active && (active.paused || unavailable(active)),
        queued: jobs.filter((job) => job.state === 'queued').length,
        working: jobs.some((job) => job.state === 'working'),
      };
    },
    getSnapshot: () => active,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    configure(change: Partial<Pick<Connection, 'auto' | 'paused' | 'retry'>>) {
      if (active && !active.expired) publish({ ...active, ...change });
    },
  };
}
export type ReviewAgent = ReturnType<typeof createReviewAgent>;

export type ReviewControls = Pick<
  ReviewAgent,
  'onIntent' | 'target' | 'subscribe' | 'configure' | 'detach' | 'change'
> & {
  getSnapshot(): Omit<Connection, 'requestId'> | null;
};
