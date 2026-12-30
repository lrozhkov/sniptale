// @vitest-environment jsdom
import { Canvas, Path, Rect, Shadow, util } from 'fabric';
import { it, expect, vi } from 'vitest';
import { createEditorDrawingFabricObject } from '../drawing/object/vector';
import { readCompoundPart, restoreCompoundPart } from '../drawing/object/compound-part';
import {
  createCompoundPath,
  compoundPlane,
  projectCompoundPaths,
  isCompoundObject,
} from './compound-shape';
import { serializeCanvasObjects } from '../controller/document/serialization';
import { assertValidEditorDrawingCanvasJson } from '../document/import-boundary';
import { loadEditorCanvasWithSourceReuse } from '../controller/document/apply/reuse-source';
import type { CompoundShape } from '../../features/editor/document/compound-shape';

vi.mock('../../platform/i18n', () => ({ translate: (key: string) => key }));

function primitive(
  x: number,
  kind: 'rectangle' | 'ellipse' | 'triangle' | 'parallelogram' = 'rectangle'
) {
  return createEditorDrawingFabricObject(
    {
      kind,
      id: kind + x,
      bounds: { x, y: 20, width: 70, height: 60 },
      color: '#123456',
      fillColor: null,
      width: 4,
    },
    1
  );
}

function alpha(canvas: Canvas, x: number, y: number) {
  return canvas.toCanvasElement().getContext('2d')!.getImageData(x, y, 1, 1).data[3];
}

it('renders no shared seam, saves no commands and reopens the exact live path', async () => {
  const canvas = new Canvas(undefined, { width: 200, height: 120, renderOnAddRemove: false });
  try {
    const parts = [primitive(20), primitive(60)].map((p) => readCompoundPart(p)!);
    const shape: CompoundShape = { version: 1, operation: 'union', parts, style: parts[0]!.style };
    const path = createCompoundPath(shape, 'result', 'Outline');
    if (!(path instanceof Path)) throw new Error('Missing union');
    canvas.add(path);
    expect(alpha(canvas, 20, 50)).toBe(255);
    expect(alpha(canvas, 90, 50)).toBe(0);
    const serialized = serializeCanvasObjects(canvas);
    expect(JSON.parse(serialized).objects[0]).not.toHaveProperty('path');
    assertValidEditorDrawingCanvasJson(serialized, undefined, 5);
    expect(() => assertValidEditorDrawingCanvasJson(serialized, undefined, 4)).toThrow();
    await loadEditorCanvasWithSourceReuse(canvas, projectCompoundPaths(serialized), false);
    expect(isCompoundObject(canvas.getObjects()[0]!)).toBe(true);
    expect(JSON.parse(serializeCanvasObjects(canvas))).toEqual(JSON.parse(serialized));
    expect(alpha(canvas, 20, 50)).toBe(255);
    expect(alpha(canvas, 90, 50)).toBe(0);
    expect(
      createCompoundPath(
        { ...shape, operation: 'subtract', parts: [parts[0]!, parts[0]!] },
        'id',
        'name'
      )
    ).toBe('empty');
    expect(createCompoundPath({ ...shape, parts: [] }, 'id', 'name')).toBeNull();
    expect(() => projectCompoundPaths('{"objects":[{"sniptaleType":"compound-shape"}]}')).toThrow();
  } finally {
    await canvas.dispose();
  }
});

it('roundtrips supported rotated shapes through a transformed contour plane and keeps personal styles', () => {
  expect(readCompoundPart(new Rect())).toBeNull();
  const objects = [
    primitive(10),
    primitive(40, 'ellipse'),
    primitive(60, 'triangle'),
    primitive(100, 'parallelogram'),
  ];
  objects[2]!.set({ angle: 15, shadow: new Shadow({ color: '#823', blur: 4 }) });
  const parts = objects.map((obj) => readCompoundPart(obj)!);
  const path = createCompoundPath(
    { version: 1, operation: 'union', parts, style: parts[2]!.style },
    'result',
    'Outline'
  );
  if (!(path instanceof Path)) throw new Error('Missing union');
  expect(path.shadow?.color).toBe('#823');
  path.set({ angle: 23, scaleX: 1.2, skewX: 10, left: 200 });
  const plane = compoundPlane(path);
  const updated = createCompoundPath(
    { ...path.sniptaleCompoundShape!, operation: 'xor' },
    'result',
    'Outline',
    plane
  );
  if (!(updated instanceof Path)) throw new Error('Missing xor');
  compoundPlane(updated).forEach((value, i) => expect(value).toBeCloseTo(plane[i]!, 8));
  for (const part of parts) {
    const next = restoreCompoundPart(part, plane);
    expect(next.sniptaleId).toBe(part.id);
    expect(next.shadow?.color ?? null).toEqual(part.style.shadow?.color ?? null);
    const expected = util.multiplyTransformMatrices(plane, part.matrix);
    next.calcTransformMatrix().forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 7));
  }
});
