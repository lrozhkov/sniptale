import {
  Folder,
  ListFilter,
  ArrowDownUp,
  ArrowDownAZ,
  ArrowUpAZ,
  ArrowDownWideNarrow,
  CalendarArrowDown,
  CalendarArrowUp,
  Clock3,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { translate, useAppLocale } from '../../platform/i18n';
import { PickerFolderBar, type FolderNavigation } from '../../ui/library-folders';
import {
  DURATION_BUCKETS,
  LIBRARY_DATE_BUCKET_IDS,
  getLibraryFacetValue,
  type LibraryFilterItem,
} from '../../features/media-hub/library-filters';

type Option = { value: string; label: string; group?: string };
type Sort =
  | 'none'
  | 'newest'
  | 'oldest'
  | 'name-asc'
  | 'name-desc'
  | 'size-desc'
  | 'recently-modified';
const defaults = { format: '', created: '', duration: '' };

/** Saved views and search are applied by the source before these drawer-only refinements. */
export function useMediaBrowser<T>(
  items: readonly T[],
  metadata: (item: T) => LibraryFilterItem | undefined,
  timed: boolean
) {
  const locale = useAppLocale();
  const [sort, setSort] = useState<Sort>('newest');
  const [byType, setByType] = useState({ timed: defaults, image: defaults });
  const group = timed ? 'timed' : 'image';
  const filters = byType[group];
  function setFilters(next: typeof defaults) {
    setByType((current) => ({ ...current, [group]: next }));
  }
  const now = Date.now();
  const formats = new Set<string>();
  const rows = items.filter((item) => {
    const data = metadata(item);
    if (!data) return !filters.created && !filters.format && !filters.duration;
    const format = getLibraryFacetValue(data, 'format', now);
    if (format) formats.add(format);
    return (
      (!filters.format || filters.format === format) &&
      (!filters.created || filters.created === getLibraryFacetValue(data, 'created', now)) &&
      (!filters.duration || filters.duration === getLibraryFacetValue(data, 'duration', now))
    );
  });
  if (filters.format) formats.add(filters.format);
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  if (sort !== 'none')
    rows.sort((a, b) => {
      const left = metadata(a);
      const right = metadata(b);
      if (!left || !right) return 0;
      switch (sort) {
        case 'oldest':
          return left.createdAt - right.createdAt;
        case 'newest':
          return right.createdAt - left.createdAt;
        case 'name-asc':
          return collator.compare(left.filename, right.filename);
        case 'name-desc':
          return collator.compare(right.filename, left.filename);
        case 'size-desc':
          return right.size - left.size;
        case 'recently-modified':
          return right.updatedAt - left.updatedAt;
      }
    });
  return {
    rows,
    controls: { filters, setFilters, sort, setSort, timed, formats: [...formats].sort() },
  };
}

export type MediaControls = ReturnType<typeof useMediaBrowser>['controls'];
type MediaView = {
  navigation?: FolderNavigation | undefined;
  viewId: string;
  onViewChange(id: string): void;
  options: Option[];
};

/** Both actions remain available when there are no saved library views. */
export function MediaSearchTools(
  props: MediaView & {
    controls: MediaControls;
    children: ReactNode;
    resetScroll?(): void;
  }
) {
  const [panel, setPanel] = useState(false);
  const id = useId();
  const { filters, setFilters, sort, setSort, timed, formats } = props.controls;
  const initial = props.options[0]?.value ?? '';
  const folders = props.navigation;
  const foldersLabel = translate('shared.libraryPicker.folders');
  const hideViews = folders?.enabled;
  const count =
    Number(!hideViews && initial !== props.viewId) + Object.values(filters).filter(Boolean).length;
  const filterTitle = translate('gallery.videoReview.mediaFilters');
  const sortTitle = translate('gallery.app.sortLabel');
  const orders: { value: Sort; label: string }[] = [
    { value: 'newest', label: translate('gallery.app.sortNewest') },
    { value: 'oldest', label: translate('gallery.app.sortOldest') },
    { value: 'name-asc', label: translate('gallery.app.sortNameAsc') },
    { value: 'name-desc', label: translate('gallery.app.sortNameDesc') },
    { value: 'size-desc', label: translate('gallery.app.sortSizeDesc') },
    { value: 'recently-modified', label: translate('gallery.app.sortRecentlyModified') },
    { value: 'none', label: translate('gallery.videoReview.sortNone') },
  ];
  function field(key: keyof typeof defaults, label: string, options: Option[]) {
    return (
      <ProductSelect
        controlSize="sm"
        aria-label={label}
        value={filters[key]}
        options={[{ value: '', label }, ...options]}
        onChange={(value) => {
          setFilters({ ...filters, [key]: value });
          props.resetScroll?.();
        }}
      />
    );
  }
  return (
    <>
      {folders && (
        <div className="px-3 pt-2 empty:hidden">
          <PickerFolderBar navigation={folders} externalMode />
        </div>
      )}
      <div className="review-preset-tools">
        {props.children}
        {folders?.source && (
          <button
            type="button"
            className="review-preset-tool"
            data-folder-view=""
            aria-label={foldersLabel}
            title={folders.enabled ? translate('shared.libraryPicker.all') : foldersLabel}
            aria-pressed={folders.enabled}
            onClick={() => folders.source?.change(!folders.enabled)}
          >
            <Folder size={16} aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="review-preset-tool relative"
          title={filterTitle}
          aria-label={filterTitle}
          aria-expanded={panel}
          aria-controls={id}
          data-filtered={count > 0 || undefined}
          onClick={() => setPanel(!panel)}
        >
          <ListFilter size={16} aria-hidden />
          {count > 0 && <span className="review-media-count">{count}</span>}
        </button>
        <ProductSelect<Sort>
          controlSize="sm"
          containerClassName="review-media-sort"
          className="review-media-sort-trigger"
          menuClassName="sniptale-parameter-menu"
          menuWidth={232}
          aria-label={sortTitle}
          title={sortTitle + ' · ' + orders.find((item) => item.value === sort)?.label}
          options={orders.map((option) => {
            const Icon = {
              none: ArrowDownUp,
              newest: CalendarArrowDown,
              oldest: CalendarArrowUp,
              'name-asc': ArrowDownAZ,
              'name-desc': ArrowUpAZ,
              'size-desc': ArrowDownWideNarrow,
              'recently-modified': Clock3,
            }[option.value];
            return { ...option, icon: <Icon size={16} aria-hidden /> };
          })}
          value={sort}
          onChange={(value) => {
            setSort(value);
            props.resetScroll?.();
          }}
        />
      </div>
      <div id={id} hidden={!panel} className="review-media-filters">
        {panel && (
          <>
            {!hideViews && props.options.length > 1 && (
              <ProductSelect
                dataUi="gallery.videoReview.presentationLibrary.filter"
                controlSize="sm"
                aria-label={translate('settings.editor.backgrounds.filter')}
                options={props.options}
                value={props.viewId}
                onChange={(value) => {
                  props.onViewChange(value);
                  props.resetScroll?.();
                }}
              />
            )}
            {field(
              'created',
              translate('gallery.app.facetTitle.created'),
              LIBRARY_DATE_BUCKET_IDS.map((value) => ({
                value,
                label: translate(`gallery.app.facetDate.${value}`),
              }))
            )}
            {field(
              'format',
              translate('gallery.app.facetTitle.format'),
              formats.map((value) => ({ value, label: value.toUpperCase() }))
            )}
            {timed &&
              field(
                'duration',
                translate('gallery.app.facetTitle.duration'),
                DURATION_BUCKETS.map(({ id: value }) => ({
                  value,
                  label: translate(`gallery.app.facetDuration.${value}`),
                }))
              )}
            {count > 0 && (
              <button
                type="button"
                className="text-xs underline"
                onClick={() => {
                  setFilters(defaults);
                  if (!hideViews) props.onViewChange(initial);
                  props.resetScroll?.();
                }}
              >
                {translate('gallery.app.facetResetAll')}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
