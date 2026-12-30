// @vitest-environment jsdom
import { ActiveSelection, Canvas, Group, Rect } from 'fabric';
import { expect, it } from 'vitest';
import { captureCanvasObjects, serializeCanvasObjects } from './serialization';

it('captures a selection in permanent parent coordinates and restores the active transform', async () => {
  const canvas = new Canvas(undefined, { width: 200, height: 160, renderOnAddRemove: false });
  try {
    const a = new Rect({ left: 35, top: 25, width: 20, height: 30, angle: 12 });
    const b = new Rect({ left: 80, top: 90, width: 45, height: 10 });
    canvas.add(a, b);
    for (const nested of [false, true]) {
      if (nested) {
        canvas.remove(a, b);
        const group = new Group([a, b]);
        group.sniptaleType = 'group';
        canvas.add(group);
      }
      const original = serializeCanvasObjects(canvas);
      const selection = new ActiveSelection([b, a], { canvas });
      canvas.setActiveObject(selection);
      const local = [a.calcOwnMatrix(), b.calcOwnMatrix()];
      expect(JSON.stringify(captureCanvasObjects(canvas))).toBe(original);
      expect([a.calcOwnMatrix(), b.calcOwnMatrix()]).toEqual(local);
      expect(a.group).toBe(selection);
      canvas.discardActiveObject();
      expect(JSON.stringify(captureCanvasObjects(canvas))).toBe(original);
    }
  } finally {
    await canvas.dispose();
  }
});
