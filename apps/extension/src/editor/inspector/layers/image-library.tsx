import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, ImageIcon } from 'lucide-react';
import { SegmentedSwitch } from '@sniptale/ui/segmented-switch';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { SearchField } from '../../../ui/compact-inspector-controls';
import { usePickerFolders } from '../../../composition/library-preview/folders';
import {
  PickerDirectories,
  PickerFolderBar,
  PickerResultPath,
  useFolderNavigation,
  type FolderNavigation,
} from '../../../ui/library-folders';
import { EditorStartThumbnail } from '../../../ui/editor-start/thumbnail';
import { ReviewInspectorDetailDrawer } from '../../../ui/preset-drawer/drawer';
import { translate, useAppLocale } from '../../../platform/i18n';
import { useEditorController } from '../../application/controller-context';
import { EditorIconButton } from '../../chrome/ui';
import {
  insertEditorImageFromFile,
  insertEditorImageFromRasterBlob,
} from '../../document/file-actions';
import {
  captureEditorDocumentOpenOperation,
  isCurrentEditorDocumentOpenOperation,
} from '../../document/file-actions/operation';
import {
  listImageLayerLibrary,
  readImageLayerLibraryFile,
  type ImageLayerLibraryItem,
} from '../../workflows/image-layer-library';
import { ImageLayerLibraryPreview } from './image-library-preview';
import { LayerInsertImageControl } from './file-input';

const PAGE_SIZE = 40;
const LIBRARY_FILTERS = ['all', 'screenshot', 'image'] as const;
const LIBRARY_ROW_CLASS_NAME = [
  'flex min-w-0 flex-1 items-center gap-2 rounded border border-transparent p-1.5 text-left',
  'hover:bg-[var(--sniptale-color-surface-hover)]',
  'aria-pressed:border-[var(--sniptale-color-border-strong)]',
  'aria-pressed:bg-[var(--sniptale-color-surface-hover)]',
].join(' ');
type LibraryFilter = (typeof LIBRARY_FILTERS)[number];
const label = (
  name: keyof (typeof import('../../../platform/i18n/catalogs/en.json'))['editor']['imageLayerLibrary']
) => translate(`editor.imageLayerLibrary.${name}`);

function useImageLayerLibraryItems() {
  const [items, setItems] = useState<ImageLayerLibraryItem[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setStatus('loading');
    void listImageLayerLibrary().then(
      (result) => {
        if (!active) return;
        setItems(result);
        setStatus('ready');
      },
      () => {
        if (active) setStatus('error');
      }
    );
    return () => {
      active = false;
    };
  }, [reload]);
  return { items, status, retry: () => setReload((value) => value + 1) };
}

function LibrarySearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => search.current?.focus({ preventScroll: true }), []);
  return (
    <SearchField
      label={label('search')}
      placeholder={label('search')}
      value={value}
      disableTextAssistance
      inputRef={search}
      onChange={onChange}
    />
  );
}

