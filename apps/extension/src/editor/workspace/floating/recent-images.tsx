import { Check, Image as ImageIcon, LoaderCircle, Menu } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { FloatingChromePanel } from '@sniptale/ui/floating-chrome';
import { useFloatingLayerDismissal } from '@sniptale/ui/floating-interactions/dismissal';
import { useMenuKeyboardNavigation } from '@sniptale/ui/floating-interactions/toolbar-navigation';
import {
  restoreFloatingFocus,
  useFloatingFocusOwner,
} from '../../../composition/frame-annotation-controls/popover/hooks';
import { translate, useAppLocale } from '../../../platform/i18n';
import { subscribeToMediaHubEvents } from '../../../features/media-hub/events';
import { useEditorStartItems, type EditorStartItem } from '../../../ui/editor-start';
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
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  opensDialog?: boolean;
  onSelect: () => void;
};

const DOCUMENT_MENU_ITEM_SELECTOR = "button[role='menuitem']:not([disabled])";

const DOCUMENT_MENU_ACTION_CLASS_NAME = [
  'flex min-h-8 w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-[4px] px-2.5 py-1.5',
  'text-left text-[13px] font-normal leading-[18px]',
  'text-[var(--sniptale-color-text-primary)]',
  'hover:bg-[var(--sniptale-color-surface-hover)]',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
  'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
  'data-[focus-restoration=pointer]:!outline-none',
  'disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent',
].join(' ');

function RecentImageRow(props: {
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
      aria-label={item.detail}
      onClick={() => {
        if (!item.unavailable) void props.onSelect(item.id);
      }}
      className={[
        'flex min-h-20 w-full shrink-0 items-center gap-3 rounded px-2 py-2 text-left',
        'hover:bg-[var(--sniptale-color-surface-hover)]',
        'aria-current:bg-[var(--sniptale-color-surface-hover)]',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
        'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
        'data-[focus-restoration=pointer]:!outline-none',
      ].join(' ')}
    >
      <span className="w-28 shrink-0 overflow-hidden rounded">
        <EditorStartThumbnail item={item} fallback={<ImageIcon size={20} />} />
      </span>
      <span
        className={[
          'min-w-0 flex-1 whitespace-pre-line break-words text-xs leading-5',
          'text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
        title={item.detail}
      >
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
      const action = () =>
        openRecentEditorImage({
          id,
          controller,
          isActive: () => root.current?.isConnected === true,
        });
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
  const { items, status, refresh, currentId, pendingId, failed, select } = useRecentImagePicker(
    root,
    props.onClose
  );
  const focusOwner = useFloatingFocusOwner();
  const didFocus = useRef(false);
  const hasMenuActions = Boolean(props.menuActions && props.menuActions.length > 0);
  useMenuKeyboardNavigation({
    containerRef: menuRef,
    enabled: true,
    itemSelector: DOCUMENT_MENU_ITEM_SELECTOR,
    onTabOut: (event) => {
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
    <FloatingChromePanel
      ref={root}
      dataUi="editor.recent-images.panel"
      className={[
        'absolute left-0 top-full mt-1.5 flex flex-col overflow-hidden p-1.5',
        'max-h-[min(34rem,calc(100vh-5rem))] w-[min(22rem,calc(100vw-1.5rem))]',
      ].join(' ')}
    >
      <div
        ref={menuRef}
        role="menu"
        aria-label={translate('editor.documentActions.menu')}
        className="flex min-h-0 flex-col"
      >
        {hasMenuActions ? (
          <>
            <div data-ui="editor.document-menu.actions" className="flex shrink-0 flex-col gap-0.5">
              {props.menuActions!.map((action) => (
                <div key={action.id} className="contents">
                  {action.dividerBefore ? (
                    <div
                      role="separator"
                      className="my-1 h-px bg-[var(--sniptale-color-border-soft)]"
                    />
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    data-ui={action.dataUi}
                    disabled={action.disabled}
                    onClick={() => {
                      props.onClose(!action.opensDialog);
                      action.onSelect();
                    }}
                    className={[
                      DOCUMENT_MENU_ACTION_CLASS_NAME,
                      action.danger
                        ? 'hover:text-[var(--sniptale-color-danger)] focus-visible:text-[var(--sniptale-color-danger)]'
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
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
                  </button>
                </div>
              ))}
            </div>
            <div role="separator" className="my-1.5 h-px bg-[var(--sniptale-color-border-soft)]" />
            <div className="px-2.5 py-1 text-[12px] font-medium leading-4 text-[var(--sniptale-color-text-secondary)]">
              {translate('editor.recentImages.title')}
            </div>
          </>
        ) : null}
        <div
          data-ui="editor.recent-images.scroll"
          className="flex min-h-0 flex-col gap-0.5 overflow-x-hidden overflow-y-auto"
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
              <button
                type="button"
                role="menuitem"
                className="mt-2 rounded px-2 py-1 hover:bg-[var(--sniptale-color-surface-hover)]"
                onClick={() => void refresh()}
              >
                {translate('shared.editorStart.retry')}
              </button>
            </div>
          ) : null}
          {status === 'ready' && items.length === 0 ? (
            <p className="p-3 text-xs text-[var(--sniptale-color-text-secondary)]">
              {translate('shared.editorStart.empty')}
            </p>
          ) : null}
          {items.slice(0, 12).map((item) => (
            <RecentImageRow
              key={item.id}
              item={item}
              currentId={currentId}
              pendingId={pendingId}
              onSelect={select}
            />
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
    </FloatingChromePanel>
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
        menuIndicator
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
