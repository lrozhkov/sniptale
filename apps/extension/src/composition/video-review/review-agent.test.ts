import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { expect, it, vi } from 'vitest';
import { createReviewAgent } from './review-agent';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';

import { advanceReviewJob, reviewDraft } from '../../features/video/review/jobs';
import { parseVideoWorkspace } from '../persistence/review-workspaces/parser';

function initial() {
  return {
    workspace: {
      aggregateId: 'recording:test',
      sourceAssetId: 'source',
      formatVersion: 1 as const,
      source: { width: 640, height: 360, duration: 50, size: 10, mimeType: 'video/webm' },
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      history: [],
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
    },
    draft: null,
  };
}

it('renews a single idle lease and refuses expired, recycled and stale identities', async () => {
  vi.useFakeTimers();
  const session = createVideoReviewSession(initial());
  const agent = createReviewAgent(session);
  const version = crypto.randomUUID();

  const attach = {
    type: 'review.attach' as const,
    version,
    client: 'codex' as const,
    requestId: crypto.randomUUID(),
  };
  const call = (request: Parameters<typeof agent.execute>[0]) =>
    agent.execute(request, () => version);
  try {
    await expect(call({ ...attach, version: crypto.randomUUID() })).rejects.toThrow('stale');
    await call(attach);
    const connectionId = agent.getSnapshot()!.id;
    const read = { type: 'review.read' as const, connectionId };
    vi.advanceTimersByTime(90000);
    await expect(call(read)).resolves.toMatchObject({ connectionId, assignment: null });
    vi.advanceTimersByTime(60000);
    await expect(call(attach)).resolves.toMatchObject({ connectionId });
    expect(() => agent.guardDirect(connectionId)).not.toThrow();
    expect(() => agent.guardDirect(crypto.randomUUID())).toThrow('review-closed');
    agent.configure({ paused: true });
    expect(() => agent.guardDirect(connectionId)).toThrow('review-required');
    await expect(call({ ...attach, resume: true })).resolves.toMatchObject({ paused: false });
    expect(() => agent.guard(undefined)).toThrow('review-required');
    vi.advanceTimersByTime(120001);
    expect(agent.getSnapshot()).toMatchObject({ expired: true, paused: true, auto: false });
    await expect(call(read)).rejects.toThrow('review-closed');
    await expect(call(attach)).rejects.toThrow('review-closed');
    await call({ ...attach, requestId: crypto.randomUUID() });
    await expect(call(read)).rejects.toThrow('review-closed');
    const replacement = { ...attach, requestId: crypto.randomUUID() };
    const previous = agent.getSnapshot()!.id;
    await call({ type: 'review.detach', connectionId: previous });
    await call(replacement);
    vi.setSystemTime(Date.now() + 120001);
    await expect(call(replacement)).rejects.toThrow('review-closed');
    await call({ ...attach, requestId: crypto.randomUUID() });
    const next = agent.getSnapshot()!.id;
    const request = { type: 'review.next' as const, connectionId: next, waitMs: 500 };
    const pending = call(request);
    vi.advanceTimersByTime(500);
    await expect(pending).resolves.toMatchObject({ assignment: null, signal: 0 });
    const waiting = call(request);
    const heartbeat = (delivery: string) =>
      agent.heartbeat({ connectionId: next, delivery }, () => version);
    heartbeat('automatic');
    const immediate = call(request);
    const observed = vi.fn();
    void Promise.all([waiting, immediate]).then(observed);
    await vi.advanceTimersByTimeAsync(0);
    expect(observed).toHaveBeenCalledWith([
      expect.objectContaining({ assignment: null, wakeIdle: true }),
      expect.objectContaining({ assignment: null, wakeIdle: true }),
    ]);
    heartbeat('wait');
    const resumed = call(request).then(observed);
    await vi.advanceTimersByTimeAsync(499);
    expect(observed).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await resumed;
    expect(observed).toHaveBeenCalledTimes(2);
  } finally {
    agent.detach();
    vi.useRealTimers();
    await session.dispose();
  }
});

