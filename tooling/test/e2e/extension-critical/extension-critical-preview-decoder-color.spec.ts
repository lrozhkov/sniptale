import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { enableGpuPreviewProof } from '../support/gpu-preview-proof';
import { startHostServer } from '../support/host-server';

enableGpuPreviewProof();

test('native VP8 playback keeps the canonical colors and PTS without copying decoded planes', async ({
  page,
}) => {
  const bundle = await build({
    stdin: {
      contents: [
        "export { Input, BlobSource, ALL_FORMATS, VideoSampleSink } from 'mediabunny';",
        "export { createReviewDecodedSampleSink } from '" +
          "./apps/extension/src/workflows/video-review/decoded-video-sample';",
        "export { createPreviewSourceProvider } from './apps/extension/src/workflows/video/preview-source';",
        "export { createGpuPreviewRenderer } from '" +
          "./apps/extension/src/features/video/composition/canvas/gpu-preview';",
      ].join('\n'),
      resolveDir: process.cwd(),
    },
    define: { 'import.meta.env': JSON.stringify({ VITE_SNIPTALE_PREPARED_PREVIEW: '1' }) },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
  });
  const bytes = await readFile(new URL('../fixtures/review-vp8-opus.webm', import.meta.url));
  const host = await startHostServer();
  try {
    await page.goto(host.origin);
    const result = await page.evaluate(
      async ({ js, encoded }) => {
        const code = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }));
        const media = new Blob([Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0))], {
          type: 'video/webm',
        });
        const url = URL.createObjectURL(media);
        const sdk = await import(code);
        const input = new sdk.Input({
          formats: sdk.ALL_FORMATS,
          source: new sdk.BlobSource(media),
        });
        const gpu = await sdk.createGpuPreviewRenderer();
        const provider = sdk.createPreviewSourceProvider();
        const signal = new AbortController().signal;
        const copyTo = VideoFrame.prototype.copyTo;
        let copies = 0;
        VideoFrame.prototype.copyTo = function (...args) {
          copies++;
          return copyTo.apply(this, args);
        };
        const pixels = async (frame: VideoFrame) => {
          const size = { width: frame.displayWidth, height: frame.displayHeight };
          const bitmap = await gpu.render({
            output: size,
            logical: size,
            signal,
            layers: [
              {
                source: frame,
                rect: { x: 0, y: 0, ...size },
                inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
              },
            ],
          });
          try {
            const target = new OffscreenCanvas(size.width, size.height);
            const context = target.getContext('2d')!;
            context.drawImage(bitmap, 0, 0);
            return context.getImageData(0, 0, size.width, size.height).data;
          } finally {
            bitmap.close();
          }
        };
        try {
          const track = await input.getPrimaryVideoTrack();
          const config = await track.getDecoderConfig();
          const canonical = sdk.createReviewDecodedSampleSink(
            new sdk.VideoSampleSink(track),
            signal,
            config
          );
          const measurements = [];
          for (const time of [0.2, 0.6, 1.2]) {
            const before = copies;
            const reference = await canonical.getSample(time);
            const referenceCopies = copies - before;
            const start = copies;
            const lease = await provider.acquire([{ id: 'video', url, time }], signal);
            const playbackCopies = copies - start;
            const binding = lease.bindings.get('video');
            const a = reference.toVideoFrame();
            const b = binding.source.toVideoFrame();
            try {
              const first = await pixels(a),
                second = await pixels(b);
              let error = 0,
                colored = 0;
              for (let i = 0; i < first.length; i++)
                error = Math.max(error, Math.abs(first[i]! - second[i]!));
              for (let i = 0; i < first.length; i += 4)
                if (Math.abs(first[i]! - first[i + 2]!) > 16) colored++;
              measurements.push({
                error,
                colored,
                referenceCopies,
                playbackCopies,
                timestamp: reference.timestamp,
                represented: binding.timestamp,
                color: b.colorSpace.matrix,
              });
            } finally {
              a.close();
              b.close();
              reference.close();
              lease.release();
            }
          }
          return { codec: config.codec, tagged: !!config.colorSpace?.matrix, measurements };
        } finally {
          VideoFrame.prototype.copyTo = copyTo;
          provider.dispose();
          gpu?.dispose();
          input.dispose();
          URL.revokeObjectURL(url);
          URL.revokeObjectURL(code);
        }
      },
      { js: bundle.outputFiles[0]!.text, encoded: bytes.toString('base64') }
    );
    expect(result.codec).toBe('vp8');
    expect(result.tagged).toBe(false);
    for (const frame of result.measurements) {
      expect(frame.referenceCopies).toBeGreaterThan(0);
      expect(frame.playbackCopies).toBe(0);
      expect(frame.color).toBe('smpte170m');
      expect(frame.represented).toBeCloseTo(frame.timestamp, 6);
      expect(frame.colored).toBeGreaterThan(100);
      expect(frame.error).toBeLessThanOrEqual(1);
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
