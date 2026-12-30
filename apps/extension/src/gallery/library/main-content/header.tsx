import { useCommandPress } from '@sniptale/ui/control-language/press';
import { ApplicationMark } from '../../../ui/application-mark';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { GalleryKeyboardHelpDialog } from './keyboard-help';
import type { GalleryDeletionOpening } from '../deletion/types';
import {
  useEffect,
  useRef,
  useState,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  AlignJustify,
  Download,
  Grid2X2,
  Globe2,
  Menu,
  Keyboard,
  Trash,
  ImagePlus,
  ArrowLeft,
  LayoutGrid,
  ShieldAlert,
  Trash2,
  ArchiveRestore,
} from 'lucide-react';
import type { StorageEstimateInfo } from '../../../features/media-hub/storage-capacity';
import { translate } from '../../../platform/i18n';
import { formatBytes } from '../../../platform/i18n/format-bytes';
import {
  ProductDropdownMenu,
  ProductDropdownSectionLabel,
} from '@sniptale/ui/product-menus/dropdown';
import { useMenuKeyboardNavigation } from '@sniptale/ui/floating-interactions/toolbar-navigation';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import type { GalleryViewMode } from '../types';
import type { GalleryMainContentProps } from './types';
import { GalleryHeaderSearchField, type GallerySearchNavigation } from './header-search';

