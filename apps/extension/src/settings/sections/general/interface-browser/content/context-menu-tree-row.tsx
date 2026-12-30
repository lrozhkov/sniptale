import { ProductInput } from '@sniptale/ui/product-form-controls';
import type { KeyboardEvent, RefObject } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Download,
  Folder,
  GripVertical,
  Link2,
  Monitor,
  Pencil,
  Settings2,
  Trash2,
  Video,
} from 'lucide-react';
import type { AppLocale } from '../../../../../platform/i18n';
import { IrisImageEditor, IrisLibrary, IrisVideoEditor } from '../../../../../ui/application-icons';
import { translate } from '../../../../../platform/i18n';
import type { ContextMenuTreeNode } from '../../../../../contracts/settings/context-menu-layout';
import { settingsNeutralBadgeClassName } from '../../../../section-surface';

type TreeRow = {
  key: string;
  node: ContextMenuTreeNode;
  level: number;
  parentId: string | null;
};

type DropEdge = 'before' | 'after' | 'inside';

type RowActions = {
  select(key: string): void;
  toggleExpanded(id: string): void;
  keyDown(event: KeyboardEvent<HTMLDivElement>, key: string, node: ContextMenuTreeNode): void;
  edit(key: string, value: string): void;
  editValue(value: string): void;
  commitRename(): void;
  cancelRename(key: string): void;
  remove(key: string): void;
};

const focusRingClasses = [
  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset',
  'focus-visible:ring-[var(--sniptale-color-focus-ring)]',
].join(' ');

const treeIconButton = [
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[4px]',
  'text-[var(--sniptale-color-text-muted)]',
  'hover:bg-[var(--sniptale-color-surface-hover)]',
  'hover:text-[var(--sniptale-color-text-primary)]',
  focusRingClasses,
  'disabled:cursor-default disabled:opacity-40',
].join(' ');

export function CommandIcon({ command }: { command: string }) {
  const props = { size: 16, 'aria-hidden': true as const };
  if (command.includes('quick-action.') || command.includes('screenshots.'))
    return <Camera {...props} />;
  if (command.includes('video-editor')) return <IrisVideoEditor {...props} />;
  if (command.includes('.video.')) return <Video {...props} />;
  if (command.includes('.export.')) return <Download {...props} />;
  if (command.includes('.page-link.')) return <Link2 {...props} />;
  if (command.includes('.image-editor')) return <IrisImageEditor {...props} />;
  if (command.includes('.gallery')) return <IrisLibrary {...props} />;
  if (command.includes('.window-resize.')) return <Monitor {...props} />;
  return <Settings2 {...props} />;
}

function rowClass(selected: boolean, dropEdge?: DropEdge): string {
  return [
    'context-menu-tree-row relative min-w-0 rounded-[4px] border pr-1 transition-colors',
    focusRingClasses,
    selected
      ? 'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-input)]'
      : 'border-transparent hover:bg-[var(--sniptale-color-surface-hover)]',
    'pl-1',
    dropEdge === 'inside' ? 'ring-1 ring-inset ring-[var(--sniptale-color-accent)]' : '',
  ].join(' ');
}

