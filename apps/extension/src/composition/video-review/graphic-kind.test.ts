import { expect, it, vi } from 'vitest';
import { graphicKinds } from '@sniptale/runtime-contracts/video/rectangle';
import { prepareTranslations, translate, type AppLocale } from '../../platform/i18n';
import { graphicName } from './graphic-kind';
import { catalogFixtureMessages } from '../../platform/i18n/catalog-fixture.test-support';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: AppLocale) => catalogFixtureMessages(locale),
}));

it('names each screen graphic separately from the live recording region', async () => {
  await prepareTranslations('gallery', 'en');
  const labels = Object.fromEntries(graphicKinds.map((kind) => [kind, graphicName(kind)]));
  expect(labels).toEqual({
    rectangle: 'Rectangle',
    ellipse: 'Ellipse',
    line: 'Line',
    arrow: 'Arrow',
  });
  expect(Object.values(labels)).not.toContain(translate('gallery.videoReview.liftRegion'));
  expect(graphicName('blur')).toBe('Blur area');
  expect(graphicName('cover')).toBe('Cover with color');
  for (const mode of ['blur', 'cover'] as const) {
    expect(graphicName({ kind: 'rectangle', privacy: { mode, blurRadius: 12 } })).toBe(
      graphicName(mode)
    );
  }
});
