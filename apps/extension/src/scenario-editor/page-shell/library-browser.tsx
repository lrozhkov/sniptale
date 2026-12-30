import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import { MaterialBrowser } from '@sniptale/ui/material-browser';
import { LibraryNavigation } from '../../composition/library-preview/navigation';
import { LibraryMediaPlayer } from '../../composition/library-preview/player';
import { writeGuideLibraryImageDrag } from './image-drop';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Image, Film } from 'lucide-react';
import { WorkspacePanelHeader } from '../../ui/workspace-panel-header';
import { SearchField } from '../../ui/compact-inspector-controls/row-controls';
import { subscribeToMediaHubEvents } from '../../features/media-hub/events';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  getMediaLibraryEntry,
  getMediaThumbnail,
} from '../../composition/persistence/media-library';
import {
  listPickerMedia,
  needsPickerPreparation,
  usePickerPreparation,
  type PickerChoice,
  type PickerMedia,
} from '../../composition/library-preview/catalog';
import { usePickerFolders } from '../../composition/library-preview/folders';
import {
  useFolderNavigation,
  PickerFolderBar,
  PickerFolderTree,
  PickerDirectories,
  PickerResultPath,
} from '../../ui/library-folders';
import {
  listGallerySavedViews,
  type GallerySavedView,
} from '../../composition/persistence/gallery-saved-views';
import { getAggregatePresentation } from '../../composition/persistence/aggregate-presentations';
import { matchesLibraryFilters } from '../../features/media-hub/library-filters';
import type { Translate } from '../../platform/i18n';

/** Reads library metadata; revisioned presentation bytes remain with the aggregate owner. */
function useLibraryCatalog() {
  const [catalog, setCatalog] = useState<{ items: PickerMedia[]; views: GallerySavedView[] }>({
    items: [],
    views: [],
  });
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++generation.current;
    setStatus('loading');
    try {
      const [items, views] = await Promise.all([listPickerMedia(), listGallerySavedViews()]);
      if (turn !== generation.current) return;
      setCatalog({
        items: items.filter(
          (item) =>
            ((['video', 'recording', 'export'].includes(item.kind) &&
              item.mimeType.startsWith('video/')) ||
              item.kind === 'image' ||
              item.kind === 'screenshot') &&
            item.source?.kind !== 'web-snapshot'
        ),
        views: views.filter((view) =>
          ['all', 'recording', 'screenshot'].includes(view.folderFilter)
        ),
      });
      setStatus('ready');
    } catch {
      if (turn === generation.current) setStatus('failed');
    }
  }, []);
  useEffect(() => {
    void reload();
    const unsubscribe = subscribeToMediaHubEvents((event) => {
      if (event.type === 'library-changed') void reload();
    });
    window.addEventListener('focus', reload);
    return () => {
      generation.current += 1;
      unsubscribe();
      window.removeEventListener('focus', reload);
    };
  }, [reload]);
  return { ...catalog, status, reload };
}

/** Owns one revocable preview URL; lazy cards acquire only when approaching the viewport. */
function LibraryRaster({
  item,
  full = false,
  t,
}: {
  item: PickerMedia;
  full?: boolean;
  t: Translate;
}) {
  const video = item.kind !== 'image' && item.kind !== 'screenshot';
  const anchor = useRef<HTMLSpanElement>(null);
  const [result, setResult] = useState<{ item: PickerMedia; url: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    let started = false;
    const load = async () => {
      if (started) return;
      started = true;
      try {
        const source =
          full && item.folderItem ? await getMediaLibraryEntry(item.folderItem.id) : item;
        if (
          !source ||
          !alive ||
          source.lifecycle?.trashedAt !== undefined ||
          source.savedIndependently === false
        )
          throw Error('Image unavailable');
        const presentation = video
          ? null
          : await getAggregatePresentation({ kind: 'image', id: source.id });
        const thumbnail = video ? await getMediaThumbnail(item.id) : null;
        if (!alive) return;
        const blob = video
          ? thumbnail?.blob
          : presentation?.presentationRevision === (source.workspaceRevision ?? 0)
            ? full
              ? presentation.previewBlob
              : presentation.thumbnailBlob
            : undefined;
        url = blob ? URL.createObjectURL(blob) : null;
        setResult({ item, url });
      } catch {
        if (alive) setResult({ item, url: null });
      }
    };
    const observer =
      !full && typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                observer?.disconnect();
                void load();
              }
            },
            { rootMargin: '160px' }
          )
        : null;
    if (observer && anchor.current) observer.observe(anchor.current);
    else void load();
    return () => {
      alive = false;
      observer?.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [item, full, video]);
  const current = result?.item === item ? result : null;
  return (
    <span
      ref={anchor}
      className={full ? 'guide-library-preview-raster' : 'guide-library-thumbnail'}
    >
      <LibraryRasterContent
        current={current}
        full={full}
        video={video}
        filename={item.filename}
        t={t}
      />
    </span>
  );
}

