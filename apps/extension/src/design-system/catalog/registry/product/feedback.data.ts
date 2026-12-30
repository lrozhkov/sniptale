import type { DesignSystemRegistryEntry } from '../types';
import { usage, variant } from '../helpers';

export const PRODUCT_DESIGN_SYSTEM_FEEDBACK_REGISTRY: DesignSystemRegistryEntry[] = [
  {
    componentId: 'product.ui.confirm-dialog',
    labelRu: 'Подтверждение',
    labelEn: 'Confirm dialog',
    kind: 'feedback',
    scope: 'product-ui',
    source: '@sniptale/ui/product-feedback/confirm-dialog',
    sourceFiles: [
      '@sniptale/ui/product-feedback/confirm-dialog',
      'apps/extension/src/design-system/previews/product-feedback/confirm-dialog/design-system.tsx',
      '@sniptale/ui/styles/toolbar/transient/feedback',
    ],
    descriptionRu: 'Компактный диалог для подтверждения опасных и необратимых действий.',
    descriptionEn: 'Compact dialog for confirming destructive and irreversible actions.',
    variants: [
      variant(
        'default',
        'Подтверждение действия',
        'Action confirmation',
        'Диалог с нейтральной отменой и основным подтверждением.',
        'Dialog with a neutral cancel action and a primary confirm action.',
        [
          'Использует `.sniptale-confirm-dialog` и shared modal action buttons.',
          'Формат подходит для delete/reset confirmations.',
        ],
        [
          'Uses `.sniptale-confirm-dialog` with shared modal action buttons.',
          'The format fits delete and reset confirmations.',
        ]
      ),
      variant(
        'danger',
        'Подтверждение удаления',
        'Danger confirm',
        'Кнопка подтверждения опасного действия внутри диалога.',
        'Destructive confirmation action inside the confirm dialog.',
        [
          'Использует shared danger CTA contract внутри compact confirm shell.',
          'Нужно оставлять единственной опасной CTA внутри блока.',
        ],
        [
          'Uses the shared danger CTA contract inside the compact confirm shell.',
          'Should remain the only dangerous CTA in the block.',
        ]
      ),
    ],
    usageContexts: [
      usage(
        'settings.providers.confirm-dialog',
        'Настройки > Диалоги подтверждения',
        'Settings > Confirmation dialogs',
        [
          'apps/extension/src/settings/sections/ai/connections/surface/modals.tsx',
          'apps/extension/src/settings/sections/capture/saving/surface/overlays.tsx',
          'apps/extension/src/settings/sections/capture/screen-sizes/section-content/viewport-confirm-dialog.tsx',
          'apps/extension/src/settings/sections/ai/prompts/templates/content.tsx',
          'apps/extension/src/settings/sections/capture/quick-actions/index.tsx',
        ]
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/product-feedback/confirm-dialog',
    canonicalPreview:
      'apps/extension/src/design-system/previews/product-feedback/confirm-dialog/design-system.tsx',
  },
  {
    componentId: 'product.ui.toast',
    labelRu: 'Уведомления',
    labelEn: 'Toast and countdown feedback',
    kind: 'feedback',
    scope: 'product-ui',
    source: '@sniptale/ui/product-feedback/toast',
    sourceFiles: [
      '@sniptale/ui/product-feedback/toast',
      'apps/extension/src/design-system/previews/product-feedback/toast/design-system.tsx',
      'apps/extension/src/composition/video-review/feedback.tsx',
      '@sniptale/ui/styles/feedback',
      '@sniptale/ui/styles/overlays/countdown',
    ],
    descriptionRu:
      'Контрастные уведомления на непрозрачной поверхности и отдельный обратный отсчёт перед захватом.',
    descriptionEn:
      'High-contrast toast feedback on an opaque surface and a dedicated countdown for timed capture.',
    variants: [
      variant(
        'info',
        'Информация',
        'Info',
        'Нейтральное информационное сообщение с синим статусным маркером.',
        'Neutral status message with a blue status marker.',
        [
          'Использует `.sniptale-toast-info`.',
          'Текст остаётся нейтральным, статус передают иконка и accent rail.',
        ],
        [
          'Uses `.sniptale-toast-info`.',
          'Text remains neutral while the icon and accent rail communicate status.',
        ]
      ),
      variant(
        'success',
        'Успех',
        'Success',
        'Спокойное подтверждение успешно завершённого действия.',
        'Restrained confirmation that an action completed successfully.',
        [
          'Использует `.sniptale-toast-success`.',
          'Статус читается через иконку и accent поверх непрозрачной surface.',
        ],
        [
          'Uses `.sniptale-toast-success`.',
          'Status relies on an icon and accent over an opaque surface.',
        ]
      ),
      variant(
        'warning',
        'Предупреждение',
        'Warning',
        'Предупреждение, которое требует внимания без статуса ошибки.',
        'A warning that needs attention without error semantics.',
        [
          'Использует `.sniptale-toast-warning`.',
          'Сохраняет polite live-region и жёлтую статусную метку.',
        ],
        [
          'Uses `.sniptale-toast-warning`.',
          'Keeps a polite live region with an amber status marker.',
        ]
      ),
      variant(
        'error',
        'Ошибка',
        'Error',
        'Сообщение об ошибке без лишней декоративности.',
        'Error notification without aggressive decorative treatment.',
        ['Использует `.sniptale-toast-error`.', 'Фраза должна сразу объяснять, что не удалось.'],
        ['Uses `.sniptale-toast-error`.', 'The copy should explain immediately what failed.']
      ),
      variant(
        'countdown',
        'Обратный отсчёт',
        'Countdown',
        'Уведомление с обратным отсчётом перед захватом с задержкой.',
        'Countdown toast before a timed capture starts.',
        [
          'Использует `.sniptale-countdown-toast` и related overlay classes.',
          'Должен оставаться в том же нейтральном surface language, что и обычные toasts.',
        ],
        [
          'Uses `.sniptale-countdown-toast` and related overlay classes.',
          'Should stay in the same neutral surface language as regular toasts.',
        ]
      ),
      variant(
        'video-review',
        'Видеоредактор',
        'Video editor',
        'Проверьте смену уведомлений и восстановление после двух независимых сбоев.',
        'Replace one toast with another. Recover from two independent failures.',
        [
          'Успех и подсказка видны 3 с, ограничение — 5 с.',
          'Включите оба сбоя. Сверните сообщения и откройте их через индикатор. Повторите одну операцию.',
        ],
        [
          'Success and information messages stay visible for 3 seconds. A warning stays visible for 5 seconds.',
          'Enable both failures. Dismiss both messages. Use the indicator to open them again. Retry one operation.',
        ]
      ),
    ],
    usageContexts: [
      usage('video-review.feedback', 'Видеоредактор > Превью', 'Video editor > Preview', [
        'apps/extension/src/composition/video-review/feedback.tsx',
      ]),
      usage('content.toast.runtime', 'Страница > Уведомления', 'Content > Runtime notifications', [
        '@sniptale/ui/product-feedback/toast-service',
      ]),
      usage(
        'content.video.countdown',
        'Страница > Обратный отсчёт',
        'Content > Capture countdown',
        ['apps/extension/src/content/overlay/countdown-toast/index.tsx']
      ),
    ],
    status: 'active',
    previewFidelity: 'canonical',
    canonicalImplementation: '@sniptale/ui/product-feedback/toast',
    canonicalPreview:
      'apps/extension/src/design-system/previews/product-feedback/toast/design-system.tsx',
  },
];
