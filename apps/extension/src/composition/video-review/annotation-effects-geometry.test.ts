import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { validateAnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import {
  parseEffectControlValues,
  resolveEffectControlDefault,
} from '@sniptale/runtime-contracts/effect-controls';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { quickEditSpatialTargetCamera } from '../../features/video/review/advanced/spatial';
import { DEFAULT_CAMERA_PERSPECTIVE as DEFAULT_QUICK_EDIT_PERSPECTIVE } from '../../features/video/project/motion/spatial';
import {
  computeQuickEditSceneLayout,
  computeQuickEditSpatialRasterLayout,
  computeQuickEditSpatialWindow,
} from '../../features/video/review/advanced/scene';
import {
  projectQuickEditPoint,
  quickEditPlaneProjection,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  initializeReviewAnnotationEffectAnchors,
  resolveReviewAnnotationEffectControls,
} from '../../features/video/review/annotation-effects/layout';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { legacyReviewTextAppearance } from '../../features/video/review/annotation-effects/text-appearance';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import type { QuickEditBackgroundSettings } from '../../features/video/review/advanced/types';
import { graphicKinds } from '@sniptale/runtime-contracts/video/rectangle';
import {
  createReviewPrivacy,
  createReviewRectangle,
  editRectangleKeys,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import { sampleRectangle } from '../../features/video/project/motion/rectangle';
import {
  cameraSplitPanels,
  FULL_CAMERA_PANEL,
  interpolateCameraScreen,
} from '../../features/video/project/camera/split';
import {
  applyReviewShapeMove,
  createReviewAnnotationGeometry,
  isPointInReviewAnnotationSplitClip,
  projectReviewAnnotationSplitPoint,
  reviewAnnotationPlanePoint,
  reviewAnnotationBodyGeometry,
  reviewAnnotationSplitScreenTransform,
  reviewShapeBodyBounds,
  reviewShapeMagnetTargets,
  reviewShapeSelectionBounds,
  resolveReviewMagnetAxisLock,
  snapReviewShapeMove,
  unprojectReviewAnnotationSplitPoint,
  convertReviewAnnotationAttachment,
  convertReviewAnnotationTextAttachment,
  reviewAnnotationTextAttachment,
  reviewAnnotationTextSelectionCorners,
  reviewTextBodyBounds,
  changeReviewAnnotationBoundControl,
  previewReviewAnnotationDrag,
} from './annotation-effects-geometry';

const source = { width: 640, height: 360 };
const output = { width: 1280, height: 720 };
const camera = { scale: 2, centerX: 0.5, centerY: 0.5 };
const transform = { x: 0.3, y: 0.3, width: 0.3, height: 0.2, rotation: 0.15 };
function builtin(name: string) {
  const raw: unknown = JSON.parse(
    readFileSync(
      name === 'callout'
        ? 'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json'
        : `apps/extension/public/video-effects/animations/${name}.sniptale-animation.json`,
      'utf8'
    )
  );
  const result = validateAnimationTemplate(raw);
  if (!result.ok || !result.template) throw new Error('Invalid builtin fixture');
  return result.template;
}
function instance(document = builtin('callout')): ReviewAnnotationEffect {
  const values = Object.fromEntries(
    document.controls.map((control) => [control.id, resolveEffectControlDefault(control, 'en')])
  );
  const bound = new Set(
    document.objectLayout?.handles?.flatMap((handle) => [handle.xControl, handle.yControl])
  );
  const anchors = initializeReviewAnnotationEffectAnchors(document, transform, values, source);
  return {
    id: 'callout',
    snapshotId: 'source',
    enabled: true,
    start: 0,
    end: 4,
    order: 0,
    attachment: 'content',
    transform,
    controls: Object.fromEntries(Object.entries(values).filter(([id]) => !bound.has(id))),
    ...(anchors ? { anchors } : {}),
  };
}
function closePoint(
  actual: { x: number; y: number } | null | undefined,
  expected: { x: number; y: number }
) {
  expect(actual?.x).toBeCloseTo(expected.x, 8);
  expect(actual?.y).toBeCloseTo(expected.y, 8);
}

it('uses canonical source/output pixels for zoom and keeps viewport pointers independent of the camera', () => {
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera,
    background: { enabled: false },
  })!;
  expect(geometry.contentToViewport).toEqual([4, 0, -640, 0, 4, -360, 0, 0, 1]);
  closePoint(reviewAnnotationPlanePoint(geometry, 'content', { x: 320, y: 180 }), {
    x: 240,
    y: 135,
  });
  closePoint(reviewAnnotationPlanePoint(geometry, 'viewport', { x: 320, y: 180 }), {
    x: 320,
    y: 180,
  });
  expect(
    createReviewAnnotationGeometry({
      source,
      output: { width: 0, height: 720 },
      camera,
      background: { enabled: false },
    })
  ).toBeNull();
});

