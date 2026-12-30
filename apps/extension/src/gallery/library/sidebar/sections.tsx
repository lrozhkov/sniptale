import { useContext } from 'react';
import { GalleryFolderContext } from '../folders/navigation';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { translate } from '../../../platform/i18n';
import { SearchField } from '../../../ui/compact-inspector-controls/row-controls';
import type { GallerySidebarProps } from './types';
import {
  readGalleryFacetDisclosurePreferences,
  writeGalleryFacetDisclosurePreferences,
} from './disclosure-preferences';
import { GallerySavedViewActions } from './saved-views';
export { GalleryFolderList } from './folder-list';

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

const facetOptionRowClassName = [
  'relative flex h-8 cursor-pointer items-center gap-2 rounded-[4px] border border-transparent px-1.5',
  'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset',
  'has-[:focus-visible]:ring-[var(--sniptale-color-focus-ring)]',
].join(' ');

const facetSummaryClassName = [
  'flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-[4px] px-2 ' +
    'transition-colors [&::-webkit-details-marker]:hidden',
  'hover:bg-[var(--sniptale-color-surface-hover)]',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  'focus-visible:outline-[var(--sniptale-color-accent)]',
].join(' ');

function getFacetTitle(id: GallerySidebarProps['facets'][number]['id']): string {
  const titles = {
    created: translate('gallery.app.facetTitle.created'),
    status: translate('gallery.app.facetTitle.status'),
    tags: translate('gallery.app.facetTitle.tags'),
    format: translate('gallery.app.facetTitle.format'),
    size: translate('gallery.app.facetTitle.size'),
    resolution: translate('gallery.app.facetTitle.resolution'),
    duration: translate('gallery.app.facetTitle.duration'),
    source: translate('gallery.app.facetTitle.source'),
    updated: translate('gallery.app.facetTitle.updated'),
  };
  return titles[id];
}

function getStatusValues(scope: GallerySidebarProps['scope']): string[] {
  if (scope === 'library') return ['library'];
  if (scope === 'temporary') return ['temporary'];
  return ['library', 'temporary'];
}

function toggleStatusValue(scope: GallerySidebarProps['scope'], value: string) {
  const selected = getStatusValues(scope);
  const next = selected.includes(value)
    ? selected.filter((candidate) => candidate !== value)
    : [...selected, value];
  if (next.length !== 1) return 'all' as const;
  return next[0] === 'library' ? ('library' as const) : ('temporary' as const);
}

function GalleryFacetOptionRow(props: {
  checked: boolean;
  count: number;
  disabled?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <label
      aria-disabled={props.disabled || undefined}
      className={cx(
        facetOptionRowClassName,
        props.disabled ? 'cursor-default opacity-55' : 'group/facet-row'
      )}
    >
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={props.onChange}
        className="sr-only"
      />
      <span
        aria-hidden="true"
        className={cx(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors',
          props.checked
            ? [
                'border-[var(--sniptale-color-text-primary)]',
                'bg-[var(--sniptale-color-text-primary)]',
                'text-[var(--sniptale-color-surface-panel)]',
              ].join(' ')
            : 'border-[var(--sniptale-color-border-strong)] bg-[var(--sniptale-color-surface-input)]'
        )}
      >
        {props.checked ? <Check className="h-3 w-3" strokeWidth={2.5} /> : null}
      </span>
      <span
        className={cx(
          'min-w-0 flex-1 truncate text-[13px] leading-[18px] transition-colors',
          'group-hover/facet-row:text-[var(--sniptale-color-text-primary)]',
          props.checked
            ? 'font-medium text-[var(--sniptale-color-text-primary)]'
            : 'font-normal text-[var(--sniptale-color-text-secondary)]'
        )}
      >
        {props.label}
      </span>
      <span
        className={cx(
          'w-7 shrink-0 text-right text-xs leading-4 tabular-nums transition-colors',
          props.checked
            ? 'font-medium text-[var(--sniptale-color-text-primary)]'
            : 'font-normal text-[var(--sniptale-color-text-muted)]'
        )}
      >
        {props.count}
      </span>
    </label>
  );
}

