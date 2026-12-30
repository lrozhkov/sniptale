// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import {
  getCurrentLocale,
  prepareTranslations,
  setLocalePreference,
  translate,
  type AppLocale,
} from '../../platform/i18n';
import { catalogFixtureMessages } from '../../platform/i18n/catalog-fixture.test-support';
import { reviewOriginalAudioFeedbackMessage } from './original-audio-feedback';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: AppLocale) => Promise.resolve(catalogFixtureMessages(locale)),
}));

it('explains each rejected audio gesture in the current editor language after a locale switch', async () => {
  const cases = [
    ['too-short', 'gallery.videoReview.originalAudioTooShort'],
    ['overlap', 'gallery.videoReview.originalAudioOverlap'],
    ['cut', 'gallery.videoReview.originalAudioCut'],
    ['limit', 'gallery.videoReview.originalAudioLimit'],
  ] as const;
  await prepareTranslations('video-editor');
  const original = getCurrentLocale();
  try {
    for (const locale of ['en', 'ru'] as const) {
      await setLocalePreference(locale);
      const messages = cases.map(([reason, key]) => {
        const message = reviewOriginalAudioFeedbackMessage(reason);
        expect(message).toBe(translate(key, locale));
        expect(message).not.toBe(key);
        expect(message).toMatch(locale === 'ru' ? /[а-я]/iu : /[a-z]/iu);
        return message;
      });
      expect(new Set(messages).size).toBe(cases.length);
    }
  } finally {
    await setLocalePreference(original);
  }
});