function LibraryRasterContent({
  current,
  full,
  video,
  filename,
  t,
}: {
  current: { url: string | null } | null;
  full: boolean;
  video: boolean;
  filename: string;
  t: Translate;
}) {
  return (
    <>
      {current?.url ? (
        full ? (
          <LibraryMediaPlayer kind="image" src={current.url} filename={filename}>
            <span role="status">{t('scenario.editor.loading')}</span>
          </LibraryMediaPlayer>
        ) : (
          <img src={current.url} alt="" draggable={false} />
        )
      ) : video ? (
        <Film size={24} aria-hidden="true" />
      ) : (
        <Image size={full ? 32 : 24} aria-hidden="true" />
      )}
      {full && !current && <span role="status">{t('scenario.editor.loading')}</span>}
      {full && current && !current.url && (
        <span role="alert">{t('scenario.editor.guideLibraryPreviewUnavailable')}</span>
      )}
    </>
  );
}

/** Library navigation, image grid and selected preview use the app's read-only library contracts. */
type GuideLibraryBrowserProps = {
  t: Translate;
  disabled: boolean;
  selectedIds: string[];
  onPreview?: () => void;
  onClosePreview?: () => void;
  onChoose: (id: string, name: string, kind: 'image' | 'video', choice?: PickerChoice) => void;
  onDragStart?: (() => void) | undefined;
  previewContent?: ReactNode;
};