it.each(['window', 'content', 'fixed', 'follow-video'] as const)(
  'matches the painter raster affine and projective window for %s and header/padding',
  (zoomBehavior) => {
    const background: QuickEditBackgroundSettings = {
      enabled: true,
      type: 'solid',
      color: '#888888',
      layout: { padding: 16, cornerRadius: 12 },
      zoomBehavior,
    };
    const region = {
      ...createQuickEditZoomRegion({ id: 'focus', at: 0, duration: 2, endMax: 4 }),
      transform: camera,
      perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: -45 },
    };
    const input = {
      source,
      output,
      camera: quickEditSpatialTargetCamera(region),
      background,
      windowHeader: DEFAULT_WINDOW_HEADER,
    };
    const geometry = createReviewAnnotationGeometry(input)!;
    const layout = computeQuickEditSceneLayout(input);
    const raster = computeQuickEditSpatialRasterLayout(layout, background);
    const projection = quickEditPlaneProjection(
      layout.windowRect,
      computeQuickEditSpatialWindow(layout, background),
      layout.spatial!
    );
    for (const point of [
      { x: 240, y: 140 },
      { x: 400, y: 240 },
    ]) {
      const painted = projectQuickEditPoint(projection, {
        x: raster.videoTransform.x + (point.x / source.width) * raster.videoTransform.width,
        y: raster.videoTransform.y + (point.y / source.height) * raster.videoTransform.height,
      })!;
      closePoint(projectQuickEditPoint(geometry.contentToViewport, point), painted);
      closePoint(reviewAnnotationPlanePoint(geometry, 'content', painted), point);
    }
  }
);

it('preserves a rotated visible box and external fixed anchors through affine attachment round-trip', () => {
  const document = builtin('callout');
  const original = instance(document);
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera,
    background: { enabled: false },
  })!;
  const converted = convertReviewAnnotationAttachment(original, 'viewport', geometry)!;
  const before = reviewAnnotationBodyGeometry(original, document, geometry)!;
  const after = reviewAnnotationBodyGeometry(converted, document, geometry)!;
  before.corners.forEach((point, index) => closePoint(after.corners[index], point));
  before.handles.forEach((handle, index) => closePoint(after.handles[index]?.point, handle.point!));
  const restored = convertReviewAnnotationAttachment(converted, 'content', geometry)!;
  for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const)
    expect(restored.transform[key]).toBeCloseTo(original.transform[key], 8);
  const moved = {
    ...original,
    transform: { ...original.transform, x: original.transform.x + 0.1 },
  };
  expect(reviewAnnotationBodyGeometry(moved, document, geometry)?.handles).toEqual(before.handles);
});

it('retains perspective gestures and admits local attachment flattening before and after tilt removal', () => {
  const region = {
    ...createQuickEditZoomRegion({ id: 'focus', at: 0, duration: 2, endMax: 4 }),
    transform: camera,
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: -45 },
  };
  const tilted = createReviewAnnotationGeometry({
    source,
    output,
    camera: quickEditSpatialTargetCamera(region),
    background: { enabled: false },
  })!;
  const document = builtin('callout');
  const original = instance(document);
  expect(reviewAnnotationBodyGeometry(original, document, tilted)).not.toBeNull();
  expect(convertReviewAnnotationAttachment(original, 'viewport', tilted)).not.toBeNull();
  const flat = createReviewAnnotationGeometry({
    source,
    output,
    camera,
    background: { enabled: false },
  })!;
  expect(convertReviewAnnotationAttachment(original, 'viewport', flat)).not.toBeNull();
});

