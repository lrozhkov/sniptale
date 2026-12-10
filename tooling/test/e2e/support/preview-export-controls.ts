import { execFile } from 'node:child_process';
import { open, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { createReviewDisplayMap } from '../../../../apps/extension/src/features/video/review/timeline';
import type { ReviewEdit } from '../../../../apps/extension/src/features/video/review/types';
import { reviewRenderFrameSchedule } from '../../../../apps/extension/src/workflows/video-review/render-schedule';
import { translate } from './catalog-fixture';
import { clickReviewExport } from './quick-editor-media-fixture';
import type { staticTextControls } from './preview-performance-scenarios';
import type { PreviewEffectWindow } from './preview-visible-frames';
import { persistedReviewContent } from './voiceover-speech-fixture';
import { installGalleryPublicationObserver } from './gallery-preview-publication';

type DisplayMap = ReturnType<typeof createReviewDisplayMap>;
type Raster = { width: number; height: number };
type Pixels = Raster & { data: Buffer };
type ControlExportProbe = {
  streams: (Raster & { avg_frame_rate: string; time_base: string })[];
  frames: { best_effort_timestamp_time: string }[];
};
type StaticTextControls = typeof staticTextControls;
type TextPlane = keyof StaticTextControls['colors'];
type TextPhase = keyof StaticTextControls['times'];
const execute = promisify(execFile);
const { PNG } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle') as {
  PNG: { sync: { read(input: Buffer): Pixels } };
};
const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseControlExportProbe(stdout: string): ControlExportProbe {
  const parsed: unknown = JSON.parse(stdout);
  if (!isRecord(parsed) || !Array.isArray(parsed['streams']) || !Array.isArray(parsed['frames'])) {
    throw new Error('Invalid ffprobe control export payload');
  }
  const streams: ControlExportProbe['streams'] = [];
  for (const item of parsed['streams']) {
    if (
      !isRecord(item) ||
      typeof item['width'] !== 'number' ||
      !Number.isFinite(item['width']) ||
      item['width'] <= 0 ||
      typeof item['height'] !== 'number' ||
      !Number.isFinite(item['height']) ||
      item['height'] <= 0 ||
      typeof item['avg_frame_rate'] !== 'string' ||
      !item['avg_frame_rate'] ||
      typeof item['time_base'] !== 'string' ||
      !item['time_base']
    ) {
      throw new Error('Invalid ffprobe control export stream');
    }
    streams.push({
      width: item['width'],
      height: item['height'],
      avg_frame_rate: item['avg_frame_rate'],
      time_base: item['time_base'],
    });
  }
  if (!streams.length) throw new Error('Missing ffprobe control export stream');
  const frames: ControlExportProbe['frames'] = [];
  for (const item of parsed['frames']) {
    if (!isRecord(item) || typeof item['best_effort_timestamp_time'] !== 'string') {
      throw new Error('Invalid ffprobe control export frame');
    }
    frames.push({ best_effort_timestamp_time: item['best_effort_timestamp_time'] });
  }
  return { streams, frames };
}

function controlTimes(windows: readonly PreviewEffectWindow[], fps: number) {
  const transitions = windows.filter((window) => window.name.startsWith('gl-'));
  const actions = (transitions.length ? transitions : windows).filter((w) => w.end > w.start);
  if (!actions.length) return [0.6, 2, 4, 2, 0.6];
  const eventTimes = actions.flatMap((w) => {
    const centre = (w.start + w.end) / 2;
    if (w.name === 'cut-entry') return [centre - 1 / fps, centre];
    if (w.name.endsWith('transition-entry')) return [centre + 1 / fps];
    if (w.name.endsWith('transition-exit')) return [centre - 1 / fps];
    return [centre];
  });
  const first = Math.max(0, Math.min(...actions.map((w) => w.start)) - 0.55);
  const last = Math.max(...actions.map((w) => w.end)) + 0.35;
  const forward = Array.from(
    new Set([first, ...eventTimes, last].map((t) => Math.round(t * fps) / fps))
  ).sort((a, b) => a - b);
  return [...forward, forward[Math.floor(forward.length / 2)]!, forward[0]!];
}

export async function seekPreviewWithRuler(
  page: Page,
  ruler: Locator,
  preview: Locator,
  map: DisplayMap,
  target: number,
  fps: number
) {
  const bounds = await ruler.boundingBox();
  const duration = Number(await ruler.getAttribute('aria-valuemax'));
  if (!bounds || !duration) throw new Error('The active ruler has no visible interval.');
  await installGalleryPublicationObserver(page);
  const changed = await preview.evaluateHandle((host) => {
    let firstFront: number | null = null,
      pointer: number | null = null;
    const input = () => {
      pointer = performance.now();
    };
    document.addEventListener('pointerdown', input, true);
    const stopPublications = window.sniptaleTestWatchGalleryPublications!(host, () => {
      if (firstFront === null && pointer !== null) firstFront = performance.now();
    });
    return {
      elapsed: () => (pointer === null || firstFront === null ? null : firstFront - pointer),
      dispose: () => {
        stopPublications();
        document.removeEventListener('pointerdown', input, true);
      },
    };
  });
  try {
    await page.mouse.click(
      bounds.x + (bounds.width * map.resultToDisplay(target)) / duration,
      bounds.y + bounds.height / 2
    );
    await page.mouse.move(20, 20);
    await expect.poll(() => changed.evaluate((probe) => probe.elapsed())).not.toBeNull();
    const displayed = Number(await ruler.getAttribute('aria-valuenow'));
    const resultTime = map.displayToResult(displayed);
    expect(Math.abs(resultTime - target)).toBeLessThan(1 / fps);
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done()))
        )
    );
    return {
      target,
      resultTime,
      pointerToFrontMs: await changed.evaluate((probe) => probe.elapsed()),
    };
  } finally {
    await changed.evaluate((probe) => probe.dispose());
    await changed.dispose();
  }
}

