import type { DesignSystemRegistryEntry } from '../../types';
import { usage, variant } from '../../helpers';

export const PRODUCT_DESIGN_SYSTEM_GLASS_TOOLBAR_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'product.ui.glass-toolbar',
    labelRu: 'Панель инструментов',
    labelEn: 'Floating toolbar',
    kind: 'surface',
    scope: 'product-ui',
    source: '@sniptale/ui/product-glass-toolbar',
    sourceFiles: [
      '@sniptale/ui/product-glass-toolbar',
      'apps/extension/src/design-system/previews/product-glass-toolbar/design-system.tsx',
      '@sniptale/ui/styles/glass',
      '@sniptale/ui/styles/glass/toolbar-form-layout',
    ],
    descriptionRu:
      'Плавающая панель инструментов для быстрого редактирования и действий поверх выделенной области.',
    descriptionEn:
      'Glass floating toolbar for quick edit and inline actions on top of a selected frame.',
    variants: [
      variant(
        'default',
        'Форматирование подписи',
        'Format caption',
        'Измените начертание подписи или удалите её.',
        'Format the caption or delete it.',
        [],
        []
      ),
    ],
    usageContexts: [
      usage(
        'content.interactive-frame.toolbar',
        'Контент > Interactive frame > Floating toolbar',
        'Content > Interactive frame > Floating toolbar',
        ['apps/extension/src/content/selection/interactive-frame/toolbar/index.tsx']
      ),
      usage(
        'content.callout.format-toolbar',
        'Контент > Callout > Format toolbar',
        'Content > Callout > Format toolbar',
        ['apps/extension/src/content/selection/callout/index.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/product-glass-toolbar',
    canonicalPreview:
      'apps/extension/src/design-system/previews/product-glass-toolbar/design-system.tsx',
  },
];
