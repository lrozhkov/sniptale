import { bindReviewSourceStyles } from './project-scene';
import { buildReviewTimeMap } from './timeline';
import { resolveVideoSourceStyleFrame } from '../project/scene/source-style-frame';
import { resolveVideoCompositionFrame } from '../composition/timeline/frame';
import { createSourceImageFilter } from '../../image-filters/contract';
import { createQuickEditWatermark } from '../project/scene/watermark';
import { updateQuickEditBackground } from './advanced/background';
import { expect, it } from 'vitest';
import { createGradientPaint } from '@sniptale/foundation/paint';
import {
  getFittedMediaContentFrame,
  getFittedMediaWindowFrame,
} from '../composition/draw/fitted-media';
import { hydrateVideoProject } from '../project/hydration';
import { isExportReadyVideoProject } from '../project/validation/root';
import { computeQuickEditSceneLayout, computeQuickEditSceneSize } from './advanced/scene';
import { fitQuickEditSourceCrop } from './advanced/canvas';
import { planReviewProjectConversion } from './project-conversion';
import { fixture } from './project-conversion.test-support';
import { createQuickEditSourceStyle } from './advanced/source-style';
import { anchorReviewVisualSource } from './visual-anchor';

function styledFixture() {
  const input = fixture();
  input.document.advancedContent.canvas = {
    width: 320,
    height: 360,
    crop: { x: 0.1, y: 0.1, width: 0.7, height: 0.8 },
  };
  input.document.advancedContent.windowHeader = {
    kind: 'browser',
    style: 'windows',
    theme: 'light',
    title: 'Authored title',
    url: 'https://example.com',
    faviconEnabled: false,
  };
  input.document.advancedContent.background = {
    enabled: true,
    type: 'solid',
    color: '#123456ff',
    zoomBehavior: 'window',
    layout: {
      padding: 17.25,
      cornerRadius: 18,
      blur: 3,
      shadow: { intensity: 35.5, color: '#090a0bcc' },
    },
  };
  return input;
}

it('transfers enabled or disabled background motion through Native hydration', () => {
  for (const enabled of [true, false]) {
    const input = styledFixture();
    const motion = {
      mode: 'waves' as const,
      speed: 35,
      intensity: 80,
      keys: {
        solidColor: [{ id: 'k', at: 0.25, value: '#abcd1234', transition: 'linear' as const }],
      },
    };
    input.document.advancedContent.background = {
      ...input.document.advancedContent.background,
      motion,
    };
    if (!enabled)
      input.document.advancedContent.background = updateQuickEditBackground(
        input.document.advancedContent.background,
        { enabled: false }
      );
    const result = planReviewProjectConversion(input);
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    expect(result.project.sceneBackground?.motion).toEqual(motion);
    expect(
      hydrateVideoProject(JSON.parse(JSON.stringify(result.project)))?.sceneBackground?.motion
    ).toEqual(motion);
  }
});

