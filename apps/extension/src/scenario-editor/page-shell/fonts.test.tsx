// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from './test-support/translations.test-support';
import { createTranslator } from '../../platform/i18n';
import { createGuideProject, createGuideStep } from '../../features/scenario/project/public';
import { guideFontSample } from './document-appearance';
import { ScenarioFontField } from './fonts';
import { GuideReadDocument } from './reader-document';

const prepare = vi.hoisted(() => vi.fn());
vi.mock('../../workflows/fonts/prepare', () => ({ prepareLibraryFonts: prepare }));
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioTranslations);
afterEach(() => vi.unstubAllGlobals());

it('uses the first styled phrase and leaves both quick choices inactive for a library face', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const step = createGuideStep();
  step.blocks.push({
    id: 'text',
    kind: 'text',
    paragraphs: [{ runs: [{ text: 'Образец', bold: true, italic: true, href: null }] }],
  });
  const sample = guideFontSample([step]);
  expect(sample).toEqual({ text: 'Образец', weight: 700, italic: true });
  const host = document.createElement('div');
  const root = createRoot(host);
  const onChange = vi.fn();
  try {
    await act(async () =>
      root.render(
        <ScenarioFontField
          editor="guide"
          value="face-oswald"
          {...sample}
          disabled={false}
          onChange={onChange}
          t={createTranslator('en')}
        />
      )
    );
    expect(host.querySelector('[data-parameter-label-accessory]')?.textContent).toBe('Oswald');
    expect(host.querySelector('[aria-pressed=true]')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    const sans = host.querySelector<HTMLButtonElement>('[aria-label="Sans serif"]')!;
    await act(async () => sans.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith('sans');
  } finally {
    act(() => root.unmount());
  }
});

it('keeps available steps readable and recovers a missing face on return from settings', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const project = createGuideProject('Guide');
  project.style.font = `face-file-${'c'.repeat(64)}`;
  const step = createGuideStep('Special', 'special');
  step.styleOverrides.font = 'face-literata';
  project.items = [createGuideStep('Default'), step];
  const original = structuredClone(project);
  prepare.mockRejectedValueOnce(new Error('Missing')).mockResolvedValue(undefined);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(<GuideReadDocument project={project} images={{}} t={createTranslator('en')} />)
    );
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    expect(host.querySelector('#special')?.textContent).toContain('Special');
    expect(prepare.mock.calls.map(([fonts]) => fonts)).toEqual([
      [project.style.font],
      ['face-literata'],
    ]);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(prepare).toHaveBeenCalledTimes(4);
    expect(project).toEqual(original);
  } finally {
    act(() => root.unmount());
  }
});