function previewPng(front: Locator) {
  return front.evaluate((surface: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    copy.width = surface.width;
    copy.height = surface.height;
    const ctx = copy.getContext('2d');
    if (!ctx) throw new Error('Preview pixels are unavailable.');
    ctx.drawImage(surface, 0, 0);
    return {
      width: copy.width,
      height: copy.height,
      base64: copy.toDataURL('image/png').split(',')[1]!,
    };
  });
}

function meanRgb(a: Pixels, b: Pixels, x = 0, y = 0, width = a.width, height = a.height) {
  if (a.width !== b.width || a.height !== b.height) throw new Error('Control frame sizes differ.');
  let sum = 0;
  for (let row = y; row < y + height; row++)
    for (let col = x; col < x + width; col++) {
      const i = 4 * (row * a.width + col);
      for (let c = 0; c < 3; c++) sum += Math.abs(a.data[i + c]! - b.data[i + c]!);
    }
  return sum / (3 * width * height);
}

function cameraHoldDifference(first: Pixels, next: Pixels) {
  const { width, height } = first;
  const diff = (x: number, y: number, w: number, h: number) =>
    meanRgb(
      first,
      next,
      Math.round(x * width),
      Math.round(y * height),
      Math.round(w * width),
      Math.round(h * height)
    );
  return {
    primary: diff(0.08, 0.16, 0.42, 0.63),
    camera: diff(0.59, 0.25, 0.31, 0.3),
    text: diff(0.07, 0.8, 0.62, 0.2),
  };
}

function colorBounds(image: Pixels, hex: string, tolerance: number) {
  const rgb = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const rows = new Uint16Array(image.height);
  const columns = new Uint16Array(image.width);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const offset = (y * image.width + x) * 4;
      if (
        Math.abs(image.data[offset]! - rgb[0]!) > tolerance ||
        Math.abs(image.data[offset + 1]! - rgb[1]!) > tolerance ||
        Math.abs(image.data[offset + 2]! - rgb[2]!) > tolerance
      )
        continue;
      rows[y]!++;
      columns[x]!++;
    }
  }
  const x = columns.findIndex((count) => count > 10);
  const y = rows.findIndex((count) => count > 10);
  const right = columns.findLastIndex((count) => count > 10) + 1;
  const bottom = rows.findLastIndex((count) => count > 10) + 1;
  if (x < 0 || y < 0 || right - x < image.width * 0.04 || bottom - y < image.height * 0.025)
    return null;
  return { x, y, right, bottom };
}

function textColorBounds(image: Pixels, colors: StaticTextControls['colors'], tolerance: number) {
  return {
    content: colorBounds(image, colors.content, tolerance),
    viewport: colorBounds(image, colors.viewport, tolerance),
    lower: colorBounds(image, colors.lower, tolerance),
    upper: colorBounds(image, colors.upper, tolerance),
  };
}

type TextColorBounds = ReturnType<typeof textColorBounds>;
type StaticTextSample = { phase: TextPhase; preview: TextColorBounds; export: TextColorBounds };

function verifyStaticText(samples: readonly StaticTextSample[]) {
  const visible: Record<TextPhase, readonly TextPlane[]> = {
    content: ['content'],
    both: ['content', 'viewport'],
    zoomed: ['content', 'viewport'],
    viewport: ['viewport'],
    lower: ['lower'],
    overlap: ['upper'],
    upper: ['upper'],
  };
  for (const phase of Object.keys(visible) as TextPhase[]) {
    const sample = samples.find((entry) => entry.phase === phase);
    expect(sample, 'Missing text control for ' + phase).toBeDefined();
    const found = Object.entries(sample!.preview)
      .filter(([, bounds]) => bounds !== null)
      .map(([plane]) => plane);
    expect(found, 'Visible text planes at ' + phase).toEqual(visible[phase]);
    for (const plane of visible[phase]) {
      const preview = sample!.preview[plane]!;
      const encoded = sample!.export[plane];
      expect(encoded, 'Exported text plane ' + plane + ' at ' + phase).not.toBeNull();
      for (const edge of ['x', 'y', 'right', 'bottom'] as const)
        expect(
          Math.abs(preview[edge] - encoded![edge]),
          `${phase} ${plane} ${edge}`
        ).toBeLessThanOrEqual(3);
    }
    expect(
      Object.entries(sample!.export)
        .filter(([, bounds]) => bounds !== null)
        .map(([plane]) => plane)
    ).toEqual(found);
  }
  const before = samples.find((entry) => entry.phase === 'both')!.preview;
  const zoomed = samples.find((entry) => entry.phase === 'zoomed')!.preview;
  const after = samples.find((entry) => entry.phase === 'viewport')!.preview;
  for (const edge of ['x', 'y', 'right', 'bottom'] as const) {
    expect(Math.abs(zoomed.viewport![edge] - before.viewport![edge])).toBeLessThanOrEqual(1);
    expect(Math.abs(after.viewport![edge] - before.viewport![edge])).toBeLessThanOrEqual(1);
  }
  const width = (bounds: NonNullable<TextColorBounds['content']>) => bounds.right - bounds.x;
  expect(width(zoomed.content!) / width(before.content!)).toBeCloseTo(1.4, 1);
  const centerX = (bounds: NonNullable<TextColorBounds['content']>) =>
    (bounds.x + bounds.right) / 2;
  expect(centerX(zoomed.content!)).toBeGreaterThan(
    centerX(before.content!) + width(before.content!) * 0.15
  );
}

