// @vitest-environment jsdom
import { Canvas, Shadow } from 'fabric';
import { it, expect, vi } from 'vitest';
import { createEditorDrawingFabricObject } from './vector';
import { restoreCanonicalEditorDrawingObjects } from './canonicalize';
import { readCompoundPart, restoreCompoundPart } from './compound-part';
import { serializeCanvasObjects } from '../../controller/document/serialization';
import { loadEditorCanvasWithSourceReuse } from '../../controller/document/apply/reuse-source';

vi.mock('../../../platform/i18n', () => ({ translate: (key: string) => key }));

it('keeps separation geometry, reflection, opacity and shadow on a second file open', async () => {
  const canvas = new Canvas(undefined, { width: 320, height: 280, renderOnAddRemove: false });
  try {
    for (const [index, kind] of (
      ['rectangle', 'ellipse', 'triangle', 'parallelogram'] as const
    ).entries()) {
      const original = createEditorDrawingFabricObject(
        {
          kind,
          id: kind,
          bounds: { x: index * 25, y: 20, width: 70, height: 60 },
          color: '#123456',
          fillColor: null,
          width: 4,
        },
        1
      );
      original.set({ opacity: 0.65, shadow: new Shadow({ color: '#823', blur: 4 }) });
      const part = readCompoundPart(original)!;
      const released = restoreCompoundPart(part, [-1.2, 0.3, 0.4, 1.3, 230, 30]);
      canvas.add(released);
    }
    const accepted = canvas.getObjects().map((o) => o.calcTransformMatrix());
    await loadEditorCanvasWithSourceReuse(canvas, serializeCanvasObjects(canvas), false);
    restoreCanonicalEditorDrawingObjects({ canvas, source: null, prepareObject: vi.fn() });
    for (const [index, object] of canvas.getObjects().entries()) {
      object
        .calcTransformMatrix()
        .forEach((value, i) => expect(value).toBeCloseTo(accepted[index]![i]!, 2));
      expect(object.opacity).toBe(0.65);
      expect(object.shadow?.color).toBe('#823');
    }
  } finally {
    await canvas.dispose();
  }
});
