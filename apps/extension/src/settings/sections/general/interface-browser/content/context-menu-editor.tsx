import { RotateCcw } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { settingsEmptyStateClassName } from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';
import './context-menu-editor.css';
import { useContextMenuTreeDrop } from './context-menu-tree-drop';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type ContextMenuTree,
  createRecommendedContextMenuTree,
  parseContextMenuTree,
  resolveContextMenuTree,
} from '../../../../../contracts/settings/context-menu-layout';
import { translate } from '../../../../../platform/i18n';
import type { AppearanceSectionState } from './types';
import { buildContextMenuCatalog } from './context-menu-catalog';
import { ContextMenuCatalogPanel } from './context-menu-catalog-panel';
import { ContextMenuTreeView } from './context-menu-tree';
import { findContextMenuNode, removeContextMenuNode } from './context-menu-tree-model';
import { useContextMenuDraftPersistence } from './use-context-menu-draft-persistence';

const buttonClass = 'gap-1.5';

/** Disposable tree draft. Legacy projection is delayed until its dynamic inventories have loaded. */
type ContextMenuEditorState = Pick<
  AppearanceSectionState,
  | 'contextMenu'
  | 'contextMenuCatalogStatus'
  | 'contextMenuSettingsStatus'
  | 'contextMenuQuickActions'
  | 'contextMenuViewportPresets'
  | 'retryContextMenuCatalog'
  | 'retryContextMenuSettings'
  | 'locale'
  | 'updateContextMenu'
>;

function useContextMenuDraft(state: ContextMenuEditorState) {
  const { tree, loadTree, changeTree, status, announcement, setAnnouncement, save } =
    useContextMenuDraftPersistence(state);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const projectedSource = useRef<{
    settings: ContextMenuEditorState['contextMenu'];
    actions: ContextMenuEditorState['contextMenuQuickActions'];
    presets: ContextMenuEditorState['contextMenuViewportPresets'];
  } | null>(null);
  const actions = state.contextMenuQuickActions;
  const presets = state.contextMenuViewportPresets;
  const catalog = useMemo(
    () => buildContextMenuCatalog(actions, presets, state.locale),
    [actions, presets, state.locale]
  );
  useEffect(() => {
    if (
      state.contextMenuCatalogStatus !== 'ready' ||
      state.contextMenuSettingsStatus !== 'ready' ||
      (status !== 'ready' && status !== 'saved')
    )
      return;
    const source = projectedSource.current;
    if (
      !tree ||
      source?.settings !== state.contextMenu ||
      source.actions !== actions ||
      source.presets !== presets
    ) {
      const stored = resolveContextMenuTree(state.contextMenu, actions, presets);
      const next = loadTree(stored);
      setSelectedKey((current) => (current && findContextMenuNode(next, current) ? current : null));
      projectedSource.current = { settings: state.contextMenu, actions, presets };
    }
  }, [
    state.contextMenuCatalogStatus,
    state.contextMenuSettingsStatus,
    state.contextMenu,
    actions,
    presets,
    status,
    tree,
    loadTree,
  ]);
  const createRecommended = () => createRecommendedContextMenuTree(actions, presets);
  return {
    tree,
    setTree: changeTree,
    selectedKey,
    setSelectedKey,
    expanded,
    setExpanded,
    status,
    announcement,
    setAnnouncement,
    catalog,
    createRecommended,
    save,
  };
}

function useContextMenuTransfers(
  draft: ReturnType<typeof useContextMenuDraft>,
  locale: ContextMenuEditorState['locale']
) {
  const {
    tree,
    catalog,
    expanded,
    selectedKey,
    setTree,
    setExpanded,
    setSelectedKey,
    setAnnouncement,
    createRecommended,
  } = draft;
  const [focusRequest, setFocusRequest] = useState<{ key: string } | null>(null);
  const [undoable, setUndoable] = useState<{
    kind: 'remove' | 'restore';
    before: ContextMenuTree;
    after: string;
    key: string | null;
    expanded: Set<string>;
  } | null>(null);
  const drag = useContextMenuTreeDrop({
    tree,
    catalog,
    locale: locale,
    expanded,
    onExpanded: setExpanded,
    onAnnounce: setAnnouncement,
    apply: (next, key) => {
      setTree(next);
      setSelectedKey(key);
      setFocusRequest({ key });
    },
    remove: (key) => {
      if (!tree) return;
      const next = removeContextMenuNode(tree, key, { preserveChildren: false });
      if (next === tree) return;
      setUndoable({
        kind: 'remove',
        before: tree,
        after: JSON.stringify(next),
        key,
        expanded: new Set(expanded),
      });
      setTree(next);
      setSelectedKey(null);
      setAnnouncement(translate('settings.appearance.contextMenuReturned', locale));
    },
  });
  const restoreRecommended = () => {
    const next = createRecommended();
    const after = JSON.stringify(next);
    if (tree && JSON.stringify(tree) !== after) {
      setUndoable({
        kind: 'restore',
        before: tree,
        after,
        key: selectedKey,
        expanded: new Set(expanded),
      });
    } else {
      setUndoable(null);
    }
    setTree(next);
    setSelectedKey(null);
    setExpanded(new Set());
    setAnnouncement(translate('settings.appearance.contextMenuRestored', locale));
  };
  const undoLastAction = () => {
    if (!undoable || JSON.stringify(tree) !== undoable.after) return;
    setTree(undoable.before);
    setExpanded(undoable.expanded);
    setSelectedKey(undoable.key);
    if (undoable.key) setFocusRequest({ key: undoable.key });
    setUndoable(null);
    setAnnouncement(
      translate(
        undoable.kind === 'restore'
          ? 'settings.appearance.contextMenuRestoreUndone'
          : 'settings.appearance.contextMenuReturnUndone',
        locale
      )
    );
  };
  return {
    drag,
    focusRequest,
    setFocusRequest,
    restoreRecommended,
    undoLastAction,
    undoKind: undoable?.kind ?? null,
    canUndo: !!undoable && JSON.stringify(tree) === undoable.after,
  };
}

