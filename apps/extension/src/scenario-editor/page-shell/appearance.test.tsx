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

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createGuideProject,
  createGuideStep,
  createGuideParagraphs,
} from '../../features/scenario/project/public';
import { createTranslator } from '../../platform/i18n';
import { GuideAppearance } from './appearance';
let host: HTMLDivElement;
let root: Root;
vi.mock('./template-catalog', () => ({
  useGuideTemplateCatalog: () => ({ entries: [], status: 'ready', reload: vi.fn() }),
}));
const change = vi.fn();
const project = createGuideProject('Guide');
project.items = [
  createGuideStep('Step', 'step'),
  { kind: 'section', id: 'section', title: '', paragraphs: [] },
];
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render(value = project, selectedId = 'step') {
  await act(async () =>
    root.render(
      <GuideAppearance
        project={value}
        selectedId={selectedId}
        disabled={false}
        onChange={change}
        t={createTranslator('en')}
      />
    )
  );
}
async function click(text: string) {
  const button = [...host.querySelectorAll('button')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent) === text
  );
  if (!button) throw new Error(`Missing ${text}`);
  await act(async () => button.click());
}
it('changes a single inherited field directly and resets overrides without changing content', async () => {
  await render();
  await click('Serif');
  const next = change.mock.calls.at(-1)![0];
  expect(next.items[0]).toEqual({ ...project.items[0], styleOverrides: { font: 'face-literata' } });
  await render(next);
  await click('Step layout');
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (node) => node.textContent === 'Comparison'
  )!;
  await act(async () => option.click());
  expect(change.mock.calls.at(-1)![0].items[0]).toMatchObject({
    layout: 'comparison',
    styleOverrides: { font: 'face-literata' },
  });
  await click('Use guide appearance');
  expect(change.mock.calls.at(-1)![0].items[0]).toEqual(project.items[0]);
  expect(host.querySelector('select')).toBeNull();
  expect(host.textContent).not.toContain('Customize this step');
});
it('shows the legacy serif notice and waits for an explicit portable replacement', async () => {
  const old = structuredClone(project);
  old.style.font = 'serif';
  await render(old);
  expect(host.textContent).toContain(createTranslator('en')('scenario.editor.legacySerif'));
  expect(change).not.toHaveBeenCalled();
  await click('Serif');
  expect(change.mock.lastCall?.[0].items[0].styleOverrides.font).toBe('face-literata');
  expect(change.mock.lastCall?.[0].style.font).toBe('serif');
});

it('keeps section settings contextual and leaves an absent selection empty', async () => {
  await render(project, 'section');
  expect(host.textContent).toContain('Numbering reset');
  expect(host.textContent).not.toContain('Paper theme');
  await render(project, 'missing');
  expect(host.textContent).toBe('');
});
it('applies a layout to manually sized blocks without losing authored content', async () => {
  const step = createGuideStep('Authored step', 'step');
  step.blocks = [
    { id: 'text', kind: 'text', paragraphs: createGuideParagraphs('Keep this text'), width: 37 },
    {
      id: 'slot',
      kind: 'image-slot',
      width: 'full',
      frame: { width: 800, height: 600 },
      fit: 'contain',
      alt: '',
      caption: '',
    },
  ];
  await render({ ...project, items: [step] });
  await click('Step layout');
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (node) => node.textContent === 'Side by side'
  )!;
  await act(async () => option.click());
  const next = change.mock.calls.at(-1)![0].items[0];
  expect(next.blocks).toEqual([
    { id: 'text', kind: 'text', paragraphs: createGuideParagraphs('Keep this text') },
    {
      id: 'slot',
      kind: 'image-slot',
      frame: { width: 800, height: 600 },
      fit: 'contain',
      alt: '',
      caption: '',
    },
  ]);
  expect(next.title).toBe(step.title);
  expect(step.blocks[0]!.width).toBe(37);
});

it('uses the shared accent control instead of a native color picker', async () => {
  await render();
  expect(host.querySelector('input[type="color"]')).toBeNull();
  expect(host.querySelector('[data-ui="shared.ui.compact-inspector.color-field"]')).not.toBeNull();
});

it('switches step sections and restores the section after showing all settings', async () => {
  const renderMode = async (presentation: 'all' | 'sections') =>
    act(async () =>
      root.render(
        <GuideAppearance
          project={project}
          selectedId="step"
          presentation={presentation}
          disabled={false}
          onChange={change}
          t={createTranslator('en')}
        />
      )
    );
  await renderMode('sections');
  expect(host.querySelector('[aria-label="Font"]')).toBeNull();
  await click('Numbering');
  expect(host.querySelector('[role="radiogroup"]')).not.toBeNull();
  await click('Appearance');
  expect(host.querySelector('[data-ui="shared.ui.compact-inspector.color-field"]')).not.toBeNull();
  await renderMode('all');
  expect(host.querySelector('nav')).toBeNull();
  expect(host.querySelector('[role="radiogroup"]')).not.toBeNull();
  await renderMode('sections');
  expect(host.querySelector('nav [aria-label="Appearance"]')?.getAttribute('aria-selected')).toBe(
    'true'
  );
});

it('keeps selected-step style groups subordinate to Appearance and frames Step layout in all mode', async () => {
  await render();
  const stepLayout = host.querySelector<HTMLElement>('section[aria-label="Step layout"]')!;
  expect(stepLayout).not.toBeNull();
  expect(stepLayout.querySelector('.guide-inspector-static-heading')?.textContent).toBe(
    'Step layout'
  );
  expect(stepLayout.querySelector('.guide-inspector-static-heading svg')).not.toBeNull();
  expect(
    host.querySelector('.guide-appearance-heading h3 .guide-inspector-static-heading svg')
  ).not.toBeNull();
  const groups = host.querySelectorAll(
    '.guide-appearance-heading + .guide-inspector-categorized .guide-style-fields > .guide-inspector-group'
  );
  expect(groups).toHaveLength(3);
  for (const group of groups) {
    expect(group.querySelector('h4')).not.toBeNull();
    expect(group.getAttribute('data-level')).toBe('group');
  }
});

it('keeps the template subgroup named and collapsible in the Layout category', async () => {
  await act(async () =>
    root.render(
      <GuideAppearance
        project={project}
        selectedId="step"
        presentation="sections"
        disabled={false}
        onChange={change}
        onSaveTemplate={async () => true}
        onApplyTemplate={async () => true}
        t={createTranslator('en')}
      />
    )
  );
  const templates = host.querySelector<HTMLElement>('section[aria-label="My layouts"]')!;
  const disclosure = templates.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  expect(disclosure).not.toBeNull();
  expect(disclosure.textContent).toBe('My layouts');
  expect(templates.textContent).toContain('Save as layout');
  await act(async () => disclosure.click());
  expect(templates.querySelector<HTMLElement>('.guide-inspector-group-body')?.hidden).toBe(true);
  expect(change).not.toHaveBeenCalled();
});
