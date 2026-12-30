import { beforeEach, expect, it, vi } from 'vitest';
import {
  createGuideProject,
  createTourDocument,
  createTourImageSlide,
} from '../../../features/scenario/project/public';
import { createTranslator } from '../../../platform/i18n';
import { FontBudgetExceeded, LibraryGlyphUnavailable } from '../../../workflows/fonts/embed';
import { SCENARIO_PREVIEW_MAX_BYTES } from '../../../features/scenario/tour-player/preview-contract';
import { tourPlayerLabels } from '../tour/labels';
const io = vi.hoisted(() => ({
  embed: vi.fn(),
  check: vi.fn(),
  verify: vi.fn(),
  asset: vi.fn(),
  raster: vi.fn(),
  sink: vi.fn(),
  record: vi.fn(),
  capture: vi.fn(),
  retain: vi.fn(),
  captureAbort: vi.fn(),
  finish: vi.fn(),
}));
vi.mock('../../../workflows/fonts/embed', async (original) => ({
  ...(await original<typeof import('../../../workflows/fonts/embed')>()),
  embedLibraryFonts: io.embed,
  assertPortableText: io.check,
  verifyFontApprovals: io.verify,
}));
vi.mock('../../../composition/persistence/scenario/store/public', () => ({
  getScenarioAssetBlob: io.asset,
  saveScenarioExportRecord: io.record,
}));
vi.mock('../../../composition/archive-transfer', async (original) => ({
  ...(await original<typeof import('../../../composition/archive-transfer')>()),
  createDirectFileSink: io.sink,
}));
vi.mock('./tour-html-images', () => ({ prepareTourRaster: io.raster }));
vi.mock('../../../composition/persistence/scenario/export-artifacts', () => ({
  createScenarioHtmlCapture: io.capture,
}));
import { prepareTourHtml, prepareTourView, saveTourHtml } from './tour-html';
function fixture() {
  const project = createGuideProject('Export');
  const tour = createTourDocument();
  const slide = createTourImageSlide('first');
  slide.title = 'first';
  slide.image = {
    assetId: 'image',
    width: 640,
    height: 360,
    alt: 'Screenshot',
    galleryAssetId: 'private-gallery',
    editDocumentId: null,
    source: { kind: 'import', filename: 'private-file.png' },
  };
  const voice = {
    assetId: 'audio',
    duration: 4,
    trimStart: 1,
    trimEnd: 3,
    gain: 0.5,
    transcript: 'Authored voice',
  };
  slide.actions.unshift({
    type: 'annotation' as const,
    object: {
      id: slide.id + '-voice',
      text: '',
      anchor: null,
      appearance: null,
      narration: { ...voice, trigger: 'enter' as const },
    },
  });
  slide.masks = [
    {
      id: 'private',
      kind: 'redact',
      color: '#000000',
      opacity: 1,
      rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      narration: { ...voice, trigger: 'activation' as const },
    },
  ];
  const other = structuredClone(slide);
  other.id = 'second';
  other.actions.forEach((entry) => {
    entry.object.id = 'second-' + entry.object.id;
  });
  other.masks = [];
  tour.slides = [slide, other];
  tour.audioResources = [{ assetId: 'unused', name: 'unused', duration: 1 }];
  project.tour = tour;
  io.asset.mockImplementation(
    async (id: string) => new Blob([id], { type: id === 'image' ? 'image/png' : 'audio/wav' })
  );
  io.raster.mockResolvedValue({
    blob: new Blob(['sanitized'], { type: 'image/png' }),
    width: 320,
    height: 180,
  });
  return {
    project,
    options: { optimize: false, maxEdge: 1920, quality: 0.85 },
    labels: tourPlayerLabels(createTranslator('en')),
    signal: new AbortController().signal,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  io.finish.mockImplementation(async (ref) => ({ ref }));
  io.capture.mockImplementation(async () => {
    const chunks: Uint8Array[] = [];
    return {
      append: async (chunk: Uint8Array) => {
        chunks.push(new Uint8Array(chunk));
        io.retain(chunk);
      },
      abort: io.captureAbort,
      finalize: () =>
        io.finish({
          assetId: 'saved-html',
          createdAt: 1,
          sha256: null,
          mimeType: 'text/html;charset=utf-8',
          size: chunks.reduce((size, chunk) => size + chunk.length, 0),
          location: { kind: 'opfs', objectKey: 'objects/saved-html' },
        }),
    };
  });
});
it('uses the supplied read-only media authority without invoking export persistence', async () => {
  const args = fixture();
  const readAsset = vi.fn(
    async (id: string) => new Blob([id], { type: id === 'image' ? 'image/png' : 'audio/wav' })
  );
  const blob = await prepareTourView({ ...args, readAsset });
  expect(blob.size).toBeGreaterThan(0);
  expect(readAsset.mock.calls.map(([id]) => id)).toEqual(['image', 'audio']);
  expect(io.asset).not.toHaveBeenCalled();
  expect(io.sink).not.toHaveBeenCalled();
  expect(io.record).not.toHaveBeenCalled();
});

