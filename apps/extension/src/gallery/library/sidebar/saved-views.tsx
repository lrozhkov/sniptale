import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { InspectorFieldClear } from '../../../ui/compact-inspector-controls/text-field';
import { ArrowDown, ArrowUp, Check, CopyPlus, Save, Trash2, X } from 'lucide-react';
import {
  GallerySavedViewError,
  MAX_GALLERY_SAVED_VIEW_NAME_LENGTH,
} from '../../../composition/persistence/gallery-saved-views';
import { translate } from '../../../platform/i18n';
import type { FolderFilter } from '../types';
import type { GallerySidebarProps } from './types';

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

function findSavedViewRow(container: HTMLElement | null, viewId: string): HTMLElement | null {
  if (!container) return null;
  for (const row of container.querySelectorAll<HTMLElement>('[data-saved-view-id]')) {
    if (row.getAttribute('data-saved-view-id') === viewId) return row;
  }
  return null;
}

export function GallerySavedViewRows(
  props: Pick<
    GallerySidebarProps,
    'activeSavedView' | 'onDeleteSavedView' | 'onMoveSavedView' | 'onSavedViewSelect' | 'savedViews'
  > & { folder: FolderFilter }
) {
  const listRef = useRef<HTMLDivElement>(null);
  const pendingMoveFocusRef = useRef<{
    direction: 'up' | 'down';
    fromIndex: number;
    viewId: string;
  } | null>(null);
  const pendingRevealFocusIdRef = useRef<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(5);
  const views = (props.savedViews ?? []).filter((view) => view.folderFilter === props.folder);
  const activeIndex = views.findIndex((view) => view.id === props.activeSavedView?.id);
  const limit = activeIndex >= visibleCount ? visibleCount - 1 : visibleCount;
  const more = views.length > visibleCount;

  useLayoutEffect(() => {
    const revealId = pendingRevealFocusIdRef.current;
    if (revealId) {
      pendingRevealFocusIdRef.current = null;
      findSavedViewRow(listRef.current, revealId)
        ?.querySelector<HTMLButtonElement>('[data-saved-view-select]')
        ?.focus();
    }

    const pendingMove = pendingMoveFocusRef.current;
    if (!pendingMove) return;
    const nextIndex = views.findIndex((view) => view.id === pendingMove.viewId);
    if (nextIndex === -1) {
      pendingMoveFocusRef.current = null;
      return;
    }
    if (nextIndex === pendingMove.fromIndex) return;
    pendingMoveFocusRef.current = null;

    const activeElement = document.activeElement;
    const canRestore =
      !activeElement ||
      activeElement === document.body ||
      Boolean(listRef.current?.contains(activeElement));
    if (!canRestore) return;

    const row = findSavedViewRow(listRef.current, pendingMove.viewId);
    if (!row) {
      listRef.current?.querySelector<HTMLButtonElement>('.gallery-saved-views-more')?.focus();
      return;
    }

    const sameButton = row.querySelector<HTMLButtonElement>(
      `[data-saved-view-action="${pendingMove.direction}"]`
    );
    const oppositeDirection = pendingMove.direction === 'up' ? 'down' : 'up';
    const oppositeButton = row.querySelector<HTMLButtonElement>(
      `[data-saved-view-action="${oppositeDirection}"]`
    );
    const selectButton = row.querySelector<HTMLButtonElement>('[data-saved-view-select]');
    const target =
      (sameButton && !sameButton.disabled ? sameButton : null) ??
      (oppositeButton && !oppositeButton.disabled ? oppositeButton : null) ??
      selectButton;
    target?.focus();
  });

  if (views.length === 0) return null;
  return (
    <div
      ref={listRef}
      className="ml-3 space-y-0.5 border-l border-[var(--sniptale-color-border-subtle)] pl-2.5"
      onBlurCapture={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          pendingMoveFocusRef.current = null;
        }
      }}
    >
      {views.map((view, index) => {
        if (index >= limit && index !== activeIndex) return null;
        const active = props.activeSavedView?.id === view.id;
        return (
          <div
            key={view.id}
            data-saved-view-id={view.id}
            className={cx(
              'group relative h-8 rounded-[4px] border text-[13px] leading-[18px] transition-colors',
              active
                ? [
                    'border-transparent',
                    'bg-[var(--sniptale-color-surface-hover)]',
                    'text-[var(--sniptale-color-text-primary-strong)]',
                    'shadow-[inset_0_0_0_1px_var(--sniptale-color-border-subtle)]',
                  ].join(' ')
                : [
                    'border-transparent',
                    'text-[var(--sniptale-color-text-secondary)]',
                    'hover:bg-[var(--sniptale-color-surface-hover)]',
                    'hover:text-[var(--sniptale-color-text-primary)]',
                  ].join(' ')
            )}
          >
            <button
              type="button"
              data-saved-view-select=""
              aria-pressed={active}
              onClick={() => props.onSavedViewSelect?.(view.id)}
              className="flex h-full w-full min-w-0 items-center truncate rounded-[4px] px-2
                text-left font-medium outline-none transition-[padding]
                group-hover:pr-[96px] group-focus-within:pr-[96px]
                focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--sniptale-color-text-primary)]"
              title={view.name}
            >
              <span className="truncate">{view.name}</span>
            </button>
            <div
              className="pointer-events-none absolute inset-y-0 right-1 flex items-center opacity-0
                transition-opacity group-hover:pointer-events-auto group-hover:opacity-100
                group-focus-within:pointer-events-auto group-focus-within:opacity-100"
            >
              <SavedViewRowAction
                action="up"
                disabled={index === 0}
                icon={ArrowUp}
                label={translate('gallery.app.savedViewMoveUp')}
                onClick={(event) => {
                  pendingMoveFocusRef.current =
                    event.detail === 0
                      ? { direction: 'up', fromIndex: index, viewId: view.id }
                      : null;
                  props.onMoveSavedView?.(view.id, 'up');
                }}
                viewName={view.name}
              />
              <SavedViewRowAction
                action="down"
                disabled={index === views.length - 1}
                icon={ArrowDown}
                label={translate('gallery.app.savedViewMoveDown')}
                onClick={(event) => {
                  pendingMoveFocusRef.current =
                    event.detail === 0
                      ? { direction: 'down', fromIndex: index, viewId: view.id }
                      : null;
                  props.onMoveSavedView?.(view.id, 'down');
                }}
                viewName={view.name}
              />
              <SavedViewRowAction
                danger
                icon={Trash2}
                label={translate('gallery.app.savedViewDelete')}
                onClick={() => {
                  pendingMoveFocusRef.current = null;
                  props.onDeleteSavedView?.(view);
                }}
                viewName={view.name}
              />
            </div>
          </div>
        );
      })}
      {more ? (
        <ProductActionButton
          tone="secondary"
          data-command-chrome="true"
          compact
          type="button"
          className="gallery-saved-views-more w-full !justify-start"
          onClick={(event) => {
            if (event.detail === 0) {
              const firstRevealed = views.find(
                (_, index) => index >= limit && index !== activeIndex
              );
              pendingRevealFocusIdRef.current = firstRevealed?.id ?? null;
            }
            setVisibleCount((current) => current + 5);
          }}
        >
          {translate('gallery.app.savedViewShowMore')}
          <span className="tabular-nums">· {views.length - visibleCount}</span>
        </ProductActionButton>
      ) : null}
    </div>
  );
}

