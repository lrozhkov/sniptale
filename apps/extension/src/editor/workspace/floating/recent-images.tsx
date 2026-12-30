import { Check, History, Image as ImageIcon, LoaderCircle, Menu } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { useFloatingLayerDismissal } from '@sniptale/ui/floating-interactions/dismissal';
import { useMenuKeyboardNavigation } from '@sniptale/ui/floating-interactions/toolbar-navigation';
import {
  ProductDropdownDivider,
  ProductDropdownItem,
  ProductDropdownMenu,
  ProductDropdownSectionLabel,
} from '@sniptale/ui/product-menus/dropdown';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  restoreFloatingFocus,
  useFloatingFocusOwner,
} from '../../../composition/frame-annotation-controls/popover/hooks';
import { translate, useAppLocale } from '../../../platform/i18n';
import { subscribeToMediaHubEvents } from '../../../features/media-hub/events';
import { useEditorStartItems, type EditorStartItem } from '../../../ui/editor-start';
import { SearchField } from '../../../ui/compact-inspector-controls';
import { usePickerFolders } from '../../../composition/library-preview/folders';
import {
  PickerDirectories,
  PickerFolderBar,
  PickerResultPath,
  useFolderNavigation,
} from '../../../ui/library-folders';
import { EditorStartThumbnail } from '../../../ui/editor-start/thumbnail';
import { openRecentEditorImage } from '../../workflows/switch-image';
import { useEditorOpenStatus } from '../../runtime/open-status';
import { useEditorController } from '../../application/controller-context';
import { useEditorStore } from '../../state/useEditorStore';
import { listRecentEditorImages, readRecentEditorThumbnail } from '../../workflows/recent-images';

export type EditorDocumentMenuAction = {
  id: string;
  dataUi: string;
  label: string;
  icon: ReactNode;
  after?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  opensDialog?: boolean;
  onSelect: () => void;
};

const DOCUMENT_MENU_ITEM_SELECTOR =
  "button:is([role='menuitem'], [role='menuitemcheckbox']):not([disabled])";