it('checks default caption glyphs for export without duplicating Golos or blocking local reading', async () => {
  const args = fixture();
  const slide = args.project.tour!.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Expected image');
  slide.actions[0]!.object.text = '漢字';
  io.check.mockRejectedValueOnce(new LibraryGlyphUnavailable('漢'));
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'fontUnavailable', character: '漢' },
  });
  expect(io.check.mock.calls[0]?.[0].get('face-golos')).toContain('漢字');
  expect(await (await prepareTourView(args)).text()).toContain('漢字');
  expect(io.check).toHaveBeenCalledOnce();
  slide.actions[0]!.object.text = 'Caption';
  const artifact = await prepareTourHtml(args);
  expect(io.check).toHaveBeenCalledTimes(2);
  expect(io.embed).not.toHaveBeenCalled();
  expect(artifact.approvals.size).toBe(0);
  expect(io.sink).not.toHaveBeenCalled();
});

it('refuses unavailable tour fonts and retries using the library projection', async () => {
  const args = fixture();
  args.project.tour!.style.textAppearance.font = 'face-literata';
  args.project.tour!.style.hotspotAppearance = args.project.tour!.style.textAppearance;
  const slide = args.project.tour!.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Expected image');
  slide.actions[0]!.object.text = 'Caption';
  io.check.mockRejectedValueOnce(new Error('Unsupported glyph'));
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'fontUnavailable' },
  });
  expect(io.embed).not.toHaveBeenCalled();
  expect(io.check.mock.calls[0]?.[0].get('face-literata')).toContain('Caption');
  io.embed.mockRejectedValueOnce(new FontBudgetExceeded());
  await expect(prepareTourHtml(args)).rejects.toMatchObject({ blocker: { code: 'htmlBudget' } });
  io.embed.mockRejectedValueOnce(new Error('private font metadata')).mockResolvedValue({
    css: '@font-face{font-family:"Sniptale-face-literata";src:url("data:font/woff2;base64,AA==")}',
    licenses: 'Sample license',
    approvals: new Map(),
  });
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'fontUnavailable' },
  });
  expect(io.sink).not.toHaveBeenCalled();
  expect(io.record).not.toHaveBeenCalled();
  const artifact = await prepareTourHtml(args);
  expect(io.embed).toHaveBeenLastCalledWith(['face-literata'], SCENARIO_PREVIEW_MAX_BYTES);
  const html = await artifact.blob.text();
  expect(html).toContain('data-tour-font-licenses>Sample license</pre>');
  expect(html).toContain('font-family:"Sniptale-face-literata"');
});

