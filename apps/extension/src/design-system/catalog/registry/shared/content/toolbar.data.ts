import type { DesignSystemRegistryEntry } from '../../types';
import { usage, variant } from '../../helpers';

export const SHARED_DESIGN_SYSTEM_CONTENT_TOOLBAR_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.content-toolbar',
    labelRu: 'Панель записи',
    labelEn: 'Content toolbar adapter',
    kind: 'composition',
    scope: 'shared-ui',
    source: '@sniptale/ui/content-toolbar',
    sourceFiles: [
      '@sniptale/ui/content-toolbar',
      'apps/extension/src/design-system/previews/content-toolbar/design-system.tsx',
      'apps/extension/src/design-system/previews/content-toolbar/previews.tsx',
      '@sniptale/ui/styles/toolbar',
      '@sniptale/ui/styles/toolbar/shell',
    ],
    descriptionRu:
      'Плавающая панель инструментов захвата на странице с контейнером, группами и кнопками действий.',
    descriptionEn: [
      'Normalized toolbar contract for content capture surfaces with the shell,',
      'shell-composition primitives, and multiple button tones.',
    ].join(' '),
    variants: [
      variant(
        'shell',
        'Панель инструментов',
        'Toolbar shell',
        'Перемещение панели, выбор инструмента, сброс и закрытие.',
        'Move the toolbar, select a tool, reset and close.',
        ['Кнопки сгруппированы внутри ContentToolbarShell.'],
        ['Actions are grouped inside ContentToolbarShell.']
      ),
    ],
    usageContexts: [
      usage(
        'content.toolbar.root',
        'Контент > Toolbar > Root shell',
        'Content > Toolbar > Root shell',
        ['apps/extension/src/content/overlay/toolbar/view.tsx']
      ),
      usage(
        'content.toolbar.capture-actions',
        'Контент > Toolbar > Capture actions group',
        'Content > Toolbar > Capture actions group',
        ['apps/extension/src/content/overlay/toolbar/capture/index.tsx']
      ),
      usage(
        'content.toolbar.close-screenshot-button',
        'Контент > Toolbar > Кнопка выключения режима',
        'Content > Toolbar > Disable mode button',
        ['apps/extension/src/content/overlay/toolbar/view.tsx']
      ),
      usage(
        'content.toolbar.highlighter-button',
        'Контент > Toolbar > Кнопка выделения',
        'Content > Toolbar > Highlighter button',
        ['apps/extension/src/content/overlay/toolbar/view.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/content-toolbar',
    canonicalPreview: 'apps/extension/src/design-system/previews/content-toolbar/design-system.tsx',
  },
];