export function GuideLibraryBrowser({
  t,
  disabled,
  selectedIds,
  onChoose,
  onPreview,
  onClosePreview,
  onDragStart,
  previewContent,
}: GuideLibraryBrowserProps) {
  const catalog = useLibraryCatalog();
  const [query, setQuery] = useState('');
  const folders = useFolderNavigation(
    usePickerFolders('scenario-media'),
    catalog.items,
    query,
    () => setQuery('')
  );
  const preparation = usePickerPreparation();
  const [preparing, setPreparing] = useState(false);
  const [prepareFailed, setPrepareFailed] = useState(false);
  const [category, setCategory] = useState<'all' | 'video' | 'image'>('image');
  const [viewId, setViewId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const cards = useRef(new Map<string, HTMLButtonElement>());
  const returnFocus = useRef<string | null>(null);
  useEffect(() => {
    if (previewId !== null || returnFocus.current === null) return;
    cards.current.get(returnFocus.current)?.focus({ preventScroll: true });
    returnFocus.current = null;
  }, [previewId]);
  const view = !folders.enabled && catalog.views.find((entry) => entry.id === viewId);
  const normalized = query.trim().toLocaleLowerCase();
  const items = catalog.items.filter(
    (item) =>
      folders.accepts(item) &&
      (folders.enabled ||
        category === 'all' ||
        (category === 'video'
          ? item.kind !== 'image' && item.kind !== 'screenshot'
          : item.kind === 'image' || item.kind === 'screenshot')) &&
      item.filename.toLocaleLowerCase().includes(normalized) &&
      (!view || matchesLibraryFilters(item, view.filters, Date.now()))
  );
  const displayId = (item: PickerMedia) =>
    item.remote?.conflict ? item.id : (item.folderItem?.id ?? item.id);
  const preview = items.find((item) => displayId(item) === previewId);
  function choose(item: PickerMedia, open: boolean) {
    if (disabled || preparing || item.remote?.conflict) return;
    const image = item.kind === 'image' || item.kind === 'screenshot';
    const accept = (target: string) => {
      if (open) {
        setPreviewId(target);
        if (image) onPreview?.();
        else onChoose(target, item.filename, 'video');
      } else if (needsPickerPreparation(item)) onChoose(target, item.filename, 'image', item);
      else onChoose(target, item.filename, 'image');
    };
    setPrepareFailed(false);
    if ((!open && selectedIds.includes(displayId(item))) || !needsPickerPreparation(item)) {
      accept(displayId(item));
      return;
    }
    setPreparing(true);
    void preparation
      .run([item], ([id]) => {
        if (id) accept(id);
      })
      .catch(() => setPrepareFailed(true))
      .finally(() => setPreparing(false));
  }
  useEffect(() => {
    if (previewId !== null && !preview) {
      setPreviewId(null);
      onClosePreview?.();
    }
  }, [previewId, preview, onClosePreview]);
  const searchLabel = t(
    !folders.enabled && category === 'video'
      ? 'scenario.editor.guideLibraryVideoSearch'
      : 'scenario.editor.guideLibrarySearch'
  );
  return (
    <>
      <MaterialBrowser
        className="guide-library-browser"
        listClassName="guide-library-grid"
        labels={{
          list: t('gallery.preview.materialsList'),
          show: t('gallery.preview.showMaterials'),
          hide: t('gallery.preview.hideMaterials'),
        }}
        navigation={
          <>
            <PickerFolderBar first="categories" compact={!!onDragStart} navigation={folders} />
            {folders.enabled ? (
              !onDragStart && <PickerFolderTree navigation={folders} />
            ) : (
              <LibraryNavigation
                compact
                t={t}
                label={t('scenario.editor.guideLibraryNavigation')}
                category={category}
                presetId={viewId}
                savedViews={catalog.views}
                onCategoryChange={(value) => {
                  setCategory(value);
                  setViewId(null);
                }}
                onPresetChange={(id, nextCategory) => {
                  setCategory(nextCategory);
                  setViewId(id);
                }}
              />
            )}
          </>
        }
        search={
          <div className="guide-library-search">
            <SearchField
              label={searchLabel}
              placeholder={searchLabel}
              disableTextAssistance
              value={query}
              onChange={setQuery}
            />
          </div>
        }
        status={
          <>
            {preparing && (
              <p role="status" className="guide-library-status">
                {t('scenario.editor.loading')}
              </p>
            )}
            {prepareFailed && (
              <p role="alert" className="guide-library-status">
                {t('scenario.editor.guideImportFailed')}
              </p>
            )}
            {catalog.status === 'loading' && !catalog.items.length && (
              <p role="status" className="guide-library-status">
                {t('scenario.editor.loading')}
              </p>
            )}
            {catalog.status === 'failed' && (
              <div role="alert" className="guide-library-status">
                <p>{t('scenario.editor.guideLibraryLoadFailed')}</p>
                <ProductActionButton compact tone="secondary" onClick={() => void catalog.reload()}>
                  {t('scenario.editor.guideRetry')}
                </ProductActionButton>
              </div>
            )}
          </>
        }
      >
        <PickerDirectories navigation={folders} empty={!items.length} />
        {items.map((item) => (
          <div className={folders.searching ? 'grid min-w-0' : 'contents'} key={item.id}>
            <LibraryCard
              cardRef={(node) => {
                const id = displayId(item);
                if (node) cards.current.set(id, node);
                else cards.current.delete(id);
              }}
              item={item}
              t={t}
              disabled={disabled || preparing || !!item.remote?.conflict}
              selected={selectedIds.includes(displayId(item)) || preview?.id === item.id}
              order={selectedIds.indexOf(displayId(item)) + 1}
              onSelect={() => choose(item, false)}
              onDragStart={onDragStart}
              onChoose={() => choose(item, true)}
            />
            <PickerResultPath item={item} navigation={folders} />
          </div>
        ))}
        {catalog.status === 'ready' && !items.length && !folders.directories.length && (
          <p className="guide-library-empty">
            {t(
              !folders.enabled && category === 'video'
                ? 'scenario.editor.guideLibraryVideoEmpty'
                : 'scenario.editor.guideLibraryEmpty'
            )}
          </p>
        )}
      </MaterialBrowser>
      {preview ? (
        <LibraryPreview
          item={preview}
          selected={selectedIds.includes(displayId(preview))}
          disabled={disabled || preparing}
          onSelect={() => choose(preview, false)}
          t={t}
          videoContent={previewContent}
          onReturn={() => {
            preparation.cancel();
            returnFocus.current = displayId(preview);
            setPreviewId(null);
            onClosePreview?.();
          }}
        />
      ) : null}
    </>
  );
}

/** Presents the shared return header and the selected media without owning navigation state. */
function LibraryPreview({
  item,
  t,
  videoContent,
  selected,
  disabled,
  onSelect,
  onReturn,
}: {
  item: PickerMedia;
  t: Translate;
  videoContent: ReactNode;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  onReturn: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, [item.id]);
  const image = item.kind === 'image' || item.kind === 'screenshot';
  return (
    <aside
      ref={panel}
      tabIndex={-1}
      className="guide-library-preview flex-1"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || document.fullscreenElement) return;
        event.preventDefault();
        event.stopPropagation();
        onReturn();
      }}
      aria-label={t('scenario.editor.guideLibraryPreview')}
    >
      <WorkspacePanelHeader
        className="guide-library-preview-header"
        actions={
          image && (
            <>
              {' '}
              {item.width && item.height && (
                <span className="tabular-nums">
                  {item.width} × {item.height}
                </span>
              )}
              <ProductActionButton
                compact
                tone="toggle"
                active={selected}
                aria-pressed={selected}
                disabled={disabled}
                onClick={onSelect}
              >
                {t('gallery.app.selectItem')}
              </ProductActionButton>
            </>
          )
        }
      >
        <div className="guide-inspector-heading">
          <EditorBackButton
            label={t('scenario.editor.guideLibraryBack')}
            disabled={disabled}
            onBack={onReturn}
          />
          <h2 title={item.filename}>{item.filename}</h2>
        </div>
      </WorkspacePanelHeader>
      {image ? <LibraryRaster item={item} full t={t} /> : videoContent}
    </aside>
  );
}