it('checks the original font approvals on every save and again after the native picker', async () => {
  const args = fixture();
  const id = `face-file-${'a'.repeat(64)}` as const;
  const tour = args.project.tour!;
  tour.style.textAppearance.font = id;
  const slide = tour.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Expected image');
  slide.actions[0]!.object.text = 'Caption';
  const approvals = new Map([[id, 'Original license']]);
  io.embed.mockResolvedValue({
    css: `@font-face{font-family:"Sniptale-${id}";src:url("data:font/woff2;base64,AA==")}`,
    licenses: 'Original license',
    approvals,
  });
  const artifact = await prepareTourHtml(args);
  const preview = await artifact.blob.text();
  const write = vi.fn<(bytes: Uint8Array) => void>();
  const close = vi.fn();
  const abort = vi.fn();
  io.sink.mockImplementation(async () => ({
    writable: new WritableStream<Uint8Array>({ write }),
    close,
    abort,
  }));
  expect(await saveTourHtml(artifact, args.signal)).toBe('saved');
  expect(io.verify).toHaveBeenCalledWith(approvals);
  expect(io.record).toHaveBeenCalledOnce();
  write.mockClear();
  io.retain.mockClear();
  const denied = { blocker: { code: 'fontUnavailable', approvalChanged: true } };
  io.verify.mockRejectedValueOnce(new Error('revoked'));
  await expect(saveTourHtml(artifact, args.signal)).rejects.toMatchObject(denied);
  expect(io.sink).toHaveBeenCalledOnce();
  io.verify.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('changed license'));
  await expect(saveTourHtml(artifact, args.signal)).rejects.toMatchObject(denied);
  expect(write).not.toHaveBeenCalled();
  expect(io.retain).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  expect(abort).toHaveBeenCalledOnce();
  expect(io.captureAbort).toHaveBeenCalledOnce();
  expect(io.record).toHaveBeenCalledOnce();
  expect(await artifact.blob.text()).toBe(preview);
  expect(await saveTourHtml(artifact, args.signal)).toBe('saved');
  expect(io.embed).toHaveBeenCalledOnce();
  const saved = new Blob(write.mock.calls.map(([bytes]) => new Uint8Array(bytes)));
  expect(await saved.text()).toBe(preview);
});