async function saveGalleryExport(
  page: Page,
  destination: string,
  startExport: () => Promise<void>
) {
  // A CDP connection from WSL cannot always transfer Edge's Windows download. Hold the exact
  // video Blob behind the download URL until the requesting host has copied its final bytes.
  const held = await page.evaluateHandle(() => {
    const original = URL.createObjectURL,
      videos = new Map<string, Promise<Blob | null>>();
    URL.createObjectURL = (value: Blob | MediaSource) => {
      const url = original.call(URL, value);
      if (value instanceof Blob && value.type.startsWith('video/')) {
        // The export owner may release its temporary OPFS file as soon as the download terminates.
        // Start the read under its lease, before the ordinary download starts.
        videos.set(
          url,
          value.arrayBuffer().then(
            (bytes) => new Blob([bytes], { type: value.type }),
            () => null
          )
        );
      }
      return url;
    };
    return {
      size: async (url: string) => (await videos.get(url))?.size,
      async chunk(url: string, start: number, end: number) {
        const part = (await videos.get(url))!.slice(start, end);
        const encoded = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]!);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(part);
        });
        return encoded;
      },
      dispose() {
        URL.createObjectURL = original;
        videos.clear();
      },
    };
  });
  try {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 220_000 }),
      startExport(),
    ]);
    try {
      await download.saveAs(destination);
      return { transfer: 'download' } as const;
    } catch (error) {
      const url = download.url();
      const size = await held.evaluate((store, url) => store.size(url), url);
      if (!size) throw error;
      const file = await open(destination, 'w');
      try {
        const step = 512 * 1024;
        for (let start = 0; start < size; start += step) {
          const encoded = await held.evaluate(
            (store, part) => store.chunk(part.url, part.start, part.end),
            { url, start, end: Math.min(start + step, size) }
          );
          await file.writeFile(Buffer.from(encoded, 'base64'));
        }
        expect((await file.stat()).size).toBe(size);
      } finally {
        await file.close();
      }
      return { transfer: 'download-url-blob', downloadFailure: await download.failure() } as const;
    }
  } finally {
    await held.evaluate((store) => store.dispose());
    await held.dispose();
  }
}

export async function openGalleryPreviewBackgroundInspector(dialog: Locator) {
  await dialog.locator('[data-review-header-track="source"] [data-review-track-select]').click();
  await dialog
    .getByRole('tab', { name: label('videoEditor.sidebar.inspectorGroupStyle'), exact: true })
    .click();
  await dialog
    .getByRole('tab', { name: label('gallery.videoReview.background'), exact: true })
    .click();
  return dialog.locator('[data-ui="gallery.videoReview.backgroundInspector"]');
}

async function pausedBackgroundEdit(page: Page, dialog: Locator, front: Locator, info: TestInfo) {
  const thumbnail = () =>
    front.evaluate((surface: HTMLCanvasElement) => {
      const copy = document.createElement('canvas');
      copy.width = 96;
      copy.height = 54;
      const ctx = copy.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(surface, 0, 0, copy.width, copy.height);
      return [...ctx.getImageData(0, 0, copy.width, copy.height).data];
    });
  const before = await thumbnail();
  const changed = async () => {
    const after = await thumbnail();
    return after.reduce((sum, v, i) => sum + Math.abs(v - before[i]!), 0) / before.length;
  };
  const advanced = dialog.getByRole('button', {
    name: label('gallery.videoReview.advancedEditing'),
    exact: true,
    pressed: false,
  });
  if (await advanced.count()) await advanced.click();
  const background = await openGalleryPreviewBackgroundInspector(dialog);
  const choices = background.locator('.review-background-kinds');
  const none = choices.getByRole('button', {
    name: label('gallery.videoReview.backgroundNone'),
    exact: true,
  });
  if (await none.count()) {
    const edit =
      (await none.getAttribute('aria-pressed')) === 'true'
        ? choices.getByRole('button', {
            name: label('gallery.videoReview.backgroundSolid'),
            exact: true,
          })
        : none;
    await edit.click();
  } else {
    await choices
      .getByRole('button', { name: label('gallery.videoReview.background'), exact: true })
      .click();
    const off = page.getByRole('option', {
      name: label('gallery.videoReview.backgroundNone'),
      exact: true,
    });
    const edit =
      (await off.getAttribute('aria-selected')) === 'true'
        ? page.getByRole('option', {
            name: label('gallery.videoReview.backgroundSolid'),
            exact: true,
          })
        : off;
    await edit.click();
  }
  await expect.poll(changed).toBeGreaterThan(2);
  const editedMeanDifference = await changed();
  await front.screenshot({ path: info.outputPath('paused-edit.png') });
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect.poll(changed).toBeLessThan(0.5);
  return { editedMeanDifference, restoredMeanDifference: await changed() };
}

