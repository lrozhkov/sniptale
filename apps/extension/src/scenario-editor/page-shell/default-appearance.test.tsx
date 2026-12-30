// @vitest-environment jsdom
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from './test-support/translations.test-support';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioTranslations);

import { stateOption } from './test-support/guide-controls';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGuideProject } from '../../features/scenario/project/public';
import { createTranslator } from '../../platform/i18n';
import { DEFAULT_HTML_IMAGES } from './html-image-settings';
import { GuideDefaultAppearance } from './default-appearance';
let host: HTMLDivElement;
let opener: HTMLButtonElement;
let root: Root;
const apply = vi.fn();
const changeHtml = vi.fn();
const style = createGuideProject('Guide').style;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  opener = document.createElement('button');
  document.body.append(opener, host);
  opener.focus();
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  opener.remove();
  vi.unstubAllGlobals();
});
async function render(disabled = false) {
  await act(async () =>
    root.render(
      <GuideDefaultAppearance
        style={style}
        htmlImages={DEFAULT_HTML_IMAGES}
        onHtmlImagesChange={changeHtml}
        disabled={disabled}
        onApply={apply}
        t={createTranslator('en')}
      />
    )
  );
}
function button(name: string) {
  const node = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent) === name
  );
  if (!node) throw new Error(`Missing ${name}`);
  return node;
}
it('updates defaults immediately and resets all steps only on the explicit action', async () => {
  await render();
  await act(async () => button('Serif').click());
  expect(apply).toHaveBeenCalledExactlyOnceWith({ ...style, font: 'face-literata' }, false);
  await act(async () => button('Apply to all steps').click());
  expect(apply).toHaveBeenLastCalledWith(style, true);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(opener);
});
it('does not mutate defaults while disabled', async () => {
  await render(true);
  await act(async () => button('Serif').click());
  await act(async () => button('Apply to all steps').click());
  expect(apply).not.toHaveBeenCalled();
});
it('renders document appearance inline without a modal or focus trap', async () => {
  await render();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).not.toContain('Entire guide');
  expect(host.textContent).toContain('Paper theme');
  expect(document.activeElement).toBe(opener);
});

it('offers shared HTML defaults and edits them independently from appearance overrides', async () => {
  await render();
  expect(host.textContent).toContain('HTML images');
  await act(async () => stateOption(host, 'Click viewer', false).click());
  expect(changeHtml).toHaveBeenCalledExactlyOnceWith({ viewer: false });
  expect(apply).not.toHaveBeenCalled();
});
it('disables HTML default edits with the document mutation gate', async () => {
  await render(true);
  expect(stateOption(host, 'Click viewer', false).disabled).toBe(true);
  await act(async () => stateOption(host, 'Click viewer', false).click());
  expect(changeHtml).not.toHaveBeenCalled();
});

it('places the apply-all command after HTML settings', async () => {
  await render();
  const html = host.querySelector('section[aria-label="HTML images"]')!;
  const applyAll = button('Apply to all steps');
  expect(html.compareDocumentPosition(applyAll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
