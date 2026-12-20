import { expect, it, vi } from 'vitest';
import { projectExport } from './project-export';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';

const input = { destination: 'gallery', settings: { frameRate: 30 } };
function setup(sequence = false) {
  const source = { duration: 6, width: 160, height: 90, mimeType: 'video/webm', size: 5 };
  const snapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'original',
      formatVersion: 1 as const,
      source,
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const file = new File(['video'], 'clip.webm');
  const session = createVideoReviewSession(snapshot);
  const receipt = {
    filename: file.name,
    revision: 1,
    createdAt: 1,
    mediaId: 'published',
    videoPackets: 24,
    audioPackets: 0,
    resultDuration: 6,
    audioRanges: [],
  };
  const gate = Promise.withResolvers<void>();
  const render = vi.fn(async () => {
    await gate.promise;
    return { file, receipt };
  });
  const service = projectExport(
    () => ({
      resource: {
        source,
        snapshot,
        file,
        session,
        filename: file.name,
        telemetry: null,
        url: 'blob:original',
      },
      exporter: {
        index: {
          ...(sequence
            ? {
                physical: {
                  duration: 9,
                  boundaries: [0, 9],
                  videoCodec: 'vp8' as const,
                  audioCodec: null,
                  container: 'webm' as const,
                  rotation: 0 as const,
                },
              }
            : {}),
          duration: 6,
          boundaries: [0, 6],
          videoCodec: 'vp8',
          audioCodec: null,
          container: 'webm',
          rotation: 0,
          processedVideoCodec: 'vp9',
        },
        renderSettings: { frameRate: 0 },
        checkingCodecs: false,
      },
    }),
    (v) => v === 'current',
    render
  );
  return { service, gate, render, file };
}
it('pins one export and rejects concurrent starts', async () => {
  const { service, gate, render } = setup();
  const job = service.start('current', input);
  expect(service.busy()).toBe(true);
  expect(() => service.start('current', input)).toThrow('busy');
  expect(service.status()?.id).toBe(job.id);
  gate.resolve();
  await vi.waitFor(() => expect(service.status()?.phase).toBe('ready'));
  expect(render).toHaveBeenCalledOnce();
});
it('passes physical packet boundaries to the exporter without remapping twice', async () => {
  const { service, gate, render } = setup(true);
  service.start('current', input);
  gate.resolve();
  await vi.waitFor(() => expect(service.status()?.phase).toBe('ready'));
  expect(render).toHaveBeenCalledWith(
    expect.objectContaining({
      index: expect.objectContaining({ duration: 9, boundaries: [0, 9] }),
    })
  );
  service.close();
});
it('keeps a completed file until replacement', async () => {
  const { service, gate, file } = setup();
  const { id } = service.start('current', input);
  gate.resolve();
  await vi.waitFor(() => expect(service.busy()).toBe(false));
  expect(service.file(id).file).toBe(file);
  expect(service.file(id).file).toBe(file);
  const next = service.start('current', input);
  await vi.waitFor(() => expect(service.busy()).toBe(false));
  expect(() => service.file(id)).toThrow('stale');
  expect(service.file(next.id).file).toBe(file);
  service.close();
  expect(() => service.file(next.id)).toThrow('stale');
});
it('rejects stale starts and cancellation for another job', async () => {
  const { service, render } = setup();
  expect(() => service.start('old', input)).toThrow('stale');
  expect(() => service.start('current', { ...input, path: 'x' })).toThrow();
  expect(() => service.start('current', { ...input, settings: { frameRate: 98 } })).toThrow();
  const job = service.start('current', input);
  expect(() => service.cancel('old')).toThrow('stale');
  service.cancel(job.id);
  await vi.waitFor(() => expect(service.status()?.phase).toBe('cancelled'));
  expect(render).not.toHaveBeenCalled();
});
