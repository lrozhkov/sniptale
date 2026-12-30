// @vitest-environment jsdom
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from '../test-support/translations.test-support';
vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioTranslations);

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
import {
  createTourDocument,
  createTourImageSlide,
} from '../../../features/scenario/project/public';
import { createTranslator } from '../../../platform/i18n';
import { TourStage } from './stage';
const prepare = vi.hoisted(() => vi.fn());
vi.mock('../../../workflows/fonts/prepare', () => ({ prepareLibraryFonts: prepare }));

it('waits for the selected caption face before layout and ignores superseded failures', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const tour = createTourDocument();
  const slide = createTourImageSlide('s1');
  slide.actions = [
    { type: 'annotation', object: { id: 'a1', text: 'Read this', anchor: null, appearance: null } },
  ];
  tour.slides = [slide];
  let release!: () => void;
  let reject!: () => void;
  const first = new Promise<void>((_, fail) => {
    reject = () => fail(new Error('Stale'));
  });
  const second = new Promise<void>((resolve) => {
    release = resolve;
  });
  prepare.mockReturnValueOnce(first).mockReturnValueOnce(second);
  const draw = (font: 'face-oswald' | 'face-literata') => {
    const next = structuredClone(tour);
    next.style.textAppearance.font = font;
    return act(async () =>
      root.render(
        <TourStage
          tour={next}
          images={{}}
          selection={{ kind: 'slide', slideId: 's1', objectId: 'a1' }}
          t={createTranslator('en')}
          onSelectObject={vi.fn()}
          onMoveObject={vi.fn()}
        />
      )
    );
  };
  try {
    await draw('face-oswald');
    await draw('face-literata');
    const shadow = host.querySelector('.tour-stage-host')!.shadowRoot!;
    expect(prepare.mock.calls[0]?.[1].signal.aborted).toBe(true);
    expect(shadow.querySelector('[data-tour-hint-text]')?.textContent).toBe('');
    await act(async () => release());
    expect(shadow.querySelector('[data-tour-hint-text]')?.textContent).toBe('Read this');
    const hint = shadow.querySelector<HTMLElement>('[data-tour-hint]')!;
    expect(hint.style.getPropertyValue('--tour-text-font')).toContain('Sniptale-face-literata');
    await act(async () => reject());
    expect(shadow.querySelector('[role=alert]')).toBeNull();
    expect(hint.style.getPropertyValue('--tour-text-font')).toContain('Sniptale-face-literata');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('places the Contents control last in the editor footer', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <TourStage
          tour={createTourDocument()}
          images={{}}
          selection={null}
          t={createTranslator('en')}
          onSelectObject={vi.fn()}
          onMoveObject={vi.fn()}
          onNavigateSelection={vi.fn()}
        />
      )
    );
    const shadow = host.querySelector('.tour-stage-host')!.shadowRoot!;
    expect(shadow.querySelector('[data-tour-contents]')?.textContent).toBe('Contents');
    expect(shadow.querySelector('[data-tour-hint-point-count]')!.parentElement?.className).toBe(
      'tour-hint-controls'
    );
    expect(
      shadow.querySelector('.tour-controls')!.lastElementChild?.hasAttribute('data-tour-contents')
    ).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