function RecentImageRow(props: {
  showTitle: boolean;
  item: EditorStartItem;
  currentId: string | null;
  pendingId: string | null;
  onSelect: (id: string) => Promise<void>;
}) {
  const { item } = props;
  return (
    <button
      type="button"
      role="menuitem"
      data-ui="editor.recent-images.item"
      data-asset-id={item.id}
      aria-current={item.id === props.currentId ? 'true' : undefined}
      aria-disabled={props.pendingId !== null || item.id === props.currentId || item.unavailable}
      aria-label={props.showTitle ? item.title + ' · ' + item.detail : item.detail}
      onClick={() => {
        if (!item.unavailable) void props.onSelect(item.id);
      }}
      className={[
        'flex min-h-14 w-full shrink-0 items-center gap-2 rounded px-2 py-1 text-left',
        'hover:bg-[var(--sniptale-color-surface-hover)]',
        'aria-current:bg-[var(--sniptale-color-surface-hover)]',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
        'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
        'data-[focus-restoration=pointer]:!outline-none',
      ].join(' ')}
    >
      <span className="w-20 shrink-0 overflow-hidden rounded">
        <EditorStartThumbnail item={item} fallback={<ImageIcon size={20} />} />
      </span>
      <span
        className={[
          'min-w-0 flex-1 whitespace-pre-line break-words text-xs leading-5',
          'text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
        title={item.detail}
      >
        {props.showTitle && <span className="block truncate">{item.title}</span>}
        {item.detail}
      </span>
      {props.pendingId === item.id ? (
        <LoaderCircle
          size={16}
          aria-label={translate('editor.recentImages.switching')}
          className="shrink-0 motion-safe:animate-spin"
        />
      ) : item.id === props.currentId ? (
        <Check
          size={16}
          className="shrink-0"
          aria-label={translate('editor.recentImages.current')}
        />
      ) : null}
    </button>
  );
}

function useRecentImagesDismissal(
  root: RefObject<HTMLDivElement | null>,
  anchor: HTMLButtonElement | null,
  onClose: (restoreFocus: boolean) => void
) {
  const focusOwner = useFloatingFocusOwner();
  useFloatingLayerDismissal({
    anchorEl: anchor,
    closeOnEscape: true,
    closeOnOutside: true,
    focusOwner,
    isOpen: true,
    onClose: () => onClose(false),
    restoreFocusOnEscape: true,
    surfaceRef: root,
  });
}

function useRecentImagePicker(
  root: RefObject<HTMLDivElement | null>,
  onClose: (restoreFocus: boolean) => void
) {
  const locale = useAppLocale();
  const list = useCallback(() => listRecentEditorImages('source', locale), [locale]);
  const { items, status, refresh } = useEditorStartItems(list, readRecentEditorThumbnail);
  const controller = useEditorController();
  const openStatus = useEditorOpenStatus();
  const currentId = useEditorStore((state) => state.sessionId);
  const pendingRef = useRef(false);
  const opening = useRef<AbortController | null>(null);
  useEffect(() => () => opening.current?.abort(), []);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(
    () =>
      subscribeToMediaHubEvents((event) => {
        if (event.type === 'library-changed') void refresh();
      }),
    [refresh]
  );
  const select = async (id: string) => {
    if (id === currentId || pendingRef.current) return;
    pendingRef.current = true;
    setPendingId(id);
    setFailed(false);
    try {
      const request = new AbortController();
      opening.current = request;
      const item = items.find((row) => row.id === id);
      if (!item || item.unavailable) throw Error('Selection changed');
      const action = async () => {
        const target = item.prepare ? await item.prepare(request.signal) : id;
        request.signal.throwIfAborted();
        if (target !== (item.folderItem?.id ?? item.id)) throw Error('Selection changed');
        return openRecentEditorImage({
          id: target,
          ...(item.folderItem?.kind === 'image-project' && { project: true }),
          controller,
          isActive: () => root.current?.isConnected === true,
        });
      };
      if (openStatus) await openStatus.runSwitch(action);
      else await action();
      if (!root.current) return;
      onClose(false);
    } catch {
      if (!root.current) return;
      setFailed(true);
      void refresh();
    } finally {
      pendingRef.current = false;
      if (root.current) setPendingId(null);
    }
  };
  return { items, status, refresh, currentId, pendingId, failed, select };
}

function RecentImagesPanel(props: {
  onClose: (restoreFocus: boolean) => void;
  anchor: HTMLButtonElement | null;
  menuActions?: readonly EditorDocumentMenuAction[] | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const { items, status, refresh, currentId, pendingId, failed, select } = useRecentImagePicker(
    root,
    props.onClose
  );
  const focusOwner = useFloatingFocusOwner();
  const didFocus = useRef(false);
  const [query, setQuery] = useState('');
  const folders = useFolderNavigation(usePickerFolders('image-recent'), items, query, () =>
    setQuery('')
  );
  const visible =
    folders.enabled || query
      ? items.filter(
          (row) =>
            folders.accepts(row) &&
            [row.title, row.detail].some((value) =>
              value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
            )
        )
      : items.slice(0, 12);
  const hasMenuActions = Boolean(props.menuActions && props.menuActions.length > 0);
  const hasFolderControls = folders.enabled || Boolean(query);
  useMenuKeyboardNavigation({
    containerRef: hasFolderControls ? actionsRef : menuRef,
    enabled: hasMenuActions || !hasFolderControls,
    itemSelector: DOCUMENT_MENU_ITEM_SELECTOR,
    onTabOut: (event) => {
      if (hasFolderControls) return;
      event.preventDefault();
      props.onClose(true);
    },
  });
  useEffect(() => {
    if (didFocus.current) return;
    if (!hasMenuActions && status === 'loading') return;
    const target = hasMenuActions
      ? menuRef.current?.querySelector<HTMLButtonElement>(
          'button[role="menuitem"]:not([disabled]), [aria-current="true"], button:not([disabled])'
        )
      : menuRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"], button');
    if (target) {
      restoreFloatingFocus(target, focusOwner);
      didFocus.current = true;
    }
  }, [focusOwner, hasMenuActions, status]);
  useRecentImagesDismissal(root, props.anchor, props.onClose);
  return (
    <div
      ref={root}
      data-ui="editor.recent-images.panel"
      className="absolute left-0 top-full mt-1.5 w-[min(20rem,calc(100vw-1.5rem))]"
    >
      <ProductDropdownMenu
        variant="commands"
        className="static! flex max-h-[min(34rem,calc(100vh-5rem))] flex-col overflow-hidden"
      >
        <div
          ref={menuRef}
          role="menu"
          aria-label={translate('editor.documentActions.menu')}
          className="flex min-h-0 flex-col overflow-y-auto"
          onFocus={(event) => {
            if (event.target.matches(DOCUMENT_MENU_ITEM_SELECTOR)) {
              event.target.scrollIntoView?.({ block: 'nearest' });
            }
          }}
        >
          {hasMenuActions ? (
            <>
              <div
                ref={actionsRef}
                data-ui="editor.document-menu.actions"
                className="flex shrink-0 flex-col gap-0.5"
              >
                {props.menuActions!.map((action) => (
                  <div key={action.id} className="contents">
                    {action.dividerBefore ? <ProductDropdownDivider /> : null}
                    <ProductDropdownItem
                      danger={action.danger ?? false}
                      role="menuitem"
                      dataUi={action.dataUi}
                      disabled={action.disabled ?? false}
                      onClick={() => {
                        props.onClose(!action.opensDialog);
                        action.onSelect();
                      }}
                      className="shrink-0"
                    >
                      <span
                        aria-hidden="true"
                        className={[
                          'flex size-4 shrink-0 items-center justify-center',
                          action.danger
                            ? 'text-current'
                            : 'text-[var(--sniptale-color-text-secondary)]',
                        ].join(' ')}
                      >
                        {action.icon}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{action.label}</span>
                    </ProductDropdownItem>
                    {action.after}
                  </div>
                ))}
              </div>
              {items.length > 0 ? (
                <ProductDropdownSectionLabel>
                  {translate('editor.recentImages.title')}
                </ProductDropdownSectionLabel>
              ) : (
                <ProductDropdownDivider />
              )}
            </>
          ) : null}
          <PickerFolderBar first="recent" navigation={folders} />
          {hasFolderControls && (
            <SearchField
              label={translate('shared.editorStart.search')}
              placeholder={translate('shared.editorStart.search')}
              value={query}
              onChange={setQuery}
            />
          )}
          <div
            data-ui="editor.recent-images.scroll"
            className="flex min-h-14 flex-col gap-0.5 overflow-x-hidden overflow-y-auto"
            aria-busy={pendingId !== null}
          >
            {status === 'loading' && items.length === 0 ? (
              <p role="status" className="p-3 text-xs">
                {translate('shared.editorStart.loading')}
              </p>
            ) : null}
            {status === 'error' ? (
              <div className="p-3 text-xs" role="alert">
                <p>{translate('shared.editorStart.error')}</p>
                <ProductActionButton
                  compact
                  tone="secondary"
                  role="menuitem"
                  className="mt-2"
                  onClick={() => void refresh()}
                >
                  {translate('shared.editorStart.retry')}
                </ProductActionButton>
              </div>
            ) : null}
            {status === 'ready' && items.length === 0 ? (
              <p
                role="status"
                className="flex items-center gap-2 p-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]"
              >
                <History aria-hidden size={16} className="shrink-0" />
                {translate('editor.recentImages.empty')}
              </p>
            ) : null}
            <PickerDirectories navigation={folders} empty={!visible.length} />
            {visible.map((item) => (
              <div key={item.id} className="contents">
                <RecentImageRow
                  showTitle={folders.enabled || !!item.folderItem}
                  item={item}
                  currentId={currentId}
                  pendingId={pendingId}
                  onSelect={select}
                />
                <PickerResultPath navigation={folders} item={item} />
              </div>
            ))}
          </div>
          {failed ? (
            <p
              role="alert"
              className="shrink-0 p-2 text-xs text-[var(--sniptale-color-text-primary)]"
            >
              {translate('editor.recentImages.switchFailed')}
            </p>
          ) : null}
        </div>
      </ProductDropdownMenu>
    </div>
  );
}

/** Opens the document menu with file actions and recent images; document remains mounted until navigation. */
export function EditorRecentImagesButton(
  props: {
    menuActions?: readonly EditorDocumentMenuAction[] | undefined;
    triggerRef?: RefObject<HTMLButtonElement | null> | undefined;
  } = {}
) {
  const localTrigger = useRef<HTMLButtonElement>(null);
  const trigger = props.triggerRef ?? localTrigger;
  const focusOwner = useFloatingFocusOwner();
  const [open, setOpen] = useState(false);
  const close = useCallback(
    (restoreFocus: boolean) => {
      setOpen(false);
      if (restoreFocus && trigger.current) {
        restoreFloatingFocus(trigger.current, focusOwner);
      }
    },
    [focusOwner, trigger]
  );
  return (
    <>
      <ContentToolbarButton
        ref={trigger}
        title={translate('editor.documentActions.menu')}
        dataUi="editor.floating.document-bar.menu-button"
        tone="utility"
        data-primary-menu=""
        active={open}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Menu size={16} strokeWidth={2} aria-hidden="true" />
      </ContentToolbarButton>
      {open ? (
        <RecentImagesPanel
          onClose={close}
          anchor={trigger.current}
          menuActions={props.menuActions}
        />
      ) : null}
    </>
  );
}