it('prepares unique media, sanitized shared pixels, object audio, and no capture metadata', async () => {
  const args = fixture();
  const artifact = await prepareTourHtml(args);
  const html = await artifact.blob.text();
  expect(io.asset.mock.calls.map(([id]) => id)).toEqual(['image', 'audio']);
  expect(io.raster).toHaveBeenCalledTimes(1);
  expect(io.raster.mock.calls[0]![1]).toHaveLength(1);
  expect(html.split(btoa('sanitized'))).toHaveLength(2);
  expect(html).not.toContain('private-gallery');
  expect(html).not.toContain('private-file');
  expect(html).not.toContain('unused');
  expect(html).toContain('data:audio/wav;base64,');
  expect(html).toContain('"trigger":"enter"');
  expect(html).toContain('"trimStart":1');
  const payload = JSON.parse(
    new TextDecoder()
      .decode(new TextEncoder().encode(html))
      .split('<script id="tour-data" type="application/json">')[1]!
      .split('</script>')[0]!
  );
  expect(payload.tour.slides[0].masks).toEqual([]);
  expect(html).not.toContain('"kind":"redact"');
  expect(args.project.tour!.slides[0]).toMatchObject({
    masks: [{ kind: 'redact' }],
    image: { width: 640 },
  });
});
it('keeps shared-source redactions from omitted empty authoring slides', async () => {
  const args = fixture();
  const omitted = args.project.tour!.slides[0]!;
  if (omitted.kind !== 'image') throw new Error('Expected image fixture');
  omitted.actions = [];
  const artifact = await prepareTourHtml(args);
  expect(io.raster.mock.calls[0]![1]).toMatchObject([{ id: 'private', kind: 'redact' }]);
  const html = await artifact.blob.text();
  const payload = JSON.parse(
    html.split('<script id="tour-data" type="application/json">')[1]!.split('</script>')[0]!
  );
  expect(payload.tour.slides.map((slide: { id: string }) => slide.id)).toEqual(['second']);
  expect(html).toContain(btoa('sanitized'));
  expect(omitted.masks[0]!.kind).toBe('redact');
});
it('rejects missing media, unreviewed targets, invalid options and cancellation', async () => {
  const args = fixture();
  io.asset.mockResolvedValue(null);
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'missingImageMedia', slideNumber: 1 },
  });
  const controller = new AbortController();
  controller.abort();
  await expect(prepareTourHtml({ ...args, signal: controller.signal })).rejects.toThrow();
  await expect(
    prepareTourHtml({ ...args, options: { ...args.options, maxEdge: NaN } })
  ).rejects.toThrow();
  const slide = args.project.tour!.slides[0]!;
  if (slide.kind === 'image') slide.requiresTargetReview = true;
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'targetReview', slideNumber: 1 },
  });
});
it('streams precisely the prepared file; aborts write failure and records only after close', async () => {
  const artifact = await prepareTourHtml(fixture());
  const chunks: Uint8Array[] = [];
  const order: string[] = [];
  const abort = vi.fn();
  io.sink.mockResolvedValue({
    writable: new WritableStream({
      write: (chunk: Uint8Array) => {
        chunks.push(chunk);
      },
    }),
    close: async () => {
      order.push('close');
    },
    abort,
  });
  io.record.mockImplementation(async () => {
    order.push('record');
  });
  expect(await saveTourHtml(artifact, new AbortController().signal)).toBe('saved');
  expect(await new Blob(chunks.map((chunk) => new Uint8Array(chunk))).text()).toBe(
    await artifact.blob.text()
  );
  expect(order).toEqual(['close', 'record']);
  expect(io.retain.mock.calls.map(([chunk]) => chunk)).toEqual(chunks);
  expect(io.record).toHaveBeenCalledWith(
    expect.objectContaining({
      html: { mode: 'tour', ref: expect.objectContaining({ size: artifact.blob.size }) },
    })
  );
  io.record.mockClear();
  io.sink.mockResolvedValue({
    writable: new WritableStream({
      write: () => {
        throw new Error('disk');
      },
    }),
    close: vi.fn(),
    abort,
  });
  await expect(saveTourHtml(artifact, new AbortController().signal)).rejects.toThrow('disk');
  expect(abort).toHaveBeenCalledTimes(1);
  expect(io.record).not.toHaveBeenCalled();
});
it('preserves base64 across chunk boundaries and distinguishes history failure after commit', async () => {
  const args = fixture();
  const audio = new Uint8Array(96 * 1024 + 7).map((_, index) => index % 251);
  io.asset.mockImplementation(async (id: string) =>
    id === 'audio'
      ? new Blob([audio], { type: 'audio/wav' })
      : new Blob(['image'], { type: 'image/png' })
  );
  const artifact = await prepareTourHtml(args);
  const html = await artifact.blob.text();
  const encoded = html.match(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/)![1]!;
  expect(Uint8Array.from(atob(encoded), (value) => value.charCodeAt(0))).toEqual(audio);
  const abort = vi.fn();
  io.sink.mockResolvedValue({ writable: new WritableStream(), close: vi.fn(), abort });
  io.record.mockRejectedValue(new Error('history'));
  expect(await saveTourHtml(artifact, new AbortController().signal)).toBe('history-failed');
  expect(abort).not.toHaveBeenCalled();
});

it('shares baked redacted bytes with the stage and strips its private provenance', async () => {
  const args = fixture();
  const tour = args.project.tour!;
  const slide = tour.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Missing image slide');
  tour.stage.image = structuredClone(slide.image);
  const original = JSON.stringify(tour);
  const artifact = await prepareTourHtml(args);
  const html = await artifact.blob.text();
  expect(io.raster).toHaveBeenCalledTimes(1);
  expect(io.raster.mock.calls[0]![1]).toHaveLength(1);
  expect(html.split(btoa('sanitized'))).toHaveLength(2);
  expect(html).not.toContain(`data:image/png;base64,${btoa('image')}`);
  expect(html).not.toContain('private-gallery');
  expect(html).not.toContain('private-file.png');
  expect(html).toContain('"stage":');
  expect(JSON.stringify(tour)).toBe(original);
});