it('bound numeric controls move only their fixed anchor and do not create control overrides', () => {
  const document = builtin('callout');
  const original = instance(document);
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera,
    background: { enabled: false },
  })!;
  const handle = document.objectLayout?.handles?.[0];
  if (!handle) throw new Error('Missing fixed handle fixture');
  const controls = resolveReviewAnnotationEffectControls(document, original, source);
  const next = changeReviewAnnotationBoundControl(
    original,
    document,
    geometry,
    handle.xControl,
    123
  )!;
  const updated = { ...original, anchors: next };
  expect(updated.transform).toBe(original.transform);
  expect(updated.controls).toBe(original.controls);
  const resolved = resolveReviewAnnotationEffectControls(document, updated, source);
  expect(resolved[handle.xControl]).toBeCloseTo(123, 8);
  const yValue = controls[handle.yControl];
  if (typeof yValue !== 'number') throw new Error('Invalid numeric handle fixture');
  expect(resolved[handle.yControl]).toBeCloseTo(yValue, 8);
  expect(
    changeReviewAnnotationBoundControl(original, document, geometry, 'unknown', 123)
  ).toBeNull();
});

it.each(['lower-third', 'title', 'chapters', 'callout', 'frame', 'corners'])(
  'builds body and declared handles from the native SDK graph for %s',
  (name) => {
    const document = builtin(name);
    const authored = instance(document);
    const geometry = createReviewAnnotationGeometry({
      source,
      output,
      camera,
      background: { enabled: false },
    })!;
    const body = reviewAnnotationBodyGeometry(authored, document, geometry)!;
    expect(body.corners).toHaveLength(4);
    expect(body.handles).toHaveLength(document.objectLayout?.handles?.length ?? 0);
    const fullScene = structuredClone(document);
    delete fullScene.objectLayout;
    expect(
      reviewAnnotationBodyGeometry({ ...authored, anchors: {} }, fullScene, geometry)?.handles
    ).toEqual([]);
  }
);

it('projects independent anchors exactly in both directions while locally flattening the body', () => {
  const region = {
    ...createQuickEditZoomRegion({ id: 'focus', at: 0, duration: 2, endMax: 4 }),
    transform: camera,
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: -45 },
  };
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera: quickEditSpatialTargetCamera(region),
    background: { enabled: false },
  })!;
  const original = instance();
  const changed = convertReviewAnnotationAttachment(original, 'viewport', geometry)!;
  expect(changed).toMatchObject({
    id: original.id,
    snapshotId: original.snapshotId,
    controls: original.controls,
    start: original.start,
    end: original.end,
  });
  for (const [id, anchor] of Object.entries(original.anchors!)) {
    const expected = projectQuickEditPoint(geometry.contentToViewport, {
      x: anchor.x * source.width,
      y: anchor.y * source.height,
    })!;
    closePoint(
      { x: changed.anchors![id]!.x * output.width, y: changed.anchors![id]!.y * output.height },
      expected
    );
  }
  const restored = convertReviewAnnotationAttachment(changed, 'content', geometry)!;
  for (const [id, anchor] of Object.entries(original.anchors!))
    closePoint(restored.anchors![id], anchor);
});

it('refuses an independently mapped anchor outside the persisted bounds without changing the source', () => {
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera,
    background: { enabled: false },
  })!;
  geometry.contentToViewport = [40, 0, 0, 0, 40, 0, 0, 0, 1];
  const original = instance();
  for (const id of Object.keys(original.anchors!)) original.anchors![id] = { x: 0.9, y: 0.9 };
  const before = structuredClone(original);
  expect(convertReviewAnnotationAttachment(original, 'viewport', geometry)).toBeNull();
  expect(original).toEqual(before);
});