function GalleryFacetSection(props: {
  facet: GallerySidebarProps['facets'][number];
  isOpen: boolean;
  onClear?: () => void;
  onOpenChange: (open: boolean) => void;
  onToggle: (value: string) => void;
  selected: string[];
}) {
  const [search, setSearch] = useState('');
  const [wasSearchable, setWasSearchable] = useState(props.facet.searchable);
  if (wasSearchable !== props.facet.searchable) {
    setWasSearchable(props.facet.searchable);
    if (!props.facet.searchable && search) setSearch('');
  }
  const normalizedSearch = props.facet.searchable ? search.trim().toLowerCase() : '';
  const options = props.facet.options.filter((option) =>
    option.label.toLowerCase().includes(normalizedSearch)
  );
  const singleSelectedLabel =
    props.selected.length === 1
      ? props.facet.options.find((option) => option.value === props.selected[0])?.label
      : undefined;
  const selectionSummary =
    singleSelectedLabel ?? `${translate('gallery.app.facetSelected')} ${props.selected.length}`;
  const isActiveFilter =
    props.facet.id === 'status' ? props.selected.length === 1 : props.selected.length > 0;

  return (
    <details
      className="group/facet py-0.5"
      open={props.isOpen}
      onToggle={(event) => props.onOpenChange(event.currentTarget.open)}
    >
      <summary
        className={cx(
          facetSummaryClassName,
          isActiveFilter && 'bg-[var(--sniptale-color-accent-soft)]'
        )}
      >
        <span
          className={cx(
            'min-w-0 flex-1 truncate text-[13px] leading-[18px] font-medium',
            isActiveFilter
              ? 'text-[var(--sniptale-color-text-primary-strong)]'
              : 'text-[var(--sniptale-color-text-primary)]'
          )}
        >
          {getFacetTitle(props.facet.id)}
        </span>
        {isActiveFilter ? (
          <span className="inline-flex shrink-0 items-center gap-1">
            <span
              title={singleSelectedLabel}
              className={cx(
                'text-[11px] leading-4',
                isActiveFilter
                  ? 'rounded-[4px] bg-[var(--sniptale-color-accent-soft-strong)] ' +
                      'px-1.5 py-0.5 font-medium text-[var(--sniptale-color-accent-emphasis)]'
                  : 'font-normal text-[var(--sniptale-color-text-muted)]',
                singleSelectedLabel && 'max-w-24 truncate'
              )}
            >
              {selectionSummary}
            </span>
            {props.onClear ? (
              <ProductActionButton
                tone="secondary"
                compact
                data-command-chrome="true"
                type="button"
                aria-label={`${translate('gallery.app.facetClear')} ${getFacetTitle(props.facet.id)}`}
                title={translate('gallery.app.facetClear')}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  props.onClear?.();
                }}
                className="sniptale-dismiss-button sniptale-library-utility h-8 w-8 shrink-0"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </ProductActionButton>
            ) : null}
          </span>
        ) : null}
        <ChevronDown
          className={cx(
            'h-3.5 w-3.5 shrink-0 transition-transform duration-[120ms] ' +
              'group-open/facet:rotate-180 motion-reduce:transition-none',
            isActiveFilter
              ? 'text-[var(--sniptale-color-accent-emphasis)]'
              : 'text-[var(--sniptale-color-text-muted)]'
          )}
          aria-hidden="true"
        />
      </summary>
      <div className="px-1.5 pt-1.5 pb-1.5">
        {props.facet.searchable ? (
          <div className="gallery-facet-search mb-1.5">
            <SearchField
              value={search}
              onChange={setSearch}
              label={`${translate('gallery.app.facetSearch')} ${getFacetTitle(props.facet.id)}`}
              placeholder={translate('gallery.app.facetSearch')}
            />
          </div>
        ) : null}
        <div className={cx(props.facet.searchable && 'max-h-56 overflow-y-auto', 'pr-0.5')}>
          {options.length > 0 ? (
            options.map((option) => (
              <GalleryFacetOptionRow
                key={option.value}
                checked={props.selected.includes(option.value)}
                count={option.count}
                disabled={option.count === 0 && !props.selected.includes(option.value)}
                label={option.label}
                onChange={() => props.onToggle(option.value)}
              />
            ))
          ) : (
            <div className="px-1.5 py-2 text-[13px] leading-[18px] text-[var(--sniptale-color-text-muted)]">
              {translate('gallery.app.facetNoMatches')}
            </div>
          )}
        </div>
      </div>
    </details>
  );
}

