import { expect, it, vi } from 'vitest';
import { createReviewAgent } from '../../composition/video-review/review-agent';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';

import { projectReview, reviewCommand } from './project-review';
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';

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

async function setup() {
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

  const tasks = projectReview(agent);
  await call(attach);
  const presence = tasks.presence()!.id;
  const connectionId = agent.getSnapshot()!.id;
  const apply = (input: unknown) =>
    tasks.apply(reviewCommand.parse({ kind: 'review', presence, input }));
  const id = crypto.randomUUID();
  await apply({
    type: 'write',
    id,
    before: null,
    after: { id, text: 'task', anchor: { kind: 'project' } },
    revision: 0,
    auto: true,
  });
  const job = () => session.getSnapshot().snapshot.workspace.advanced.ui.review!.jobs[0]!;
  function basis() {
    const { id, revision, sent, created } = job();
    return { type: 'action', id, revision, sent, created };
  }
  return {
    tasks,
    agent,
    apply,
    basis,
    attach,
    call,
    connectionId,
    job,
    async close() {
      agent.detach();
      await session.dispose();
    },
  };
}

it('rejects a stale user action without replacing a newer task', async () => {
  const { basis, apply, job, close } = await setup();
  try {
    const previous = basis();
    await apply({ ...previous, action: { kind: 'withdraw' } });
    await expect(apply({ ...previous, action: { kind: 'remove' } })).rejects.toThrow(
      'stale-review'
    );
    expect(job().state).toBe('draft');
  } finally {
    await close();
  }
});

it('accepts clarification only on the same assignment', async () => {
  const { basis, apply, job, call, connectionId, close } = await setup();
  try {
    await call({ type: 'review.next', connectionId, waitMs: 0 });
    const previous = basis();
    const action = { kind: 'clarification', text: 'change' };
    await apply({ ...previous, action });
    await apply({ ...previous, action });
    expect(job().messages).toHaveLength(2);
    await apply({ ...basis(), action: { kind: 'stop' } });
    await expect(apply({ ...previous, action })).rejects.toThrow('stale-review');
  } finally {
    await close();
  }
});

it('refuses a retired connection', async () => {
  const { tasks, agent, apply, call, attach, connectionId, close } = await setup();
  try {
    expect(tasks.presence()?.id).not.toBe(connectionId);
    expect(tasks.presence()).not.toHaveProperty('requestId');
    agent.detach();
    await call({ ...attach, requestId: crypto.randomUUID() });
    await expect(apply({ type: 'detach' })).rejects.toThrow('review-closed');
    expect(agent.health().client).toBe('codex');
    expect(
      reviewCommand.safeParse({
        kind: 'review',
        presence: tasks.presence()?.id,
        input: { type: 'configure', change: { delivery: 'automatic' } },
      }).success
    ).toBe(false);
  } finally {
    await close();
  }
});
import { connectedReviewControls } from './project-review';
it('publishes the current lease and sends only actions on that assignment', async () => {
  const { tasks, apply, close } = await setup();
  try {
    const send = vi.fn().mockResolvedValue(null);
    const client = connectedReviewControls(null, send);
    const { controls } = client;
    const notify = vi.fn();
    const stop = controls.subscribe(notify);
    const intent = vi.fn();
    const off = controls.onIntent(intent);
    controls.target('active');
    off();
    controls.target('active');
    expect(intent).toHaveBeenCalledOnce();
    const presence = tasks.presence()!;
    client.replace(presence);
    client.replace(presence);
    expect(notify).toHaveBeenCalledOnce();
    expect(controls.getSnapshot()).toEqual(presence);
    controls.configure({ paused: true });
    controls.detach();
    expect(send).toHaveBeenCalledTimes(2);
    const input = {
      type: 'action' as const,
      id: 'x',
      sent: 0,
      created: 0,
      revision: 1,
      action: { kind: 'retry' as const },
    };
    const admitted = vi.fn();
    await controls.change(presence.id, input, admitted);
    expect(admitted).toHaveBeenCalledOnce();
    stop();
    client.replace(null);
    await expect(controls.change(presence.id, input)).rejects.toThrow('review-closed');
    await apply({ type: 'configure', change: { paused: true, auto: false, retry: 1 } });
    expect(tasks.presence()).toMatchObject({ paused: true, auto: false });
    await apply({ type: 'detach' });
    expect(tasks.presence()).toBeNull();
  } finally {
    await close();
  }
});