it('keeps a rotated resize opposite corner fixed and rotates around the body center', () => {
  const document = builtin('frame');
  const original = instance(document);
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera,
    background: { enabled: false },
  })!;
  const before = reviewAnnotationBodyGeometry(original, document, geometry)!;
  const start = { x: 320, y: 180 };
  const resize = previewReviewAnnotationDrag({
    instance: original,
    document,
    geometry,
    start,
    point: { x: start.x + 20, y: start.y + 10 },
    kind: 'resize',
  })!;
  const after = reviewAnnotationBodyGeometry({ ...original, ...resize }, document, geometry)!;
  closePoint(after.corners[0], before.corners[0]!);
  expect(after.box.width).toBeGreaterThan(before.box.width);
  const center = {
    x: (transform.x + transform.width / 2) * source.width,
    y: (transform.y + transform.height / 2) * source.height,
  };
  const rotated = previewReviewAnnotationDrag({
    instance: original,
    document,
    geometry,
    start: { x: center.x + 20, y: center.y },
    point: { x: center.x, y: center.y + 20 },
    kind: 'rotate',
  })!;
  expect(rotated.transform?.rotation).toBeCloseTo(transform.rotation + Math.PI / 2, 8);
  expect(rotated.transform).toMatchObject({ x: transform.x, y: transform.y });
  expect(original.transform).toEqual(transform);
});

it.each(['start', 'end'])(
  'keeps the handwritten arrow %s handle inside admitted controls',
  (handle) => {
    const document = builtin('arrow');
    const original = instance(document);
    const geometry = createReviewAnnotationGeometry({
      source,
      output,
      camera,
      background: { enabled: false },
    })!;
    const patch = previewReviewAnnotationDrag({
      instance: original,
      document,
      geometry,
      start: { x: 0, y: 0 },
      point: { x: 50000, y: -50000 },
      kind: { anchor: handle },
    })!;
    const controls = resolveReviewAnnotationEffectControls(
      document,
      { ...original, ...patch },
      geometry[original.attachment]
    );
    expect(parseEffectControlValues(document, controls)).not.toBeNull();
    expect(patch.anchors?.[handle]).not.toEqual(original.anchors?.[handle]);
    const other = handle === 'start' ? 'end' : 'start';
    expect(patch.anchors?.[other]).toEqual(original.anchors?.[other]);
    const raw = patch.anchors![handle]!;
    const projected = projectQuickEditPoint(geometry.contentToViewport, {
      x: raw.x * geometry.content.width,
      y: raw.y * geometry.content.height,
    })!;
    const drawn = reviewAnnotationBodyGeometry(
      { ...original, ...patch },
      document,
      geometry
    )!.handles.find((item) => item.id === handle)!;
    closePoint(drawn.point, projected);
  }
);

it('round-trips native text attachment on flat zoom preserving center, apparent size and font scale', () => {
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera,
    background: { enabled: false },
  })!;
  const legacy = {
    ...createReviewAnnotationTextClip('title', 'Title', 0, 4, 0),
    transform: { x: 0.2, y: 0.25, width: 0.4, height: 0.2, rotation: Math.PI / 6 },
    fontSize: 0.1,
  };
  expect(reviewAnnotationTextAttachment(legacy)).toBe('viewport');

  const toContent = convertReviewAnnotationTextAttachment(legacy, 'content', geometry)!;
  expect(toContent).not.toBeNull();
  expect(toContent.attachment).toBe('content');
  // Under 2x flat zoom (source 640x360 -> output 1280x720, scale 4px/src-px), viewport fractions halve on content.
  expect(toContent.transform.width).toBeCloseTo(legacy.transform.width / 2, 8);
  expect(toContent.transform.height).toBeCloseTo(legacy.transform.height / 2, 8);
  expect(toContent.transform.rotation).toBeCloseTo(legacy.transform.rotation, 8);
  expect(toContent.fontSize).toBeCloseTo(legacy.fontSize / 2, 8);

  const bounds = { x: -40, y: -15, width: 80, height: 30 };
  const viewportCorners = reviewAnnotationTextSelectionCorners(
    legacy.transform,
    bounds,
    'viewport',
    geometry
  )!;
  const contentCorners = reviewAnnotationTextSelectionCorners(
    toContent.transform,
    { x: bounds.x / 4, y: bounds.y / 4, width: bounds.width / 4, height: bounds.height / 4 },
    'content',
    geometry
  )!;
  viewportCorners.forEach((point, index) => closePoint(contentCorners[index], point));

  const restored = convertReviewAnnotationTextAttachment(toContent, 'viewport', geometry)!;
  expect(restored.attachment).toBe('viewport');
  for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const)
    expect(restored.transform[key]).toBeCloseTo(legacy.transform[key], 8);
  expect(restored.fontSize).toBeCloseTo(legacy.fontSize, 8);

  // Rejects out-of-range fontSize without mutating the source clip.
  const oversized = { ...toContent, fontSize: 0.4 };
  const snapshot = structuredClone(oversized);
  expect(convertReviewAnnotationTextAttachment(oversized, 'viewport', geometry)).toBeNull();
  expect(oversized).toEqual(snapshot);

  // Rejects invalid projection corners behind the camera plane.
  const behind = {
    ...geometry,
    contentToViewport: [1, 0, 0, 0, 1, 0, 0, 0, -1] as typeof geometry.contentToViewport,
  };
  expect(
    reviewAnnotationTextSelectionCorners(toContent.transform, bounds, 'content', behind)
  ).toBeNull();
});

