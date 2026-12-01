import { expect, it } from 'vitest';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import type {
  QuickEditSourceStyle,
  QuickEditWindowHeader,
} from '../../features/video/review/advanced/types';
import { loadQuickEditAdvancedState } from '../../features/video/review/advanced/validation';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import {
  createReviewPreviewSceneCapture,
  isRecordedCameraPathRefresh,
  reviewPreviewPreparationKey,
  sameReviewPreviewSceneKey,
  sameReviewPreviewSceneSourceFilters,
  reviewPreviewSceneKey,
  type PreviewScene,
} from './preview-scene';

function scene(): PreviewScene {
  return {
    source: { width: 1904, height: 984 },
    background: { enabled: false },
    zoomRegions: [createQuickEditZoomRegion({ id: 'camera', at: 0 })],
    comments: [],
    keys: [],
    clicks: [],
  };
}

it('retains canonical equality across persistence reordering without losing authored changes', () => {
  const input = scene();
  const key = reviewPreviewSceneKey(input);
  expect(
    reviewPreviewSceneKey({
      ...input,
      source: { height: 984, width: 1904 },
      zoomRegions: input.zoomRegions.map((region) => ({ ...region })),
    })
  ).toEqual(key);
  expect(reviewPreviewSceneKey({ ...input, source: { width: 1280, height: 720 } })).not.toEqual(
    key
  );
  expect(
    reviewPreviewSceneKey({
      ...input,
      zoomRegions: input.zoomRegions.map((region) => ({
        ...region,
        transform: { ...region.transform, scale: 2 },
      })),
    })
  ).not.toEqual(key);
  const second = createQuickEditZoomRegion({ id: 'second', at: 3 });
  expect(
    reviewPreviewSceneKey({ ...input, zoomRegions: [...input.zoomRegions, second] })
  ).not.toEqual(reviewPreviewSceneKey({ ...input, zoomRegions: [second, ...input.zoomRegions] }));
});

it('does not revisit immutable native cursor points after a neighboring overlay changes', () => {
  const input = scene();
  let visits = 0;
  const point = {
    id: 'point',
    time: 0,
    x: 0.5,
    y: 0.5,
    anchor: 'movement' as const,
    interpolation: 'linear' as const,
  };
  Object.defineProperty(point, 'x', {
    enumerable: true,
    get: () => {
      visits++;
      return 0.5;
    },
  });
  const path = {
    version: 1 as const,
    mode: 'follow' as const,
    smoothing: 0.5,
    sensitivity: 0.5,
    gapPolicy: 'hold' as const,
    segments: [
      { id: 'native', start: 0, end: 4, binding: { kind: 'project' as const }, keys: [point] },
    ],
  };
  const camera = { ...input.zoomRegions[0]!, cursorFocus: { path, observed: path } };
  const neighbor = createQuickEditZoomRegion({ id: 'neighbor', at: 5 });
  const first = reviewPreviewSceneKey({ ...input, zoomRegions: [camera, neighbor] });
  const before = visits;
  expect(before).toBeGreaterThan(0);
  const next = reviewPreviewSceneKey({
    ...input,
    zoomRegions: [camera, { ...neighbor, transform: { ...neighbor.transform, scale: 2 } }],
  });
  expect(next).not.toEqual(first);
  expect(visits).toBe(before);
});

