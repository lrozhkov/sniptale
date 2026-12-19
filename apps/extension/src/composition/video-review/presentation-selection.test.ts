import { expect, it, vi } from 'vitest';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { admitPresentationSelection, attachedPresentationSettings } from './presentation-selection';

vi.mock('../../workflows/video-review/presentation-admission', () => ({
  inspectReviewPresentationVideo: async () => ({
    source: { duration: 2, width: 100, height: 50, mimeType: 'video/webm', size: 5 },
    hasAudio: true,
  }),
}));

it('uses the admitted container and retains the other card and remembered image on video replacement', async () => {
  const file = new File(['media'], 'opening.mp4', { type: 'video/mp4' });
  const result = await admitPresentationSelection(
    {
      picker: { slot: 'intro', kind: 'video', source: 'computer' },
      input: { file },
      muted: true,
    },
    new AbortController().signal
  );
  expect(result.acquisition).toMatchObject({
    kind: 'private-upload',
    file: { type: 'video/webm' },
  });
  if (result.media.kind !== 'video') throw Error('expected video');
  const ending = attachedPresentationSettings(
    createNeutralPresentationSettings(),
    'outro',
    result.media,
    'project-asset:end'
  );
  const image = attachedPresentationSettings(
    ending,
    'intro',
    { kind: 'image', width: 100, height: 50 },
    'project-asset:image'
  );
  const first = attachedPresentationSettings(image, 'intro', result.media, 'project-asset:first');
  expect(first.intro.video?.audio.muted).toBe(true);
  const next = attachedPresentationSettings(
    first,
    'intro',
    { ...result.media, muted: false },
    'project-asset:next'
  );
  expect(next.intro.video?.audio.muted).toBe(false);
  expect(next.intro.image).toEqual(image.intro.image);
  expect(next.outro).toEqual(ending.outro);
});
