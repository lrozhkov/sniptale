import { Volume2 } from 'lucide-react';
import { expect, it, vi } from 'vitest';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import { translate } from '../../platform/i18n';
import { reviewActionAudioSection, reviewActionColumns } from './action-audio-section';
import { reviewClickSections } from './click-animation-fields';
import { reviewKeySections } from './key-animation-fields';

it('places sound beside the effect selector for a single click without a visual effect', () => {
  const content = <div>Sound controls</div>;
  const audio = reviewActionAudioSection(content);
  expect(audio.id).toBe('action-audio');
  expect(audio.label).toBe(translate('gallery.videoReview.actionAudio'));
  expect(audio.icon).toBe(Volume2);
  expect(audio.content).toBe(content);
  const sections = reviewClickSections({
    values: [{ ...REVIEW_CLICK_DEFAULT, effect: 'off' }],
    onChange: vi.fn(),
    extraSections: [audio],
  });
  const layout = reviewActionColumns(sections);
  expect(layout.sections.map(({ id }) => id)).toEqual(['animation', 'action-audio', 'actions']);
  expect(layout.secondColumnFrom).toBe(audio.id);
});

it('keeps sound after the display settings for a mixed group of keystrokes', () => {
  const audio = reviewActionAudioSection(<div>Group sound</div>);
  const sections = reviewKeySections({
    values: [
      { ...REVIEW_KEY_DEFAULT, enabled: false },
      { ...REVIEW_KEY_DEFAULT, enabled: true },
    ],
    onChange: vi.fn(),
    extraSections: [audio],
  });
  const layout = reviewActionColumns(sections);
  expect(layout.sections.map(({ id }) => id)).toEqual([
    'display',
    'appearance',
    'timing',
    'position',
    'action-audio',
    'actions',
  ]);
  expect(layout.secondColumnFrom).toBeUndefined();
});

it('does not force a second column without controls before the sound section', () => {
  const audio = reviewActionAudioSection(null);
  expect(reviewActionColumns([])).toEqual({ sections: [] });
  expect(reviewActionColumns([audio])).toEqual({ sections: [audio] });
});