it('captures isolated camera data and invalidates authored path replacements', () => {
  const input = scene();
  const path = {
    version: 1 as const,
    mode: 'follow' as const,
    smoothing: 0.5,
    sensitivity: 0.5,
    gapPolicy: 'hold' as const,
    segments: [
      {
        id: 'native',
        start: 0,
        end: 4,
        binding: { kind: 'project' as const },
        keys: [
          {
            id: 'point',
            time: 0,
            x: 0.5,
            y: 0.5,
            anchor: 'movement' as const,
            interpolation: 'linear' as const,
          },
        ],
      },
    ],
  };
  const camera = { ...input.zoomRegions[0]!, cursorFocus: { path, observed: path } };
  input.zoomRegions = [camera];
  const capture = createReviewPreviewSceneCapture();
  const original = capture(input);
  expect(original.zoomRegions[0]!.cursorFocus!.path.segments).not.toBe(path.segments);
  expect(original.zoomRegions[0]!.cursorFocus!.path.segments).toEqual(path.segments);
  const scalar = {
    ...input,
    zoomRegions: [
      {
        ...camera,
        cursorFocus: {
          ...camera.cursorFocus,
          path: { ...path, smoothing: 0.8 },
        },
      },
    ],
  };
  const scalarSnapshot = capture(scalar);
  expect(scalarSnapshot.zoomRegions[0]!.cursorFocus!.path.smoothing).toBe(0.8);
  expect(original.zoomRegions[0]!.cursorFocus!.path.smoothing).toBe(0.5);
  expect(scalarSnapshot.zoomRegions[0]!.cursorFocus!.path.segments).toBe(
    original.zoomRegions[0]!.cursorFocus!.path.segments
  );
  expect(
    sameReviewPreviewSceneKey(reviewPreviewSceneKey(input), reviewPreviewSceneKey(scalar))
  ).toBe(false);
  const changedPath = {
    ...path,
    segments: path.segments.map((segment) => ({
      ...segment,
      keys: segment.keys.map((point) => ({ ...point, x: 0.7 })),
    })),
  };
  const replaced = {
    ...input,
    zoomRegions: [{ ...camera, cursorFocus: { path: changedPath, observed: changedPath } }],
  };
  const updated = capture(replaced);
  expect(updated.zoomRegions[0]!.cursorFocus!.path.segments[0]!.keys[0]!.x).toBe(0.7);
  expect(original.zoomRegions[0]!.cursorFocus!.path.segments[0]!.keys[0]!.x).toBe(0.5);
  expect(
    sameReviewPreviewSceneKey(reviewPreviewSceneKey(input), reviewPreviewSceneKey(replaced))
  ).toBe(false);
  input.source.width = 10;
  expect(original.source.width).toBe(1904);
});

function annotationScene(): PreviewScene {
  return {
    ...scene(),
    annotationEffects: {
      lane: { enabled: true, instances: [] },
      segments: [],
      snapshots: [
        {
          id: 'snapshot',
          schemaVersion: 'sniptale.animation.v1',
          kind: 'standalone',
          documentId: 'document',
          sha256: 'a'.repeat(64),
          source: JSON.stringify({ resource: 'payload'.repeat(16384) }),
          retainedByteLength: 114702,
          assets: [],
        },
      ],
    },
  };
}

it('compares annotation source text outside repeatedly serialized scene metadata', () => {
  const input = annotationScene();
  const first = reviewPreviewSceneKey(input);
  expect(first.content).not.toContain('payload'.repeat(128));
  const reordered = structuredClone(input);
  expect(sameReviewPreviewSceneKey(first, reviewPreviewSceneKey(reordered))).toBe(true);
  reordered.annotationEffects!.snapshots[0]!.source += ' ';
  expect(sameReviewPreviewSceneKey(first, reviewPreviewSceneKey(reordered))).toBe(false);
  expect(sameReviewPreviewSceneKey(first, reviewPreviewSceneKey(input))).toBe(true);
});

it('keeps annotation metadata source ordering and live context in scene identity', () => {
  const input = annotationScene();
  const snapshot = input.annotationEffects!.snapshots[0]!;
  const first = reviewPreviewSceneKey(input, { width: 100, height: 50 });
  expect(
    sameReviewPreviewSceneKey(first, reviewPreviewSceneKey(input, { height: 50, width: 100 }))
  ).toBe(true);
  const changed = structuredClone(input);
  changed.annotationEffects!.snapshots[0]!.assets.push({
    id: 'image',
    assetId: 'asset',
    kind: 'image',
    mimeType: 'image/png',
    byteLength: 32,
    sha256: 'b'.repeat(64),
  });
  expect(
    sameReviewPreviewSceneKey(first, reviewPreviewSceneKey(changed, { width: 100, height: 50 }))
  ).toBe(false);
  expect(
    sameReviewPreviewSceneKey(first, reviewPreviewSceneKey(input, { width: 101, height: 50 }))
  ).toBe(false);
  input.annotationEffects = {
    ...input.annotationEffects!,
    snapshots: [snapshot, { ...snapshot, id: 'other', source: 'other source' }],
  };
  const ordered = reviewPreviewSceneKey(input);
  input.annotationEffects = {
    ...input.annotationEffects,
    snapshots: [...input.annotationEffects.snapshots].reverse(),
  };
  expect(sameReviewPreviewSceneKey(ordered, reviewPreviewSceneKey(input))).toBe(false);
});

