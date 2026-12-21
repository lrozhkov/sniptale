import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { sanitizeStructuredDiagnosticExportData } from '../../../../packages/platform/src/observability/diagnostics/sanitizer';
import type { GpuWindowJoinReport } from '../../harness/gpu-window-join';
import { startHostServer } from '../support/host-server';
import { enableGpuPreviewProof } from '../support/gpu-preview-proof';

enableGpuPreviewProof();
test.use({ trace: 'off', screenshot: 'off' });

test('GPU header joins remain opaque under fractional 3D projection in Gallery', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await page.goto(`${host.origin}/tooling/test/harness/gallery.html?gpuWindowJoinFixture=1`);
    await expect
      .poll(() => page.evaluate(() => typeof window.gpuWindowJoinFixture?.run))
      .toBe('function');
    const report: GpuWindowJoinReport = await page.evaluate(async () => {
      const fixture = window.gpuWindowJoinFixture;
      if (!fixture) throw new Error('E_JOIN_FIXTURE_NOT_READY');
      return fixture.run();
    });
    const metricsPath = info.outputPath('gpu-window-join-metrics.json');
    await writeFile(metricsPath, JSON.stringify(sanitizeStructuredDiagnosticExportData(report)));
    await info.attach('gpu-window-join-metrics', {
      contentType: 'application/json',
      path: metricsPath,
    });
    expect(report.rows.map((row) => `${row.editor}:${row.variant}`)).toEqual([
      'Gallery:direct',
      'Gallery:filtered',
    ]);
    for (const row of report.rows) {
      expect(row.headerAlpha.samples).toBeGreaterThan(0);
      const filterKinds = row.variant === 'filtered' ? ['blur', 'bloom'] : [];
      expect(row.sourceFilterReceipts).toEqual([
        { filterKinds, submissions: 1 },
        { filterKinds, submissions: 1 },
      ]);
      expect(row.metrics.map((metric) => metric.name)).toEqual([
        'internal-join',
        'header-interior',
        'video-interior',
      ]);
      for (const metric of row.metrics) {
        expect(
          metric.pixels,
          `${row.editor}:${row.variant} ${metric.name} sample count`
        ).toBeGreaterThan(0);
        expect(
          metric.maxBackdropDifference,
          `${row.editor}:${row.variant} ${metric.name} backdrop delta`
        ).toBeLessThanOrEqual(1);
        expect(
          metric.changedPixels,
          `${row.editor}:${row.variant} ${metric.name} contaminated pixels`
        ).toBe(0);
      }
    }
    expect(report.sampler.map((row) => row.filtered)).toEqual([false, true]);
    for (const row of report.sampler) {
      expect(row.edgeDifference).toBeLessThanOrEqual(1);
      expect(row.interiorAlpha).toBeGreaterThanOrEqual(127);
      expect(row.interiorAlpha).toBeLessThanOrEqual(129);
      expect(row.edgeAlpha).toBeGreaterThanOrEqual(127);
      expect(row.edgeAlpha).toBeLessThanOrEqual(129);
      expect(row.exteriorAlpha).toBe(0);
      expect(row.clippedAlpha).toBe(0);
      expect(row.hardClipAlpha).toBeGreaterThanOrEqual(127);
      expect(row.hardClipAlpha).toBeLessThanOrEqual(129);
    }
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