export function ContextMenuEditor({ state }: { state: ContextMenuEditorState; visible?: boolean }) {
  const draft = useContextMenuDraft(state);
  const {
    tree,
    setTree,
    selectedKey,
    setSelectedKey,
    expanded,
    setExpanded,
    status,
    announcement,
    setAnnouncement,
    catalog,
    save,
  } = draft;
  const {
    drag,
    focusRequest,
    setFocusRequest,
    restoreRecommended,
    undoLastAction,
    undoKind,
    canUndo,
  } = useContextMenuTransfers(draft, state.locale);
  const t = (key: Parameters<typeof translate>[0]) => translate(key, state.locale);
  if (
    state.contextMenuCatalogStatus !== 'ready' ||
    state.contextMenuSettingsStatus !== 'ready' ||
    !tree
  ) {
    const catalogFailed = state.contextMenuCatalogStatus === 'failed';
    const settingsFailed = state.contextMenuSettingsStatus === 'failed';
    const failed = catalogFailed || settingsFailed;
    return (
      <div
        className={`${settingsEmptyStateClassName} flex flex-wrap items-center justify-center gap-3 text-[13px] ${
          failed
            ? 'text-[var(--sniptale-color-danger)]'
            : 'text-[var(--sniptale-color-text-secondary)]'
        }`}
        role={failed ? 'alert' : 'status'}
      >
        <span>
          {t(
            catalogFailed
              ? 'settings.appearance.contextMenuCatalogFailed'
              : settingsFailed
                ? 'settings.appearance.contextMenuSettingsFailed'
                : 'settings.appearance.contextMenuCatalogLoading'
          )}
        </span>
        {failed ? (
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            className={buttonClass}
            onClick={catalogFailed ? state.retryContextMenuCatalog : state.retryContextMenuSettings}
          >
            {t('settings.appearance.contextMenuCatalogRetry')}
          </ProductActionButton>
        ) : null}
      </div>
    );
  }
  const undoButton = (
    <ProductActionButton
      compact
      tone="secondary"
      type="button"
      className={buttonClass}
      onClick={undoLastAction}
    >
      {t('settings.appearance.contextMenuUndoReturn')}
    </ProductActionButton>
  );
  return (
    <div
      className="context-menu-editor min-w-0 space-y-3 pb-2 text-[var(--sniptale-color-text-primary)]"
      aria-busy={status === 'editing' || status === 'saving'}
    >
      {canUndo && undoKind === 'restore' ? (
        <div
          className={[
            'flex flex-wrap items-center justify-between gap-2 rounded-[var(--sniptale-control-radius)]',
            'bg-[var(--sniptale-color-surface-input)] px-3 py-2 text-[13px]',
          ].join(' ')}
          role="status"
        >
          <span>{t('settings.appearance.contextMenuRestored')}</span>
          {undoButton}
        </div>
      ) : null}
      {!parseContextMenuTree(tree) ? (
        <p role="alert" className={settingsErrorClassName}>
          {t('settings.appearance.contextMenuInvalidName')}
        </p>
      ) : null}
      {status === 'failed' ? (
        <div
          role="alert"
          className={`${settingsErrorClassName} flex flex-wrap items-center justify-between gap-2`}
        >
          <span>{t('settings.appearance.contextMenuSaveFailed')}</span>
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            className={buttonClass}
            onClick={() => void save()}
          >
            {t('settings.appearance.contextMenuRetrySave')}
          </ProductActionButton>
        </div>
      ) : null}
      <div
        ref={drag.rootRef}
        className={[
          'context-menu-workspace grid min-w-0 overflow-hidden rounded-[4px] border',
          'border-[var(--sniptale-color-border-soft)]',
        ].join(' ')}
      >
        <ContextMenuTreeView
          drop={drag.drop}
          tree={tree}
          catalog={catalog}
          locale={state.locale}
          selectedKey={selectedKey}
          focusRequest={focusRequest}
          onSelect={setSelectedKey}
          onChange={setTree}
          expanded={expanded}
          onExpanded={setExpanded}
          onAnnounce={setAnnouncement}
        />
        <div className="min-w-0 border-t border-[var(--sniptale-color-border-soft)] lg:border-l lg:border-t-0">
          <ContextMenuCatalogPanel
            dropActive={drag.catalogTarget}
            tree={tree}
            catalog={catalog}
            locale={state.locale}
            selectedKey={selectedKey}
            onChange={setTree}
            onSelect={(key) => {
              setSelectedKey(key);
              setFocusRequest({ key });
            }}
            onAnnounce={setAnnouncement}
            expanded={expanded}
            onExpanded={setExpanded}
          />
        </div>
      </div>
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          className={buttonClass}
          title={t('settings.appearance.contextMenuRestore')}
          onClick={restoreRecommended}
        >
          <RotateCcw aria-hidden="true" size={14} />
          {t('settings.appearance.contextMenuRestore')}
        </ProductActionButton>
        {canUndo && undoKind === 'remove' ? undoButton : null}
      </div>
    </div>
  );
}