it('prepares a stage-only image through the shared raster authority and fails missing bytes', async () => {
  const args = fixture();
  const slide = args.project.tour!.slides[0]!;
  if (slide.kind !== 'image' || !slide.image) throw new Error('Missing image slide');
  args.project.tour!.stage.image = { ...slide.image, assetId: 'stage-only' };
  io.asset.mockImplementation(
    async (id: string) =>
      new Blob([id], {
        type: id === 'audio' ? 'audio/wav' : 'image/png',
      })
  );
  const artifact = await prepareTourHtml(args);
  expect(artifact.mediaCount).toBe(3);
  expect(io.asset.mock.calls.map(([id]) => id)).toContain('stage-only');
  expect(io.raster).toHaveBeenCalledTimes(2);
  expect(await artifact.blob.text()).not.toContain('private-gallery');
  io.asset.mockImplementation(async (id: string) =>
    id === 'stage-only'
      ? undefined
      : new Blob([id], { type: id === 'audio' ? 'audio/wav' : 'image/png' })
  );
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'missingImageMedia' },
  });
});

it('reads shared music and narration once, and includes music-only bindings', async () => {
  const args = fixture();
  args.project.tour!.backgroundMusic = {
    assetId: 'audio',
    duration: 4,
    volume: 0.3,
    loop: true,
    ducking: { enabled: true, level: 0.25 },
  };
  await prepareTourHtml(args);
  expect(io.asset.mock.calls.filter(([id]) => id === 'audio')).toHaveLength(1);
  io.asset.mockClear();
  for (const slide of args.project.tour!.slides) {
    if (slide.kind !== 'image') continue;
    slide.actions = slide.actions.map((entry) =>
      entry.type === 'hotspot'
        ? { type: 'hotspot' as const, object: { ...entry.object, narration: null } }
        : { type: 'annotation' as const, object: { ...entry.object, narration: null } }
    );
    if (slide.kind === 'image') for (const mask of slide.masks) delete mask.narration;
  }
  const result = await prepareTourHtml(args);
  expect(io.asset).toHaveBeenCalledWith('audio');
  expect(result.mediaCount).toBe(2);
  expect(io.asset).not.toHaveBeenCalledWith('unused');
});

it('rejects missing music and aborts after a pending music read without publication', async () => {
  const args = fixture();
  args.project.tour!.backgroundMusic = {
    assetId: 'music',
    duration: 4,
    volume: 0.3,
    loop: true,
    ducking: { enabled: true, level: 0.25 },
  };
  const read = io.asset.getMockImplementation()!;
  io.asset.mockImplementation((id) => (id === 'music' ? undefined : read(id)));
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'missingAudioMedia' },
  });
  const controller = new AbortController();
  io.asset.mockImplementation(async (id) => {
    if (id === 'music') controller.abort();
    return read(id);
  });
  await expect(prepareTourHtml({ ...args, signal: controller.signal })).rejects.toThrow();
  expect(io.sink).not.toHaveBeenCalled();
  expect(io.record).not.toHaveBeenCalled();
});

it('explains empty, unsupported and invalid documents before acquiring media', async () => {
  const args = fixture();
  args.project.tour!.slides = [];
  await expect(prepareTourHtml(args)).rejects.toMatchObject({ blocker: { code: 'noActions' } });
  Object.assign(args.project.tour!, { version: 1 });
  await expect(prepareTourHtml(args)).rejects.toMatchObject({ blocker: { code: 'unsupported' } });
  Object.assign(args.project.tour!, { version: 2, slides: 'invalid' });
  await expect(prepareTourHtml(args)).rejects.toMatchObject({ blocker: { code: 'invalid' } });
  expect(io.asset).not.toHaveBeenCalled();
});

