import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { projectEvents } from './project-events';
import { connectedReview, projectView } from './connected-session';
import type { OutputContext } from './agent-output';

it('keeps the authoritative history on conflict and lets the client retry after local reload', async () => {
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 2, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  session.setAutosaveEnabled(false);
  const events = projectEvents(session, vi.fn());
  vi.stubGlobal('location', { origin: 'http://127.0.0.1' });
  const view = projectView(
    {
      resource: { session, file: new File(['video'], 'review.webm') },
      exporter: { index: { duration: 2 } },
    } as unknown as OutputContext,
    events.capture()
  )!;
  const submit = vi.fn().mockRejectedValueOnce(Error('conflict'));
  const video = vi.fn().mockResolvedValue('ready');
  const client = connectedReview(
    {
      projectId: 'recording:r',
      generation: 'first',
      media: { url: '/original/x', size: 5, type: 'video/webm' },
      view,
    },
    submit,
    vi.fn(),
    video,
    vi.fn().mockResolvedValue({ previews: [] })
  );
  const local = client.resource.session;
  try {
    video.mockResolvedValueOnce('data:image/png;base64,YQ==');
    const cover = await local.readProjectCover!();
    expect(cover?.type).toBe('image/png');
    expect(cover?.size).toBe(1);
    expect(video).toHaveBeenLastCalledWith('first', view.version, { kind: 'project-cover' });
    video.mockResolvedValueOnce('data:text/html;base64,YQ==');
    expect(await local.readProjectCover!()).toBeUndefined();
    const subscriber = vi.fn();
    const unsubscribe = local.subscribe(subscriber);
    expect(client.version()).toBe(view.version);
    expect(client.sequence()).toBe(view.sequence);
    client.replace(view);
    expect(subscriber).not.toHaveBeenCalled();
    expect(await client.resource.video!.call({ kind: 'video-status' })).toBe('ready');
    expect(client.resource.video!.version()).toBe(view.version);
    await local.voice!.run(null, new AbortController().signal, [], vi.fn(), vi.fn());
    await expect(local.reload()).rejects.toThrow('unavailable');
    const original = local.getSnapshot().document.advancedContent;
    const stage = () =>
      local.stageAutosave(
        'content',
        () => ({
          change: { kind: 'content', content: local.getSnapshot().document.advancedContent },
          acknowledge: vi.fn(),
          fail: vi.fn(),
        }),
        { delay: 5000 }
      );
    stage();
    const newer = { ...original, actionsEnabled: false };
    await session.applyEditorChange({ kind: 'content', content: newer }, () => true);
    const packet = events.update(view.sequence)!;
    expect(() => client.receive({ ...packet, from: -1 })).toThrow('missed-event');
    client.receive(packet);
    client.receive(packet);
    expect(subscriber).toHaveBeenCalledOnce();
    unsubscribe();
    await expect(local.drainAutosave()).rejects.toThrow('conflict');
    expect(local.getSnapshot().error).toBe('conflict');
    video.mockClear();
    expect(await local.readProjectCover!()).toBeUndefined();
    expect(video).not.toHaveBeenCalled();
    expect(session.getSnapshot().error).toBeNull();
    await expect(client.resource.video!.call({ kind: 'video-status' })).rejects.toThrow('conflict');
    await expect(
      local.voice!.run(null, new AbortController().signal, [], vi.fn(), vi.fn())
    ).rejects.toThrow('conflict');
    await local.reload();
    expect(local.getSnapshot().error).toBeNull();
    expect(local.getSnapshot().document.advancedContent.actionsEnabled).toBe(false);
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    expect(session.getSnapshot().dirty).toBe(true);
    submit.mockResolvedValueOnce({ ...events.capture(), checkpoint: null });
    stage();
    await local.drainAutosave();
    expect(submit.mock.calls[1]?.[1]).toBe(events.version());
    client.replace({ ...view, sequence: packet.sequence + 1, pendingOriginal: true });
    expect(local.hasPendingOriginal()).toBe(true);
    expect(local.getCheckpointExitReceipt()).toBeNull();
  } finally {
    events.unsubscribe();
    await local.dispose();
    video.mockClear();
    expect(await local.readProjectCover!()).toBeUndefined();
    expect(video).not.toHaveBeenCalled();
    await session.dispose();
    vi.unstubAllGlobals();
  }
});
