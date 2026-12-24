import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import { useId } from 'react';
import { GalleryModalFrame } from '../modals/frame';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Check, Shredder, Trash2 } from 'lucide-react';
import { ContentPopoverAdapter } from '@sniptale/ui/content-popover-adapter';
import { translate } from '../../../platform/i18n';
import type { GalleryDeletionRequest } from './types';
import { useDeletionMenu } from './use-deletion-menu';

export function GalleryDeletionMenu({
  request,
  contextKey,
  onClose,
}: {
  request: GalleryDeletionRequest;
  contextKey: string;
  onClose: () => void;
}) {
  const warningId = useId();
  const menu = useDeletionMenu(request, contextKey, onClose);
  const permanentDisabled = menu.pending || menu.prepared?.confirm === null;
  const trashPress = useCommandPress({
    disabled: menu.pending,
    onClick: () => {
      if (request.moveToTrash) void menu.run(request.moveToTrash);
    },
  });
  const permanentPress = useCommandPress({
    disabled: permanentDisabled,
    onClick: (event) => {
      if (event.detail <= 1) void menu.activatePermanent();
    },
  });
  if (request.inline) {
    return (
      <ContentPopoverAdapter
        isOpen
        anchorEl={request.anchor}
        popoverRef={menu.surfaceRef}
        style={menu.style}
        dataUi="gallery.deletion.notice"
        className="sniptale-compact-workspace sniptale-parameter-menu"
      >
        <div
          role="status"
          id={menu.description}
          className="px-2 py-1 text-xs leading-5 break-words"
        >
          {menu.prepared?.warning ?? translate('gallery.app.deleteChecking')}
        </div>
      </ContentPopoverAdapter>
    );
  }
  if (!request.moveToTrash) {
    return (
      <div
        onKeyDownCapture={(event) => {
          if (event.repeat && ['Enter', ' ', 'Delete'].includes(event.key)) event.preventDefault();
        }}
      >
        <ProductConfirmDialog
          dialogClassName="sniptale-compact-workspace"
          title={translate('gallery.app.permanentDelete')}
          message={menu.prepared?.warning ?? translate('gallery.app.deleteChecking')}
          confirmText={translate('gallery.app.permanentDelete')}
          cancelText={translate('common.actions.cancel')}
          confirmDisabled={!menu.prepared?.confirm || menu.pending}
          isLoading={menu.committing}
          onCancel={menu.dismiss}
          onConfirm={menu.activatePermanent}
        />
      </div>
    );
  }
  const armed = Boolean(menu.prepared?.confirm);
  if (request.intent === 'all') {
    const Icon = armed ? Check : Shredder;
    return (
      <GalleryModalFrame
        title={translate('gallery.app.deleteAll')}
        description={translate('gallery.app.deleteAllDescription')}
        maxWidthClassName="!max-w-[560px]"
        closeDisabled={menu.committing}
        onClose={menu.dismiss}
        onKeyDown={(event) => {
          if (event.repeat && ['Enter', ' '].includes(event.key)) event.preventDefault();
        }}
      >
        <div data-ui="gallery.deletion.all">
          <div className="mt-2 min-h-5 text-[13px] leading-5" id={warningId} role="status">
            {(armed ? translate('gallery.app.deleteAllWarning') : menu.prepared?.warning) ??
              (menu.pending ? translate('gallery.app.deleteChecking') : null)}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 py-3">
            <ProductActionButton
              compact
              tone="secondary"
              disabled={menu.committing}
              onClick={menu.dismiss}
            >
              {translate('common.actions.cancel')}
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="secondary"
              className="gallery-trash-danger min-w-40"
              data-confirming={armed ? 'true' : undefined}
              aria-disabled={permanentDisabled || (armed && !menu.unlocked)}
              aria-describedby={warningId}
              onClick={(event) => {
                if (event.detail > 1 || permanentDisabled || (armed && !menu.unlocked)) return;
                void menu.activatePermanent();
              }}
            >
              <Icon key={String(armed)} aria-hidden="true" size={16} />
              {translate(armed ? 'gallery.app.confirmDeleteAll' : 'gallery.app.permanentDelete')}
            </ProductActionButton>
            <ProductActionButton
              compact
              disabled={menu.pending}
              onClick={() => {
                if (request.moveToTrash) void menu.run(request.moveToTrash);
              }}
            >
              <Trash2 aria-hidden="true" size={16} />
              {translate('gallery.app.moveToTrash')}
            </ProductActionButton>
          </div>
        </div>
      </GalleryModalFrame>
    );
  }
  const itemLayout =
    'flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-[var(--sniptale-control-radius)] ' +
    'px-2.5 py-1.5 text-left text-[13px] leading-[18px] font-medium transition-colors ' +
    'hover:bg-[var(--sniptale-color-surface-hover)] focus-visible:outline-none ' +
    'focus-visible:ring-1 focus-visible:ring-[var(--sniptale-control-focus-edge)] ' +
    'aria-disabled:cursor-not-allowed aria-disabled:opacity-50';
  return (
    <ContentPopoverAdapter
      isOpen
      anchorEl={request.anchor}
      popoverRef={menu.surfaceRef}
      style={menu.style}
      dataUi="gallery.deletion.menu"
      className="sniptale-compact-workspace sniptale-parameter-menu"
    >
      <div role="menu" aria-label={translate('common.actions.delete')}>
        <button
          type="button"
          role="menuitem"
          className={`${itemLayout} text-[var(--sniptale-color-text-primary)]`}
          aria-disabled={menu.pending}
          data-command-press=""
          data-pressing={trashPress.pressed ? 'true' : undefined}
          {...trashPress.props}
        >
          <span className="sniptale-command-content">
            <Trash2 aria-hidden="true" className="h-4 w-4 shrink-0" />
            {translate('gallery.app.moveToTrash')}
          </span>
        </button>
        <div
          role="separator"
          className="my-1 border-t border-[var(--sniptale-color-border-soft)]"
        />
        <button
          type="button"
          role="menuitem"
          className={`${itemLayout} gallery-trash-danger ${
            armed
              ? 'bg-[color-mix(in_srgb,var(--sniptale-color-danger)_10%,transparent)] font-semibold'
              : ''
          }`}
          aria-disabled={permanentDisabled}
          aria-describedby={menu.prepared || menu.pending ? warningId : undefined}
          data-command-press=""
          data-pressing={permanentPress.pressed ? 'true' : undefined}
          {...permanentPress.props}
        >
          <span className="sniptale-command-content">
            <Shredder aria-hidden="true" className="h-4 w-4 shrink-0" />
            {translate(
              armed ? 'gallery.app.confirmPermanentDelete' : 'gallery.app.permanentDelete'
            )}
          </span>
        </button>
      </div>
      {menu.prepared || menu.pending ? (
        <p
          id={warningId}
          role="status"
          className="mt-1 select-text rounded-[var(--sniptale-control-radius)] border-t
            border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-muted)]
            px-2.5 py-2 text-[12px] leading-[18px] text-[var(--sniptale-color-text-secondary)]"
        >
          {menu.prepared?.warning ?? translate('gallery.app.deleteChecking')}
        </p>
      ) : null}
    </ContentPopoverAdapter>
  );
}
