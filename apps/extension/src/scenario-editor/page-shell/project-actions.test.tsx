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

import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
import { createGuideProject } from '../../features/scenario/project/public';
import { createTranslator } from '../../platform/i18n';
import { GuideProjectActions } from './project-actions';

it('renders the primary menu button with export, shortcuts and disabled state across autosave lock', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const duplicate = vi.fn();
  const remove = vi.fn();
  const onExport = vi.fn();
  const triggerRef = createRef<HTMLButtonElement>();
  const project = createGuideProject('Project');
  const draw = async (options: {
    disabled: boolean;
    exportDisabled?: boolean;
    exportLabel?: string;
  }) =>
    act(async () =>
      root.render(
        <GuideProjectActions
          project={project}
          disabled={options.disabled}
          onExport={onExport}
          exportLabel={options.exportLabel}
          exportDisabled={options.exportDisabled ?? false}
          triggerRef={triggerRef}
          t={createTranslator('en')}
          onDuplicate={duplicate}
          onDelete={remove}
        />
      )
    );
  const menuItem = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.guide-action-menu button')].find(
      (item) => item.textContent?.trim() === label
    );
  try {
    await draw({ disabled: false, exportLabel: 'Export' });
    const trigger = host.querySelector<HTMLButtonElement>('button')!;
    expect(triggerRef.current).toBe(trigger);
    expect(trigger.hasAttribute('data-primary-menu')).toBe(true);
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toBe('');
    expect(trigger.querySelector('.lucide-menu')).not.toBeNull();

    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.guide-action-menu')).not.toBeNull();

    await draw({ disabled: true, exportDisabled: true, exportLabel: 'Export' });
    const menu = document.querySelector('.guide-action-menu');
    expect(menu).not.toBeNull();
    const labels = [...menu!.querySelectorAll<HTMLButtonElement>('button')].map((item) =>
      item.textContent?.trim()
    );
    expect(labels).toEqual(['Export', 'Keyboard commands', 'Duplicate project', 'Delete project']);
    expect(menuItem('Export')!.disabled).toBe(true);
    expect(menuItem('Duplicate project')!.disabled).toBe(true);
    expect(menuItem('Delete project')!.disabled).toBe(true);
    expect(menuItem('Keyboard commands')!.disabled).toBe(false);

    for (const label of ['Export', 'Duplicate project', 'Delete project']) {
      await act(async () => menuItem(label)!.click());
    }
    expect(onExport).not.toHaveBeenCalled();
    expect(duplicate).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();

    // Keyboard commands opens dialog even under autosave lock and restores trigger focus on close.
    await act(async () => menuItem('Keyboard commands')!.click());
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const close = dialog.querySelector<HTMLButtonElement>('button')!;
    await act(async () => close.click());
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Re-entering menu after dialog close works and Export runs when enabled.
    await draw({ disabled: false, exportDisabled: false, exportLabel: 'Export HTML' });
    await act(async () => trigger.click());
    const exportButton = menuItem('Export HTML')!;
    expect(exportButton.disabled).toBe(false);
    await act(async () => exportButton.click());
    expect(onExport).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
