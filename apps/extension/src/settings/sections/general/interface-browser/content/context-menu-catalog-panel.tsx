import { Plus } from 'lucide-react';
import { translate, type AppLocale } from '../../../../../platform/i18n';
import type { ContextMenuTree } from '../../../../../contracts/settings/context-menu-layout';
import { settingsSectionGroupClassName } from '../../../../section-surface';
import {
  addContextMenuCommand,
  contextMenuNodePosition,
  findContextMenuNode,
  isContextMenuCommandActive,
  reactivateContextMenuCommand,
} from './context-menu-tree-model';
import type { ContextMenuCatalogItem } from './context-menu-catalog';
import { CommandIcon } from './context-menu-tree-row';

type CatalogPanelProps = {
  tree: ContextMenuTree;
  dropActive?: boolean;
  catalog: readonly ContextMenuCatalogItem[];
  locale: AppLocale;
  selectedKey: string | null;
  visible?: boolean;
  onChange: (tree: ContextMenuTree) => void;
  onSelect: (key: string) => void;
  onAnnounce: (message: string) => void;
  expanded: Set<string>;
  onExpanded: (expanded: Set<string>) => void;
};

/** Unused available actions. Enter inserts beside the selected tree item; drag targets choose exact placement. */
export function ContextMenuCatalogPanel(props: CatalogPanelProps) {
  const t = (key: Parameters<typeof translate>[0]) => translate(key, props.locale);
  const unused = props.catalog.filter(
    (item) => item.available && !isContextMenuCommandActive(props.tree, item.command)
  );
  const grouped = unused.reduce<Array<{ group: string; items: ContextMenuCatalogItem[] }>>(
    (acc, item) => {
      const existing = acc.find((entry) => entry.group === item.group);
      if (existing) existing.items.push(item);
      else acc.push({ group: item.group, items: [item] });
      return acc;
    },
    []
  );
  const showGroupHeadings = grouped.length > 1;
  const add = (command: string) => {
    const selected = props.selectedKey ? findContextMenuNode(props.tree, props.selectedKey) : null;
    const position = props.selectedKey
      ? contextMenuNodePosition(props.tree, props.selectedKey)
      : null;
    const parentId = selected?.type === 'section' ? selected.id : (position?.parentId ?? null);
    const parent = parentId ? findContextMenuNode(props.tree, `section:${parentId}`) : null;
    const index =
      selected?.type === 'section'
        ? selected.children.length
        : position
          ? position.index + 1
          : props.tree.nodes.length;
    const existing = findContextMenuNode(props.tree, `command:${command}`);
    const next = existing
      ? reactivateContextMenuCommand(props.tree, command)
      : addContextMenuCommand(props.tree, command, { parentId, index });
    if (next === props.tree) return;
    props.onChange(next);
    if (parent?.type === 'section') props.onExpanded(new Set([...props.expanded, parent.id]));
    if (existing) {
      const open = new Set(props.expanded);
      let ancestor = contextMenuNodePosition(next, `command:${command}`)?.parentId;
      while (ancestor) {
        open.add(ancestor);
        ancestor = contextMenuNodePosition(next, `section:${ancestor}`)?.parentId ?? null;
      }
      props.onExpanded(open);
    }
    props.onSelect(`command:${command}`);
    props.onAnnounce(t('settings.appearance.contextMenuAdded'));
  };
  return (
    <section
      data-context-menu-catalog
      tabIndex={-1}
      data-drop-active={props.dropActive || undefined}
      className="context-menu-catalog flex min-w-0 flex-col"
      aria-label={t('settings.appearance.contextMenuCatalog')}
    >
      <h3
        className={[
          'flex h-12 shrink-0 items-center border-b px-3 text-[14px] leading-5 font-medium',
          'text-[var(--sniptale-color-text-primary)]',
          'border-[var(--sniptale-color-border-soft)]',
        ].join(' ')}
      >
        {t('settings.appearance.contextMenuCatalog')}
      </h3>
      <div data-context-menu-scroll className="min-h-0 flex-1 overflow-y-auto p-2">
        {unused.length === 0 ? (
          <p className="p-3 text-[13px] text-[var(--sniptale-color-text-muted)]">
            {t('settings.appearance.contextMenuEmptyCatalog')}
          </p>
        ) : null}
        {grouped.map((section, index) => (
          <div key={section.group} className={index > 0 ? 'mt-2' : undefined}>
            {showGroupHeadings ? (
              <div className={`${settingsSectionGroupClassName} px-2.5 pb-1 pt-1`}>
                {section.group}
              </div>
            ) : null}
            {section.items.map((item) => (
              <button
                key={item.command}
                type="button"
                data-settings-reorder-handle
                data-context-menu-source="catalog"
                data-command-key={`command:${item.command}`}
                className="group touch-pan-y flex h-[38px] w-full items-center gap-2
                  rounded-[4px] px-2.5 text-left text-[13px]
                  hover:bg-[var(--sniptale-color-surface-hover)] focus-visible:outline-none
                  focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--sniptale-color-focus-ring)]"
                title={item.label}
                aria-label={`${t('settings.appearance.contextMenuAddCommand')}: ${item.label}`}
                onClick={() => add(item.command)}
              >
                <span className="shrink-0 text-[var(--sniptale-color-text-muted)]">
                  <CommandIcon command={item.command} />
                </span>
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                <Plus
                  size={14}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--sniptale-color-text-muted)] transition-colors
                    group-hover:text-[var(--sniptale-color-text-primary)]
                    group-focus-visible:text-[var(--sniptale-color-text-primary)]"
                />
              </button>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