it('excludes source filters from preparation key while keeping full scene identity', () => {
  const base = annotationScene();
  const dims = {
    canonical: { width: 1904, height: 984 },
    backing: { width: 640, height: 360 },
  };
  const blur = createSourceImageFilter('blur', 'blur-1');
  if (blur.kind !== 'blur') throw new Error('Expected a blur filter.');
  const enabled: PreviewScene = { ...base, sourceFilters: { version: 1, filters: [blur] } };
  const edited: PreviewScene = {
    ...base,
    sourceFilters: { version: 1, filters: [{ ...blur, parameters: { radius: 24 } }] },
  };
  const disabled: PreviewScene = {
    ...base,
    sourceFilters: { version: 1, filters: [{ ...blur, enabled: false }] },
  };
  const basePrep = reviewPreviewPreparationKey(base, dims, false);
  expect(reviewPreviewPreparationKey(enabled, dims, false)).toBe(basePrep);
  expect(reviewPreviewPreparationKey(edited, dims, false)).toBe(basePrep);
  expect(reviewPreviewPreparationKey(disabled, dims, false)).toBe(basePrep);
  expect(
    sameReviewPreviewSceneKey(
      reviewPreviewSceneKey(base, dims),
      reviewPreviewSceneKey(enabled, dims)
    )
  ).toBe(false);
  expect(
    sameReviewPreviewSceneKey(
      reviewPreviewSceneKey(enabled, dims),
      reviewPreviewSceneKey(edited, dims)
    )
  ).toBe(false);
  expect(
    sameReviewPreviewSceneKey(
      reviewPreviewSceneKey(edited, dims),
      reviewPreviewSceneKey(disabled, dims)
    )
  ).toBe(false);
  expect(
    sameReviewPreviewSceneKey(
      reviewPreviewSceneKey(base, dims),
      reviewPreviewSceneKey({ ...base }, dims)
    )
  ).toBe(true);
  expect(
    reviewPreviewPreparationKey(
      {
        ...enabled,
        background: {
          enabled: true,
          type: 'solid',
          color: '#000000',
          layout: { padding: 0, cornerRadius: 0 },
        },
      },
      dims,
      false
    )
  ).not.toBe(basePrep);
});