it('keeps the Gallery decorated scene through cuts speed and Native reopen', () => {
  const input = styledFixture();
  input.document.edits.push({
    id: 'speed',
    kind: 'speed',
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2,
    audio: 'speed',
  });
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const content = input.document.advancedContent;
  const scene = {
    source: input.source,
    canvas: content.canvas,
    windowHeader: content.windowHeader,
    background: content.background,
  };
  const output = computeQuickEditSceneSize(scene);
  const gallery = computeQuickEditSceneLayout({
    ...scene,
    output,
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  });
  expect(result.project.width).toBe(output.width);
  expect(result.project.height).toBe(output.height);
  expect(result.project.sceneBackground).toEqual({ kind: 'solid', color: '#123456ff', blur: 3 });
  for (const clip of result.project.clips) {
    if (clip.type !== 'VIDEO') continue;
    expect(clip.sourceCrop).toEqual(
      fitQuickEditSourceCrop(input.source, content.canvas!, content.canvas!.crop)
    );
    expect(clip.windowHeader).toEqual(content.windowHeader);
    expect(clip.windowCornerRadius).toBe(18);
    expect(clip.shadowIntensity).toBe(35.5);
    expect(clip.shadowColor).toBe('#090a0bcc');
    const mapping = {
      sourceWidth: input.source.width,
      sourceHeight: input.source.height,
      frame: clip.transform,
      ...(clip.sourceCrop ? { sourceCrop: clip.sourceCrop } : {}),
      ...(clip.windowHeader ? { windowHeader: clip.windowHeader } : {}),
      fitMode: clip.fitMode,
    };
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(getFittedMediaWindowFrame(mapping)[key]).toBeCloseTo(gallery.windowRect[key], 7);
      expect(getFittedMediaContentFrame(mapping)[key]).toBeCloseTo(gallery.videoRect[key], 7);
    }
  }
  expect(isExportReadyVideoProject(result.project)).toBe(true);
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
  expect(reopened.clips.map((clip) => ({ ...clip, timelineLaneId: undefined }))).toEqual(
    result.project.clips.map((clip) => ({ ...clip, timelineLaneId: undefined }))
  );
  expect(reopened.sceneBackground).toEqual(result.project.sceneBackground);
  expect(input).toEqual(before);
});

it('retains gradient paint and remembered solid paint in existing scene variants', () => {
  const input = styledFixture();
  let stop = 0;
  const gradient = createGradientPaint('#123456ff', () => `stop-${stop++}`, 'linear');
  if (gradient.kind !== 'gradient') throw new Error('Expected gradient');
  input.document.advancedContent.background = {
    enabled: true,
    type: 'gradient',
    gradient: gradient.gradient,
    rememberedPaint: { kind: 'solid', color: '#abcdef22' },
    layout: { padding: 20, cornerRadius: 15 },
  };
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  expect(result.project.sceneBackground).toEqual({
    kind: 'gradient',
    gradient: gradient.gradient,
    zoomBehavior: 'fixed',
    remembered: { solid: { kind: 'solid', color: '#abcdef22' } },
  });
});

it.each(['image', 'remembered-image'] as const)(
  'refuses unsupported %s scene data without mutating the source',
  (variant) => {
    const input = styledFixture();
    if (variant === 'image')
      input.document.advancedContent.background = {
        enabled: true,
        type: 'image',
        assetId: 'project-asset:image',
        imageFit: 'cover',
        layout: { padding: 10, cornerRadius: 2 },
      };
    if (variant === 'remembered-image')
      input.document.advancedContent.background.rememberedImage = {
        assetId: 'project-asset:image',
        imageFit: 'contain',
      };
    const before = structuredClone(input);
    const result = planReviewProjectConversion(input);
    expect(result.status).toBe('blocked');
    expect(input).toEqual(before);
  }
);

it.each([false, true])(
  'accepts empty zoom enabled=%s without inventing a Native motion region',
  (enabled) => {
    const input = styledFixture();
    input.document.advancedContent.zoom = { enabled, regions: [] };
    const result = planReviewProjectConversion(input);
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    expect(result.project.motionRegions ?? []).toEqual([]);
  }
);

it('keeps a basic Gallery window header dormant through independent conversion and reopen', () => {
  const input = fixture();
  input.ui.mode = 'basic';
  const header = {
    kind: 'browser' as const,
    style: 'macos' as const,
    theme: 'dark' as const,
    title: 'Сохранённое окно',
    url: 'https://example.test/retained',
    faviconEnabled: false,
  };
  input.document.advancedContent.windowHeader = header;
  input.document.advancedContent.zoom.regions = [
    {
      id: 'retained-basic-focus',
      start: 0,
      end: 2,
      sourceAnchor: { start: 0, end: 2 },
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'linear', duration: 0.2 },
      exit: { type: 'linear', duration: 0.2 },
    },
  ];
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const restored = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
  expect(restored.version).toBe(37);
  expect(restored.utilityLanes?.camera?.visible).toBe(false);
  expect(restored.motionRegions?.length).toBeGreaterThan(0);
  expect(isExportReadyVideoProject(restored)).toBe(true);
  for (const clip of restored.clips) {
    if (clip.type !== 'VIDEO') continue;
    expect(clip).not.toHaveProperty('windowHeader');
    expect(clip).toMatchObject({ rememberedWindowHeader: header });
    expect(clip.transform).toMatchObject({
      x: 0,
      y: 0,
      width: input.source.width,
      height: input.source.height,
    });
  }
  expect(input).toEqual(before);
});

