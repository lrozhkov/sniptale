import { expect, it, vi } from 'vitest';
import { projectExport } from './project-export';
import * as mediaIndex from '../../workflows/video-review/media-index';
import * as size from '../../workflows/video-review/estimate-size';
import { videoBitrateBudget } from '../../features/video/project/export/size-estimate';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { ReviewMaterialExportError } from '../../workflows/video-review/material-export';

const input = { destination: 'gallery', settings: { frameRate: 30 } };
function setup(sequence = false, advanced = false) {
  const state = createQuickEditAdvancedState();
  if (advanced) state.ui.mode = 'advanced';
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
      advanced: state,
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

it('routes connected material exports without requiring video codecs and preserves error codes', async () => {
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
  const png = new File(['png'], 'clip-frame-1-500.png', { type: 'image/png' });
  const renderVideo = vi.fn();
  const renderMaterial = vi
    .fn()
    .mockResolvedValueOnce({
      file: png,
      dimensions: { width: 160, height: 90 },
      receipt: {
        filename: png.name,
        revision: 1,
        createdAt: 1,
        mediaId: null,
        videoPackets: 1,
        audioPackets: 0,
        resultDuration: 0,
        audioRanges: [],
      },
    })
    .mockRejectedValueOnce(new ReviewMaterialExportError('no-audio', 'No audio'));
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
          duration: 6,
          boundaries: [0, 6],
          videoCodec: 'vp8',
          audioCodec: null,
          container: 'webm',
          rotation: 0,
        },
        renderSettings: { frameRate: 0 },
        checkingCodecs: false,
      },
    }),
    (v) => v === 'current',
    renderVideo,
    renderMaterial
  );

  const frameJob = service.start('current', {
    destination: 'download',
    material: { kind: 'frame', time: 1.5 },
  });
  await vi.waitFor(() => expect(service.status()?.phase).toBe('ready'));
  expect(renderVideo).not.toHaveBeenCalled();
  expect(renderMaterial).toHaveBeenCalledWith(
    expect.objectContaining({
      material: { kind: 'frame', time: 1.5 },
    })
  );
  expect(service.file(frameJob.id).file).toBe(png);

  service.start('current', {
    destination: 'download',
    material: { kind: 'audio', scope: 'full' },
  });
  await vi.waitFor(() => expect(service.status()?.phase).toBe('failed'));
  expect(service.status()?.errorCode).toBe('no-audio');
  service.close();
});

it('carries the explicit AV1 setting into connected export and rejects an incompatible container', async () => {
  const { service, gate, render } = setup();
  const settings = { ...input.settings, codec: 'av1', quality: 'HIGH', format: 'webm' };
  expect(() =>
    service.start('current', { ...input, settings: { ...settings, format: 'mp4' } })
  ).toThrow();
  expect(service.busy()).toBe(false);
  service.start('current', { ...input, settings });
  gate.resolve();
  await vi.waitFor(() => expect(service.status()?.phase).toBe('ready'));
  expect(render).toHaveBeenCalledWith(expect.objectContaining({ renderSettings: settings }));
});

it('admits only bounded browser intents for video and never takes a caller-supplied bitrate', async () => {
  const { service, gate, render } = setup();
  const target = { preset: 'size', targetBytes: 345678 };
  for (const intent of [
    { preset: 'size' },
    { ...target, targetBytes: 0 },
    { ...target, targetBytes: 8 * 1024 ** 3 + 1 },
    { preset: 'compact', targetBytes: 10 },
    { provider: 'server' },
    { provider: 'desktop' },
    { provider: 'unknown' },
    { ...target, secret: 'unknown' },
  ]) {
    expect(() => service.start('current', { ...input, render: intent })).toThrow();
    await expect(
      service.query({ action: 'codecs', settings: input.settings, render: intent })
    ).rejects.toThrow();
  }
  expect(() =>
    service.start('current', {
      destination: 'download',
      material: { kind: 'frame', time: 0 },
      render: target,
    })
  ).toThrow();
  expect(() =>
    service.start('current', { ...input, settings: { ...input.settings, videoBitrate: 1 } })
  ).toThrow();
  expect(() => service.start('stale', { ...input, render: target })).toThrow('stale');
  expect(render).not.toHaveBeenCalled();
  service.start('current', { ...input, render: target });
  gate.resolve();
  await vi.waitFor(() => expect(service.status()?.phase).toBe('ready'));
  expect(render).toHaveBeenCalledWith(
    expect.objectContaining({ render: target, renderSettings: input.settings })
  );
});

it('derives the connected VBR profile from its own clock for codec probes and sampling', async () => {
  const { service } = setup(false, true);
  const supported = vi
    .spyOn(mediaIndex, 'supportedReviewVideoCodecs')
    .mockImplementation(async (format) => (format === 'webm' ? ['vp9'] : []));
  const estimate = vi.spyOn(size, 'estimateReviewExportSize').mockResolvedValue({
    bytes: 250000,
    lowerBytes: 200000,
    upperBytes: 310000,
    sampledSeconds: 2,
  });
  const profile = { settings: { frameRate: 30 }, render: { preset: 'size', targetBytes: 245000 } };
  try {
    await expect(service.query({ action: 'codecs', ...profile })).resolves.toEqual({
      webm: ['vp9'],
      mp4: [],
    });
    const bitrate = videoBitrateBudget(245000, 6, 0);
    expect(supported).toHaveBeenCalledWith(
      'webm',
      expect.objectContaining({ bitrate, fps: 30, variableOnly: true })
    );
    await expect(service.query({ action: 'estimate', ...profile })).resolves.toMatchObject({
      bytes: 250000,
    });
    expect(estimate).toHaveBeenCalledWith(
      expect.objectContaining({
        renderSettings: { frameRate: 30, format: 'webm', codec: 'vp9', videoBitrate: bitrate },
      })
    );
    await expect(
      service.query({ action: 'estimate', ...profile, render: { preset: 'size', targetBytes: 1 } })
    ).rejects.toThrow('unsupported');
    expect(estimate).toHaveBeenCalledOnce();
  } finally {
    estimate.mockRestore();
    supported.mockRestore();
  }
});
