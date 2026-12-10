import { build } from 'esbuild';
import { expect, test } from '@playwright/test';
import { startHostServer } from '../support/host-server';
import { enableGpuPreviewProof } from '../support/gpu-preview-proof';

enableGpuPreviewProof();

test('prepared GPU border follows the export stroke within one edge pixel at each phase', async ({
  page,
}, info) => {
  const bundle = await build({
    stdin: {
      contents: [
        "export { createGpuPreviewRenderer } from '" +
          "./apps/extension/src/features/video/composition/canvas/gpu-preview';",
        "export { drawSceneBorders } from './apps/extension/src/features/video/composition/draw/border';",
        "export { sampleSceneBorderShapes, sampleSceneBorder } from '" +
          "./apps/extension/src/features/video/composition/scene-border';",
        "export { createQuickEditBorder } from './apps/extension/src/features/video/project/scene/focus-appearance';",
      ].join('\n'),
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
  });
  const host = await startHostServer();
  try {
    await page.goto(host.origin);
    const cases = await page.evaluate(async (source) => {
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      const {
        createGpuPreviewRenderer,
        drawSceneBorders,
        createQuickEditBorder,
        sampleSceneBorder,
        sampleSceneBorderShapes,
      } = await import(url);
      const renderer = await createGpuPreviewRenderer();
      if (!renderer) throw new Error('GPU preview unavailable');
      const output = { width: 256, height: 144 };
      const window = { x: 8, y: 7, width: 216, height: 114 };
      const clip = { rect: window, radius: 5 };
      const ink = new OffscreenCanvas(1, 1);
      const paint = ink.getContext('2d')!;
      paint.fillStyle = '#ff8800';
      paint.fillRect(0, 0, 1, 1);
      const reference = document.createElement('canvas'),
        actual = document.createElement('canvas');
      actual.width = reference.width = output.width;
      actual.height = reference.height = output.height;
      const a = actual.getContext('2d', { willReadFrequently: true })!;
      const b = reference.getContext('2d', { willReadFrequently: true })!;
      const cases = [];
      try {
        for (const style of ['solid', 'dashed']) {
          for (const time of [0.125, 1.25, 2.75]) {
            const args = {
              id: 'authored',
              clock: {
                time,
                duration: 4,
                enter: { type: 'linear', duration: 0.5 },
                exit: { type: 'none', duration: 0 },
              },
              border: {
                ...createQuickEditBorder(),
                style,
                width: 5,
                area: { x: 0.06, y: 0.04, width: 0.89, height: 0.88 },
                loop: true,
                reveal: 'draw',
                segmentPercent: 65,
              },
              scale: 1,
              window,
            };
            const [shape] = sampleSceneBorderShapes(args);
            const scale = 1.12,
              dx = -11,
              dy = -4;
            b.reset();
            b.setTransform(scale, 0, 0, scale, dx, dy);
            drawSceneBorders(b, output, sampleSceneBorder(args), clip);
            const bitmap = await renderer.render({
              output,
              logical: output,
              signal: new AbortController().signal,
              layers: [
                {
                  source: ink,
                  rect: window,
                  inverse: [1 / scale, 0, -dx / scale, 0, 1 / scale, -dy / scale, 0, 0, 1],
                  border: { ...shape, windowClip: clip },
                  opacity: shape.opacity,
                  clip,
                },
              ],
            });
            try {
              a.reset();
              a.drawImage(bitmap, 0, 0);
            } finally {
              bitmap.close();
            }
            const actualPixels = a.getImageData(0, 0, output.width, output.height).data;
            const referencePixels = b.getImageData(0, 0, output.width, output.height).data;
            let missing = 0,
              extra = 0,
              painted = 0,
              wrongColor = 0,
              alphaDifference = 0;
            const adjacent = (image: Uint8ClampedArray, x: number, y: number) => {
              for (let cy = Math.max(0, y - 1); cy <= Math.min(y + 1, output.height - 1); cy++)
                for (let cx = Math.max(0, x - 1); cx <= Math.min(x + 1, output.width - 1); cx++)
                  if (image[(cy * output.width + cx) * 4 + 3]! >= 100) return true;
              return false;
            };
            for (let y = 0; y < output.height; y++)
              for (let x = 0; x < output.width; x++) {
                const i = (y * output.width + x) * 4;
                const aa = actualPixels[i + 3]!,
                  ba = referencePixels[i + 3]!;
                if (ba >= 128 && !adjacent(actualPixels, x, y)) missing++;
                if (aa >= 128 && !adjacent(referencePixels, x, y)) extra++;
                if (ba >= 128) painted++;
                if (
                  aa > 200 &&
                  ba > 200 &&
                  Math.abs(actualPixels[i + 1]! - referencePixels[i + 1]!) > 3
                )
                  wrongColor++;
                alphaDifference += aa - ba;
              }
            cases.push({
              style,
              time,
              missing,
              extra,
              painted,
              wrongColor,
              areaDelta: alphaDifference / (255 * painted),
            });
          }
        }
      } finally {
        renderer.dispose();
        URL.revokeObjectURL(url);
      }
      return cases;
    }, bundle.outputFiles[0]!.text);
    await info.attach('border-coverage', {
      body: JSON.stringify(cases),
      contentType: 'application/json',
    });
    for (const result of cases) {
      expect(result.painted, JSON.stringify(result)).toBeGreaterThan(30);
      expect([result.missing, result.extra, result.wrongColor], JSON.stringify(result)).toEqual([
        0, 0, 0,
      ]);
      expect(Math.abs(result.areaDelta), JSON.stringify(cases)).toBeLessThan(0.05);
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