export function GalleryFacetFilters(props: GallerySidebarProps) {
  const [openFacetIds, setOpenFacetIds] = useState(
    () => new Set(readGalleryFacetDisclosurePreferences())
  );
  const visibleFacets = props.facets.filter(
    (facet) =>
      facet.options.length > 0 ||
      facet.id === 'status' ||
      (facet.id === 'tags' && props.activeTags.length > 0)
  );

  const getSelected = (facet: GallerySidebarProps['facets'][number]) => {
    if (facet.id === 'status') return getStatusValues(props.scope);
    if (facet.id === 'tags') return props.activeTags;
    return props.facetFilters[facet.id];
  };

  const toggle = (facet: GallerySidebarProps['facets'][number], value: string) => {
    if (facet.id === 'status') {
      props.onScopeChange(toggleStatusValue(props.scope, value));
      return;
    }
    const selected = getSelected(facet);
    const next = selected.includes(value)
      ? selected.filter((candidate) => candidate !== value)
      : [...selected, value];
    if (facet.id === 'tags') {
      props.onActiveTagsChange(next);
      return;
    }
    props.onFacetFilterChange(facet.id, next);
  };

  const clear = (facet: GallerySidebarProps['facets'][number]) => {
    if (facet.id === 'tags') {
      props.onActiveTagsChange([]);
      return;
    }
    if (facet.id !== 'status') {
      props.onFacetFilterChange(facet.id, []);
    }
  };

  const setFacetOpen = (facetId: GallerySidebarProps['facets'][number]['id'], open: boolean) => {
    setOpenFacetIds((current) => {
      if (current.has(facetId) === open) return current;
      const next = new Set(current);
      if (open) next.add(facetId);
      else next.delete(facetId);
      void writeGalleryFacetDisclosurePreferences(Array.from(next));
      return next;
    });
  };

  return (
    <div className="mt-2.5 shrink-0 border-t border-[var(--sniptale-color-border-subtle)] pt-1.5">
      {visibleFacets.map((facet) => (
        <GalleryFacetSection
          key={facet.id}
          facet={facet}
          isOpen={openFacetIds.has(facet.id)}
          selected={getSelected(facet)}
          {...(facet.id !== 'status' && getSelected(facet).length > 0
            ? { onClear: () => clear(facet) }
            : {})}
          onToggle={(value) => toggle(facet, value)}
          onOpenChange={(open) => setFacetOpen(facet.id, open)}
        />
      ))}
    </div>
  );
}

export function GalleryFilterActions(props: GallerySidebarProps) {
  const view = useContext(GalleryFolderContext);
  const hasFacetedFilters =
    props.scope !== 'all' ||
    props.activeTags.length > 0 ||
    Object.values(props.facetFilters).some((values) => values.length > 0);
  const showFilterActions = props.activeSavedView ? props.isSavedViewDirty : hasFacetedFilters;
  if (!showFilterActions) return null;
  return (
    <div
      className="mx-1 flex shrink-0 flex-wrap items-center gap-1 border-t
      border-[var(--sniptale-color-border-subtle)] py-1.5"
    >
      {!view?.folders.active && (
        <GallerySavedViewActions {...props} hasFacetedFilters={hasFacetedFilters} />
      )}
      <ProductActionButton
        tone="secondary"
        compact
        type="button"
        onClick={props.onResetFilters}
        className="shrink-0 gap-1.5 !px-2"
      >
        <span className="truncate">{translate('gallery.app.facetResetAll')}</span>
      </ProductActionButton>
    </div>
  );
}