async function pausedCaptionToggle(dialog: Locator, front: Locator, info: TestInfo) {
  const read = async () => PNG.sync.read(Buffer.from((await previewPng(front)).base64, 'base64'));
  const original = await read();
  const difference = async () =>
    meanRgb(original, await read(), 0, 0, original.width, Math.ceil(original.height * 0.35));
  const toggle = dialog.locator('[data-review-header-track="text"]').getByRole('button', {
    name: label('gallery.videoReview.captionsEnabled'),
    exact: true,
  });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(difference).toBeGreaterThan(2);
  const editedMeanDifference = await difference();
  await front.screenshot({ path: info.outputPath('paused-edit.png') });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(difference).toBeLessThan(0.5);
  return {
    editedMeanDifference,
    restoredMeanDifference: await difference(),
    effect: 'caption-toggle',
  };
}

async function pausedCursorToggle(
  page: Page,
  dialog: Locator,
  front: Locator,
  info: TestInfo,
  changesPixels: boolean
) {
  const toggle = dialog.locator('[data-review-header-track="cursorMotion"]').getByRole('button', {
    name: label('gallery.videoReview.cursorMotionEnabled'),
    exact: true,
  });
  await expect(toggle).toHaveAttribute('aria-pressed', /^(true|false)$/);
  const initiallyEnabled = (await toggle.getAttribute('aria-pressed')) === 'true';
  const read = async () => PNG.sync.read(Buffer.from((await previewPng(front)).base64, 'base64'));
  const original = await read();
  const difference = async () => meanRgb(original, await read());
  const readEnabled = async () => {
    const saved = await persistedReviewContent(page);
    return saved ? saved.cursorMotionEnabled !== false : null;
  };

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', String(!initiallyEnabled));
  await expect.poll(readEnabled).toBe(!initiallyEnabled);
  if (changesPixels) await expect.poll(difference).toBeGreaterThan(0.02);
  else await expect.poll(difference).toBeLessThan(0.02);
  const editedMeanDifference = await difference();
  await front.screenshot({ path: info.outputPath('paused-edit.png') });

  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect(toggle).toHaveAttribute('aria-pressed', String(initiallyEnabled));
  await expect.poll(readEnabled).toBe(initiallyEnabled);
  await expect.poll(difference).toBeLessThan(0.02);
  return {
    editedMeanDifference,
    restoredMeanDifference: await difference(),
    effect: 'cursor-toggle',
  };
}

async function openGalleryPreviewCameraInspector(dialog: Locator) {
  await dialog.locator('[data-review-header-track="webcam"] [data-review-track-select]').click();
  const items = dialog.locator('[data-ui="gallery.videoReview.trackItems"][data-track="webcam"]');
  await items.locator('[data-track-item="source"]').getByRole('button').click();
  const inspector = dialog.locator('[data-ui="gallery.videoReview.webcamInspector"]');
  const appearance = inspector.getByRole('tab', {
    name: label('videoEditor.effectsLibrary.objectAppearance'),
    exact: true,
  });
  if (await appearance.isVisible()) await appearance.click();
  return inspector;
}

async function pausedCameraMirror(
  page: Page,
  dialog: Locator,
  inspector: Locator,
  front: Locator,
  info: TestInfo
) {
  const mirror = inspector.getByRole('switch', {
    name: label('gallery.videoReview.webcamMirror'),
    exact: true,
  });
  await expect(mirror).toHaveAttribute('aria-checked', /^(true|false)$/);
  const initialMirror = (await mirror.getAttribute('aria-checked')) === 'true';
  const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
  const position = async () => Number(await ruler.getAttribute('aria-valuenow'));
  const originalPosition = await position();
  const read = async () => PNG.sync.read(Buffer.from((await previewPng(front)).base64, 'base64'));
  const original = await read();
  const savedMirror = async () => (await persistedReviewContent(page))?.webcam?.mirrored;
  await expect.poll(savedMirror).toBe(initialMirror);

  await mirror.click();
  await expect(mirror).toHaveAttribute('aria-checked', String(!initialMirror));
  await expect.poll(savedMirror).toBe(!initialMirror);
  await expect.poll(async () => meanRgb(original, await read())).toBeGreaterThan(0.02);
  expect(await position()).toBeCloseTo(originalPosition, 5);
  const editedMeanDifference = meanRgb(original, await read());
  await front.screenshot({ path: info.outputPath('paused-camera-mirror.png') });

  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect.poll(savedMirror).toBe(initialMirror);
  expect(await position()).toBeCloseTo(originalPosition, 5);
  await expect.poll(async () => (await read()).data.equals(original.data)).toBe(true);
  return { effect: 'camera-mirror', editedMeanDifference, restoredMeanDifference: 0 };
}