export function ContextMenuTreeRow(props: {
  row: TreeRow;
  label: string;
  selected: boolean;
  first: boolean;
  expanded: boolean;
  dropEdge: DropEdge | undefined;
  dropIndent?: number;
  dropTargetKey?: string;
  unavailable: boolean;
  editingValue: string | undefined;
  inputRef: RefObject<HTMLInputElement | null>;
  locale: AppLocale;
  actions: RowActions;
}) {
  const { row, label, actions } = props;
  const { key, node, level } = row;
  const t = (id: Parameters<typeof translate>[0]) => translate(id, props.locale);
  return (
    <div
      data-tree-key={key}
      role="treeitem"
      aria-level={level}
      aria-selected={props.selected}
      aria-expanded={node.type === 'section' ? props.expanded : undefined}
      tabIndex={props.selected || props.first ? 0 : -1}
      onFocus={() => actions.select(key)}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('button,input,[data-context-menu-source]')
        )
          return;
        actions.select(key);
      }}
      onKeyDown={(event) => actions.keyDown(event, key, node)}
      className={rowClass(props.selected, props.dropEdge)}
      style={{ marginInlineStart: `${(level - 1) * 18}px` }}
    >
      {props.dropEdge === 'before' || props.dropEdge === 'after' ? (
        <span
          aria-hidden="true"
          data-drop-edge={props.dropEdge}
          data-drop-target={props.dropTargetKey}
          className={`pointer-events-none absolute right-0 z-10 h-px bg-[var(--sniptale-color-accent)] ${
            props.dropEdge === 'before' ? '-top-px' : '-bottom-px'
          }`}
          style={{ insetInlineStart: -(props.dropIndent ?? 0) }}
        />
      ) : null}
      <div className="flex h-[38px] min-w-0 items-center gap-1">
        {node.type === 'section' ? (
          <button
            type="button"
            className={`${treeIconButton} context-menu-quiet-icon`}
            aria-label={`${t(
              props.expanded
                ? 'settings.appearance.contextMenuCollapse'
                : 'settings.appearance.contextMenuExpand'
            )}: ${label}`}
            onClick={() => actions.toggleExpanded(node.id)}
          >
            {props.expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>
        ) : (
          <span aria-hidden="true" className="inline-block size-8" />
        )}
        <span
          draggable={false}
          data-context-menu-source="tree"
          className={[
            'flex size-7 shrink-0 touch-none cursor-grab items-center justify-center',
            'text-[var(--sniptale-color-text-muted)] active:cursor-grabbing',
          ].join(' ')}
          aria-label={t('settings.appearance.contextMenuDrag')}
        >
          <GripVertical size={16} />
        </span>
        <span className="shrink-0 text-[var(--sniptale-color-text-muted)]">
          {node.type === 'section' ? (
            <Folder size={16} aria-hidden="true" />
          ) : (
            <CommandIcon command={node.command} />
          )}
        </span>
        {props.editingValue !== undefined ? (
          <ProductInput
            ref={props.inputRef}
            aria-label={
              node.type === 'section'
                ? t('settings.appearance.contextMenuSectionName')
                : `${t('settings.appearance.contextMenuRename')}: ${label}`
            }
            className="min-w-0 flex-1"
            maxLength={40}
            value={props.editingValue}
            placeholder={label}
            onChange={(event) => actions.editValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                actions.commitRename();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                actions.cancelRename(key);
              }
            }}
            onBlur={actions.commitRename}
          />
        ) : (
          <span
            className={`min-w-0 flex-1 truncate text-[13px] ${
              node.type === 'section' ? 'font-medium' : ''
            }`}
            title={label}
            onDoubleClick={() => actions.edit(key, node.title ?? '')}
          >
            {label}
          </span>
        )}
        {props.unavailable ? (
          <span className={`shrink-0 ${settingsNeutralBadgeClassName}`}>
            {t('settings.appearance.contextMenuUnavailable')}
          </span>
        ) : null}
        <RowControls
          row={row}
          label={label}
          editing={props.editingValue !== undefined}
          locale={props.locale}
          actions={actions}
        />
      </div>
    </div>
  );
}

function RowControls(props: {
  row: TreeRow;
  label: string;
  editing: boolean;
  locale: AppLocale;
  actions: RowActions;
}) {
  const {
    row: { key, node },
    label,
    editing,
    actions,
  } = props;
  const t = (id: Parameters<typeof translate>[0]) => translate(id, props.locale);
  return (
    <div className="flex shrink-0 items-center justify-end">
      {!editing ? (
        <button
          type="button"
          className={`${treeIconButton} context-menu-quiet-icon context-menu-remove`}
          aria-label={`${t('settings.appearance.contextMenuRename')}: ${label}`}
          title={t('settings.appearance.contextMenuRename')}
          onClick={() => actions.edit(key, node.title ?? '')}
        >
          <Pencil size={15} aria-hidden="true" />
        </button>
      ) : null}
      <button
        type="button"
        className={`${treeIconButton} context-menu-quiet-icon context-menu-remove`}
        aria-label={`${t(
          node.type === 'section'
            ? 'settings.appearance.contextMenuRemoveSection'
            : 'settings.appearance.contextMenuRemoveCommand'
        )}: ${label}`}
        title={t(
          node.type === 'section'
            ? 'settings.appearance.contextMenuRemoveSection'
            : 'settings.appearance.contextMenuRemoveCommand'
        )}
        onClick={() => actions.remove(key)}
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
}
