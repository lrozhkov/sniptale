import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { groupGraphics } from '../annotation-effects/graphic-groups';
import {
  createReviewRectangle,
  editRectangleKeys,
  switchReviewShape,
} from '../annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import {
  annotationOrderBounds,
  moveAnnotationLayer,
  reorderGraphicLayers,
} from '../annotation-effects/types';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffects,
  ReviewAnnotationEffectSnapshot,
} from '../annotation-effects/types';
import { parseReviewAnnotationEffects } from '../annotation-effects/validation';
import type { TemplateSnapshot } from './contract';
import { graphicsAdapter } from './graphics';
import { textAdapter } from './text';

function content(lane: ReviewAnnotationEffects) {
  return { ...createQuickEditAdvancedContent(), annotationEffects: lane };
}

function snapshot(
  groups: TemplateSnapshot['groups'],
  tool: 'graphic' | 'shape' = 'shape'
): TemplateSnapshot {
  return { version: 1, tool, groups };
}

it('transfers arrow styling while retaining the receiver’s animation, group, mask and head geometry', () => {
  const source = switchReviewShape(createReviewRectangle(0, 3, 0), 'arrow');
  source.headSize = 21;
  source.fill = '#3179aaff';
  source.opacity = 0;
  source.strokeWidth = 6;
  source.layerStyle = { blend: 'overlay' };
  const matte = createReviewRectangle(0, 4, 1);
  const arrow = editRectangleKeys(switchReviewShape(createReviewRectangle(1, 4, 2), 'arrow'), [
    { property: 'x', at: 0, value: 0.1 },
    { property: 'x', at: 3, value: 0.3 },
  ]);
  arrow.headSize = 9;
  arrow.outer = { scale: 1.1, x: 0, y: 0, rotation: 30, aspect: 16 / 9 };
  arrow.layerStyle = { mask: { sourceId: matte.id, inverted: true, feather: 1 } };
  const lane = groupGraphics(
    {
      enabled: true,
      instances: [],
      shapeClips: [source, matte, arrow],
    },
    {
      id: 'group',
      name: 'Private group',
      members: [matte.id, arrow.id],
      x: 0.4,
      y: 0.6,
      width: 0.3,
      height: 0.2,
      rotation: 0,
      scale: 1,
    }
  )!;
  const before = content(lane);
  const [original, rectangle, receiver] = graphicsAdapter.targets(before);
  const copy = original!.snapshot;
  expect(copy.groups).toHaveProperty('position');
  expect(original!.optional).toContain('position');
  expect(receiver!.snapshot.groups).toEqual({
    paint: { fill: arrow.fill, radius: arrow.radius, opacity: arrow.opacity },
    stroke: { strokeWidth: arrow.strokeWidth },
    blend: { blend: null },
  });
  const { position: _position, ...settings } = copy.groups;
  const read = graphicsAdapter.parse(snapshot(settings))!;
  expect(rectangle!.apply(before, read)).toBeNull();
  expect(receiver!.apply(before, copy)).toBeNull();
  source.fill = '#111111ff';
  const after = receiver!.apply(before, read)!;
  const result = after.annotationEffects!;
  expect(result.graphicGroups).toBe(lane.graphicGroups);
  expect(result.shapeClips![2]).toEqual({
    ...arrow,
    fill: '#3179aaff',
    opacity: 0,
    strokeWidth: 6,
    layerStyle: { ...arrow.layerStyle, blend: 'overlay' },
  });
  expect(result.shapeClips![2]!.keys).toBe(arrow.keys);
  expect(parseReviewAnnotationEffects(result)).toEqual(result);
  expect(receiver!.apply(after, read)).toBe(after);
});