function SavedViewRowAction(props: {
  action?: 'up' | 'down';
  danger?: boolean;
  disabled?: boolean;
  icon: typeof ArrowUp;
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  viewName: string;
}) {
  const Icon = props.icon;
  return (
    <ProductActionButton
      tone="secondary"
      data-command-chrome="true"
      data-danger={props.danger || undefined}
      data-saved-view-action={props.action}
      compact
      type="button"
      disabled={props.disabled}
      onClick={(event) => {
        if (event.detail > 0) event.currentTarget.blur();
        props.onClick(event);
      }}
      aria-label={`${props.label} ${props.viewName}`}
      title={props.label}
      className="sniptale-library-utility gallery-saved-view-action h-8 w-8 shrink-0"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </ProductActionButton>
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof GallerySavedViewError) {
    if (error.code === 'conflict') return translate('gallery.app.savedViewNameConflict');
    if (error.code === 'limit') return translate('gallery.app.savedViewLimit');
    if (error.code === 'not-found') return translate('gallery.app.savedViewNotFound');
  }
  return translate('gallery.app.savedViewSaveFailed');
}

export function GallerySavedViewActions(
  props: GallerySidebarProps & { hasFacetedFilters: boolean }
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const canCreate = props.activeSavedView === null && props.hasFacetedFilters;
  const canUpdate = props.activeSavedView !== null && props.isSavedViewDirty;

  const save = async () => {
    if (!name.trim() || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      await props.onCreateSavedView?.(name);
      setName('');
      setIsCreating(false);
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      {isCreating && (canCreate || canUpdate) ? (
        <div
          className="order-last w-full basis-full space-y-1.5 rounded-[6px] border
          border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)] p-1.5"
        >
          <div className="flex h-8 items-center gap-1.5">
            <div className="sniptale-text-value min-w-0 flex-1" data-framed>
              <ProductInput
                ref={inputRef}
                autoFocus
                value={name}
                maxLength={MAX_GALLERY_SAVED_VIEW_NAME_LENGTH}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'Enter') void save();
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    triggerRef.current?.focus();
                    setIsCreating(false);
                    setError(null);
                  }
                }}
                aria-label={translate('gallery.app.savedViewName')}
                invalid={Boolean(error)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                placeholder={translate('gallery.app.savedViewName')}
              />
              {name.length > 0 ? (
                <InspectorFieldClear
                  label={translate('gallery.app.savedViewName')}
                  target={inputRef}
                />
              ) : null}
            </div>
            <ProductActionButton
              tone={name.trim() ? 'primary' : 'secondary'}
              compact
              type="button"
              disabled={!name.trim() || isSaving}
              onClick={() => void save()}
              aria-label={translate('gallery.app.savedViewConfirm')}
              title={translate('gallery.app.savedViewConfirm')}
              className="h-8 w-8 shrink-0"
            >
              <Check className="h-4 w-4" aria-hidden="true" />
            </ProductActionButton>
            <ProductActionButton
              tone="secondary"
              compact
              data-command-chrome="true"
              type="button"
              onClick={() => {
                triggerRef.current?.focus();
                setIsCreating(false);
                setError(null);
              }}
              aria-label={translate('common.actions.cancel')}
              title={translate('common.actions.cancel')}
              className="sniptale-dismiss-button h-8 w-8 shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </ProductActionButton>
          </div>
          {error ? (
            <p
              id={errorId}
              role="alert"
              className="px-1 text-xs leading-4 text-[var(--sniptale-color-danger)]"
            >
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      {canUpdate && props.onCreateSavedView && props.hasFacetedFilters && (
        <ProductActionButton
          compact
          tone="secondary"
          className="size-8 shrink-0"
          title={translate('gallery.app.savedViewSaveAs')}
          aria-label={translate('gallery.app.savedViewSaveAs')}
          aria-expanded={isCreating}
          onClick={(event) => {
            triggerRef.current = event.currentTarget;
            setError(null);
            setIsCreating(!isCreating);
          }}
        >
          <CopyPlus size={16} aria-hidden="true" />
        </ProductActionButton>
      )}
      {canCreate || canUpdate ? (
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          title={canUpdate ? translate('gallery.app.savedViewUpdate') : undefined}
          aria-expanded={canCreate ? isCreating : undefined}
          onClick={(event) => {
            triggerRef.current = event.currentTarget;
            if (canUpdate) {
              setError(null);
              void props.onUpdateSavedView?.().catch((updateError: unknown) => {
                setError(errorMessage(updateError));
              });
            } else {
              setIsCreating((current) => !current);
              setError(null);
            }
          }}
          className="min-w-0 flex-1 gap-1 !px-1"
        >
          {!canUpdate && <Save className="h-4 w-4" aria-hidden="true" />}
          <span className="truncate">
            {canUpdate
              ? translate('gallery.app.savedViewUpdate')
              : translate('gallery.app.savedViewSave')}
          </span>
        </ProductActionButton>
      ) : null}
      {!isCreating && error ? (
        <p
          role="alert"
          className="basis-full px-1 text-xs leading-4 text-[var(--sniptale-color-danger)]"
        >
          {error}
        </p>
      ) : null}
    </>
  );
}
