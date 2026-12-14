// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { createShapeClip } from '../../../../../features/video/project/factories/overlay-clip';
import { VideoProjectShapeType } from '../../../../../features/video/project/types';
import { translate } from '../../../../../platform/i18n';
import { renderShapeStyleFields } from './shape-style';
it.each([false, true])(
  'reserves the source channel for a live rectangle (live=%s)',
  async (live) => {
    const clip = createShapeClip('overlay', 1280, 720, 0, VideoProjectShapeType.RECTANGLE);
    clip.rectangle = {
      id: 'row',
      duration: clip.duration,
      enabled: true,
      fullFrame: false,
      ...(live
        ? {
            live: {
              assetId: 'a',
              sourceInstanceId: 'v',
              sourceX: 0.2,
              sourceY: 0.3,
              sourceWidth: 0.5,
              sourceHeight: 0.1,
              shadow: 0.3,
            },
          }
        : {}),
    };
    const node = document.createElement('div');
    document.body.append(node);
    const root = createRoot(node);
    try {
      await act(async () =>
        root.render(
          renderShapeStyleFields(clip, false, vi.fn(), undefined, undefined, {
            time: 0,
            plane: { width: 1280, height: 720 },
          })
        )
      );
      await act(async () => node.querySelector('summary')!.click());
      expect(node.textContent?.includes(translate('gallery.videoReview.sourceX'))).toBe(live);
      expect(node.textContent?.includes(translate('videoEditor.sidebar.strokeLabel'))).toBe(!live);
    } finally {
      act(() => root.unmount());
      node.remove();
    }
  }
);

it('updates the chosen key from the Native speed graph', async () => {
  const clip = createShapeClip('overlay', 1280, 720, 0, VideoProjectShapeType.RECTANGLE);
  clip.rectangle = {
    id: 'shape',
    enabled: true,
    fullFrame: false,
    duration: clip.duration,
    keys: {
      x: [
        { at: 0, id: 'left', value: 0, transition: 'ease-in-out', easeWeights: [0, 1, 0] },
        { at: 1, id: 'right', value: 1, transition: 'linear' },
      ],
    },
  };
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  const update = vi.fn();
  try {
    await act(async () =>
      root.render(
        renderShapeStyleFields(clip, false, update, undefined, undefined, {
          time: 0,
          plane: { width: 1280, height: 720 },
        })
      )
    );
    await act(async () => node.querySelector('summary')!.click());
    const name = translate('gallery.videoReview.keySpeedGraph');
    const graph = [...node.querySelectorAll('button')].find((b) => b.textContent === name)!;
    await act(async () => graph.click());
    const end = node.querySelectorAll('[data-ui="key-speed-graph"] [role=slider]')[1]!;
    expect(end.getAttribute('aria-valuenow')).toBe('200');
    act(() => {
      end.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(update).toHaveBeenCalledWith(clip.id, {
      rectanglePoint: expect.objectContaining({
        property: 'x',
        at: 0,
        speed: { start: 0, end: 0 },
        previous: clip.rectangle,
      }),
    });
  } finally {
    act(() => root.unmount());
    node.remove();
  }
});
