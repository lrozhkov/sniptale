// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { ReviewShapeInspector } from './annotation-shape-inspector';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { LayerMask, LayerBlend } from './layer-style';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('shows only the active mask controls and switches to geometry without losing the source or blend', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const source = { ...createReviewRectangle(0, 4, 0), kind: 'ellipse' as const };
  const mask = { sourceId: source.id, inverted: false, feather: 18 };
  const target = {
    ...createReviewRectangle(0, 4, 1),
    layerStyle: { blend: 'screen' as const, mask },
  };
  const onChange = vi.fn();
  try {
    act(() =>
      root.render(
        <LayerMask
          combine
          disabled={false}
          target={target}
          lane={{ enabled: true, instances: [], shapeClips: [source, target] }}
          onChange={onChange}
        />
      )
    );
    expect(host.querySelector('ellipse')).not.toBeNull();
    expect(host.textContent).toContain('gallery.videoReview.layerFeather');
    expect(host.textContent).not.toContain('gallery.videoReview.layerAction');
    const click = (key: string) =>
      act(() => {
        const choice = [...host.querySelectorAll('button')].find((x) =>
          x.textContent?.includes(key)
        );
        expect(choice).toBeDefined();
        choice!.click();
      });
    click('layer_outside');
    expect(onChange).toHaveBeenLastCalledWith({
      blend: 'screen',
      mask: { ...mask, inverted: true },
    });
    click('layer_combine');
    expect(onChange).toHaveBeenLastCalledWith({
      blend: 'screen',
      combine: { sourceId: source.id, operation: 'union' },
    });
    click('layer_off');
    expect(onChange).toHaveBeenLastCalledWith({ blend: 'screen' });
    act(() =>
      root.render(
        <LayerMask combine disabled={false} target={target} lane={undefined} onChange={onChange} />
      )
    );
    expect(host.textContent).toContain('gallery.videoReview.layerMissing');
    act(() =>
      root.render(
        <LayerMask
          target={{ ...target, attachment: 'content' }}
          disabled={false}
          lane={undefined}
          onChange={onChange}
        />
      )
    );
    expect(host.textContent).toContain('gallery.videoReview.layerPausedHint');
    click('layer_off');
    expect(onChange).toHaveBeenLastCalledWith({ blend: 'screen' });
    act(() => root.render(<LayerBlend disabled={false} target={target} onChange={onChange} />));
    for (const mode of ['multiply', 'normal']) {
      await act(async () => host.querySelector('button')!.click());
      const option = [...document.querySelectorAll<HTMLButtonElement>('[role=option]')].find(
        (item) => item.textContent?.includes('layer_' + mode)
      );
      expect(option).toBeDefined();
      await act(async () => option!.click());
      expect(onChange).toHaveBeenLastCalledWith(
        mode === 'normal' ? { mask } : { mask, blend: mode }
      );
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps shape geometry and appearance before the mask in every mode', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const source = createReviewRectangle(0, 4, 0);
  const target = createReviewRectangle(0, 4, 1);
  const sourceId = source.id;
  const editor = {
    curveSelection: { show: vi.fn() },
    previewLane: { enabled: true, instances: [], shapeClips: [source] },
  } as unknown as ComponentProps<typeof ReviewShapeInspector>['editor'];
  try {
    for (const layerStyle of [
      undefined,
      {},
      { mask: { sourceId, inverted: false, feather: 18 } },
      { combine: { sourceId, operation: 'union' as const } },
    ]) {
      act(() =>
        root.render(
          <InspectorLayout>
            <ReviewShapeInspector
              clip={layerStyle ? { ...target, layerStyle } : { ...target, graphicTrack: null }}
              resource={
                {
                  session: {
                    getSnapshot: () => ({
                      document: {
                        sequence: { tracks: [{ layerStyle: { mask: { sourceId: target.id } } }] },
                      },
                    }),
                  },
                } as unknown as NonNullable<ComponentProps<typeof ReviewShapeInspector>['resource']>
              }
              advanced={createQuickEditAdvancedState()}
              editor={editor}
              busy={false}
              segments={[]}
              time={1}
              seek={vi.fn()}
            />
          </InspectorLayout>
        )
      );
      expect(host.textContent).toMatch(/annotationGeometry.*liveStyle.*layerOperation/s);
      const arrow = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.shapeArrow"]'
      );
      expect(arrow?.disabled).toBe(!layerStyle || !!layerStyle.combine);
      if (!layerStyle) expect(host.textContent).toContain('gallery.videoReview.layerSourceHint');
    }
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
