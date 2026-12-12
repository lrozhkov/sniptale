import { expect, it, vi } from 'vitest';
import { createReviewAgent } from './review-agent';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';

it('renews a single idle lease and refuses expired, recycled and stale identities', async () => {
  vi.useFakeTimers();
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:test',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { width: 640, height: 360, duration: 50, size: 10, mimeType: 'video/webm' },
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      history: [],
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
    },
    draft: null,
  });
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
    agent.configure({ paused: true });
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
    const pending = call({ type: 'review.next', connectionId: next, waitMs: 500 });
    vi.advanceTimersByTime(500);
    await expect(pending).resolves.toMatchObject({ assignment: null, signal: 0 });
  } finally {
    agent.detach();
    vi.useRealTimers();
    await session.dispose();
  }
});