async function pausedFeedbackEdit(
  page: Page,
  dialog: Locator,
  front: Locator,
  info: TestInfo,
  track: 'mouse' | 'keyboard',
  eventId: string,
  changesPixels: boolean
) {
  const keyboard = track === 'keyboard';
  const fields = dialog.locator(
    `[data-ui="gallery.videoReview.${keyboard ? 'keyFields' : 'clickFields'}"]`
  );
  const readSetting = async () => {
    const saved = await persistedReviewContent(page);
    return (keyboard ? saved?.keyAnimations : saved?.clickAnimations)?.find(
      (style) => style.id === eventId
    );
  };
  const initial = await readSetting();
  expect(initial).toBeDefined();
  const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
  const position = async () => Number(await ruler.getAttribute('aria-valuenow'));
  const originalPosition = await position();
  const read = async () => PNG.sync.read(Buffer.from((await previewPng(front)).base64, 'base64'));
  const original = await read();
  const difference = async () => meanRgb(original, await read());

  await expect(fields).toBeVisible();
  await dialog
    .locator('[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]:visible')
    .click();
  await dialog
    .locator('[data-ui="gallery.videoReview.inspectorActionMenu"]')
    .getByRole('menuitem', {
      name: label(keyboard ? 'gallery.videoReview.keyReset' : 'gallery.videoReview.clickReset'),
      exact: true,
    })
    .click();
  await expect.poll(readSetting).toBeUndefined();
  expect(await position(), 'Reset must keep the sampled position').toBeCloseTo(originalPosition, 5);
  if (changesPixels) await expect.poll(difference).toBeGreaterThan(0.02);
  else await expect.poll(difference).toBeLessThan(0.02);
  const editedMeanDifference = await difference();
  await front.screenshot({ path: info.outputPath('paused-' + eventId + '.png') });

  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect.poll(readSetting).toEqual(initial);
  expect(await position(), 'Undo must keep the sampled position').toBeCloseTo(originalPosition, 5);
  await expect.poll(difference).toBeLessThan(0.02);
  return {
    displayPosition: originalPosition,
    editedMeanDifference,
    restoredMeanDifference: await difference(),
  };
}

async function pausedAnnotationTextEdit(
  page: Page,
  dialog: Locator,
  front: Locator,
  clipId: string,
  info: TestInfo
) {
  const inspector = dialog.locator('[data-ui="gallery.videoReview.annotationTextInspector"]');
  const textName = label('gallery.videoReview.annotationText');
  const section = inspector.getByRole('tab', { name: textName, exact: true });
  if (await section.isVisible()) await section.click();
  const field = inspector.getByRole('textbox', { name: textName, exact: true });
  const originalText = await field.inputValue();
  const replacement = 'VISIBLE TEXT CHANGE\nCheck the authored frame';
  const clock = dialog.locator('.review-playback-clock-value').first();
  const pausedTime = await clock.innerText();
  const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
  const position = await ruler.getAttribute('aria-valuenow');
  const read = async () => PNG.sync.read(Buffer.from((await previewPng(front)).base64, 'base64'));
  const original = await read();
  const difference = async () => meanRgb(original, await read());
  const savedText = async () =>
    (await persistedReviewContent(page))?.annotationEffects?.textClips?.find(
      (clip) => clip.id === clipId
    )?.text;

  await field.fill(replacement);
  await field.blur();
  await expect.poll(savedText).toBe(replacement);
  expect(await ruler.getAttribute('aria-valuenow')).toBe(position);
  await expect.poll(difference).toBeGreaterThan(0.1);
  const editedMeanDifference = await difference();
  await front.screenshot({ path: info.outputPath('paused-edit.png') });
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect.poll(savedText).toBe(originalText);
  await expect.poll(difference).toBeLessThan(0.02);
  await expect(clock).toHaveText(pausedTime);
  expect(await ruler.getAttribute('aria-valuenow')).toBe(position);
  return {
    editedMeanDifference,
    restoredMeanDifference: await difference(),
    effect: 'annotation-text',
    displayPosition: Number(position),
  };
}

async function encodedHold(
  media: string,
  times: readonly number[],
  hold: { start: number; resume: number }
) {
  const first = times.findIndex((t) => t >= hold.start - 0.0005);
  const last = times.findIndex((t) => t >= hold.resume - 0.0005);
  if (first < 1 || last <= first || last + 1 >= times.length)
    throw new Error('Export does not cover the authored hold.');
  const frameBytes = 96 * 54;
  const count = last - first + 3;
  const { stdout } = await execute(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      media,
      '-an',
      '-vf',
      `select=between(n\\,${first - 1}\\,${last + 1}),scale=96:54:flags=area,format=gray`,
      '-fps_mode',
      'passthrough',
      '-threads',
      '1',
      '-f',
      'rawvideo',
      '-',
    ],
    { encoding: 'buffer', maxBuffer: frameBytes * count + 65536 }
  );
  if (stdout.length !== count * frameBytes)
    throw new Error('Export returned an incomplete hold interval.');
  const middle = Math.floor(count / 2) * frameBytes;
  const differences = Array.from({ length: count }, (_, frame) => {
    let total = 0;
    for (let k = 0; k < frameBytes; k++)
      total += Math.abs(stdout[frame * frameBytes + k]! - stdout[middle + k]!);
    return total / frameBytes;
  });
  return {
    startPts: times[first],
    resumePts: times[last],
    nextMovingPts: times[last + 1],
    maximumStaticDifference: Math.max(...differences.slice(1, -1)),
    previousDifference: differences[0]!,
    nextDifference: differences.at(-1)!,
  };
}