it('detects recorded camera refreshes and rejects authored path, metadata, context, or scene edits', () => {
  const base = annotationScene();
  const makePath = (x: number, smoothing = 0.5) => ({
    version: 1 as const,
    mode: 'follow' as const,
    smoothing,
    sensitivity: 0.5,
    gapPolicy: 'hold' as const,
    segments: [
      {
        id: 'native',
        start: 0,
        end: 4,
        binding: { kind: 'project' as const },
        keys: [
          {
            id: 'point',
            time: 0,
            x,
            y: 0.5,
            anchor: 'movement' as const,
            interpolation: 'linear' as const,
          },
        ],
      },
    ],
  });
  const camera = {
    ...base.zoomRegions[0]!,
    cursorFocus: { path: makePath(0.5), observed: makePath(0.5) },
  };
  const context = { epoch: 1, mapRevision: 2, seekRevision: 0, playing: true };
  const scene = (region: PreviewScene['zoomRegions'][number] = camera): PreviewScene => ({
    ...base,
    zoomRegions: [region],
  });
  const before = scene();
  const beforeKey = reviewPreviewSceneKey(before, context);
  const isRefresh = (after: PreviewScene, nextContext = context) =>
    isRecordedCameraPathRefresh(beforeKey, reviewPreviewSceneKey(after, nextContext));
  const after = scene({
    ...camera,
    cursorFocus: { path: makePath(0.75), observed: makePath(0.75) },
  });

  expect(isRefresh(before)).toBe(false);
  expect(isRefresh(after)).toBe(true);
  expect(
    isRefresh(scene({ ...camera, cursorFocus: { ...camera.cursorFocus, path: makePath(0.75) } }))
  ).toBe(false);
  expect(
    isRefresh(
      scene({ ...camera, cursorFocus: { ...camera.cursorFocus, observed: makePath(0.25) } })
    )
  ).toBe(true);

  for (const cursorFocus of [
    { ...camera.cursorFocus, path: makePath(0.75, 0.8) },
    { ...camera.cursorFocus, observed: makePath(0.75, 0.7) },
    { path: makePath(0.75) },
  ])
    expect(isRefresh(scene({ ...camera, cursorFocus }))).toBe(false);

  expect(isRefresh(scene({ ...camera, transform: { ...camera.transform, scale: 2.2 } }))).toBe(
    false
  );
  expect(
    isRefresh({
      ...after,
      zoomRegions: [...after.zoomRegions, createQuickEditZoomRegion({ id: 'extra', at: 6 })],
    })
  ).toBe(false);

  expect(isRefresh(after, { ...context, seekRevision: 1 })).toBe(false);
  expect(isRefresh(after, { ...context, epoch: 2 })).toBe(false);
  expect(isRefresh(after, { ...context, mapRevision: 3 })).toBe(false);
  expect(isRefresh({ ...after, source: { width: 1280, height: 720 } })).toBe(false);
  const annotationChanged = structuredClone(after);
  annotationChanged.annotationEffects!.snapshots[0]!.source += ' ';
  expect(isRefresh(annotationChanged)).toBe(false);
});

