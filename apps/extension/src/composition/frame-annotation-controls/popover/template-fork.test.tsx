// @vitest-environment jsdom
import {
  loadCompositionCatalogFixture,
  prepareCompositionTranslations,
} from '../../catalog-fixture.test-support';
vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadCompositionCatalogFixture>[0]) =>
    loadCompositionCatalogFixture(locale),
}));

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi, beforeEach } from 'vitest';

import { PresetListCustomizeFooter, TemplateForkFooterBar } from './fork-footer';
import { TemplateForkReturnGuard, useTemplateForkWorkflow } from './template-fork';

afterEach(() => {
  document.body.replaceChildren();
});

it('keeps a temporary fork isolated until it is saved or explicitly discarded', () => {
  const fork = vi.fn();
  const restore = vi.fn();
  const refresh = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);

  function Harness() {
    const workflow = useTemplateForkWorkflow({
      activeTemplateId: 'template-a',
      onFork: fork,
      onRestore: restore,
      onShowTemplates: refresh,
      templates: [{ id: 'template-a' }],
    });
    return (
      <div>
        <output
          data-mode={workflow.session.mode}
          data-save-request={workflow.saveRequest}
          data-source={workflow.session.sourceTemplate?.id ?? ''}
        />
        <button data-action="fork" onClick={() => workflow.fork()} />
        <button data-action="back" onClick={workflow.requestTemplates} />
        <button data-action="complete" onClick={workflow.completeSave} />
        {workflow.confirmingReturn ? (
          <TemplateForkReturnGuard
            onContinue={workflow.continueEditing}
            onDiscard={workflow.discard}
            onGoToSave={workflow.goToSave}
          />
        ) : null}
      </div>
    );
  }

  const root = createRoot(host);
  act(() => root.render(<Harness />));
  click(host, '[data-action="fork"]');
  expect(fork).toHaveBeenCalledWith({ id: 'template-a' });
  expect(host.querySelector('output')?.getAttribute('data-mode')).toBe('temporary');
  expect(host.querySelector('output')?.getAttribute('data-source')).toBe('template-a');

  click(host, '[data-action="back"]');
  expect(host.querySelector('[data-ui="content.template-fork.return-guard"]')).not.toBeNull();
  clickButton(host, 'Перейти к сохранению');
  expect(host.querySelector('output')?.getAttribute('data-save-request')).toBe('1');
  expect(restore).not.toHaveBeenCalled();

  click(host, '[data-action="back"]');
  const discardButton = findButton(host, 'Сбросить изменения');
  expect(discardButton?.className).toContain('var(--sniptale-color-danger)');
  act(() => discardButton?.click());
  expect(restore).toHaveBeenCalledWith({ id: 'template-a' });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(host.querySelector('output')?.getAttribute('data-mode')).toBe('templates');

  act(() => root.unmount());
});

it('styles the save-template footer CTA with neutral high-contrast tokens instead of accent', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onToggleSave = vi.fn();

  act(() => root.render(<TemplateForkFooterBar onToggleSave={onToggleSave} saveOpen={false} />));
  const saveButton = host.querySelector<HTMLButtonElement>(
    '[data-settings-action="toggle-save-panel"]'
  );
  expect(saveButton?.getAttribute('data-footer-tone')).toBe('cta');
  expect(saveButton?.getAttribute('data-command-tone')).not.toBe('primary');
  expect(saveButton?.className).not.toContain('var(--sniptale-color-accent-emphasis)');

  act(() => root.render(<TemplateForkFooterBar onToggleSave={onToggleSave} saveOpen />));
  expect(
    host
      .querySelector<HTMLButtonElement>('[data-settings-action="toggle-save-panel"]')
      ?.getAttribute('data-footer-tone')
  ).toBe('secondary');

  const cssPath = join(dirname(fileURLToPath(import.meta.url)), 'styles.css');
  const css = readFileSync(cssPath, 'utf8');
  expect(css).toContain(".sniptale-popover-footer-bar button[data-footer-tone='cta']");
  expect(css).toContain('background: var(--sniptale-color-text-primary);');
  expect(css).toContain('color: var(--sniptale-color-surface-canvas);');
  expect(css).not.toContain("button[data-footer-tone='primary']");
  expect(css).not.toContain('background: var(--sniptale-color-accent)');

  act(() => root.unmount());
});