it('protects keyed paint, live sampling, layer sources and unsupported stroke properties', () => {
  const animated = editRectangleKeys(createReviewRectangle(0, 4, 0), [
    { property: 'opacity', at: 1, value: 0.2 },
  ]);
  const live = createReviewRectangle(0, 4, 1, true);
  const still = createReviewRectangle(0, 4, 2);
  still.layerStyle = { combine: { sourceId: animated.id, operation: 'intersect' } };
  const before = content({ enabled: true, instances: [], shapeClips: [animated, live, still] });
  const [keyed, sample, receiver] = graphicsAdapter.targets(before);
  expect(keyed!.snapshot.groups['paint']).not.toHaveProperty('opacity');
  expect(sample!.snapshot.groups['paint']).toEqual({ opacity: 1, radius: 8, shadow: 0.3 });
  expect(keyed!.apply(before, snapshot({ paint: { fill: '#11223344', opacity: 0 } }))).toBeNull();
  expect(sample!.apply(before, snapshot({ paint: { fill: '#11223344' } }))).toBeNull();
  expect(receiver!.apply(before, snapshot({ paint: { shadow: 0 } }))).toBeNull();
  expect(receiver!.apply(before, snapshot({ stroke: { strokeWidth: 2 } }))).toBeNull();
  const moved = receiver!.apply(
    before,
    snapshot({
      position: { x: 0 },
      blend: { blend: 'multiply' },
    })
  )!;
  expect(moved.annotationEffects!.shapeClips![2]).toEqual({
    ...still,
    x: 0,
    layerStyle: { ...still.layerStyle, blend: 'multiply' },
  });
  for (const bad of [
    { paint: { opacity: -1 } },
    { paint: { fill: '#fff' } },
    { paint: { sourceX: 0 } },
    { position: { outer: {} } },
    { stroke: { strokeWidth: 0 } },
    { stroke: { strokeWidth: 3, headSize: 1 } },
    { blend: { blend: null, combine: { sourceId: 'private' } } },
  ])
    expect(graphicsAdapter.parse(snapshot(bad))).toBeNull();
});

it('rechecks locks, track membership and identity for text and graphics', () => {
  const title = createReviewAnnotationTextClip('title', 'Caption', 0, 2, 0);
  const shape = createReviewRectangle(0, 2, 1);
  const local = createReviewRectangle(0, 2, 2);
  title.graphicTrack = null;
  shape.graphicTrack = null;
  local.graphicTrack = 'screen';
  const before = content({
    enabled: true,
    instances: [],
    shapeClips: [shape, local],
    textClips: [title],
  });
  const [canvas, track] = graphicsAdapter.targets(before);
  const text = textAdapter.targets(before)[0]!;
  expect(canvas!.lane).toBe(text.lane);
  expect(track!.lane).toBe('track:screen');
  const locked = content({
    ...before.annotationEffects,
    canvasGraphics: { enabled: true, visible: true, locked: true },
  });
  expect(graphicsAdapter.targets(locked).map((target) => target.locked)).toEqual([true, false]);
  expect(textAdapter.targets(locked)[0]!.locked).toBe(true);
  for (const target of [canvas!, text]) {
    expect(target.apply(locked, target.snapshot)).toBeNull();
    expect(target.apply(createQuickEditAdvancedContent(), target.snapshot)).toBeNull();
  }
  expect(track!.apply(locked, track!.snapshot)).toBe(locked);
  const moved = content({
    ...before.annotationEffects,
    shapeClips: [{ ...local, graphicTrack: 'camera' }],
  });
  expect(track!.apply(moved, track!.snapshot)).toBeNull();
});

function animation(exitStart = 80): ReviewAnnotationEffectSnapshot {
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
    'utf8'
  ).replace('"exitStart": 80', '"exitStart": ' + exitStart);
  const sha256 = createHash('sha256').update(source).digest('hex');
  return {
    id: 'effect:' + sha256,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: 'sniptale-frame',
    sha256,
    source,
    retainedByteLength: new TextEncoder().encode(source).length,
    assets: [],
  };
}

function instance(snapshotId: string, order: number): ReviewAnnotationEffect {
  return {
    id: 'effect-' + order,
    order,
    enabled: true,
    attachment: 'content',
    start: order,
    end: order + 2,
    transform: { x: 0.1, y: 0.3, width: 0.8, height: 0.4, rotation: 0 },
    snapshotId,
    controls: { title: 'Private label ' + order },
  };
}