it.each(graphicKinds)(
  'moves %s clips on the viewport plane while preserving timing, dimensions, and keyframe semantics',
  (kind) => {
    const base = switchReviewShape(createReviewRectangle(1, 5, 0), kind);
    const moved = applyReviewShapeMove(base, 1.5, 0.1, -0.05);
    expect(moved.x).toBeCloseTo(base.x + 0.1, 10);
    expect(moved.y).toBeCloseTo(base.y - 0.05, 10);
    expect(moved.start).toBe(base.start);
    expect(moved.end).toBe(base.end);
    expect(moved.width).toBe(base.width);
    expect(moved.height).toBe(base.height);
    expect(moved.strokeWidth).toBe(base.strokeWidth);

    // Keyframed x at an existing key updates in place; unkeyed y updates static property.
    const keyed = editRectangleKeys(base, [
      { property: 'x', at: 0, value: 0.2 },
      { property: 'x', at: 2, value: 0.4 },
    ]);
    const onKey = applyReviewShapeMove(keyed, 2, 0.05, 0.02);
    expect(onKey.keys?.x).toHaveLength(2);
    expect(onKey.keys?.x?.[1]?.at).toBe(2);
    expect(onKey.keys?.x?.[1]?.value).toBeCloseTo(0.45, 10);
    expect(onKey.y).toBeCloseTo(base.y + 0.02, 10);

    // Between keys inserts a new key at clip-local time without altering neighbour keys.
    const between = applyReviewShapeMove(keyed, 1, 0.05, -0.02);
    expect(between.keys?.x).toHaveLength(3);
    expect(between.keys?.x?.[0]?.value).toBeCloseTo(0.2, 10);
    expect(between.keys?.x?.[1]?.at).toBe(1);
    expect(between.keys?.x?.[1]?.value).toBeCloseTo(0.35, 10);
    expect(between.keys?.x?.[2]?.value).toBeCloseTo(0.4, 10);
  }
);

it('aligns title hit geometry and shadow ink with the displayed animation and group angle', () => {
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera,
    background: { enabled: false },
  })!;
  const title = createReviewAnnotationTextClip('text', 'Title', 0, 3, 0);
  title.transform = { x: 0.25, y: 0.25, width: 0.5, height: 0.5, rotation: Math.PI / 2 };
  title.motionRotation = Math.PI / 2;
  title.fontSize = 0.1;
  title.appearance = {
    ...legacyReviewTextAppearance,
    shadow: { ...legacyReviewTextAppearance.shadow, enabled: true, x: 0.5, y: 0, blur: 0 },
  };
  const body = reviewTextBodyBounds(
    title,
    { x: -40, y: -15, width: 80, height: 30 },
    { x: 0.1, y: 0, rotation: 0, scaleX: 0.5, scaleY: 1 },
    geometry
  )!;
  expect(body.center.x).toBeCloseTo(640, 10);
  expect(body.center.y).toBeCloseTo(424, 10);
  expect(body.corners[0]!.x).toBeCloseTo(655, 10);
  expect(body.corners[0]!.y).toBeCloseTo(404, 10);
  expect(body.ink[4]!.y).toBeCloseTo(422, 10);
});