export async function inspectPreviewExportControls(args: {
  page: Page;
  info: TestInfo;
  map: DisplayMap;
  windows: readonly PreviewEffectWindow[];
  fps: number;
  sourceDuration: number;
  edits: readonly ReviewEdit[];
  expectedResultDuration?: number;
  staticHold?: { start: number; resume: number; minimumEdgeDifference?: number };
  tailTrimAt?: number;
  captionToggleTime?: number;
  cameraMirrorEditTime?: number;
  cameraHold?: { times: readonly number[]; mode: 'moving' | 'held' };
  cursorToggle?: { time: number; changesPixels: boolean };
  feedbackEdit?: { track: 'mouse' | 'keyboard'; windows: readonly PreviewEffectWindow[] };
  annotationTextEdit?: { clipId: string; time: number };
  staticText?: StaticTextControls;
}) {
  const { page, info, map } = args;
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
  const preview = dialog.locator('[data-ui="gallery.videoReview.manualPreview"]');
  const front = preview.locator('canvas[data-preview-front="true"]');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  const media = info.outputPath('control-export.webm');
  const transfer = await saveGalleryExport(page, media, () =>
    clickReviewExport(button, 'gallery.videoReview.downloadVideo')
  );
  const probe = parseControlExportProbe(
    (
      await execute('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,avg_frame_rate,time_base:frame=best_effort_timestamp_time',
        '-of',
        'json',
        media,
      ])
    ).stdout
  );
  const metadata = probe.streams[0]!;
  const times = probe.frames.map((frame) => Number(frame.best_effort_timestamp_time));
  expect(times.length).toBeGreaterThan(0);
  expect(times.every((t, i) => Number.isFinite(t) && (i === 0 || t > times[i - 1]!))).toBe(true);
  const [fpsNumerator, fpsDenominator] = metadata.avg_frame_rate.split('/').map(Number);
  const [tickNumerator, tickDenominator] = metadata.time_base.split('/').map(Number);
  const outputFps = fpsNumerator! / fpsDenominator!;
  const timeTick = tickNumerator! / tickDenominator!;
  if (args.expectedResultDuration !== undefined) {
    const encodedEnd = times.at(-1)! + 1 / outputFps;
    expect(
      Math.abs(encodedEnd - args.expectedResultDuration),
      'The control export must end at the focused tail'
    ).toBeLessThanOrEqual(timeTick + 0.000001);
  }
  const planned =
    Number.isFinite(outputFps) && outputFps > 0
      ? reviewRenderFrameSchedule(args.sourceDuration, args.edits, outputFps).flatMap(
          (window) => window.timestamps
        )
      : [];
  // WebM quantizes timestamps after rendering. An early rounded time can select a previous source frame.
  const matchedSchedule =
    planned.length === times.length &&
    planned.every((time, index) => Math.abs(time - times[index]!) <= timeTick + 0.000001);
  const compositionTimes = matchedSchedule ? planned : times;
  // Effects can animate between encoded video frames. Observe free seeks independently of the exact frame checks.
  const middle = Math.floor(times.length / 2);
  const arbitrary = [];
  for (const index of [middle, Math.floor(middle / 2)]) {
    const current = times[index],
      next = times[index + 1];
    if (current === undefined || next === undefined) continue;
    arbitrary.push(
      await seekPreviewWithRuler(page, ruler, preview, map, (current + next) / 2, args.fps)
    );
  }
  await writeFile(
    info.outputPath('preview-subframe-seeks.json'),
    JSON.stringify(arbitrary, null, 2)
  );
  const screens = [];
  const phases = controlTimes(args.windows, args.fps);
  if (args.tailTrimAt !== undefined) phases.splice(phases.length - 2, 0, compositionTimes.at(-1)!);
  for (const [i, phase] of phases.entries()) {
    const expected = times.reduce(
      (closest, time, index) =>
        Math.abs(time - phase) < Math.abs(times[closest]! - phase) ? index : closest,
      0
    );
    const compositionTime = compositionTimes[expected]!;
    // Measure pointer rounding on the ruler. Slow motion expands that error in result time.
    const display = map.resultToDisplay(compositionTime) + 0.000008;
    const target = map.displayToResult(display);
    const seek = await seekPreviewWithRuler(page, ruler, preview, map, target, args.fps);
    expect(
      Math.abs(map.resultToDisplay(seek.resultTime) - display),
      'The ruler must reach the encoded frame'
    ).toBeLessThan(0.000002);
    expect(
      seek.resultTime,
      'The sample must stay on the encoded side of the edit'
    ).toBeGreaterThanOrEqual(compositionTime);
    const raw = await previewPng(front);
    const path = info.outputPath('front-' + i + '.png');
    await writeFile(path, Buffer.from(raw.base64, 'base64'));
    await front.screenshot({ path: info.outputPath('visible-' + i + '.png') });
    screens.push({
      ...seek,
      phase,
      expected,
      compositionTime,
      path,
      width: raw.width,
      height: raw.height,
    });
  }
  await writeFile(info.outputPath('preview-seeks.json'), JSON.stringify(screens, null, 2));
  let edit;
  if (args.captionToggleTime !== undefined) {
    await seekPreviewWithRuler(page, ruler, preview, map, args.captionToggleTime, args.fps);
    edit = await pausedCaptionToggle(dialog, front, info);
  } else if (args.cameraMirrorEditTime !== undefined) {
    const inspector = await openGalleryPreviewCameraInspector(dialog);
    await seekPreviewWithRuler(page, ruler, preview, map, args.cameraMirrorEditTime, args.fps);
    edit = await pausedCameraMirror(page, dialog, inspector, front, info);
  } else if (args.cursorToggle) {
    await seekPreviewWithRuler(page, ruler, preview, map, args.cursorToggle.time, args.fps);
    edit = await pausedCursorToggle(page, dialog, front, info, args.cursorToggle.changesPixels);
  } else if (args.feedbackEdit) {
    const observations = [];
    for (const window of args.feedbackEdit.windows) {
      const eventId = window.name.replace(/-(middle|off)$/, '');
      const time = Math.round(((window.start + window.end) / 2) * args.fps) / args.fps + 0.000008;
      const marker = dialog.locator(`[data-review-action-key="telemetry:action:${eventId}"]`);
      // Selecting a recorded marker can move the playhead to its observed range.
      await marker.click();
      await expect(marker).toHaveAttribute('aria-pressed', 'true');
      await seekPreviewWithRuler(page, ruler, preview, map, time, args.fps);
      const changed = await pausedFeedbackEdit(
        page,
        dialog,
        front,
        info,
        args.feedbackEdit.track,
        eventId,
        !window.name.endsWith('-off')
      );
      observations.push({ window: window.name, ...changed });
    }
    edit = { effect: 'recorded-feedback-reset', observations };
  } else if (args.annotationTextEdit) {
    const { clipId, time } = args.annotationTextEdit;
    await dialog.locator(`[data-review-removal-key="annotation:${clipId}"]`).click();
    await seekPreviewWithRuler(page, ruler, preview, map, time, args.fps);
    edit = await pausedAnnotationTextEdit(page, dialog, front, clipId, info);
  } else {
    // The authored intro can cover an early control frame and hide a valid background edit.
    if (screens.at(-1)!.resultTime < 0.6)
      await seekPreviewWithRuler(page, ruler, preview, map, 0.6, args.fps);
    edit = await pausedBackgroundEdit(page, dialog, front, info);
  }
  const beforePlay = await dialog.locator('.review-playback-clock-value').first().textContent();
  await button('gallery.videoReview.play').click();
  await expect(button('gallery.videoReview.pause')).toBeVisible();
  await expect(dialog.locator('.review-playback-clock-value').first()).not.toHaveText(
    beforePlay ?? ''
  );
  await button('gallery.videoReview.pause').click();
  let terminal;
  if (args.tailTrimAt !== undefined) {
    const end = args.tailTrimAt;
    const last = screens.find((screen) => screen.expected === times.length - 1);
    if (!last || !matchedSchedule)
      throw new Error('The trimmed export has no verified terminal frame.');
    await seekPreviewWithRuler(page, ruler, preview, map, end - 0.75, args.fps);
    await button('gallery.videoReview.play').click();
    await expect(button('gallery.videoReview.pause')).toBeVisible();
    await expect(button('gallery.videoReview.play')).toBeVisible();
    const resultTime = map.displayToResult(Number(await ruler.getAttribute('aria-valuenow')));
    // The transport can report the exclusive end or the time of its final complete frame.
    expect(Math.abs(resultTime - end)).toBeLessThan(1 / args.fps + 0.0005);
    const baseline = PNG.sync.read(await readFile(last.path));
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done()))
        )
    );
    const stopped = await previewPng(front);
    const stoppedBytes = Buffer.from(stopped.base64, 'base64');
    const difference = meanRgb(baseline, PNG.sync.read(stoppedBytes));
    await writeFile(info.outputPath('front-after-trim-end.png'), stoppedBytes);
    terminal = { resultTime, expectedPts: times.at(-1), difference };
  }
  const controls = screens.map((screen) => ({
    screen,
    expected: screen.expected,
    neighbours: [-1, 0, 1].map((offset) =>
      Math.min(times.length - 1, Math.max(0, screen.expected + offset))
    ),
  }));
  const indices = [...new Set(controls.flatMap((control) => control.neighbours))].sort(
    (a, b) => a - b
  );
  const dimensions = screens[0]!;
  // The chosen preview raster can be smaller than the exported composition with its window header.
  const scale = ',scale=' + dimensions.width + ':' + dimensions.height + ':flags=bicubic';
  const select = indices.map((i) => 'eq(n\\,' + i + ')').join('+');
  await execute('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    media,
    '-vf',
    'select=' + select + scale,
    '-fps_mode',
    'vfr',
    '-threads',
    '1',
    info.outputPath('decoded-%03d.png'),
  ]);
  const frames = [];
  const staticTextSamples: StaticTextSample[] = [];
  const cameraHoldSamples: { time: number; preview: Pixels; export: Pixels }[] = [];
  for (const { screen, expected, neighbours } of controls) {
    const actual = PNG.sync.read(await readFile(screen.path));
    const candidates = [];
    const text = args.staticText;
    const textPhase =
      text &&
      (Object.entries(text.times) as [TextPhase, number][]).find(
        ([, time]) => Math.abs(screen.phase - time) < 0.5 / args.fps + 0.000001
      )?.[0];
    for (const index of neighbours) {
      const ordinal = String(indices.indexOf(index) + 1).padStart(3, '0');
      const reference = PNG.sync.read(
        await readFile(info.outputPath('decoded-' + ordinal + '.png'))
      );
      if (text && textPhase && index === expected)
        staticTextSamples.push({
          phase: textPhase,
          preview: textColorBounds(actual, text.colors, 8),
          export: textColorBounds(reference, text.colors, 12),
        });
      if (
        index === expected &&
        args.cameraHold?.times.includes(screen.phase) &&
        !cameraHoldSamples.some((sample) => sample.time === screen.phase)
      )
        cameraHoldSamples.push({ time: screen.phase, preview: actual, export: reference });
      candidates.push({
        index,
        pts: times[index],
        meanRgb: meanRgb(actual, reference),
        topLeftClockRegion: meanRgb(
          actual,
          reference,
          Math.floor(actual.width * 0.06),
          0,
          Math.floor(actual.width * 0.49),
          Math.ceil(actual.height * 0.08)
        ),
      });
    }
    frames.push({ ...screen, expected, expectedPts: times[expected], candidates });
  }
  const hold = args.staticHold && (await encodedHold(media, times, args.staticHold));
  const referenceClock = matchedSchedule ? 'composition' : 'encoded-pts';
  await writeFile(
    info.outputPath('controls-and-export.json'),
    JSON.stringify({ metadata, transfer, edit, frames, hold, terminal, referenceClock }, null, 2)
  );
  if (args.staticText) {
    await writeFile(
      info.outputPath('static-text-pixels.json'),
      JSON.stringify(staticTextSamples, null, 2)
    );
    verifyStaticText(staticTextSamples);
  }
  if (args.cameraHold) {
    expect(cameraHoldSamples.map((sample) => sample.time)).toEqual([...args.cameraHold.times]);
    const differences = cameraHoldSamples.slice(1).map((next, index) => {
      const first = cameraHoldSamples[index]!;
      return {
        from: first.time,
        to: next.time,
        preview: cameraHoldDifference(first.preview, next.preview),
        export: cameraHoldDifference(first.export, next.export),
      };
    });
    await writeFile(
      info.outputPath('camera-hold-pixels.json'),
      JSON.stringify(differences, null, 2)
    );
    for (const { preview, export: encoded } of differences) {
      expect(preview.primary, 'The frozen primary preview must retain its pixels').toBeLessThan(
        0.02
      );
      expect(
        encoded.primary,
        'The frozen WebM source allows rounding during encoding'
      ).toBeLessThan(0.55);
      if (args.cameraHold.mode === 'moving') {
        expect(
          preview.camera,
          'Camera movement must remain visible during the hold'
        ).toBeGreaterThan(0.5);
        expect(encoded.camera, 'WebM must keep the same camera movement').toBeGreaterThan(0.5);
      } else {
        expect(preview.camera, 'The frozen camera preview must retain its pixels').toBeLessThan(
          0.02
        );
        // A WebM keyframe in this hold changes the quantized camera region by 0.74/255.
        expect(
          encoded.camera,
          'The frozen WebM camera allows rounding during encoding'
        ).toBeLessThan(0.9);
        expect(preview.text, 'Text motion must continue over both held tracks').toBeGreaterThan(
          0.5
        );
        expect(encoded.text, 'WebM must keep the same text motion').toBeGreaterThan(0.5);
      }
    }
  }
  if (terminal) expect(terminal.difference).toBeLessThan(0.02);
  if (hold) {
    // The exported fixture varied by 0.11 luma levels while held and by over three levels on either side.
    expect(hold.maximumStaticDifference).toBeLessThan(0.5);
    const minimumEdgeDifference = args.staticHold?.minimumEdgeDifference ?? 1;
    expect(hold.previousDifference).toBeGreaterThan(minimumEdgeDifference);
    expect(hold.nextDifference).toBeGreaterThan(minimumEdgeDifference);
  }
  for (const frame of frames) {
    const aligned = frame.candidates[1]!.meanRgb;
    // The full-size encoded Accordion pilot measured a mean RGB difference of up to 5.73/255.
    expect(aligned, JSON.stringify(frame)).toBeLessThan(8);
    expect(aligned, JSON.stringify(frame)).toBeLessThanOrEqual(
      Math.min(...frame.candidates.map((c) => c.meanRgb)) + 0.05
    );
  }
}
