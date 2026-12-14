import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import { createGalleryAgentSession } from './agent-session';
import { createAgentOutput, type OutputContext } from './agent-output';
import { afterEach, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => ({ probe: vi.fn(), encode: vi.fn() }));
vi.mock('../../workflows/video-review/freeze-frame', () => ({ probeReviewVideo: io.probe }));
vi.mock('../../workflows/video-review/export-lifecycle', () => ({
  exportReviewedVideo: io.encode,
}));
afterEach(() => vi.resetAllMocks());

it('bounds preview work, rejects stale bytes and releases cancelled or expired snapshots', async () => {
  const { session } = createTextTakeBatchFixture();
  const context = {
    resource: { session },
    exporter: { index: { duration: 40 } },
  } as unknown as OutputContext;
  const output = createAgentOutput(() => context);
  const start = (end = 3) =>
    output.preview.start({
      type: 'preview.range',
      mode: 'video',
      start: 0,
      end,
      version: 'v',
      requestId: crypto.randomUUID(),
    });
  expect(() => start(11)).toThrow('invalid-range');
  expect(() => start(0)).toThrow('invalid-range');
  expect(io.encode).not.toHaveBeenCalled();
  const release = vi.fn();
  const file = new Blob(['video']);
  const deferred = Promise.withResolvers<{ file: Blob; release: () => void }>();
  io.encode.mockReturnValueOnce(deferred.promise);
  const first = start();
  expect(() => start()).toThrow('busy');
  expect(io.encode).toHaveBeenCalledWith(
    expect.objectContaining({
      destination: 'preview',
      selection: { kind: 'range', start: 0, end: 3, result: { start: 0, end: 3 } },
    })
  );
  output.status(first.jobId, true);
  deferred.resolve({ file, release });
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(output.status(first.jobId, false).state).toBe('cancelled');
  expect(release).toHaveBeenCalledTimes(1);
  io.encode.mockResolvedValue({ file, release });
  io.probe.mockResolvedValue({ duration: 3, audio: false, samples: [0, 1.5, 2.96] });
  async function ready() {
    const job = start();
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    const status = output.preview.status(job.jobId, false)!;
    expect(status.preview).toMatchObject({ bytes: 5, mix: 'absent' });
    expect(status).not.toHaveProperty('file');
    return status.preview!;
  }
  try {
    const preview = await ready();
    await expect(output.preview.read(preview.uri, () => {})).resolves.toMatchObject({
      blob: btoa('video'),
    });
    await expect(output.preview.read('sniptale://preview/other', () => {})).rejects.toThrow(
      'unknown-resource'
    );
    let reads = 0;
    await expect(
      output.preview.read(preview.uri, () => {
        if (++reads === 2) output.preview.validate('new');
      })
    ).rejects.toThrow('unknown-resource');
    const next = await ready();
    vi.spyOn(Date, 'now').mockReturnValue(next.expiresAt);
    await expect(output.preview.read(next.uri, () => output.preview.validate('v'))).rejects.toThrow(
      'unknown-resource'
    );
    expect(release).toHaveBeenCalledTimes(3);
  } finally {
    output.close();
    vi.restoreAllMocks();
    await session.dispose();
  }
});

it('allows a manual change to invalidate a running preview before publication', async () => {
  const { session } = createTextTakeBatchFixture();
  session.getSnapshot().snapshot.workspace.advanced.ui.mode = 'advanced';
  const context = {
    resource: { session },
    exporter: {
      index: {
        duration: 40,
        outputCodecs: { mp4: ['avc'], webm: ['vp9'] },
        outputAudioCodecs: { mp4: 'opus', webm: 'opus' },
      },
    },
  } as unknown as OutputContext;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const gate = Promise.withResolvers<{ file: Blob; release: () => void }>();
  io.encode.mockReturnValueOnce(gate.promise);
  const release = vi.fn();
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    const jobId = crypto.randomUUID();
    await agent.execute({
      type: 'preview.range',
      version,
      requestId: jobId,
      start: 0,
      end: 3,
      mode: 'video',
    });
    const { signal, renderSettings } = io.encode.mock.calls[0]![0];
    expect(renderSettings.format).toBe('webm');
    expect(agent.canEdit(true)).toBe(true);
    expect(agent.canEdit()).toBe(false);
    const enabled = session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom;
    await session.setTrackControls([['zoom', !enabled]], () => true);
    expect(signal.aborted).toBe(true);
    gate.resolve({ file: new Blob(['late']), release });
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    const status = await agent.execute({ type: 'export.status', jobId });
    expect(status).toMatchObject({ state: 'failed', error: 'stale' });
    expect(status).not.toHaveProperty('preview');
  } finally {
    gate.resolve({ file: new Blob(), release });
    agent.close();
    await session.dispose();
  }
});