/** One media card owns its selection affordance and native image drag payload. */
function LibraryCard({
  cardRef,
  item,
  t,
  disabled,
  selected,
  order,
  onSelect,
  onDragStart,
  onChoose,
}: {
  cardRef: (node: HTMLButtonElement | null) => void;
  item: PickerMedia;
  t: Translate;
  disabled: boolean;
  selected: boolean;
  order: number;
  onSelect(): void;
  onDragStart: (() => void) | undefined;
  onChoose(): void;
}) {
  const openPress = useCommandPress({ onClick: onChoose, disabled });
  const selectPress = useCommandPress({ onClick: onSelect, disabled });
  return (
    <div className="guide-library-card-container">
      <button
        type="button"
        {...openPress.props}
        data-command-press=""
        data-pressing={openPress.pressed ? 'true' : undefined}
        ref={cardRef}
        className="guide-library-card"
        draggable={
          (item.kind === 'image' || item.kind === 'screenshot') && !disabled && Boolean(onDragStart)
        }
        onDragStart={(event) => {
          if ((item.kind !== 'image' && item.kind !== 'screenshot') || disabled || !onDragStart) {
            event.preventDefault();
            return;
          }
          event.dataTransfer.effectAllowed = 'copy';
          writeGuideLibraryImageDrag(event.dataTransfer, item);
          onDragStart();
        }}
        disabled={disabled}
        data-selected={selected}
        aria-pressed={item.kind !== 'image' && item.kind !== 'screenshot' ? selected : undefined}
      >
        <span className="sniptale-command-content guide-library-card-content">
          <LibraryRaster item={item} t={t} />
          <span className="guide-library-card-name" title={item.filename}>
            {item.filename}
          </span>
        </span>
      </button>
      {(item.kind === 'image' || item.kind === 'screenshot') && (
        <button
          type="button"
          {...selectPress.props}
          data-command-press=""
          data-pressing={selectPress.pressed ? 'true' : undefined}
          className="guide-library-card-select tabular-nums"
          disabled={disabled}
          aria-label={`${t('gallery.app.selectItem')}: ${item.filename}`}
          aria-pressed={order > 0}
          title={order > 0 ? `${t('scenario.editor.guideImportOrder')}: ${order}` : undefined}
        >
          <span className="sniptale-command-content">{order > 0 ? order : null}</span>
        </button>
      )}
    </div>
  );
}
