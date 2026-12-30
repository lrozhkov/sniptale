// @vitest-environment jsdom
import { Canvas, Rect, Path } from 'fabric';
import { it, expect, vi } from 'vitest';
import { presentCompoundPreview, paintWithCompoundPreview } from './compound-preview';

it('restores accepted objects after preview errors and leaves exports alone', async () => {
  const canvas = new Canvas(undefined, { renderOnAddRemove: false });
  try {
    const members = [new Rect(), new Rect()];
    const original = members.map((member) => member.render);
    const path = new Path('M 0 0 L 10 10 Z');
    const paint = vi.spyOn(path, 'render');
    const clear = presentCompoundPreview(canvas, { members, path, current: () => true });
    const accepted = () => expect(members.map((member) => member.render)).toEqual(original);
    paintWithCompoundPreview(canvas, document.createElement('canvas').getContext('2d')!, accepted);
    const context = canvas.getContext();
    expect(() =>
      paintWithCompoundPreview(canvas, context, () => {
        for (const member of members) member.render(context);
        throw new Error('interrupted');
      })
    ).toThrow('interrupted');
    expect(paint).toHaveBeenCalledOnce();
    accepted();
    clear();
    paintWithCompoundPreview(canvas, context, accepted);
  } finally {
    await canvas.dispose();
  }
});