it('retains a basic-mode canvas and crop without changing the visible source', () => {
  const input = styledFixture();
  input.ui.mode = 'basic';
  input.document.advancedContent.background = { enabled: false };
  delete input.document.advancedContent.windowHeader;
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
  expect(project).toMatchObject({
    version: 37,
    width: input.source.width,
    height: input.source.height,
    rememberedCanvas: { width: 320, height: 360 },
  });
  const crop = fitQuickEditSourceCrop(
    input.source,
    input.document.advancedContent.canvas!,
    input.document.advancedContent.canvas!.crop
  );
  for (const clip of project.clips) {
    if (clip.type !== 'VIDEO') continue;
    expect(clip).not.toHaveProperty('sourceCrop');
    expect(clip).toMatchObject({
      rememberedSourceCrop: crop,
      transform: { x: 0, y: 0, width: input.source.width, height: input.source.height },
    });
  }
  expect(isExportReadyVideoProject(project)).toBe(true);
  expect(isExportReadyVideoProject({ ...project, version: 34 })).toBe(false);
  expect(
    isExportReadyVideoProject({ ...project, rememberedCanvas: { width: -1, height: 360 } })
  ).toBe(false);
  expect(input).toEqual(before);
});

it('transfers basic scene appearance without enabling paint, watermark or window styling', () => {
  const input = styledFixture();
  input.ui.mode = 'basic';
  const watermark = { ...createQuickEditWatermark('Retained mark'), mode: 'text' as const };
  input.document.advancedContent.watermark = watermark;
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  expect(result.project).toMatchObject({
    version: 36,
    width: input.source.width,
    height: input.source.height,
    sceneBackground: { kind: 'solid', color: '#123456ff', blur: 3, enabled: false },
    watermark,
    watermarkEnabled: false,
  });
  for (const clip of result.project.clips) {
    if (clip.type !== 'VIDEO') continue;
    expect(clip).toMatchObject({
      rememberedWindowLayout: {
        padding: 17.25,
        windowCornerRadius: 18,
        shadowIntensity: 35.5,
        shadowColor: '#090a0bcc',
        shadowMode: 'BACKDROP',
      },
      transform: { x: 0, y: 0, width: input.source.width, height: input.source.height },
    });
    expect(clip).not.toHaveProperty('windowCornerRadius');
    expect(clip.shadowIntensity ?? 0).toBe(0);
  }
  expect(isExportReadyVideoProject(result.project)).toBe(true);
  expect(hydrateVideoProject(JSON.parse(JSON.stringify(result.project)))).toMatchObject({
    watermark,
    watermarkEnabled: false,
  });
  expect(isExportReadyVideoProject({ ...result.project, version: 35 })).toBe(false);
  expect(input).toEqual(before);
});

it('retains an explicitly disabled background layout and paint without suppressing unrelated advanced settings', () => {
  const input = styledFixture();
  input.document.advancedContent.background = updateQuickEditBackground(
    input.document.advancedContent.background,
    { enabled: false }
  );
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  expect(result.project.sceneBackground).toMatchObject({
    enabled: false,
    kind: 'solid',
    color: '#123456ff',
    blur: 3,
  });
  for (const clip of result.project.clips) {
    if (clip.type !== 'VIDEO') continue;
    expect(clip).toMatchObject({
      rememberedWindowLayout: { padding: 17.25, windowCornerRadius: 18 },
      windowHeader: input.document.advancedContent.windowHeader,
    });
    expect(clip).not.toHaveProperty('windowCornerRadius');
  }
});