it('uses the admitted effect controls and phases without carrying text or private document data', () => {
  const frame = animation();
  const startOnly = animation(90);
  const source = instance(frame.id, 0);
  source.controls['opacity'] = 0;
  source.controls['accent'] = '#ff7733';
  source.phaseTempo = { enter: 1.5 };
  const target = instance(frame.id, 1);
  target.phaseTempo = { exit: 2 };
  const short = instance(startOnly.id, 2);
  const before = content({ enabled: true, instances: [source, target, short] });
  const [first, second, third] = graphicsAdapter.targets(before, [frame, startOnly]);
  const copy = graphicsAdapter.parse(first!.snapshot)!;
  expect(copy.groups).toEqual({
    paint: { opacity: 0, accent: '#ff7733', stroke: 6, radius: 18 },
    tempo: { enter: 1.5, hold: 1, exit: 1 },
    blend: { blend: null },
  });
  expect(first!.apply(before, copy)).toBe(before);
  const after = second!.apply(before, copy)!;
  expect(after.annotationEffects!.instances[1]).toEqual({
    ...target,
    phaseTempo: { enter: 1.5 },
    controls: { ...target.controls, opacity: 0, accent: '#ff7733' },
  });
  expect(second!.apply(after, copy)).toBe(after);
  expect(third!.snapshot.groups['tempo']).toEqual({ enter: 1, hold: 1 });
  expect(third!.apply(before, copy)).toBeNull();
  expect(graphicsAdapter.targets(before)[1]!.apply(before, copy)).toBeNull();
  for (const bad of [
    { paint: { title: '#112233' } },
    { paint: { opacity: 101 }, tempo: { enter: 2 } },
    { paint: { unknown: 1 } },
    { paint: { accent: 'url(file)' } },
    { tempo: { exit: 5 } },
    { tempo: { unknown: 1 } },
  ])
    expect(second!.apply(before, snapshot(bad, 'graphic'))).toBeNull();
  expect(target.phaseTempo).toEqual({ exit: 2 });
});

it('preserves the shared stacking order across a template and rejects stale reorder lists', () => {
  const shape = createReviewRectangle(0, 3, 5);
  const title = createReviewAnnotationTextClip('title', 'Caption', 0, 3, 9);
  const lane = {
    enabled: true,
    instances: [],
    shapeClips: [shape],
    textClips: [title],
  };
  const top = [title.id, shape.id];
  const reversed = [shape.id, title.id];
  const before = content(reorderGraphicLayers(lane, top, reversed));
  const target = textAdapter.targets(before)[0]!;
  const after = target.apply(before, {
    version: 1,
    tool: 'text',
    groups: { paint: { color: '#789abc' } },
  })!;
  const stack = after.annotationEffects;
  expect(stack?.textClips?.[0]).toMatchObject({ order: 5, color: '#789abc' });
  expect(stack?.shapeClips?.[0]).toMatchObject({ order: 9 });
  expect(annotationOrderBounds(stack!)).toEqual({ back: 5, front: 9 });
  expect(reorderGraphicLayers(stack!, top, reversed)).toBe(stack);
  expect(reorderGraphicLayers(stack!, reversed, reversed)).toBe(stack);
  expect(reorderGraphicLayers(stack!, reversed, [title.id, 'missing'])).toBe(stack);
  expect(reorderGraphicLayers(stack!, reversed, [shape.id, shape.id])).toBe(stack);
  expect(reorderGraphicLayers(stack!, reversed, [shape.id])).toBe(stack);
  expect(moveAnnotationLayer(stack!, title.id, 5)).toBe(stack);
  expect(moveAnnotationLayer(stack!, title.id, 9).shapeClips?.[0]?.order).toBe(5);
  expect(() => moveAnnotationLayer(stack!, 'absent', 1)).toThrow('missing-item');
  expect(() => moveAnnotationLayer(stack!, title.id, -1)).toThrow('invalid-layer-order');
});
