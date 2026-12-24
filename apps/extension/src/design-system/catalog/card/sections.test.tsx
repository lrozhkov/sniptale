import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string, locale?: string) => `${key}:${locale ?? 'default'}`,
}));

import { DESIGN_SYSTEM_REGISTRY, type DesignSystemRegistryEntry } from '../registry';
import { DesignSystemCatalogHeader } from './sections';

function createEntry(
  overrides: Partial<DesignSystemRegistryEntry> = {}
): DesignSystemRegistryEntry {
  return {
    componentId: 'shared.ui.command-palette',
    descriptionEn: 'Command palette summary',
    descriptionRu: 'Описание',
    kind: 'feedback',
    labelEn: 'Command palette',
    labelRu: 'Палитра команд',
    scope: 'shared-ui',
    source: 'apps/extension/src/ui/command-palette/index.tsx',
    sourceFiles: [
      '../../../ui/command-palette/index.tsx',
      '../../previews/command-palette/design-system.tsx',
    ],
    status: 'active',
    usageContexts: [
      {
        files: ['apps/extension/src/editor/index.tsx'],
        labelEn: 'Editor entrypoint',
        labelRu: 'Редактор',
        status: 'active',
        usageId: 'editor.entry',
      },
      {
        files: ['apps/extension/src/video-editor/index.tsx'],
        labelEn: 'Video editor entrypoint',
        labelRu: 'Видео',
        status: 'planned',
        usageId: 'video.entry',
      },
    ],
    variants: [],
    ...overrides,
  };
}

describe('design system catalog sections', () => {
  it('keeps annotatable image source file keys unique in the actual registry', () => {
    const entry = DESIGN_SYSTEM_REGISTRY.find(
      (item) => item.componentId === 'shared.ui.annotatable-image-surface'
    );
    expect(entry).toBeDefined();
    expect(entry?.sourceFiles).toEqual([...new Set(entry?.sourceFiles)]);
  });

  it('renders localized header metadata for active and planned entries', () => {
    const activeMarkup = renderToStaticMarkup(
      <DesignSystemCatalogHeader entry={createEntry()} locale="en" scopeLabel="Shared UI" />
    );
    const plannedMarkup = renderToStaticMarkup(
      <DesignSystemCatalogHeader
        entry={createEntry({ status: 'planned' })}
        locale="ru"
        scopeLabel="Product UI"
      />
    );

    expect(activeMarkup).toContain('designSystem.page.statusActive:en');
    expect(activeMarkup).toContain('Command palette');
    expect(activeMarkup).toContain('Shared UI');
    expect(activeMarkup).toContain('shared.ui.command-palette');
    expect(plannedMarkup).toContain('designSystem.page.statusPlanned:ru');
    expect(plannedMarkup).toContain('Палитра команд');
    expect(plannedMarkup).toContain('Product UI');
  });
});