it('edits a displayed member through the inverse group pose without rewriting its local angle', () => {
  const clip = editRectangleKeys(createReviewRectangle(0, 4, 0), [
    { property: 'y', at: 0, value: 0.1 },
    { property: 'y', at: 2, value: 0.5 },
    { property: 'rotation', at: 0, value: 350 },
  ]);
  clip.outer = { x: 0.7, y: -0.5, aspect: 2, rotation: 90, scale: 1.5 };
  const before = sampleRectangle(clip, clip, 1);
  const moved = applyReviewShapeMove(clip, 1, 0.15, 0);
  const after = sampleRectangle(moved, moved, 1);
  expect(moved.outer).toBe(clip.outer);
  expect(moved.keys!.rotation).toBe(clip.keys!.rotation);
  expect(moved.keys!.y![1]!.at).toBe(1);
  expect(moved.keys!.y![1]!.value).toBeCloseTo(0.1, 10);
  expect(after.x).toBeCloseTo(before.x + 0.15, 10);
  expect(after.y).toBeCloseTo(before.y, 10);
  expect(after.width).toBe(before.width);
  expect(after.rotation).toBe(80);
});

it('projects a rotated privacy outline in source pixels before the perspective transform', () => {
  const background: QuickEditBackgroundSettings = {
    enabled: true,
    type: 'solid',
    color: '#888888',
    layout: { padding: 16, cornerRadius: 12 },
    zoomBehavior: 'fixed',
  };
  const region = {
    ...createQuickEditZoomRegion({ id: 'focus', at: 0, duration: 2, endMax: 4 }),
    transform: camera,
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: -45 },
  };
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera: quickEditSpatialTargetCamera(region),
    background,
  })!;
  const clip = {
    ...createReviewPrivacy(0, 4, 0, 'blur'),
    x: 0.375,
    y: 0.375,
    width: 0.25,
    height: 0.25,
    rotation: 90,
  };
  const selection = reviewShapeSelectionBounds(clip, sampleRectangle(clip, clip, 1), geometry)!;
  const corners = [
    { x: 365, y: 100 },
    { x: 365, y: 260 },
    { x: 275, y: 260 },
    { x: 275, y: 100 },
  ];
  for (const [index, corner] of corners.entries()) {
    const screen = projectQuickEditPoint(geometry.contentToViewport, corner)!;
    closePoint(selection.corners[index], screen);
    closePoint(reviewAnnotationPlanePoint(geometry, 'content', selection.corners[index]!), corner);
  }
});

it('snaps privacy edges to source peers in CSS pixels and projects guides through zoom', () => {
  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera,
    background: { enabled: false },
  })!;
  const clip = {
    ...createReviewPrivacy(0, 4, 0, 'blur'),
    x: 0.389,
    y: 0.3,
    width: 0.2,
    height: 0.1,
  };
  const peer = { ...createReviewPrivacy(0, 4, 1, 'cover'), x: 0.72, y: 0.65, width: 0.1 };
  const normal = { ...createReviewRectangle(0, 4, 2), x: clip.x };
  const shapes = [clip, peer, normal].map((clip) => ({
    clip,
    frame: sampleRectangle(clip, clip, 1),
  }));
  const targets = reviewShapeMagnetTargets(clip, shapes, [], geometry);
  expect(targets.x).toHaveLength(6);
  expect(targets.x[3]).toBeCloseTo(0.72 * source.width, 8);
  const args = {
    clip,
    at: 1,
    dx: 0,
    dy: 0,
    geometry,
    size: { width: 320, height: 100 },
    targets,
    locks: {},
    active: true,
  };
  expect(snapReviewShapeMove(args).guides).toEqual([]);
  const snapped = snapReviewShapeMove({ ...args, dx: 0.004 });
  expect(snapped.clip.x).toBeCloseTo(0.4, 10);
  expect(snapped.guides).toEqual([{ start: { x: 640, y: -360 }, end: { x: 640, y: 1080 } }]);
  const layer = {
    stage: args.size,
    matrix: [0.5, 0, -160, 0, 0.5, -130, 0, 0, 1] as const,
    inverse: [2, 0, 320, 0, 2, 260, 0, 0, 1] as const,
  };
  const panel = snapReviewShapeMove({ ...args, dx: 0.004, geometry: { ...geometry, layer } });
  expect(panel.guides).toEqual([]);
});