it('keeps a distinct passive layout without replacing the active layout blur or clip style', () => {
  const input = styledFixture();
  input.document.advancedContent.background.rememberedLayout = {
    padding: 7,
    cornerRadius: 8,
    blur: 9,
  };
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  expect(result.project.sceneBackground).toMatchObject({ blur: 3, rememberedBlur: 9 });
  for (const clip of result.project.clips) {
    if (clip.type !== 'VIDEO') continue;
    expect(clip).toMatchObject({
      windowCornerRadius: 18,
      rememberedWindowLayout: { padding: 7, windowCornerRadius: 8 },
    });
  }
});

it.each(['basic', 'advanced'] as const)(
  'preserves source filters through cuts rates conversion and Native reopen in %s mode',
  (mode) => {
    const input = fixture();
    input.ui.mode = mode;
    input.document.edits.push({
      id: 'rate',
      kind: 'speed',
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
      rate: 2,
      audio: 'speed',
    });
    const stack = {
      version: 1 as const,
      filters: [
        createSourceImageFilter('bloom', 'bloom'),
        ...(['monochrome', 'sepia', 'sharpen', 'pixelate', 'vignette', 'grain'] as const).map(
          (kind) => createSourceImageFilter(kind, kind)
        ),
        { ...createSourceImageFilter('blur', 'blur'), enabled: false },
        createSourceImageFilter('color', 'color'),
      ],
    };
    input.document.advancedContent.sourceFilters = stack;
    const before = structuredClone(input);
    const result = planReviewProjectConversion(input);
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    expect(result.project.version).toBe(52);
    const restored = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
    expect(isExportReadyVideoProject(restored)).toBe(true);
    const videos = restored.clips.filter((clip) => clip.type === 'VIDEO');
    expect(videos.length).toBeGreaterThan(1);
    for (const clip of videos) {
      expect(clip.sourceFilters).toEqual(stack);
      expect(clip.sourceFilters).not.toBe(stack);
    }
    expect(
      restored.clips
        .filter((clip) => clip.type !== 'VIDEO')
        .every((clip) => !('sourceFilters' in clip))
    ).toBe(true);
    expect(input).toEqual(before);
  }
);

it('keeps local style overrides, inheritance and both transition edges after reopening', () => {
  const input = fixture();
  input.document.advancedContent.sourceStyles = [
    createQuickEditSourceStyle({
      id: 'style-1',
      placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#112233ff',
          layout: { padding: 12, cornerRadius: 8 },
        },
      },
    })!,
  ];
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  expect(result.project.version).toBe(61);
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
  expect(resolveVideoSourceStyleFrame(reopened, 1.5).project.sceneBackground).toMatchObject({
    kind: 'solid',
    color: '#112233ff',
  });
  expect(resolveVideoSourceStyleFrame(reopened, 3).project).toBe(reopened);
  expect(input).toEqual(before);

  const v39Input = fixture();
  v39Input.document.advancedContent.sourceStyles = [
    createQuickEditSourceStyle({
      id: 'style-inherit-transition',
      placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
      inherit: { background: true, windowHeader: true, sourceFilters: true },
      enter: { type: 'dissolve', duration: 0.4 },
      exit: { type: 'fade-black', duration: 0.4, color: '#000000ff' },
    })!,
  ];
  const v39Before = structuredClone(v39Input);
  const inherited = planReviewProjectConversion(v39Input);
  if (inherited.status !== 'prepared') throw new Error(JSON.stringify(inherited));
  const stack = { version: 1 as const, filters: [createSourceImageFilter('blur', 'after-import')] };
  const changed = {
    ...inherited.project,
    clips: inherited.project.clips.map((clip) =>
      clip.type === 'VIDEO' ? { ...clip, sourceFilters: stack } : clip
    ),
  };
  const during = resolveVideoSourceStyleFrame(changed, 1.2);
  expect(during.edge?.progress).toBeCloseTo(0.5, 9);
  expect(during.to!.clips.find((clip) => clip.type === 'VIDEO')!.sourceFilters).toEqual(stack);
  expect(resolveVideoSourceStyleFrame(changed, 2.8).edge?.fadeOpacity).toBeCloseTo(1, 9);
  expect(v39Input).toEqual(v39Before);
});

