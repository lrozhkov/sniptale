import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';

export const PRODUCT_DESIGN_SYSTEM_MODAL_SHELL_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'product.ui.modal-shell',
    labelRu: 'Диалоговое окно',
    labelEn: 'Modal shell',
    kind: 'surface',
    scope: 'product-ui',
    source: '@sniptale/ui/product-modal',
    sourceFiles: [
      '@sniptale/ui/product-modal',
      'apps/extension/src/design-system/previews/product-modal/design-system.tsx',
      '@sniptale/ui/product-modal/actions',
      '@sniptale/ui/product-save-dialog',
      'apps/extension/src/design-system/previews/product-save-dialog/design-system.tsx',
      '@sniptale/ui/product-save-dialog/sections',
      '@sniptale/ui/product-save-dialog/types',
      '@sniptale/ui/styles/ai-modal',
      '@sniptale/ui/styles/overlays',
      '@sniptale/ui/styles/overlays/modal-shell',
      '@sniptale/ui/styles/overlays/save-dialog',
    ],
    descriptionRu:
      'Базовое диалоговое окно продукта с подложкой, заголовком, основной областью, нижней панелью и кнопкой закрытия.',
    descriptionEn:
      'Base matte-neutral modal surface with a backdrop, header/body/footer sections, and a close action.',
    variants: [
      variant(
        'default',
        'Замена стиля',
        'Replace style',
        'Стандартное диалоговое окно для форм, настроек и экспорта.',
        'Standard modal dialog for longer forms and export tasks.',
        [
          'Использует `.sniptale-modal` и `.sniptale-modal-backdrop`.',
          'Обычно комбинируется с `.sniptale-modal-header`, `.sniptale-modal-body`, `.sniptale-modal-footer`.',
          'Idle chrome остаётся matte-neutral в обеих темах.',
        ],
        [
          'Uses `.sniptale-modal` and `.sniptale-modal-backdrop`.',
          'Usually combined with `.sniptale-modal-header`, `.sniptale-modal-body`, and `.sniptale-modal-footer`.',
          'Idle chrome stays matte-neutral across both themes.',
        ]
      ),
      variant(
        'compact',
        'Переименование клипа',
        'Rename clip',
        'Компактный вариант для небольших форм и подтверждений.',
        'Denser version for smaller confirm and form dialogs.',
        [
          'Использует `.sniptale-modal-header-sm`, `.sniptale-modal-body-sm`, `.sniptale-modal-footer-sm`.',
          'Подходит для редакторов сущностей и confirm-потоков.',
        ],
        [
          'Uses `.sniptale-modal-header-sm`, `.sniptale-modal-body-sm`, and `.sniptale-modal-footer-sm`.',
          'Fits entity editors and confirm flows.',
        ]
      ),
      variant(
        'save-dialog',
        'Сохранение',
        'Save dialog',
        'Диалог выбора папки сохранения и списка шаблонов.',
        'Specialized dialog for save destination choices and preset lists.',
        [
          'Использует `.sniptale-save-dialog` и сопутствующие элементы из overlays.',
          'Сохраняет общий modal contract, но расширяет контентный layout.',
        ],
        [
          'Uses `.sniptale-save-dialog` and related overlay elements.',
          'Keeps the common modal contract while extending content layout.',
        ]
      ),
    ],
    usageContexts: [
      usage('content.ai.modal', 'Страница > Окно ИИ', 'Content > AI dialog', [
        'apps/extension/src/content/overlay/ai/modal/shell/dialog.tsx',
      ]),
      usage(
        'settings.ai-provider.modal',
        'Настройки > Подключения ИИ > Форма',
        'Settings > AI connections > Form modal',
        ['apps/extension/src/settings/sections/ai/connections/surface/modals.tsx']
      ),
      usage(
        'settings.viewport.modal',
        'Настройки > Редактор размеров экрана',
        'Settings > Viewport preset editor',
        ['apps/extension/src/settings/sections/capture/screen-sizes/editor/index.tsx']
      ),
      usage(
        'content.template-editor.modal',
        'Страница > Редактор шаблонов > Диалог',
        'Content > Template editor > Modal',
        [
          'apps/extension/src/features/prompt-templates/editor/index.tsx',
          'apps/extension/src/content/overlay/ai/modal/shell/dialog.tsx',
          'apps/extension/src/settings/sections/ai/prompts/templates/content.tsx',
        ]
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/product-modal',
    canonicalPreview: 'apps/extension/src/design-system/previews/product-modal/design-system.tsx',
  },
];