it('locks full-frame shapes from moving, clamps bounds, and snaps connectors using visible stroke height', () => {
  const fullFrame = { ...createReviewRectangle(0, 4, 0), fullFrame: true };
  expect(applyReviewShapeMove(fullFrame, 1, 0.1, 0.1)).toBe(fullFrame);

  const unlocked = { ...fullFrame, fullFrame: false };
  expect(applyReviewShapeMove(unlocked, 1, 0.1, 0.1).x).toBeCloseTo(unlocked.x + 0.1, 10);
  expect(applyReviewShapeMove(unlocked, 1, 10, -10)).toMatchObject({ x: 4, y: -4 });

  const geometry = createReviewAnnotationGeometry({
    source,
    output,
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    background: { enabled: false },
  })!;
  const thinLine = {
    ...switchReviewShape(createReviewRectangle(0, 4, 0), 'line'),
    strokeWidth: 2,
    x: 0.245,
    y: 0.375,
    width: 0.5,
    height: 0.25,
  };
  const lineBounds = reviewShapeBodyBounds(
    thinLine,
    sampleRectangle(thinLine, thinLine, 1),
    output
  );
  // Visible line vertical bounds match strokeWidth (2px), not nominal height (0.25 * 720 = 180px).
  expect(lineBounds.anchors.y[2]! - lineBounds.anchors.y[0]!).toBeCloseTo(2, 8);

  const targets = reviewShapeMagnetTargets(thinLine, [], [], geometry);
  const snapped = snapReviewShapeMove({
    clip: thinLine,
    at: 1,
    dx: 0,
    dy: 0,
    geometry,
    size: { width: 640, height: 360 },
    targets,
    locks: {},
    active: true,
  });
  expect(snapped.clip.x).toBeCloseTo(0.25, 10);
  expect(snapped.guides).toHaveLength(2);

  const inactive = snapReviewShapeMove({
    clip: thinLine,
    at: 1,
    dx: 0,
    dy: 0,
    geometry,
    size: { width: 640, height: 360 },
    targets,
    locks: snapped.locks,
    active: false,
  });
  expect(inactive.clip.x).toBeCloseTo(0.245, 10);
  expect(inactive.guides).toHaveLength(0);
  expect(inactive.locks).toEqual({});
});

