import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';
import { SHARED_DESIGN_SYSTEM_POPUP_SHELL_INSPECTOR_REGISTRY } from './popup-shell.inspector.data.ts';

export const SHARED_DESIGN_SYSTEM_POPUP_SHELL_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'shared.ui.popup-select',
    labelRu: 'Выбор в меню расширения',
    labelEn: 'Compact popup select',
    kind: 'primitive',
    scope: 'shared-ui',
    source: 'apps/extension/src/ui/popup-shell/select/index.tsx',
    sourceFiles: [
      'apps/extension/src/ui/popup-shell/select/index.tsx',
      'apps/extension/src/design-system/previews/popup-shell/select/design-system.tsx',
      '@sniptale/ui/styles/popup-shell/select',
    ],
    descriptionRu:
      'Компактный выпадающий список для меню расширения с поддержкой длинных значений.',
    descriptionEn: 'Compact popup wrapper around ProductSelect for selector rows with long values.',
    variants: [
      variant(
        'default',
        'Выбор параметра экспорта',
        'Export setting select',
        'Реальная настройка «Закреплённые элементы» из экспорта с видимой подписью и компактным списком.',
        'Real Pinned elements export setting with a visible label and compact option menu.',
        [
          'Рендерится через `PopupSelect` с вариантами `once`, `hide` и `repeat`.',
          'Поведение open/close, keyboard и focus restoration остаётся у `ProductSelect`.',
        ],
        [
          'Rendered with `PopupSelect` using the `once`, `hide`, and `repeat` export options.',
          '`ProductSelect` remains the owner of open/close, keyboard, and focus restoration.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'popup.export.capture-behavior',
        'Меню расширения > Экспорт > Поведение захвата',
        'Popup > Export > Capture behavior',
        ['apps/extension/src/popup/shell/export/data-type/capture-behavior.tsx']
      ),
      usage(
        'popup.export.capture-timing',
        'Меню расширения > Экспорт > Задержка захвата',
        'Popup > Export > Capture timing',
        ['apps/extension/src/popup/shell/export/pages/capture-timing.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: 'apps/extension/src/ui/popup-shell/select/index.tsx',
    canonicalPreview:
      'apps/extension/src/design-system/previews/popup-shell/select/design-system.tsx',
  },
  {
    componentId: 'shared.ui.popup-action-button',
    labelRu: 'Кнопка меню расширения',
    labelEn: 'Popup action button',
    kind: 'surface',
    scope: 'shared-ui',
    source: 'apps/extension/src/ui/popup-shell/action-button/index.tsx',
    sourceFiles: [
      'apps/extension/src/ui/popup-shell/action-button/index.tsx',
      'apps/extension/src/ui/popup-shell/action-button/types.ts',
      'apps/extension/src/design-system/previews/popup-shell/action-button/design-system.tsx',
      'apps/extension/src/ui/popup-shell/action-button/content.tsx',
      'apps/extension/src/ui/popup-shell/action-button/variants.tsx',
      'apps/extension/src/ui/popup-shell/action-button/styles.ts',
    ],
    descriptionRu:
      'Кнопка действия в меню расширения с крупной иконкой, спокойным состоянием покоя и компактным режимом.',
    descriptionEn:
      'Canonical flat popup CTA surface with a large icon, calm idle state, and a compact mode.',
    variants: [
      variant(
        'actions',
        'Панель действий записи',
        'Recording action bar',
        'Первичная, вторичная и компактная кнопки управления записью в одном ряду с откликом на нажатие.',
        'Primary, secondary, and compact recording controls in one row with live click feedback.',
        [
          'Повторяет реальную сетку `actionFooterThreeColumnGridClassName` с `tone="secondary"`, `tone="primary"` и `compact`.',
          'Нажатия обновляют состояние паузы и строку отклика внутри примера; компактная кнопка хранит подпись в `sr-only`.',
        ],
        [
          'Mirrors the production `actionFooterThreeColumnGridClassName` row with `tone="secondary"`, `tone="primary"`, and `compact`.',
          'Clicks toggle pause state and update inline feedback without permanent accent-tinted fill; compact keeps its label in `sr-only`.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'popup.home.setup-panel',
        'Меню расширения > Главная > Панель запуска',
        'Popup > Home > Launch actions',
        ['apps/extension/src/popup/shell/home/page-shell/setup-panel.tsx']
      ),
      usage(
        'popup.video-setup.footer-actions',
        'Меню расширения > Подготовка видео > Действия запуска',
        'Popup > Video setup > Footer actions',
        [
          'apps/extension/src/popup/recording/video/footer/actions.tsx',
          'apps/extension/src/popup/recording/video/footer/active-controls.tsx',
        ]
      ),
      usage(
        'popup.export.footer-actions',
        'Меню расширения > Экспорт > Действия нижней панели',
        'Popup > Export > Footer actions',
        [
          'apps/extension/src/popup/shell/export/footer/primary-action.tsx',
          'apps/extension/src/popup/shell/export/footer/layout.tsx',
        ]
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: 'apps/extension/src/ui/popup-shell/action-button/index.tsx',
    canonicalPreview:
      'apps/extension/src/design-system/previews/popup-shell/action-button/design-system.tsx',
  },
  {
    componentId: 'shared.ui.popup-footer-action',
    labelRu: 'Действие нижней панели',
    labelEn: 'Popup footer action',
    kind: 'primitive',
    scope: 'shared-ui',
    source: 'apps/extension/src/ui/popup-shell/footer/action.tsx',
    sourceFiles: [
      'apps/extension/src/ui/popup-shell/footer/action.tsx',
      'apps/extension/src/design-system/previews/popup-shell/footer/preview.tsx',
    ],
    descriptionRu:
      'Компактная кнопка без рамки для нижней панели меню расширения с обычным и иконочным режимом.',
    descriptionEn:
      'Small borderless matte utility action control for the popup footer with regular and compact modes.',
    variants: [
      variant(
        'actions',
        'Кнопки с подписью и иконкой',
        'Labeled and icon-only actions',
        'Кнопка настроек с подписью и иконочная кнопка GitHub из нижней панели с проверкой нажатия.',
        'Labeled Settings button and icon-only GitHub utility button from the popup footer with click feedback.',
        [
          'Показывает оба рабочих режима (`iconOnly={false}` и `iconOnly`) в одном примере.',
          'Сохраняет borderless matte idle state и `sr-only` / `data-popup-hint` для иконочного варианта.',
        ],
        [
          'Combines both active modes (`iconOnly={false}` and `iconOnly`) in one preview.',
          'Keeps the borderless matte idle state with `sr-only` and `data-popup-hint` on the icon-only button.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'popup.footer.github-button',
        'Меню расширения > Нижняя панель > GitHub',
        'Popup > Footer > GitHub button',
        ['apps/extension/src/ui/popup-shell/footer/index.tsx']
      ),
      usage(
        'popup.footer.settings-button',
        'Меню расширения > Нижняя панель > Настройки',
        'Popup > Footer > Settings button',
        ['apps/extension/src/ui/popup-shell/footer/index.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: 'apps/extension/src/ui/popup-shell/footer/action.tsx',
    canonicalPreview: 'apps/extension/src/design-system/previews/popup-shell/footer/preview.tsx',
  },
  {
    componentId: 'shared.ui.popup-footer',
    labelRu: 'Нижняя панель расширения',
    labelEn: 'Popup footer',
    kind: 'composition',
    scope: 'shared-ui',
    source: 'apps/extension/src/ui/popup-shell/footer/index.tsx',
    sourceFiles: [
      'apps/extension/src/ui/popup-shell/footer/index.tsx',
      'apps/extension/src/ui/popup-shell/footer/action.tsx',
      'apps/extension/src/design-system/previews/popup-shell/footer/preview.tsx',
    ],
    descriptionRu:
      'Нижняя панель меню расширения с настройками, GitHub, темой, языком и необязательной строкой состояния.',
    descriptionEn:
      'Popup footer with Settings, GitHub, theme, language, and an optional status row.',
    variants: [
      variant(
        'default',
        'Базовая нижняя панель',
        'Base footer bar',
        'Полная нижняя панель меню расширения с настройками, GitHub, переключением темы и языка.',
        'Full popup footer bar with Settings, GitHub, theme, and language controls.',
        [
          'Сохраняет строку действий высотой 42px.',
          'Отображение состояния не выполняет runtime-команды.',
        ],
        ['Keeps the action row at 42px.', 'Status presentation does not run runtime commands.']
      ),
      variant(
        'status',
        'Нижняя панель со статусом',
        'Footer with status',
        'Нижняя панель со встроенным статусом синхронизации в ряду вспомогательных действий.',
        'Popup footer with an inline sync status alongside the utility actions.',
        ['Команды и получение статуса принадлежат product controller.'],
        ['The product controller owns commands and status reads.']
      ),
    ],
    usageContexts: [
      usage(
        'popup.home.footer',
        'Меню расширения > Главная > Нижняя панель',
        'Popup > Home > Footer',
        [
          'apps/extension/src/popup/shell/footer/index.tsx',
          'apps/extension/src/popup/shell/menu/route.tsx',
        ]
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: 'apps/extension/src/ui/popup-shell/footer/index.tsx',
    canonicalPreview: 'apps/extension/src/design-system/previews/popup-shell/footer/preview.tsx',
  },
  ...SHARED_DESIGN_SYSTEM_POPUP_SHELL_INSPECTOR_REGISTRY,
];