it('retains keyed Zoom on its source and retains cursor easing without data loss', () => {
  const focusInput = fixture();
  focusInput.ui.tracks.zoom = true;
  focusInput.document.advancedContent.zoom = {
    enabled: true,
    regions: [
      {
        id: 'z-keyed',
        followCursor: false,
        start: 1,
        end: 4,
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'ease-in-out', duration: 0.3 },
        exit: { type: 'ease-in-out', duration: 0.3 },
        keys: [
          {
            id: 'k0',
            at: 0,
            family: 'zoom',
            motionBlur: { enabled: true, strength: 0.65 },
            transition: 'linear',
            transform: { scale: 1.5, centerX: 0.25, centerY: 0.5 },
          },
          {
            id: 'k1',
            at: 1,
            family: 'zoom',
            transform: { scale: 2.5, centerX: 0.75, centerY: 0.5 },
          },
        ],
      },
    ],
  };
  const focusBefore = structuredClone(focusInput);
  const converted = planReviewProjectConversion(focusInput);
  expect(converted.status).toBe('prepared');
  if (converted.status !== 'prepared') throw Error('Missing zoom');
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(converted.project)));
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  for (const part of reopened.motionRegions!)
    expect(part.keys).toEqual(focusInput.document.advancedContent.zoom.regions[0]!.keys);
  const camera = resolveVideoCompositionFrame(reopened, 2.5).camera;
  expect(camera.scale * (camera.sourceContentTransform?.[0] ?? 1)).toBeCloseTo(2, 6);
  expect(camera.motionBlurAmount).toBeCloseTo(0.65);
  expect(resolveVideoCompositionFrame(reopened, 1.1).camera.motionBlurAmount).toBe(0);
  const earlier = resolveVideoCompositionFrame(reopened, 2).camera;
  expect(earlier.scale * (earlier.sourceContentTransform?.[0] ?? 1)).toBeCloseTo(1.5 + 1 / 3, 6);
  expect(focusInput).toEqual(focusBefore);

  const cursorInput = fixture();
  cursorInput.document.advancedContent.cursorMotions = [
    {
      id: 'cm-eased',
      start: 1,
      end: 4,
      enabled: true,
      shape: 'arrow',
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
      easing: 'smooth',
      points: [
        { id: 'p0', at: 0, x: 0.2, y: 0.2, easing: 'hold' },
        { id: 'p1', at: 1, x: 0.8, y: 0.8 },
      ],
    },
  ];
  const cursorBefore = structuredClone(cursorInput);
  const convertedCursor = planReviewProjectConversion(cursorInput);
  if (convertedCursor.status !== 'prepared') throw new Error(JSON.stringify(convertedCursor));
  expect(
    convertedCursor.project.sourceInteractionDocuments?.[0]?.cursorMotions[0]?.points[0]?.easing
  ).toBe('hold');
  expect(cursorInput).toEqual(cursorBefore);
});

