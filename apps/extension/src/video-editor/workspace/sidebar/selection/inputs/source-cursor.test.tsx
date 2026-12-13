// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { mountSourceInspector } from './source-inspector.test-support';
import { SourceCursor } from './source-cursor';
vi.mock('../../../../../composition/inspector-disclosures/state', () => ({
  useInspectorDisclosure: () => [true, vi.fn()],
}));
vi.mock('../../../../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('../../../../../features/video/project/cursor-motion/paint', () => ({
  appleCursorDataUrl: () => '',
}));

it('edits the selected path, inserts a sampled midpoint and preserves the endpoints under lock', () => {
  const panel = mountSourceInspector(SourceCursor);
  const path = () => panel.project().sourceInteractionDocuments?.[0]?.cursorMotions[0];
  const click = (key: string) => panel.click('gallery.videoReview.' + key);
  try {
    click('cursorMotionAdd');
    expect(path()).toMatchObject({ start: 0, end: 2, inherit: { appearance: true } });
    panel.show(1);
    click('cursorMotionAddPoint');
    expect(path()?.points.map((p) => p.at)).toEqual([0, 0.5, 1]);
    expect(path()?.points[1]?.x).toBeCloseTo(0.5, 6);
    click('focusKeyHold');
    expect(path()?.points[1]?.easing).toBe('hold');
    click('styleModeCustom');
    expect(path()?.inherit).toBeUndefined();
    click('cursorShapePointer');
    expect(panel.project().sourceInteractionDocuments?.[0]?.cursorAppearance?.shape).toBe(
      'pointer'
    );
    expect(path()?.shape).toBe('arrow');
    panel.click('gallery.videoReview.cursorShapePointer', 1);
    expect(path()?.shape).toBe('pointer');
    click('styleModeTrackDefault');
    expect(path()?.inherit?.appearance).toBe(true);
    click('cursorMotionDeletePoint');
    expect(path()?.points.map((p) => p.at)).toEqual([0, 1]);
    panel.show(1, true);
    panel.click('common.actions.delete');
    expect(path()).toBeDefined();
    panel.show(1, false);
    panel.click('common.actions.delete');
    expect(path()).toBeUndefined();
  } finally {
    panel.dispose();
  }
});