it('delivers saved work once across an offline wait, manual reconnect and renewed automatic delivery', async () => {
  const session = createVideoReviewSession(initial(), {
    readVideoWorkspace: vi.fn(),
    saveVideoWorkspaceAdvanced: vi.fn(),
    saveVideoWorkspaceDraft: vi.fn(),
    commitVideoWorkspace: vi.fn(),
    moveVideoWorkspaceHistory: vi.fn(),
    saveVideoWorkspaceSnapshot: async (args) => {
      const workspace = parseVideoWorkspace(args.workspace)!;
      return { workspace: { ...workspace, revision: args.expectedRevision + 1 }, draft: null };
    },
  });
  const agent = createReviewAgent(session);
  const version = crypto.randomUUID();
  const call = (request: Parameters<typeof agent.execute>[0]) =>
    agent.execute(request, () => version);
  const attach = {
    type: 'review.attach' as const,
    version,
    client: 'codex' as const,
    requestId: crypto.randomUUID(),
  };
  try {
    await call(attach);
    const connectionId = agent.getSnapshot()!.id;
    const next = { type: 'review.next' as const, connectionId, waitMs: 30000 };
    const link = (delivery: string) => agent.heartbeat({ connectionId, delivery }, () => version);
    const pending = call(next);
    link('offline');
    await expect(pending).resolves.toMatchObject({ paused: true, assignment: null });
    const submit = (id: string) =>
      session.changeReview((ledger) => {
        const task = reviewDraft(ledger, id);
        advanceReviewJob(ledger, task.id, task.revision, { kind: 'submit' });
        return {
          id: crypto.randomUUID(),
          at: 1,
          target: 'annotation',
          before: null,
          after: { id, text: 'Task', anchor: { kind: 'project' } },
        };
      });
    await submit('first');
    await expect(call(next)).resolves.toMatchObject({ signal: 0, paused: true, assignment: null });
    await expect(call({ type: 'review.list' })).resolves.toMatchObject({
      tasks: [{ state: 'queued', noteId: 'first' }],
    });
    agent.configure({ retry: 1 });
    expect(link('automatic')).toMatchObject({ retry: 1, signal: 2, wakeIdle: true });
    expect(() => agent.guardDirect(connectionId)).toThrow('review-required');
    const change = session.changeReview.bind(session);
    let duringClaim = -1;
    const spy = vi.spyOn(session, 'changeReview').mockImplementationOnce((...args) => {
      duringClaim = link('automatic').signal;
      return change(...args);
    });
    const claim = await call(next);
    spy.mockRestore();
    expect(duringClaim).toBe(0);
    if (!('assignment' in claim) || !claim.assignment) throw new Error('claim required');
    expect(claim.assignment.text).toBe('Task');
    expect(() => agent.guardDirect(connectionId)).toThrow('review-required');
    expect(link('denied').assignment).toBeNull();
    const review = {
      connectionId,
      noteId: claim.assignment.noteId,
      revision: claim.assignment.revision,
    };
    const finish = {
      type: 'review.resolve' as const,
      version,
      requestId: crypto.randomUUID(),
      review,
      outcome: 'summary' as const,
      text: 'Done',
    };
    await expect(call(finish)).rejects.toThrow('stale-review');
    link('automatic');
    await expect(call(next)).resolves.toEqual(claim);
    await expect(call(finish)).resolves.toMatchObject({ assignment: null, signal: 0 });
    await expect(call({ type: 'review.list' })).resolves.toMatchObject({
      tasks: [{ state: 'done', messages: [{ text: 'Done' }] }],
    });
    await submit('second');
    expect(link('automatic').signal).toBe(0);
    const second = await call(next);
    if (!('assignment' in second) || !second.assignment) throw new Error('second claim required');
    expect(second.assignment.noteId).toBe('second');
    await call({
      ...finish,
      requestId: crypto.randomUUID(),
      review: { connectionId, noteId: 'second', revision: second.assignment.revision },
    });
    await expect(call(next)).resolves.toMatchObject({ signal: 0, assignment: null });
    await submit('third');
    const signal = link('automatic').signal;
    expect(signal).toBeGreaterThan(0);
    await submit('fourth');
    await session.changeReview((ledger) => {
      const job = ledger.jobs.find((item) => item.id === 'third')!;
      advanceReviewJob(ledger, job.id, job.revision, { kind: 'withdraw' });
      return undefined;
    });
    expect(link('unknown').signal).toBe(signal);
    expect(link('automatic').signal).toBe(signal);
    const third = await call(next);
    if (!('assignment' in third) || !third.assignment) throw new Error('third claim required');
    expect(third.assignment.noteId).toBe('fourth');
    await call({
      ...finish,
      requestId: crypto.randomUUID(),
      review: { connectionId, noteId: 'fourth', revision: third.assignment.revision },
    });
    link('wait');
    const idle = call(next);
    await call({ type: 'review.detach', connectionId });
    await expect(idle).rejects.toThrow('review-closed');
  } finally {
    agent.detach();
    await session.dispose();
  }
});

it.each([true, false])(
  'identifies the clock in listed task contexts (sequence %s)',
  async (sequence) => {
    const session = createVideoReviewSession(initial());
    const state = session.getSnapshot();
    const anchors = [
      { kind: 'point', time: 12 },
      { kind: 'range', start: 8, end: 12 },
    ] as const;
    vi.spyOn(session, 'getSnapshot').mockReturnValue({
      ...state,
      document: {
        ...state.document,
        ...(sequence ? { sequence: sequenceFixture(16) } : {}),
        annotations: anchors.map((anchor, i) => ({ id: 'task-' + i, text: 'Task', anchor })),
      },
    });
    const agent = createReviewAgent(session);
    try {
      await expect(agent.execute({ type: 'review.list' }, () => 'version')).resolves.toMatchObject({
        tasks: anchors.map((anchor) => ({
          context: { ...anchor, timeDomain: sequence ? 'result' : 'source' },
        })),
      });
    } finally {
      agent.detach();
      await session.dispose();
    }
  }
);
