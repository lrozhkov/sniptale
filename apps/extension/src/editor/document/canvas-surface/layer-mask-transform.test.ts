// @vitest-environment jsdom
import { FabricImage, Group, Rect, util } from 'fabric';
import { expect, it } from 'vitest';
import { createLayerMaskFixture } from '../../../composition/persistence/document-assets/test-support';
import { EditorCanvas } from './render-region';
import {
  imageGrid,
  beginImageMove,
  captureUnlinkedMasks,
  commitUnlinkedMasks,
  paintWithMaskPreview,
} from './layer-mask-transform';

function subject() {
  const image = new FabricImage(document.createElement('canvas'), { left: 56, top: 58, angle: 17 });
  image.sniptaleType = 'image';
  image.sniptaleLayerMask = { ...createLayerMaskFixture(), linked: false };
  return image;
}
function scene(image: FabricImage) {
  return util.multiplyTransformMatrices(imageGrid(image), image.sniptaleLayerMask!.shape.matrix);
}
it('pins unlinked coverage throughout a live rotation without changing exports or the parent transform', async () => {
  const canvas = new EditorCanvas(undefined, { renderOnAddRemove: false });
  try {
    const image = subject();
    const parent = new Group([image, new Rect({ width: 8, height: 8 })], { angle: 27 });
    canvas.add(parent);
    const before = scene(image);
    const accepted = image.sniptaleLayerMask;
    const drafts = captureUnlinkedMasks([image]);
    image.set({ angle: 114, scaleX: 1.5, flipY: true, left: 40 });
    const verify = () => scene(image).forEach((v, i) => expect(v).toBeCloseTo(before[i]!));
    paintWithMaskPreview(canvas, canvas.getContext(), drafts, verify);
    expect(image.sniptaleLayerMask).toBe(accepted);
    paintWithMaskPreview(canvas, document.createElement('canvas').getContext('2d')!, drafts, () =>
      expect(image.sniptaleLayerMask).toBe(accepted)
    );
    expect(commitUnlinkedMasks(drafts)).toBe(true);
    verify();
    const done = beginImageMove([parent]);
    parent.set('left', parent.left + 20);
    expect(done()).toBe(true);
    expect(scene(image)[4]).toBeCloseTo(before[4] + 20);
    image.sniptaleLayerMask!.linked = true;
    expect(captureUnlinkedMasks([image])).toEqual([]);
  } finally {
    await canvas.dispose();
  }
});
it('rolls back the entire move for a singular or stale image', () => {
  const first = subject(),
    second = subject();
  const before = first.sniptaleLayerMask;
  for (const invalid of ['singular', 'stale']) {
    const finish = beginImageMove([first, second]);
    first.set('left', 120);
    if (invalid === 'singular') second.scaleY = 0;
    else second.sniptaleLayerMask = createLayerMaskFixture();
    expect(finish()).toBe(false);
    expect(first.left).toBe(56);
    expect(second.scaleY).toBe(1);
    expect(first.sniptaleLayerMask).toBe(before);
  }
});