it('projects, unprojects, and clips split-screen coordinates across split modes', () => {
  const viewport = { width: 1280, height: 720 };
  const overlaySplit = cameraSplitPanels('right', 'overlay').screen;

  // Ordinary and overlay modes keep the identity plane without clipping.
  for (const inactive of [null, undefined, FULL_CAMERA_PANEL, overlaySplit]) {
    expect(reviewAnnotationSplitScreenTransform(viewport, inactive)).toBeNull();
    expect(projectReviewAnnotationSplitPoint(viewport, inactive, { x: 400, y: 200 })).toEqual({
      x: 400,
      y: 200,
    });
    expect(unprojectReviewAnnotationSplitPoint(viewport, inactive, { x: 400, y: 200 })).toEqual({
      x: 400,
      y: 200,
    });
    expect(isPointInReviewAnnotationSplitClip(viewport, inactive, { x: 1100, y: 360 })).toBe(true);
  }

  // Shrink split scales uniformly into the screen pane and rejects the webcam pane.
  const shrink = cameraSplitPanels('right', 'shrink').screen;
  const shrinkTransform = reviewAnnotationSplitScreenTransform(viewport, shrink)!;
  expect(shrinkTransform).not.toBeNull();
  expect(shrinkTransform.sx).toBeCloseTo(shrink.width, 10);
  expect(shrinkTransform.sy).toBeCloseTo(shrink.height, 10);
  expect(shrinkTransform.tx).toBeCloseTo(shrink.x * viewport.width, 10);
  expect(shrinkTransform.ty).toBeCloseTo(shrink.y * viewport.height, 10);
  expect(shrinkTransform.clipRect).toEqual({
    x: expect.closeTo(shrink.x * viewport.width, 6),
    y: expect.closeTo(shrink.y * viewport.height, 6),
    width: expect.closeTo(shrink.width * viewport.width, 6),
    height: expect.closeTo(shrink.height * viewport.height, 6),
  });
  const canonicalPoint = { x: 640, y: 360 };
  const projectedShrink = projectReviewAnnotationSplitPoint(viewport, shrink, canonicalPoint);
  expect(projectedShrink.x).toBeCloseTo(shrink.x * viewport.width + 640 * shrink.width, 8);
  expect(projectedShrink.y).toBeCloseTo(shrink.y * viewport.height + 360 * shrink.height, 8);
  const unprojectedShrink = unprojectReviewAnnotationSplitPoint(viewport, shrink, projectedShrink)!;
  expect(unprojectedShrink.x).toBeCloseTo(canonicalPoint.x, 8);
  expect(unprojectedShrink.y).toBeCloseTo(canonicalPoint.y, 8);
  expect(isPointInReviewAnnotationSplitClip(viewport, shrink, projectedShrink)).toBe(true);
  expect(isPointInReviewAnnotationSplitClip(viewport, shrink, { x: 1000, y: 360 })).toBe(false);

  // Shift split preserves 1:1 scale, shifts the origin, and clips strictly to the screen pane.
  const shift = cameraSplitPanels('right', 'shift', {
    ratio: '1/2',
    screenPan: { x: 0.25, y: 0 },
  }).screen;
  const shiftTransform = reviewAnnotationSplitScreenTransform(viewport, shift)!;
  expect(shiftTransform.sx).toBe(1);
  expect(shiftTransform.sy).toBe(1);
  expect(shiftTransform.clipRect.x).toBeCloseTo(0, 8);
  expect(shiftTransform.clipRect.width).toBeCloseTo(shift.clip!.width * viewport.width, 8);
  const projectedShift = projectReviewAnnotationSplitPoint(viewport, shift, canonicalPoint);
  expect(unprojectReviewAnnotationSplitPoint(viewport, shift, projectedShift)).toEqual({
    x: expect.closeTo(canonicalPoint.x, 8),
    y: expect.closeTo(canonicalPoint.y, 8),
  });
  expect(isPointInReviewAnnotationSplitClip(viewport, shift, { x: 200, y: 360 })).toBe(true);
  expect(isPointInReviewAnnotationSplitClip(viewport, shift, { x: 800, y: 360 })).toBe(false);

  // Interpolated split between shrink and shift round-trips accurately.
  const mid = interpolateCameraScreen(shrink, shift, 0.5);
  const projectedMid = projectReviewAnnotationSplitPoint(viewport, mid, canonicalPoint);
  const unprojectedMid = unprojectReviewAnnotationSplitPoint(viewport, mid, projectedMid)!;
  expect(unprojectedMid.x).toBeCloseTo(canonicalPoint.x, 8);
  expect(unprojectedMid.y).toBeCloseTo(canonicalPoint.y, 8);
  expect(isPointInReviewAnnotationSplitClip(viewport, mid, { x: 1000, y: 360 })).toBe(false);
});

it('enforces strict <6 CSS px capture and <=10 CSS px hold in resolveReviewMagnetAxisLock', () => {
  const distance = (anchor: number, target: number) => Math.abs(target - anchor);

  expect(
    resolveReviewMagnetAxisLock({
      anchors: [94],
      targets: [100],
      distance,
    })
  ).toBeUndefined();

  const captured = resolveReviewMagnetAxisLock({
    anchors: [94.01],
    targets: [100],
    distance,
  });
  expect(captured).toEqual({ target: 100, anchor: 0 });

  expect(
    resolveReviewMagnetAxisLock({
      anchors: [90],
      targets: [100],
      previous: captured,
      distance,
    })
  ).toEqual(captured);

  expect(
    resolveReviewMagnetAxisLock({
      anchors: [89.99],
      targets: [100],
      previous: captured,
      distance,
    })
  ).toBeUndefined();
});