it('refreshes the scene after Style edits and keeps base and annotation preparation', () => {
  const segments = buildReviewTimeMap(10, []);
  const dims = {
    canonical: { width: 1904, height: 984 },
    backing: { width: 952, height: 492 },
  };
  const makeStyled = (color: string, filterKind?: 'blur' | 'sepia'): PreviewScene => {
    const style = createQuickEditSourceStyle({
      id: 'style-1',
      placement: { start: 1, end: 4, visualAnchor: anchorReviewVisualSource({ start: 1, end: 4 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color,
          layout: { padding: 20, cornerRadius: 8 },
        },
        ...(filterKind
          ? {
              sourceFilters: {
                version: 1 as const,
                filters: [createSourceImageFilter(filterKind, 'f1')],
              },
            }
          : {}),
      },
    })!;
    return {
      ...scene(),
      sourceStyles: projectQuickEditSourceStyles([style], segments),
    };
  };

  const first = makeStyled('#112233ff', 'blur');
  const filterChanged = makeStyled('#112233ff', 'sepia');
  const backgroundChanged = makeStyled('#445566ff', 'blur');
  const baseBackgroundChanged: PreviewScene = {
    ...first,
    background: {
      enabled: true,
      type: 'solid',
      color: '#000000ff',
      layout: { padding: 0, cornerRadius: 0 },
    },
  };

  expect(
    sameReviewPreviewSceneKey(reviewPreviewSceneKey(first), reviewPreviewSceneKey(filterChanged))
  ).toBe(false);
  expect(
    sameReviewPreviewSceneKey(
      reviewPreviewSceneKey(first),
      reviewPreviewSceneKey(backgroundChanged)
    )
  ).toBe(false);
  expect(sameReviewPreviewSceneSourceFilters(first, filterChanged)).toBe(false);
  expect(sameReviewPreviewSceneSourceFilters(first, backgroundChanged)).toBe(true);
  // Local Style changes keep preparation key stable so unrelated annotation/base resources are not re-prepared.
  expect(reviewPreviewPreparationKey(first, dims, false)).toBe(
    reviewPreviewPreparationKey(filterChanged, dims, false)
  );
  expect(reviewPreviewPreparationKey(first, dims, false)).toBe(
    reviewPreviewPreparationKey(backgroundChanged, dims, false)
  );
  // Base background changes still invalidate preparation key.
  expect(reviewPreviewPreparationKey(first, dims, false)).not.toBe(
    reviewPreviewPreparationKey(baseBackgroundChanged, dims, false)
  );
});

it('keeps scene key compact for 4096 canonically admitted disjoint Style spans', () => {
  const spanCount = 4096;
  const visualAnchor = Array.from({ length: spanCount }, (_, index) => ({
    start: index * 0.5,
    end: index * 0.5 + 0.25,
    offset: index * 0.5,
    rate: 1,
  }));
  const header: QuickEditWindowHeader = {
    kind: 'application',
    style: 'macos',
    theme: 'dark',
    title: 'Dense Style',
    url: '',
    faviconEnabled: false,
  };
  const makeDenseStyle = (overrides?: Partial<QuickEditSourceStyle>): QuickEditSourceStyle => ({
    id: 'dense-style',
    start: 0,
    end: 2048,
    visualAnchor,
    background: {
      enabled: true,
      type: 'image',
      assetId: 'bg-asset-1',
      imageFit: 'cover',
      layout: { padding: 24, cornerRadius: 12 },
    },
    windowHeader: header,
    sourceFilters: {
      version: 1,
      filters: [createSourceImageFilter('blur', 'dense-blur')],
    },
    ...overrides,
  });

  const parsed = loadQuickEditAdvancedState({
    ...createQuickEditAdvancedState(),
    sourceStyles: [makeDenseStyle()],
  });
  expect(parsed?.sourceStyles).toHaveLength(1);
  expect(parsed!.sourceStyles![0]!.visualAnchor).toHaveLength(spanCount);

  const segments = buildReviewTimeMap(2048, []);
  const projected = projectQuickEditSourceStyles(parsed!.sourceStyles, segments);
  expect(projected).toHaveLength(spanCount);

  const baseScene = scene();
  const denseScene: PreviewScene = { ...baseScene, sourceStyles: projected };
  const key = reviewPreviewSceneKey(denseScene);

  // Compact key omits raw visualAnchor and stores shared appearance once instead of 4096x.
  expect(key.content.length).toBeLessThan(512 * 1024);
  expect(key.content).not.toContain('visualAnchor');
  const encoded = JSON.parse(key.content).sourceStyles as {
    appearances: unknown[];
    styleIds: string[];
    slices: unknown[];
  };
  expect(encoded.appearances).toHaveLength(1);
  expect(encoded.styleIds).toEqual(['dense-style']);
  expect(encoded.slices).toHaveLength(spanCount);

  // Equivalent cloned slices retain identical semantic key.
  expect(
    sameReviewPreviewSceneKey(
      key,
      reviewPreviewSceneKey({ ...baseScene, sourceStyles: structuredClone(projected) })
    )
  ).toBe(true);

  // Appearance change on the dense style invalidates scene key.
  const changedAppearance = loadQuickEditAdvancedState({
    ...createQuickEditAdvancedState(),
    sourceStyles: [
      makeDenseStyle({
        background: {
          enabled: true,
          type: 'image',
          assetId: 'bg-asset-2',
          imageFit: 'cover',
          layout: { padding: 24, cornerRadius: 12 },
        },
      }),
    ],
  });
  const changedAppearanceKey = reviewPreviewSceneKey({
    ...baseScene,
    sourceStyles: projectQuickEditSourceStyles(changedAppearance!.sourceStyles, segments),
  });
  expect(sameReviewPreviewSceneKey(key, changedAppearanceKey)).toBe(false);

  // Edge timing change on a single span invalidates scene key.
  const shiftedAnchor = visualAnchor.map((span, index) =>
    index === spanCount - 1 ? { ...span, end: span.end + 0.0625 } : span
  );
  const changedTiming = loadQuickEditAdvancedState({
    ...createQuickEditAdvancedState(),
    sourceStyles: [makeDenseStyle({ visualAnchor: shiftedAnchor })],
  });
  const changedTimingKey = reviewPreviewSceneKey({
    ...baseScene,
    sourceStyles: projectQuickEditSourceStyles(changedTiming!.sourceStyles, segments),
  });
  expect(sameReviewPreviewSceneKey(key, changedTimingKey)).toBe(false);

  // Preparation key stays independent of local Styles.
  const dims = {
    canonical: { width: 1904, height: 984 },
    backing: { width: 952, height: 492 },
  };
  expect(reviewPreviewPreparationKey(denseScene, dims, false)).toBe(
    reviewPreviewPreparationKey(baseScene, dims, false)
  );
});

it('invalidates Style scene key across geometry, scopes, appearance, and timing edits', () => {
  const baseScene = scene();
  // Empty and absent sourceStyles render identically and share the same key.
  expect(
    sameReviewPreviewSceneKey(
      reviewPreviewSceneKey(baseScene),
      reviewPreviewSceneKey({ ...baseScene, sourceStyles: [] })
    )
  ).toBe(true);

  const segments = buildReviewTimeMap(10, []);
  const header: QuickEditWindowHeader = {
    kind: 'application',
    style: 'macos',
    theme: 'dark',
    title: 'Initial',
    url: '',
    faviconEnabled: false,
  };
  const blur = createSourceImageFilter('blur', 'f1');
  if (blur.kind !== 'blur') throw new Error('Expected a blur filter.');

  const style = createQuickEditSourceStyle({
    id: 'style-1',
    placement: {
      start: 1,
      end: 6,
      visualAnchor: [
        { start: 1, end: 3, offset: 0, rate: 1 },
        { start: 4, end: 6, offset: 3, rate: 1 },
      ],
    },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'img-1',
        imageFit: 'cover',
        layout: { padding: 20, cornerRadius: 8 },
      },
      windowHeader: header,
      sourceFilters: { version: 1, filters: [blur] },
    },
  })!;

  const slices = projectQuickEditSourceStyles([style], segments);
  const firstKey = reviewPreviewSceneKey({ ...baseScene, sourceStyles: slices });

  // Reordered object keys and distinct but equal appearance objects keep the same semantic key.
  const reorderedSlices = slices.map((slice) => ({
    ...slice,
    style: { ...slice.style, visualAnchor: [] },
    appearance: {
      sourceFilters: { filters: [{ ...blur }], version: 1 as const },
      windowHeader: { ...header },
      background: {
        layout: { cornerRadius: 8, padding: 20 },
        imageFit: 'cover' as const,
        assetId: 'img-1',
        type: 'image' as const,
        enabled: true as const,
      },
    },
  }));
  const reorderedKey = reviewPreviewSceneKey({ ...baseScene, sourceStyles: reorderedSlices });
  expect(sameReviewPreviewSceneKey(firstKey, reorderedKey)).toBe(true);
  expect(JSON.parse(reorderedKey.content).sourceStyles.appearances).toHaveLength(1);

  const variants: PreviewScene[] = [
    // Different appearance object on second slice with same styleId.
    {
      ...baseScene,
      sourceStyles: [
        slices[0]!,
        {
          ...slices[1]!,
          appearance: {
            ...slices[1]!.appearance,
            background: {
              enabled: true,
              type: 'image',
              assetId: 'img-2',
              imageFit: 'cover',
              layout: { padding: 20, cornerRadius: 8 },
            },
          },
        },
      ],
    },
    // Window header edit.
    {
      ...baseScene,
      sourceStyles: slices.map((slice) => ({
        ...slice,
        appearance: { ...slice.appearance, windowHeader: { ...header, title: 'Updated' } },
      })),
    },
    // Filter parameter edit.
    {
      ...baseScene,
      sourceStyles: slices.map((slice) => ({
        ...slice,
        appearance: {
          ...slice.appearance,
          sourceFilters: { version: 1, filters: [{ ...blur, parameters: { radius: 24 } }] },
        },
      })),
    },
    // Edge timing edit (result end).
    {
      ...baseScene,
      sourceStyles: [{ ...slices[0]!, end: slices[0]!.end + 0.001 }, slices[1]!],
    },
    // Source geometry edit (sourceStart).
    {
      ...baseScene,
      sourceStyles: [{ ...slices[0]!, sourceStart: slices[0]!.sourceStart + 0.001 }, slices[1]!],
    },
    // Freeze scope edit.
    {
      ...baseScene,
      sourceStyles: [{ ...slices[0]!, freezeId: 'freeze-1' }, slices[1]!],
    },
    // Continuity scope edit.
    {
      ...baseScene,
      sourceStyles: [{ ...slices[0]!, freezeId: 'freeze-1', continuity: true }, slices[1]!],
    },
    // Style identity edit.
    {
      ...baseScene,
      sourceStyles: [{ ...slices[0]!, styleId: 'style-2' }, slices[1]!],
    },
    // Slice order edit.
    {
      ...baseScene,
      sourceStyles: [slices[1]!, slices[0]!],
    },
  ];

  for (const variant of variants) {
    expect(sameReviewPreviewSceneKey(firstKey, reviewPreviewSceneKey(variant))).toBe(false);
  }
  // Continuity flag alone invalidates even with the same freezeId.
  expect(
    sameReviewPreviewSceneKey(
      reviewPreviewSceneKey({
        ...baseScene,
        sourceStyles: [{ ...slices[0]!, freezeId: 'freeze-1', continuity: false }, slices[1]!],
      }),
      reviewPreviewSceneKey({
        ...baseScene,
        sourceStyles: [{ ...slices[0]!, freezeId: 'freeze-1', continuity: true }, slices[1]!],
      })
    )
  ).toBe(false);

  // In-place mutation of a slice appearance invalidates the next key (no mutable pointer-only cache).
  const mutableSlices = structuredClone(slices);
  const beforeMutation = reviewPreviewSceneKey({ ...baseScene, sourceStyles: mutableSlices });
  expect(sameReviewPreviewSceneKey(firstKey, beforeMutation)).toBe(true);
  mutableSlices[0]!.appearance.windowHeader!.title = 'Mutated';
  const afterMutation = reviewPreviewSceneKey({ ...baseScene, sourceStyles: mutableSlices });
  expect(sameReviewPreviewSceneKey(beforeMutation, afterMutation)).toBe(false);
});

