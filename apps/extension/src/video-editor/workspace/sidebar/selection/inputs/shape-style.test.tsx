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