it.each(['advanced', 'basic'] as const)(
  'binds %s style span across cut, freeze and speed with one authored entrance',
  (mode) => {
    const input = fixture();
    input.ui.mode = mode;
    input.document.edits.push(
      {
        kind: 'speed',
        id: 'speed',
        start: 1,
        end: 3,
        requestedStart: 1,
        requestedEnd: 3,
        rate: 2,
        audio: 'mute',
      },
      {
        kind: 'freeze',
        id: 'freeze',
        start: 5,
        end: 5,
        requestedStart: 5,
        requestedEnd: 5,
        duration: 1,
        frameTime: 4.98,
        frameDuration: 0.04,
      }
    );
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan.issues));
    const content = input.document.advancedContent;
    content.sourceStyles = [
      createQuickEditSourceStyle({
        id: 'style',
        placement: {
          start: 1,
          end: 6,
          visualAnchor: anchorReviewVisualSource({ start: 1, end: 6 }),
        },
        inherit: { windowHeader: true, sourceFilters: true },
        appearance: {
          background: {
            enabled: true,
            type: 'solid',
            color: '#113355ff',
            layout: { padding: 8, cornerRadius: 4 },
          },
        },
        enter: { type: 'dissolve', duration: 3 },
      })!,
    ];
    const before = structuredClone(content);
    bindReviewSourceStyles(
      plan.timeline,
      content,
      buildReviewTimeMap(8, input.document.edits),
      [],
      mode === 'basic'
    );
    expect(content).toEqual(before);
    const clips = plan.timeline.videoClips;
    const hold =
      mode === 'advanced'
        ? clips.find((clip) => clip.playbackWindow)
        : clips.flatMap((clip) => clip.disabledFreezes ?? [])[0];
    expect(hold?.sourceStyles).toMatchObject([{ start: 0, end: 1, id: 'style' }]);
    const project = { ...plan.project, clips };
    if (mode === 'basic') {
      expect(resolveVideoSourceStyleFrame(project, 2.4).project).toBe(project);
      expect(hold?.sourceStyles?.[0]?.disabled).toBe(true);
    } else {
      for (const time of [1, 1.9, 2, 2.5, 3.8]) {
        const frame = resolveVideoSourceStyleFrame(project, time);
        expect(frame.edge?.progress).toBeCloseTo((time - 1) / 3, 9);
        expect(frame.to?.sceneBackground).toMatchObject({ kind: 'solid', color: '#113355ff' });
      }
    }
  }
);

it('matches a cropped animated window and its header before and after transfer on a fixed canvas', async () => {
  const { sampleQuickEditWindow } = await import('./advanced/scene');
  const { editBackgroundKeys } = await import('../project/scene/background-keys');
  const input = styledFixture();
  const content = input.document.advancedContent;
  const background = content.background;
  if (!background.enabled) throw new Error('background');
  background.motion = editBackgroundKeys(background, [
    { property: 'padding', at: 1, value: 20 },
    { property: 'padding', at: 3, value: 48 },
    { property: 'offsetX', at: 1, value: -5 },
    { property: 'offsetX', at: 3, value: 5 },
    { property: 'offsetY', at: 1, value: 4 },
    { property: 'windowScale', at: 1, value: 80 },
    { property: 'cornerRadius', at: 1, value: 25 },
    { property: 'shadowIntensity', at: 2, value: 75 },
    { property: 'shadowColor', at: 2, value: '#102030' },
  ]);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
  const before = structuredClone(project);
  const output = { width: project.width, height: project.height };
  for (const time of [0.25, 1, 2, 3, 3.8, 1.5]) {
    const scene = {
      source: input.source,
      canvas: content.canvas,
      windowHeader: content.windowHeader,
      background: sampleQuickEditWindow(background, time),
    };
    expect(computeQuickEditSceneSize(scene)).toMatchObject(output);
    const layout = computeQuickEditSceneLayout({
      ...scene,
      output,
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    });
    const view = resolveVideoSourceStyleFrame(project, time).project;
    const layer = resolveVideoCompositionFrame(view, time).visualLayers.find(
      (l) => l.kind === 'video'
    );
    if (!layer || layer.kind !== 'video') throw new Error('video');
    const clip = layer.clip;
    expect(clip).toMatchObject({
      shadowColor: '#102030ff',
      windowCornerRadius: 25,
      shadowIntensity: 75,
    });
    const mapping = {
      sourceWidth: input.source.width,
      sourceHeight: input.source.height,
      frame: clip.transform,
      sourceCrop: clip.sourceCrop!,
      windowHeader: clip.windowHeader!,
      fitMode: clip.fitMode,
    };
    for (const axis of ['x', 'y', 'width', 'height'] as const) {
      expect(getFittedMediaWindowFrame(mapping)[axis]).toBeCloseTo(layout.windowRect[axis], 7);
      expect(getFittedMediaContentFrame(mapping)[axis]).toBeCloseTo(layout.videoRect[axis], 7);
    }
  }
  expect(project).toEqual(before);
});