it('uses compact unambiguous labels with full accessible names and flex-safe sizing in RU and EN', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onToggleSave = vi.fn();
  const onUseForNewFrames = vi.fn();

  act(() =>
    root.render(
      <TemplateForkFooterBar
        onToggleSave={onToggleSave}
        onUseForNewFrames={onUseForNewFrames}
        saveOpen={false}
      />
    )
  );

  const footer = host.querySelector<HTMLElement>('[data-ui="content.template-fork.footer"]');
  expect(footer?.className).toContain('w-full');
  expect(footer?.className).toContain('min-w-0');
  expect(footer?.className).toContain('max-w-full');

  const futureButtonRu = host.querySelector<HTMLButtonElement>(
    '[data-settings-action="apply-to-future"]'
  );
  const saveButtonRu = host.querySelector<HTMLButtonElement>(
    '[data-settings-action="toggle-save-panel"]'
  );
  expect(futureButtonRu?.textContent).toBe('Для новых рамок');
  expect(futureButtonRu?.getAttribute('aria-label')).toBe('Использовать для новых рамок');
  expect(futureButtonRu?.getAttribute('title')).toBe('Использовать для новых рамок');
  expect(futureButtonRu?.className).toContain('min-w-0');
  expect(futureButtonRu?.className).toContain('max-w-full');
  expect(futureButtonRu?.className).toContain('!px-2.5');
  expect(futureButtonRu?.className).toContain('!gap-1.5');
  expect(futureButtonRu?.className).toContain('text-[12px]');

  expect(saveButtonRu?.textContent).toBe('Сохранить шаблон');
  expect(saveButtonRu?.getAttribute('aria-label')).toBe('Сохранить как шаблон');
  expect(saveButtonRu?.getAttribute('title')).toBe('Сохранить как шаблон');
  expect(saveButtonRu?.className).toContain('min-w-0');
  expect(saveButtonRu?.className).toContain('max-w-full');
  expect(saveButtonRu?.className).toContain('!px-2.5');
  expect(saveButtonRu?.className).toContain('!gap-1.5');
  expect(saveButtonRu?.className).toContain('text-[12px]');

  act(() =>
    root.render(
      <TemplateForkFooterBar
        onToggleSave={onToggleSave}
        onUseForNewFrames={onUseForNewFrames}
        saveOpen
      />
    )
  );
  const cancelButtonRu = host.querySelector<HTMLButtonElement>(
    '[data-settings-action="toggle-save-panel"]'
  );
  expect(cancelButtonRu?.textContent).toBe('Отмена');
  expect(cancelButtonRu?.getAttribute('aria-label')).toBeNull();
  expect(cancelButtonRu?.getAttribute('title')).toBeNull();
  expect(cancelButtonRu?.getAttribute('data-footer-tone')).toBe('secondary');

  await prepareCompositionTranslations('content', 'en');
  act(() =>
    root.render(
      <TemplateForkFooterBar
        onToggleSave={onToggleSave}
        onUseForNewFrames={onUseForNewFrames}
        saveOpen={false}
      />
    )
  );

  const futureButtonEn = host.querySelector<HTMLButtonElement>(
    '[data-settings-action="apply-to-future"]'
  );
  const saveButtonEn = host.querySelector<HTMLButtonElement>(
    '[data-settings-action="toggle-save-panel"]'
  );
  expect(futureButtonEn?.textContent).toBe('For new frames');
  expect(futureButtonEn?.getAttribute('aria-label')).toBe('Use for new frames');
  expect(saveButtonEn?.textContent).toBe('Save template');
  expect(saveButtonEn?.getAttribute('aria-label')).toBe('Save as template');

  act(() => root.unmount());
});

it('renders a single right-aligned action in toolbar mode and full-width customize footer', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onToggleSave = vi.fn();
  const onCustomize = vi.fn();

  act(() => root.render(<TemplateForkFooterBar onToggleSave={onToggleSave} saveOpen={false} />));
  expect(host.querySelector('.sniptale-popover-footer-start')).toBeNull();
  expect(host.querySelector('[data-settings-action="apply-to-future"]')).toBeNull();
  const endSlot = host.querySelector<HTMLElement>('.sniptale-popover-footer-end');
  expect(endSlot?.className).toContain('ml-auto');
  expect(host.querySelectorAll('button')).toHaveLength(1);

  act(() => root.render(<PresetListCustomizeFooter disabled onClick={onCustomize} />));
  const customizeButton = host.querySelector<HTMLButtonElement>(
    '[data-settings-action="customize-current"]'
  );
  expect(customizeButton?.disabled).toBe(true);
  expect(customizeButton?.className).toContain('w-full');
  expect(customizeButton?.className).toContain('min-w-0');

  act(() => root.unmount());
});

function click(host: HTMLElement, selector: string) {
  act(() => host.querySelector<HTMLButtonElement>(selector)?.click());
}

function clickButton(host: HTMLElement, label: string) {
  const button = findButton(host, label);
  act(() => button?.click());
}

function findButton(host: HTMLElement, label: string) {
  return [...host.querySelectorAll('button')].find((item) => item.textContent === label);
}

beforeEach(async () => {
  await prepareCompositionTranslations('content', 'ru');
});
