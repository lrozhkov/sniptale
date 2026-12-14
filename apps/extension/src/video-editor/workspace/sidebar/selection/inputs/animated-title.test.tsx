// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AnimatedTitleFields } from './animated-title';
import { createEmptyVideoProject } from '../../../../../features/video/project/factories/creation';
import {
  createTextClip,
  createShapeClip,
} from '../../../../../features/video/project/factories/overlay-clip';
import { reviewBuiltinTextTemplates } from '../../../../../features/video/review/annotation-effects/text-templates';
import { VideoProjectShapeType } from '../../../../../features/video/project/types';
import { translate } from '../../../../../platform/i18n';

it('selects a shape through the native title inspector without editing the shape', async () => {
  const project = createEmptyVideoProject('Row');
  const clip = createTextClip('text', 1280, 720, 0);
  const shape = createShapeClip('row', 1280, 720, 0, VideoProjectShapeType.RECTANGLE);
  shape.name = 'Row';
  shape.rectangle = { id: 'region', enabled: true, fullFrame: false, duration: shape.duration };
  shape.trackId = project.tracks[0]!.id;
  const { version: _, ...settings } = reviewBuiltinTextTemplates.clean;
  clip.title = {
    ...settings,
    enabled: true,
    id: 'label',
    duration: clip.duration,
    offset: 0,
    rate: 1,
  };
  clip.attachment = { kind: 'viewport' };
  project.clips.push(shape, clip);
  const update = vi.fn();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <AnimatedTitleFields
          clip={clip}
          scene={{ project, time: 0 }}
          disabled={false}
          update={update}
        />
      )
    );
    const field = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.annotationAttachment')}"]`
    )!;
    await act(async () => field.click());
    const row = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (item) => item.textContent?.trim() === 'Row'
    )!;
    await act(async () => row.click());
    expect(update).toHaveBeenCalledWith(clip.id, {
      animatedTitle: expect.objectContaining({ previous: clip.title, parentId: shape.id }),
    });
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