it('tracks recordedCursor by reference without serializing raw samples or invalidating preparation keys', () => {
  const firstFacts = {
    cursorTrack: {
      captureMode: 'separate' as const,
      skin: {
        animationPreset: 'NONE' as const,
        color: '#000000',
        hidden: false,
        preset: 'ARROW' as const,
        scale: 1,
        shadow: true,
      },
      samples: [
        {
          id: 'raw-sample-secret-token',
          time: 0.5,
          x: 100,
          y: 200,
          visible: true,
          recordingPoint: { x: 0.1, y: 0.2 },
          observation: 'observed' as const,
        },
      ],
    },
    actionEvents: [],
    signals: [],
  };
  const nextFacts = { ...firstFacts };
  const base: PreviewScene = {
    ...scene(),
    cursorAppearance: {
      mode: 'dynamic',
      set: 'apple',
      shape: 'arrow',
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
    },
    recordedCursor: firstFacts,
  };
  const firstKey = reviewPreviewSceneKey(base);
  const sameKey = reviewPreviewSceneKey({ ...base });
  const refreshedKey = reviewPreviewSceneKey({ ...base, recordedCursor: nextFacts });
  expect(firstKey.content).not.toContain('raw-sample-secret-token');
  expect(sameReviewPreviewSceneKey(firstKey, sameKey)).toBe(true);
  expect(sameReviewPreviewSceneKey(firstKey, refreshedKey)).toBe(false);
  expect(isRecordedCameraPathRefresh(firstKey, refreshedKey)).toBe(true);

  const dims = {
    canonical: { width: 1280, height: 720 },
    backing: { width: 1280, height: 720 },
  };
  expect(reviewPreviewPreparationKey(base, dims, false)).toBe(
    reviewPreviewPreparationKey({ ...base, recordedCursor: nextFacts }, dims, false)
  );

  const capture = createReviewPreviewSceneCapture();
  const captured = capture(base);
  expect(captured.recordedCursor).toBe(firstFacts);
  expect(captured.cursorAppearance).toEqual(base.cursorAppearance);
  expect(captured.cursorAppearance).not.toBe(base.cursorAppearance);
});
