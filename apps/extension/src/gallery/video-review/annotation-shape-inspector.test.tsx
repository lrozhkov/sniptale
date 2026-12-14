// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewShapeInspector } from './annotation-shape-inspector';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { translate } from '../../platform/i18n';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';

it('edits the selected curve, distinguishes a sampled point and removes keys independently', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let clip = createReviewRectangle(1, 4, 0);
  type Editor = ComponentProps<typeof ReviewShapeInspector>['editor'];
  const changeShape: Editor['changeShape'] = (_id, change) => {
    clip = change(clip);
  };
  const hide = vi.fn();
  const splitShape = vi.fn();
  const editor = {
    splitShape,
    changeShape,
    curveSelection: { show: () => hide },
  } as unknown as Editor;
  const seek = vi.fn();
  function render(time: number) {
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewShapeInspector
            clip={clip}
            editor={editor}
            busy={false}
            segments={[]}
            time={time}
            seek={seek}
          />
        </InspectorLayout>
      )
    );
  }
  function click(name: string) {
    const button = [...host.querySelectorAll('button')].find(
      (item) => item.getAttribute('aria-label') === name
    );
    if (!button) throw new Error(name + ' ' + host.textContent);
    if (name === translate('gallery.videoReview.shapeSplit'))
      expect(button.textContent).toContain(name);
    act(() => button.click());
  }
  try {
    render(1);
    click(translate('gallery.videoReview.shapeSplit'));
    expect(splitShape).not.toHaveBeenCalled();
    click(translate('gallery.videoReview.shapeFade'));
    expect(clip.keys?.opacity?.map((k) => k.value)).toEqual([0, 1, 1, 0]);
    render(1.15);
    click(translate('gallery.videoReview.focusKeyNext'));
    expect(seek).toHaveBeenLastCalledWith(1.3);
    const opacity = ' · ' + translate('gallery.videoReview.shapeOpacity');
    click(translate('gallery.videoReview.focusAddKey') + opacity);
    expect(clip.keys!.opacity![1]!.value).toBeCloseTo(0.5);
    render(1.15);
    click(translate('gallery.videoReview.focusDeleteKey') + opacity);
    expect(clip.keys!.opacity).toHaveLength(4);
    render(1.15);
    click(translate('gallery.videoReview.shapeClear'));
    expect(clip.opacity).toBeCloseTo(0.5);
    expect(clip.keys).toBeUndefined();
    render(1.15);
    expect(hide).toHaveBeenCalled();
    click(translate('gallery.videoReview.shapeSplit'));
    expect(splitShape).toHaveBeenCalledWith(clip.id, 1.15);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