function LibraryRow(props: {
  navigation: FolderNavigation;
  restore?: boolean;
  item: ImageLayerLibraryItem;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  onPreview: () => void;
}) {
  const { item } = props;
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (props.restore) button.current?.focus({ preventScroll: true });
  }, [props.restore]);
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-1">
      <button
        ref={button}
        type="button"
        aria-pressed={props.selected}
        disabled={props.disabled}
        onClick={props.onSelect}
        data-ui="editor.layers.image-library.item"
        className={LIBRARY_ROW_CLASS_NAME}
      >
        <span className="w-16 shrink-0 overflow-hidden rounded">
          <EditorStartThumbnail item={item} fallback={<ImageIcon size={16} />} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate" title={item.title}>
            {item.title}
          </span>
          <span className="block truncate text-xs text-[var(--sniptale-color-text-secondary)]">
            {[
              translate(
                item.kind === 'screenshot'
                  ? 'editor.recentImages.screenCapture'
                  : 'editor.recentImages.file'
              ),
              item.detail,
              item.unavailable
                ? translate('shared.libraryPicker.conflict')
                : item.folderItem && translate('shared.libraryPicker.remote'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      </button>
      <EditorIconButton
        variant="utility"
        title={`${label('preview')} — ${item.title}`}
        data-ui="editor.layers.image-library.open-preview"
        disabled={props.disabled}
        onClick={props.onPreview}
      >
        <Eye size={16} aria-hidden="true" />
      </EditorIconButton>
      <PickerResultPath navigation={props.navigation} item={item} />
    </li>
  );
}

export function ImageLayerLibrary(props: {
  onClose: () => void;
  restoreFocus: () => HTMLElement | null;
}) {
  useAppLocale();
  const controller = useEditorController();
  const { items, status, retry } = useImageLayerLibraryItems();
  const [query, setQuery] = useState('');
  const folders = useFolderNavigation(usePickerFolders('image-layer'), items, query, () =>
    setQuery('')
  );
  const [returnId, setReturnId] = useState<string | null>(null);
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImageLayerLibraryItem | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
    };
  }, []);

  const matches = useMemo(() => {
    const words = query.toLowerCase().trim().split(/\s+/u).filter(Boolean);
    return items.filter(
      (item) =>
        folders.accepts(item) &&
        (folders.enabled || filter === 'all' || item.kind === filter) &&
        words.every((word) => item.searchText.includes(word))
    );
  }, [filter, folders, items, query]);
  const selected =
    preview ?? (status === 'ready' ? matches.find((item) => item.id === selectedId) : undefined);

  const insert = async (choice: File | ImageLayerLibraryItem) => {
    if (pending.current) return;
    const request = new AbortController();
    const token = captureEditorDocumentOpenOperation(controller);
    const { canvas, source } = controller;
    const isCurrent = () =>
      !request.signal.aborted &&
      isCurrentEditorDocumentOpenOperation(token) &&
      controller.canvas === canvas &&
      controller.source === source;
    pending.current = request;
    setBusy(true);
    setFailed(false);
    try {
      const fromComputer = choice instanceof File;
      const file = fromComputer ? choice : await readImageLayerLibraryFile(choice, request.signal);
      if (!isCurrent()) return;
      const inserted = fromComputer
        ? await insertEditorImageFromFile(controller, file, isCurrent)
        : await insertEditorImageFromRasterBlob(controller, file, choice.title, isCurrent);
      if (!isCurrent()) return;
      if (inserted) props.onClose();
      else setFailed(true);
    } catch {
      if (isCurrent()) setFailed(true);
    } finally {
      pending.current = null;
      if (mounted.current) setBusy(false);
    }
  };

  const openPreview = (item: ImageLayerLibraryItem) => {
    setSelectedId(item.id);
    setPreviewReady(false);
    setFailed(false);
    setPreview(item);
  };

  return (
    <ReviewInspectorDetailDrawer
      role="dialog"
      title={preview?.title ?? label('title')}
      backLabel={preview ? label('backToLibrary') : label('backToLayers')}
      backDisabled={busy}
      dataUi="editor.layers.image-library"
      focusKey={preview?.id ?? 'library'}
      restoreFocus={props.restoreFocus}
      restoreOnRemoval
      onBack={() => {
        if (!preview) return props.onClose();
        setReturnId(preview.id);
        setPreview(null);
      }}
      chrome={
        preview ? undefined : (
          <div className="grid gap-1.5 p-2">
            <PickerFolderBar navigation={folders} first="categories" />
            <LibrarySearch
              value={query}
              onChange={(value) => {
                setQuery(value);
                setLimit(PAGE_SIZE);
              }}
            />
            {!folders.enabled && (
              <SegmentedSwitch
                activeId={filter}
                ariaLabel={label('filter')}
                density="compact"
                appearance="neutral"
                options={LIBRARY_FILTERS.map((id) => ({ id, label: label(id) }))}
                onChange={(value) => {
                  const next = LIBRARY_FILTERS.find((id) => id === value);
                  if (!next) return;
                  setFilter(next);
                  setLimit(PAGE_SIZE);
                }}
              />
            )}
          </div>
        )
      }
      footer={
        <div className="flex w-full items-center justify-between gap-1">
          {!preview ? (
            <LayerInsertImageControl
              withLabel
              label={label('fromComputer')}
              disabled={busy}
              onFile={(file) => void insert(file)}
            />
          ) : (
            <span aria-live="polite" className="text-xs">
              {failed ? label('insertFailed') : null}
            </span>
          )}
          <ProductActionButton
            compact
            tone="primary"
            disabled={!selected || busy || (preview !== null && !previewReady)}
            data-ui="editor.layers.image-library.insert"
            onClick={() => {
              if (selected) void insert(selected);
            }}
          >
            {label(busy ? 'inserting' : 'insert')}
          </ProductActionButton>
        </div>
      }
    >
      {preview ? (
        <ImageLayerLibraryPreview
          key={preview.id}
          item={preview}
          onLoad={() => setPreviewReady(true)}
          onFailure={() => setPreviewReady(false)}
        />
      ) : (
        <div ref={folders.listChildRef} className="px-2 pb-2">
          {failed ? (
            <p role="alert" className="py-2">
              {label('insertFailed')}
            </p>
          ) : null}
          {status === 'loading' ? (
            <p role="status" className="py-2">
              {label('loading')}
            </p>
          ) : null}
          {status === 'error' ? (
            <div role="alert" className="grid gap-2 py-2">
              <span>{label('libraryFailed')}</span>
              <ProductActionButton compact tone="secondary" onClick={retry}>
                {translate('common.actions.retry')}
              </ProductActionButton>
            </div>
          ) : null}
          {status === 'ready' && (
            <PickerDirectories ownScroll navigation={folders} empty={!matches.length} />
          )}
          {status === 'ready' && matches.length === 0 && !folders.directories.length ? (
            <p role="status" className="py-2">
              {label(items.length === 0 ? 'empty' : 'noMatches')}
            </p>
          ) : null}
          {status === 'ready' && matches.length > 0 ? (
            <ul className="m-0 grid list-none gap-1 p-0">
              {matches.slice(0, limit).map((item) => (
                <LibraryRow
                  key={item.id}
                  item={item}
                  navigation={folders}
                  restore={item.id === returnId}
                  selected={selectedId === item.id}
                  disabled={busy || !!item.unavailable}
                  onSelect={() => {
                    setReturnId(null);
                    setSelectedId(item.id);
                    setFailed(false);
                  }}
                  onPreview={() => openPreview(item)}
                />
              ))}
            </ul>
          ) : null}
          {status === 'ready' && matches.length > limit ? (
            <ProductActionButton
              compact
              tone="secondary"
              onClick={() => setLimit((value) => value + PAGE_SIZE)}
            >
              {label('more')}
            </ProductActionButton>
          ) : null}
        </div>
      )}
    </ReviewInspectorDetailDrawer>
  );
}
