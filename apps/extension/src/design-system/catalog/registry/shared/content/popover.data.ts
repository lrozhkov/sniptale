import type { DesignSystemRegistryEntry } from '../../types';
import { usage, variant } from '../../helpers';

export const SHARED_DESIGN_SYSTEM_CONTENT_POPOVER_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.content-popover',
    labelRu: 'Меню записи',
    labelEn: 'Content popover adapter',
    kind: 'composition',
    scope: 'shared-ui',
    source: '@sniptale/ui/content-popover-adapter',
    sourceFiles: [
      '@sniptale/ui/content-popover-adapter',
      'apps/extension/src/design-system/previews/content-popover-adapter/design-system.tsx',
      '@sniptale/ui/styles/content-popover',
    ],
    descriptionRu:
      'Контейнер всплывающих панелей поверх страницы с корректным отображением внутри изолированного DOM.',
    descriptionEn:
      'Adapter for shadow-root and content-script portal environments with a calm matte popover contract.',
    variants: [
      variant(
        'popover',
        'Меню записи',
        'Recording menu popover',
        'Живая всплывающая панель с геометрией меню панели инструментов, секциями `ContentPopoverSection`, реальными полями и действиями.',
        'Live floating popover with toolbar-menu geometry, `ContentPopoverSection` groups, real controls, and actions.',
        [
          'Использует `ContentPopoverAdapter` и `ContentPopoverSection`.',
          'Открывается от кнопки панели инструментов, поддерживает клавиатуру, обе темы и узкую ширину.',
        ],
        [
          'Uses `ContentPopoverAdapter` and `ContentPopoverSection`.',
          'Anchored to a toolbar trigger with keyboard dismissal, both themes, and narrow width support.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'content.callout-settings.popover',
        'Контент > Настройки callout > Popover adapter',
        'Content > Callout settings > Popover adapter',
        ['apps/extension/src/content/selection/callout-settings-popover/index.tsx']
      ),
      usage(
        'content.step-badge.position-section',
        'Контент > Бейдж шага > Секция позиции',
        'Content > Step badge > Position section',
        ['apps/extension/src/content/selection/step-badge-popover/index.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/content-popover-adapter',
    canonicalPreview:
      'apps/extension/src/design-system/previews/content-popover-adapter/design-system.tsx',
  },
];
