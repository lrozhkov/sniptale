import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';

export const PRODUCT_DESIGN_SYSTEM_FORM_CONTROLS_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'product.ui.form-controls',
    labelRu: 'Поля формы',
    labelEn: 'Form controls',
    kind: 'primitive',
    scope: 'product-ui',
    source: '@sniptale/ui/product-form-controls',
    sourceFiles: [
      '@sniptale/ui/product-form-controls',
      'apps/extension/src/design-system/previews/product-form-controls/design-system.tsx',
      '@sniptale/ui/styles/ai-modal-content',
      '@sniptale/ui/styles/overlays',
    ],
    descriptionRu:
      'Единая система полей ввода, многострочного текста, флажков, списков и подсказок клавиш в формах и диалогах.',
    descriptionEn:
      'Unified visual system for input, textarea, checkbox, and keyboard hints across modal and form flows.',
    variants: [
      variant(
        'input',
        'Поле ввода',
        'Input',
        'Однострочное поле для адресов, ключей, имён и кодов.',
        'Single-line field for URLs, keys, names, and codes.',
        [
          'Использует `.sniptale-input`.',
          'Ошибки показываются через `.sniptale-input-error` и `.sniptale-error-text`.',
        ],
        [
          'Uses `.sniptale-input`.',
          'Errors are shown with `.sniptale-input-error` and `.sniptale-error-text`.',
        ]
      ),
      variant(
        'textarea',
        'Многострочный текст',
        'Textarea',
        'Многострочное поле для промптов, CSS и длинных описаний.',
        'Multi-line field for prompts, CSS, and long descriptions.',
        [
          'Использует `.sniptale-textarea`.',
          'Поддерживает общий scrollbar contract через `.sniptale-modal-scroll`.',
        ],
        [
          'Uses `.sniptale-textarea`.',
          'Shares the scrollable contract with `.sniptale-modal-scroll`.',
        ]
      ),
      variant(
        'checkbox',
        'Флажок',
        'Checkbox',
        'Флажок для логических настроек и списков параметров.',
        'Boolean toggle for settings and option lists.',
        [
          'Использует `.sniptale-checkbox` и `.sniptale-checkbox-sm`.',
          'Нужно оборачивать в кликабельный row для нормальной hit area.',
        ],
        [
          'Uses `.sniptale-checkbox` and `.sniptale-checkbox-sm`.',
          'Should be wrapped in a clickable row to provide a usable hit area.',
        ]
      ),
      variant(
        'select',
        'Выпадающий список',
        'Select',
        'Выпадающий список для форм и настроек в панелях.',
        'Matte select for full-page forms and panel-based runtime settings.',
        ['Использует `.sniptale-select`.', 'Заменяет glass-style select на full-page surfaces.'],
        ['Uses `.sniptale-select`.', 'Replaces glass-style selects on full-page surfaces.']
      ),
      variant(
        'range',
        'Диапазон',
        'Range',
        'Ползунок для интенсивности, качества и числовых параметров.',
        'Matte slider for controlled intensity, quality, and numeric panel settings.',
        [
          'Использует `.sniptale-range`.',
          'Сохраняет full-page matte treatment без glass chroming.',
        ],
        ['Uses `.sniptale-range`.', 'Keeps the full-page matte treatment without glass chrome.']
      ),
      variant(
        'kbd',
        'Сочетание клавиш',
        'Keyboard hint',
        'Компактная подсказка для горячих клавиш и сочетаний.',
        'Small inline hint for hotkeys and shortcut labels.',
        ['Использует `.sniptale-kbd`.', 'Не должен выступать самостоятельной CTA.'],
        ['Uses `.sniptale-kbd`.', 'Should not be used as a standalone CTA.']
      ),
    ],
    usageContexts: [
      usage(
        'content.ai.prompt-field',
        'Страница > Окно ИИ > Поля формы',
        'Content > AI dialog > Form fields',
        ['apps/extension/src/content/overlay/ai/modal/shell/index.tsx']
      ),
      usage(
        'settings.providers.forms',
        'Настройки > Подключения ИИ > Формы',
        'Settings > AI connections > Forms',
        ['apps/extension/src/settings/sections/ai/connections/surface/modals.tsx']
      ),
      usage(
        'content.save-dialog.checkbox-row',
        'Страница > Диалог сохранения > Параметры',
        'Content > Save dialog > Options',
        ['apps/extension/src/content/overlay/save-dialog-modal/index.tsx']
      ),
      usage(
        'content.template-editor.fields',
        'Страница > Редактор шаблонов > Поля',
        'Content > Template editor > Fields',
        ['apps/extension/src/features/prompt-templates/editor/index.tsx']
      ),
      usage(
        'settings.viewport.fields',
        'Настройки > Редактор размеров экрана > Поля',
        'Settings > Viewport preset editor > Fields',
        ['apps/extension/src/settings/sections/capture/screen-sizes/editor/index.tsx']
      ),
      usage(
        'settings.page.controls',
        'Настройки > Панель параметров > Списки, переключатели и ползунки',
        'Settings > Panel controls > Select, toggle, and range',
        ['apps/extension/src/settings/section-surface/panel-controls.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/product-form-controls',
    canonicalPreview:
      'apps/extension/src/design-system/previews/product-form-controls/design-system.tsx',
  },
];
