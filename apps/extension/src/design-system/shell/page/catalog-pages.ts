import type { DesignSystemRegistryEntry } from '../../catalog/registry/types';

export const catalogGroups = ['controls', 'patterns', 'workspaces'] as const;
type Group = (typeof catalogGroups)[number];
export type CatalogPage = {
  id: string;
  group: Group;
  labelRu: string;
  labelEn: string;
  entries: DesignSystemRegistryEntry[];
};

const inspector = 'shared.ui.compact-inspector-controls';
const fields = 'product.ui.form-controls';
const compact = 'product.ui.glass-controls';

type Source = readonly [componentId: string, ...variantIds: string[]];
type Definition = readonly [Group, string, string, string, ...Source[]];

// Each card keeps its registry identity for search, usage filters and live previews.
const definitions: readonly Definition[] = [
  [
    'controls',
    'input',
    'Поля и числа',
    'Fields and numbers',
    [
      inspector,
      'stepper',
      'slider-input',
      'curve',
      'dimensions',
      'toolbar-values',
      'numeric-row',
      'input',
      'text-field',
    ],
    [fields, 'input', 'textarea', 'range'],
    [compact, 'input'],
  ],
  [
    'controls',
    'choice',
    'Выбор и списки',
    'Selection and lists',
    [
      inspector,
      'segments',
      'select',
      'select-field',
      'searchable-select',
      'check-row',
      'toggle-row',
    ],
    [fields, 'select', 'checkbox'],
    [compact, 'chip', 'arrow-grid'],
  ],
  [
    'controls',
    'color',
    'Цвет и заливка',
    'Color and fill',
    [inspector, 'alpha', 'paint'],
    [compact, 'color-trigger', 'dim-marker'],
  ],
  [
    'controls',
    'actions',
    'Кнопки и действия',
    'Buttons and actions',
    ['product.ui.modal-actions'],
    [compact, 'icon-button', 'bold-button'],
    [fields, 'kbd'],
  ],
  [
    'patterns',
    'menus',
    'Меню и команды',
    'Menus and commands',
    ['product.ui.dropdown-menu'],
    ['product.ui.toolbar-menu'],
    ['shared.ui.command-palette'],
  ],
  [
    'patterns',
    'dialogs',
    'Диалоги',
    'Dialogs',
    ['product.ui.modal-shell'],
    ['product.ui.confirm-dialog'],
  ],
  [
    'patterns',
    'feedback',
    'Загрузка и уведомления',
    'Loading and notifications',
    ['shared.ui.skeleton'],
    ['product.ui.toast'],
  ],
  [
    'workspaces',
    'inspector',
    'Инспектор',
    'Inspector',
    [inspector, 'panel-header', 'reference-panel', 'preset-list'],
    [compact, 'preset-list', 'row'],
    ['shared.ui.inspector-shell'],
  ],
  [
    'workspaces',
    'editor',
    'Инструменты редактора',
    'Editor tools',
    ['shared.ui.editor-chrome'],
    [inspector, 'toggle-grid'],
    ['product.ui.glass-toolbar'],
  ],
  [
    'workspaces',
    'popup',
    'Меню расширения',
    'Extension popup',
    ['shared.ui.popup-select'],
    ['shared.ui.popup-action-button'],
    ['shared.ui.popup-footer-action'],
    ['shared.ui.popup-footer'],
  ],
  [
    'workspaces',
    'capture',
    'Захват и запись',
    'Capture and recording',
    ['shared.ui.content-popover'],
    ['shared.ui.content-size-tooltip'],
    ['shared.ui.content-toolbar'],
  ],
  [
    'workspaces',
    'scenario',
    'Запись сценария',
    'Scenario recording',
    ['shared.ui.searchable-project-picker'],
    ['shared.ui.scenario-capture-metadata-dialog'],
  ],
];

export function buildCatalogPages(entries: DesignSystemRegistryEntry[]): CatalogPage[] {
  const sources = new Map(entries.map((entry) => [entry.componentId, entry]));
  return definitions.flatMap(([group, id, labelRu, labelEn, ...members]) => {
    const visible = members.flatMap(([key, ...ids]) => {
      const entry = sources.get(key);
      if (!entry) return [];
      if (!ids.length) return [entry];
      const variants = ids.flatMap((variantId) =>
        entry.variants.filter((v) => v.variantId === variantId)
      );
      return variants.length ? [{ ...entry, variants }] : [];
    });
    return visible.length ? [{ group, id, labelRu, labelEn, entries: visible }] : [];
  });
}