function cx(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

const galleryDangerBannerButtonClassName = 'shrink-0';

const viewModeButtonClassName = [
  'sniptale-library-view-mode inline-flex h-8 w-8 shrink-0 items-center justify-center',
  'rounded-[4px] leading-none transition-colors',
].join(' ');

interface GalleryHeaderStorageProps {
  trashMode?: boolean;
  onTrashModeChange?: (active: boolean) => void;
  activeStorageBarClass: string;
  importTriggerRef: RefObject<HTMLButtonElement | null>;
  mediaImportTriggerRef: RefObject<HTMLButtonElement | null>;
  webSnapshotImportTriggerRef?: RefObject<HTMLButtonElement | null>;
  isBusy: boolean;
  onDeleteAll: (opening?: GalleryDeletionOpening) => void;
  onExportBackup: () => void;
  onImportBackupClick: () => void;
  onImportMediaClick: () => void;
  onImportWebSnapshotClick?: () => void;
  storageInfo: StorageEstimateInfo | null;
}

function GalleryStorageMenuAction(props: {
  buttonRef?: RefObject<HTMLButtonElement | null>;
  danger?: boolean;
  disabled: boolean;
  icon: typeof Download;
  label: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  const Icon = props.icon;
  const press = useCommandPress({ disabled: props.disabled, onClick: props.onClick });

  return (
    <button
      {...press.props}
      data-command-press=""
      data-pressing={press.pressed ? 'true' : undefined}
      ref={props.buttonRef}
      type="button"
      role="menuitem"
      disabled={props.disabled}
      className={cx(
        `flex h-9 w-full items-center gap-1.5 rounded-[4px] px-2 text-left text-[13px] leading-[18px]
          transition-colors`,
        props.danger
          ? 'gallery-trash-danger hover:bg-[var(--sniptale-color-danger-soft)]'
          : [
              'text-[var(--sniptale-color-text-secondary)]',
              'hover:bg-[var(--sniptale-color-surface-canvas)]',
              'hover:text-[var(--sniptale-color-text-primary)]',
            ].join(' '),
        'disabled:cursor-not-allowed disabled:opacity-50'
      )}
    >
      <span className="sniptale-command-content">
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{props.label}</span>
      </span>
    </button>
  );
}

function getStoragePresentation(storageInfo: StorageEstimateInfo | null) {
  const hasQuota = Boolean(storageInfo && storageInfo.quota > 0);
  const unavailable = translate('gallery.app.storageUnavailable');
  const used = storageInfo ? formatBytes(storageInfo.usage) : unavailable;
  const available = hasQuota ? formatBytes(storageInfo?.remaining ?? 0) : unavailable;
  const usage = hasQuota ? `${used} / ${formatBytes(storageInfo?.quota ?? 0)}` : unavailable;
  const ratio = hasQuota ? Math.min(1, Math.max(0, storageInfo?.usageRatio ?? 0)) : 0;
  const title = hasQuota
    ? `${translate('gallery.app.storageUsed')}: ${used} · ${translate(
        'gallery.app.storageAvailable'
      )}: ${available}`
    : `${translate('gallery.app.storageTitle')}: ${unavailable}`;

  return { available, ratio, title, usage, used };
}

function useGalleryStorageMenu() {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        rootRef.current?.querySelector('button')?.focus({ preventScroll: true });
        setIsOpen(false);
      }
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  const closeAndRun = (action: () => void) => {
    rootRef.current?.querySelector('button')?.focus({ preventScroll: true });
    setIsOpen(false);
    action();
  };

  return { closeAndRun, isOpen, rootRef, setIsOpen };
}

function GalleryStorageSummary(props: ReturnType<typeof getStoragePresentation>) {
  return (
    <div title={props.title} className="grid grid-cols-2 gap-2 px-2.5 pb-2 pt-1">
      {[
        [translate('gallery.app.storageUsed'), props.used],
        [translate('gallery.app.storageAvailable'), props.available],
      ].map(([label, value]) => (
        <div key={label}>
          <div
            className={[
              'text-[12px] leading-4 font-normal',
              'text-[var(--sniptale-color-text-muted)]',
            ].join(' ')}
          >
            {label}
          </div>
          <div className="mt-0.5 text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]">
            {value}
          </div>
        </div>
      ))}
    </div>
  );
}

function GalleryStorageMenu(
  props: GalleryHeaderStorageProps & {
    onHelp: () => void;
    closeAndRun: (action: () => void) => void;
    presentation: ReturnType<typeof getStoragePresentation>;
  }
) {
  const itemsRef = useRef<HTMLDivElement>(null);
  useMenuKeyboardNavigation({
    containerRef: itemsRef,
    enabled: true,
    itemSelector: 'button[role="menuitem"]:not(:disabled)',
    autoFocusFirst: true,
  });

  return (
    <ProductDropdownMenu
      variant="commands"
      data-ui="gallery.header.storage-menu"
      className="absolute right-0 top-[calc(100%+0.375rem)] z-50 w-72"
    >
      <div
        role="menu"
        aria-label={translate('gallery.app.storageTools')}
        ref={itemsRef}
        onFocus={(event) => event.target.scrollIntoView?.({ block: 'nearest' })}
      >
        <GalleryStorageSummary {...props.presentation} />
        {props.presentation.ratio >= 0.25 && (
          <div
            data-ui="gallery.header.storage-progress"
            className="mx-2.5 mb-2 h-1 overflow-hidden rounded-full bg-[var(--sniptale-color-surface-canvas)]"
            aria-hidden="true"
          >
            <div
              className={cx('h-full', props.activeStorageBarClass)}
              style={{ width: Math.round(props.presentation.ratio * 100) + '%' }}
            />
          </div>
        )}
        <div className="border-t border-[var(--sniptale-color-border-soft)] pt-1.5">
          {!props.trashMode && (
            <>
              <ProductDropdownSectionLabel>
                {translate('gallery.app.importSection')}
              </ProductDropdownSectionLabel>
              <GalleryStorageMenuAction
                buttonRef={props.mediaImportTriggerRef}
                disabled={props.isBusy}
                icon={ImagePlus}
                label={translate('gallery.app.importMediaFiles')}
                onClick={() => props.closeAndRun(props.onImportMediaClick)}
              />
              {props.onImportWebSnapshotClick ? (
                <GalleryStorageMenuAction
                  {...(props.webSnapshotImportTriggerRef
                    ? { buttonRef: props.webSnapshotImportTriggerRef }
                    : {})}
                  disabled={props.isBusy}
                  icon={Globe2}
                  label={translate('gallery.app.importWebSnapshot')}
                  onClick={() => props.closeAndRun(() => props.onImportWebSnapshotClick?.())}
                />
              ) : null}
              <ProductDropdownSectionLabel>
                {translate('gallery.app.selectionBackup')}
              </ProductDropdownSectionLabel>
              <GalleryStorageMenuAction
                disabled={props.isBusy}
                icon={Download}
                label={translate('gallery.app.exportBackup')}
                onClick={() => props.closeAndRun(props.onExportBackup)}
              />
              <GalleryStorageMenuAction
                buttonRef={props.importTriggerRef}
                disabled={props.isBusy}
                icon={ArchiveRestore}
                label={translate('gallery.app.importBackup')}
                onClick={() => props.closeAndRun(props.onImportBackupClick)}
              />
            </>
          )}
          <ProductDropdownSectionLabel>
            {translate('gallery.app.title')}
          </ProductDropdownSectionLabel>
          {props.onTrashModeChange && (
            <GalleryStorageMenuAction
              disabled={props.isBusy}
              icon={props.trashMode ? ArrowLeft : Trash2}
              label={translate(
                props.trashMode ? 'gallery.app.returnToLibrary' : 'gallery.app.trashTitle'
              )}
              onClick={() => props.closeAndRun(() => props.onTrashModeChange?.(!props.trashMode))}
            />
          )}
          <GalleryStorageMenuAction
            disabled={false}
            icon={Keyboard}
            label={translate('gallery.keyboard.title')}
            onClick={() => props.closeAndRun(props.onHelp)}
          />
          {!props.trashMode && (
            <>
              <div
                role="separator"
                data-ui="gallery.header.storage-menu-danger-separator"
                className="mx-2.5 my-1.5 border-t border-[var(--sniptale-color-border-soft)]"
              />
              <GalleryStorageMenuAction
                danger
                disabled={props.isBusy}
                icon={Trash}
                label={translate('gallery.app.deleteAll')}
                onClick={(event) => {
                  const anchor =
                    event.currentTarget
                      .closest('[data-ui="gallery.header.storage"]')
                      ?.querySelector<HTMLButtonElement>('button') ?? null;
                  const keyboard = event.detail === 0;
                  props.closeAndRun(() => props.onDeleteAll({ anchor, keyboard, intent: 'all' }));
                }}
              />
            </>
          )}
        </div>
        {props.isBusy ? (
          <div
            className="px-2.5 pb-1 pt-2 text-xs text-[var(--sniptale-color-text-secondary)]"
            aria-live="polite"
          >
            {translate('gallery.app.backupOperationRunning')}
          </div>
        ) : null}
      </div>
    </ProductDropdownMenu>
  );
}

export function GalleryHeaderStorage(props: GalleryHeaderStorageProps) {
  const menu = useGalleryStorageMenu();
  const presentation = getStoragePresentation(props.storageInfo);
  const [helpOpen, setHelpOpen] = useState(false);

  return (
    <div
      ref={menu.rootRef}
      className="relative shrink-0"
      data-ui="gallery.header.storage"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          menu.setIsOpen(false);
      }}
    >
      <ProductActionButton
        tone="primary"
        compact
        type="button"
        data-primary-menu=""
        aria-expanded={menu.isOpen}
        aria-haspopup="menu"
        aria-label={translate('gallery.app.storageTools')}
        title={translate('gallery.app.storageTools')}
        onClick={() => menu.setIsOpen((value) => !value)}
        className="sniptale-btn h-8 w-8 !min-w-8 !p-0"
      >
        <Menu size={16} aria-hidden="true" />
      </ProductActionButton>
      {menu.isOpen && (
        <GalleryStorageMenu
          {...props}
          closeAndRun={menu.closeAndRun}
          presentation={presentation}
          onHelp={() => setHelpOpen(true)}
        />
      )}
      {helpOpen && (
        <GalleryKeyboardHelpDialog
          onClose={() => {
            setHelpOpen(false);
            menu.rootRef.current?.querySelector('button')?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}

function GalleryHeaderSortControl(
  props: Pick<GalleryMainContentProps, 'folderFilter' | 'onSortModeChange' | 'sortMode'>
) {
  return (
    <ProductSelect<GalleryMainContentProps['sortMode']>
      aria-label={translate('gallery.app.sortLabel')}
      value={props.sortMode}
      onChange={props.onSortModeChange}
      controlSize="sm"
      containerClassName="w-[10.5rem] shrink-0"
      menuClassName="sniptale-parameter-menu"
      className="!h-8 !min-h-8 w-full"
      options={[
        { value: 'newest', label: translate('gallery.app.sortNewest') },
        { value: 'oldest', label: translate('gallery.app.sortOldest') },
        { value: 'name-asc', label: translate('gallery.app.sortNameAsc') },
        { value: 'name-desc', label: translate('gallery.app.sortNameDesc') },
        ...(props.folderFilter === 'scenario' && props.sortMode !== 'size-desc'
          ? []
          : [{ value: 'size-desc' as const, label: translate('gallery.app.sortSizeDesc') }]),
        { value: 'recently-modified', label: translate('gallery.app.sortRecentlyModified') },
      ]}
    />
  );
}

function GalleryViewModeButton(props: {
  active: boolean;
  icon: typeof AlignJustify;
  label: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  const Icon = props.icon;

  return (
    <ProductActionButton
      tone="secondary"
      compact
      type="button"
      aria-pressed={props.active}
      data-command-chrome="true"
      title={props.label}
      aria-label={props.label}
      onClick={props.onClick}
      className={cx(
        viewModeButtonClassName,
        props.active
          ? 'text-[var(--sniptale-color-text-primary)]'
          : [
              'text-[var(--sniptale-color-text-secondary)]',
              'hover:text-[var(--sniptale-color-text-primary)]',
            ].join(' ')
      )}
      data-ui={`gallery.header.view-mode.${props.label}`}
    >
      <span className="flex h-4 w-4 items-center justify-center" aria-hidden="true">
        <Icon className="block h-[15px] w-[15px]" />
      </span>
    </ProductActionButton>
  );
}

function GalleryViewModeToggle(props: {
  onViewModeChange: GalleryMainContentProps['onViewModeChange'];
  viewMode: GalleryViewMode;
}) {
  return (
    <div
      aria-label={translate('gallery.app.viewModeLabel')}
      role="group"
      data-ui="gallery.header.view-mode"
      className="flex h-8 shrink-0 items-center gap-0.5 rounded-[4px] border
        border-[var(--sniptale-color-border-soft)] px-0.5"
    >
      <GalleryViewModeButton
        active={props.viewMode === 'list'}
        icon={AlignJustify}
        label={translate('gallery.app.viewModeList')}
        onClick={() => props.onViewModeChange('list')}
      />
      <GalleryViewModeButton
        active={props.viewMode === 'compact-grid'}
        icon={Grid2X2}
        label={translate('gallery.app.viewModeCompactGrid')}
        onClick={() => props.onViewModeChange('compact-grid')}
      />
      <GalleryViewModeButton
        active={props.viewMode === 'large-grid'}
        icon={LayoutGrid}
        label={translate('gallery.app.viewModeLargeGrid')}
        onClick={() => props.onViewModeChange('large-grid')}
      />
    </div>
  );
}

function GalleryHeaderControls(
  props: Pick<
    GalleryMainContentProps,
    | 'folderFilter'
    | 'onSearchChange'
    | 'onSortModeChange'
    | 'onViewModeChange'
    | 'search'
    | 'sortMode'
    | 'trashMode'
    | 'viewMode'
  > &
    GalleryHeaderStorageProps & {
      onSearchCommit: (value: string) => void;
      searchNavigation?: GallerySearchNavigation;
    }
) {
  return (
    <div
      className="flex min-w-0 w-full flex-nowrap items-center gap-2"
      data-ui="gallery.header.controls"
    >
      <GalleryHeaderSearchField
        {...(props.searchNavigation ? { searchNavigation: props.searchNavigation } : {})}
        folderFilter={props.folderFilter}
        trashMode={Boolean(props.trashMode)}
        search={props.search}
        onSearchChange={props.onSearchChange}
        onSearchCommit={props.onSearchCommit}
      />
      <GalleryHeaderSortControl
        folderFilter={props.trashMode ? 'all' : props.folderFilter}
        sortMode={props.sortMode}
        onSortModeChange={props.onSortModeChange}
      />
      <GalleryViewModeToggle viewMode={props.viewMode} onViewModeChange={props.onViewModeChange} />
      <GalleryHeaderStorage {...props} />
    </div>
  );
}

export function GalleryHeaderBanner(
  props: Pick<GalleryMainContentProps, 'banner' | 'onBannerDismiss'>
) {
  const { banner, onBannerDismiss } = props;
  if (!banner) {
    return null;
  }

  return (
    <div
      className="mt-3 flex flex-wrap items-center gap-3 rounded-[4px]
        border border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_34%,var(--sniptale-color-border-soft)_66%)]
        bg-[color:color-mix(in_srgb,var(--sniptale-color-danger-soft)_66%,var(--sniptale-color-surface-panel)_34%)]
        px-4 py-3 text-sm
        text-[color:color-mix(in_srgb,var(--sniptale-color-danger)_76%,var(--sniptale-color-text-primary)_24%)]"
    >
      <ShieldAlert className="h-4 w-4" />
      <span className="flex-1">{banner}</span>
      <ProductActionButton
        tone="secondary"
        compact
        type="button"
        onClick={onBannerDismiss}
        className={galleryDangerBannerButtonClassName}
      >
        {translate('common.actions.close')}
      </ProductActionButton>
    </div>
  );
}

export function GalleryHeader(
  props: Pick<
    GalleryMainContentProps,
    | 'folderFilter'
    | 'onSearchChange'
    | 'onSortModeChange'
    | 'onViewModeChange'
    | 'search'
    | 'sortMode'
    | 'trashMode'
    | 'viewMode'
  > &
    GalleryHeaderStorageProps & {
      onSearchCommit: (value: string) => void;
      searchNavigation?: GallerySearchNavigation;
      titleAction?: ReactNode;
    }
) {
  return (
    <header
      aria-busy={props.isBusy}
      className="relative z-30 flex min-h-12 shrink-0 items-start gap-2 py-2"
    >
      <div
        className="flex h-8 w-[var(--gallery-rail-width)] min-w-0 shrink-0 items-center px-3"
        data-ui="gallery.header.segment"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[var(--sniptale-color-accent-emphasis)]">
            {props.trashMode ? (
              <Trash2 className="h-[22px] w-[22px]" aria-hidden="true" />
            ) : (
              <ApplicationMark name="library" size={22} />
            )}
          </span>
          <h1 className="truncate text-[14px] leading-5 font-semibold text-[var(--sniptale-color-text-primary)]">
            {translate(props.trashMode ? 'gallery.app.trashTitle' : 'gallery.app.title')}
          </h1>
          {props.titleAction}
        </div>
      </div>
      <div
        className="flex min-w-0 flex-1 flex-col items-start gap-2"
        data-ui="gallery.header.workspace"
      >
        <GalleryHeaderControls {...props} />
      </div>
    </header>
  );
}
