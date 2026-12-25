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
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
import { GuideAiScopePicker } from './ai-scope-picker';
import {
  createGuideProject,
  createGuideStep,
  createGuideImageBlock,
} from '../../features/scenario/project/public';
import { createTranslator } from '../../platform/i18n';

it('shows section context, hidden numbering and image descriptions with reversible search', () => {
  const project = createGuideProject('Guide');
  const step = createGuideStep('Upload', 'upload');
  step.showNumber = false;
  step.blocks = [
    {
      ...createGuideImageBlock({
        id: 'image',
        assetId: 'asset',
        width: 100,
        height: 100,
        source: { kind: 'import', filename: 'file.png' },
      }),
      alt: 'Screenshot of upload',
    },
  ];
  project.items = [{ kind: 'section', id: 'section', title: 'Preparation', paragraphs: [] }, step];
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  const chooseSteps = vi.fn();
  const session = {
    mode: 'steps' as const,
    stepIds: [],
    scope: { stepIds: [], blockIds: [] },
    pending: false,
    chooseMode: vi.fn(),
    chooseStep: vi.fn(),
    chooseSteps,
  };
  act(() =>
    root.render(
      <GuideAiScopePicker
        project={project}
        session={session}
        selectedStepId={null}
        selectedBlockId={null}
        t={createTranslator('en')}
      />
    )
  );
  expect(node.textContent).toContain('Preparation');
  expect(node.textContent).toContain('Screenshot of upload');
  expect(node.querySelector('.guide-ai-selection-number svg')).not.toBeNull();
  const input = node.querySelector('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'missing'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(node.textContent).toContain('No matching steps');
  const clear = node.querySelector<HTMLButtonElement>('.sniptale-field-clear')!;
  act(() => clear.click());
  expect(node.textContent).toContain('Upload');
  expect(document.activeElement).toBe(input);
  expect(node.querySelector('.sniptale-field-clear')).toBeNull();
  expect(chooseSteps).not.toHaveBeenCalled();
  act(() => root.unmount());
  node.remove();
});

it('uses the shared collapsible inspector section expanded by default without losing filter input', () => {
  const project = createGuideProject('Guide');
  const step = createGuideStep('Upload', 'upload');
  project.items = [step];
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  const chooseMode = vi.fn();
  const chooseSteps = vi.fn();
  const session = {
    mode: 'steps' as const,
    stepIds: ['upload'],
    scope: { stepIds: ['upload'], blockIds: [] },
    pending: false,
    chooseMode,
    chooseStep: vi.fn(),
    chooseSteps,
  };
  act(() =>
    root.render(
      <GuideAiScopePicker
        project={project}
        session={session}
        selectedStepId="upload"
        selectedBlockId={null}
        t={createTranslator('en')}
      />
    )
  );
  const toggle = node.querySelector<HTMLButtonElement>('.guide-inspector-disclosure')!;
  const body = document.getElementById(toggle.getAttribute('aria-controls')!)!;
  const select = node.querySelector<HTMLButtonElement>('button[aria-label="Selection scope"]')!;
  expect(toggle.textContent).toBe('Selection scope');
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(body.hidden).toBe(false);
  expect(select).not.toBeNull();

  const input = node.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Up');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => toggle.click());
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(body.hidden).toBe(true);
  act(() => toggle.click());
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(body.hidden).toBe(false);
  expect(input.value).toBe('Up');
  expect(chooseMode).not.toHaveBeenCalled();
  expect(chooseSteps).not.toHaveBeenCalled();
  act(() => root.unmount());
  node.remove();
});