it('identifies missing hotspot images without rejecting text-only stages', async () => {
  const args = fixture();
  const slide = args.project.tour!.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Expected image fixture');
  slide.image = null;
  slide.masks = [];
  slide.actions.push({
    type: 'hotspot',
    object: {
      id: 'point-action',
      label: 'Click here',
      text: 'Continue',
      point: { x: 0.5, y: 0.5 },
      targetRect: null,
      appearance: null,
      visual: { kind: 'point', pulse: true },
    },
  });
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'missingImage', slideTitle: 'first', slideNumber: 1, actionNumber: 2 },
  });
  slide.actions.pop();
  expect((await prepareTourHtml(args)).blob.size).toBeGreaterThan(0);
});

it('reports narration at its global action and allows reattachment without mutating the project', async () => {
  const args = fixture();
  const read = io.asset.getMockImplementation()!;
  io.asset.mockImplementation(async (id) => (id === 'audio' ? undefined : read(id)));
  const original = JSON.stringify(args.project);
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'missingAudioMedia', slideTitle: 'first', actionNumber: 1 },
  });
  expect(JSON.stringify(args.project)).toBe(original);
  io.asset.mockImplementation(read);
  expect((await prepareTourHtml(args)).mediaCount).toBe(2);
});

it('identifies unsafe raster preparation and preserves privacy masks for retry', async () => {
  const args = fixture();
  const original = JSON.stringify(args.project);
  io.raster.mockRejectedValueOnce(new Error('secret browser path'));
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'rasterFailed', slideTitle: 'first', slideNumber: 1 },
  });
  expect(JSON.stringify(args.project)).toBe(original);
  expect(io.sink).not.toHaveBeenCalled();
  expect((await prepareTourHtml(args)).blob.size).toBeGreaterThan(0);
  expect(io.raster.mock.calls.at(-1)![1]).toHaveLength(1);
});

it('reports media-budget refusal before reading the remaining attachments', async () => {
  const args = fixture();
  const source = new Blob(['image'], { type: 'image/png' });
  Object.defineProperty(source, 'size', { value: 128 * 1024 * 1024 + 1 });
  io.asset.mockResolvedValue(source);
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'mediaBudget', slideNumber: 1 },
  });
  expect(io.asset).toHaveBeenCalledTimes(1);
  expect(io.raster).not.toHaveBeenCalled();
});

it.each(['action', 'slide'] as const)(
  'identifies broken %s destinations by contents button label',
  async (kind) => {
    const args = fixture();
    const empty = createTourImageSlide('empty');
    args.project.tour!.slides.push(empty, {
      kind: 'navigation',
      id: 'contents',
      title: 'Choose a topic',
      description: '',
      background: { color: '#ffffff', image: null },
      narration: null,
      timing: { mode: 'inherit', holdSeconds: 4, truncateNarration: false },
      buttons: [
        {
          id: 'broken-link',
          label: 'Finish checkout',
          action:
            kind === 'action'
              ? { kind: 'action', actionId: 'deleted-action' }
              : { kind: 'slide', slideId: 'empty' },
        },
      ],
    });
    await expect(prepareTourHtml(args)).rejects.toMatchObject({
      blocker: {
        code: 'missingTarget',
        slideTitle: 'Choose a topic',
        slideNumber: 4,
        buttonLabel: 'Finish checkout',
      },
    });
    expect(io.asset).not.toHaveBeenCalled();
    const contents = args.project.tour!.slides[3]!;
    if (contents.kind === 'navigation')
      contents.buttons[0]!.action = { kind: 'action', actionId: 'first-voice' };
    expect((await prepareTourHtml(args)).blob.size).toBeGreaterThan(0);
  }
);

it('refuses a missing image with saved privacy masks instead of silently dropping protection', async () => {
  const args = fixture();
  const slide = args.project.tour!.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Expected image fixture');
  slide.image = null;
  const original = JSON.stringify(args.project);
  await expect(prepareTourHtml(args)).rejects.toMatchObject({
    blocker: { code: 'missingImage', slideNumber: 1 },
  });
  expect(JSON.stringify(args.project)).toBe(original);
  expect(io.raster).not.toHaveBeenCalled();
});
