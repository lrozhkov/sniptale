import { BACKGROUND_IMAGE_ACCEPT } from '../../workflows/background-images/intake';
import type { StillInput } from './sequence-image';
import { useMediaPreview } from './media-preview';
import { useMediaBrowser } from './media-browser';
import { MediaLibraryList } from '../../ui/media-library-list';
import { Check, Film, Mic } from 'lucide-react';
import { BackgroundLibraryThumbnail } from '../background-resources/library';
import type { BackgroundLibraryProps } from '../background-resources/picker';
import { ReviewPresentationContext } from './review-resources';
import { useSequenceImport } from './use-sequence-import';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { MediaDuration, ReviewSequenceLibrary, useLibraryFileDrop } from './sequence-library';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { PresentationCard } from './review-resources';
import {
  classifyBatchFile,
  clearInternalDrag,
  startInternalDrag,
  subscribeInternalDrag,
  type BatchSourceInput,
} from './batch-import';

import type { GallerySavedView } from '../persistence/gallery-saved-views';
import {
  usePresentationLibrary,
  usePresentationLibraryThumbnail,
} from './use-presentation-library';
import { translate } from '../../platform/i18n';
import { needsPickerPreparation, usePickerPreparation } from '../library-preview/catalog';

/** Each visible thumbnail owns and revokes its disposable Blob URL. */
function PresentationLibraryThumbnail({
  mediaId,
  sequence,
  microphone,
  duration,
  fit = 'cover',
}: {
  mediaId: string;
  sequence?: boolean;
  microphone?: boolean | undefined;
  duration?: number | null | undefined;
  fit?: 'cover' | 'contain';
}) {
  const { anchor, url } = usePresentationLibraryThumbnail(mediaId, sequence);
  return (
    <span
      ref={anchor}
      className={[
        'relative block h-full w-full overflow-hidden',
        'rounded-[calc(var(--sniptale-editor-radius,6px)-2px)]',
        'bg-[var(--sniptale-color-surface-canvas)]',
      ].join(' ')}
    >
      {url ? (
        <img
          src={url}
          alt=""
          className={`h-full w-full ${fit === 'contain' ? 'object-contain' : 'object-cover'}`}
        />
      ) : sequence || duration ? (
        <span
          className={
            'flex h-full flex-col items-center justify-center gap-2 text-xs ' +
            'text-[var(--sniptale-color-text-secondary)]'
          }
        >
          {microphone ? <Mic size={22} aria-hidden /> : <Film size={22} aria-hidden />}
        </span>
      ) : null}
      <MediaDuration seconds={duration} />
    </span>
  );
}

type Kind = 'image' | 'video' | 'media' | 'sequence';
type LibraryProps = {
  kind: Kind;
  microphone?: boolean;
  onUpload?: (file: File) => void;
  onBatchFiles?: ((files: File[]) => void) | undefined;
  onBatchSelect?: ((items: BatchSourceInput[]) => void) | undefined;
  onStill?: ((input: StillInput, filename: string) => void) | undefined;
  types?: { images: boolean; change(images: boolean): void };
  imagePicker?: BackgroundLibraryProps;
  notice?: ReactNode;
  inspectorTitle?: string | undefined;
  standalone?: boolean;
  anchor: HTMLElement | null;
  onClose(): void;
  onSelect(id: string, file?: File): void;
  prepareInsert?: boolean;
  busy: boolean;
  selection?:
    | {
        id: string;
        filename?: string | undefined;
        back?(): void;
        confirming?: boolean;
        render(item: Pick<PresentationCard, 'filename'>, inline?: boolean): ReactNode;
      }
    | undefined;
};

/** Connected projects resolve the selected image on the owning host. */
export function ReviewImageLibrary(props: BackgroundLibraryProps) {
  const connection = useContext(ReviewPresentationContext);
  return (
    <ReviewPresentationLibrary
      anchor={props.anchor}
      busy={props.busy}
      onSelect={connection ? props.onRemoteSelect : props.onSelect}
      onClose={props.onClose}
      kind="image"
      imagePicker={props}
      inspectorTitle={translate('gallery.videoReview.presentationLibraryImages')}
      notice={
        props.failed && (
          <p role="alert" className="review-inspector-notice">
            {translate('settings.editor.backgrounds.failed')}
          </p>
        )
      }
    />
  );
}

export function ReviewPresentationLibrary(props: LibraryProps) {
  const [images, setImages] = useState(false);
  if (!props.onStill) return <LibraryContent {...props} />;
  const choose = props.onStill;
  return (
    <LibraryContent
      {...props}
      kind={images ? 'image' : 'sequence'}
      {...(images ? { onUpload: (file: File) => choose({ file }, file.name) } : {})}
      types={{ images, change: setImages }}
    />
  );
}

function LibraryContent(props: LibraryProps) {
  const connection = useContext(ReviewPresentationContext);
  const [query, setQuery] = useState('');
  const [viewsByType, setViewsByType] = useState<Partial<Record<Kind, string>>>({});
  const viewId = viewsByType[props.kind] ?? 'section:all';
  const setViewId = (id: string) => setViewsByType((current) => ({ ...current, [props.kind]: id }));
  const [imported, setImported] = useState<{ id: string; filename: string }>();
  const [selectedCards, setSelectedCards] = useState<ReadonlyMap<string, BatchSourceInput>>(
    () => new Map()
  );
  const [dragCount, setDragCount] = useState<number | null>(null);
  const draggingFromHere = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const preparation = usePickerPreparation();
  const [preparing, setPreparing] = useState(false);
  const [prepareFailed, setPrepareFailed] = useState(false);
  const { folders, items, views, visibleItems, activeViewId, status, retry } =
    usePresentationLibrary(props.kind, query, viewId, props.microphone, () => setQuery(''));
  const sequence = props.kind === 'sequence';
  const browser = useMediaBrowser(visibleItems, (item) => item, props.kind !== 'image');
  const preview = useMediaPreview(browser.rows, (item) => item, !connection, props.prepareInsert);
  const multiSelectEnabled = !!props.onBatchSelect && !props.microphone;
  const batchFilesEnabled = !!props.onBatchFiles && !props.microphone;

  useEffect(() => {
    const unsubscribe = subscribeInternalDrag((payload) => {
      if (!payload) {
        draggingFromHere.current = false;
        setDragCount(null);
      } else if (draggingFromHere.current) {
        setDragCount(payload.items.length);
      }
    });
    return () => {
      unsubscribe();
      if (draggingFromHere.current) {
        draggingFromHere.current = false;
        clearInternalDrag();
      }
    };
  }, []);

  const toBatchSource = (item: PresentationCard): BatchSourceInput => {
    const isImage = !sequence && props.kind === 'image';
    return {
      kind: 'library',
      mediaId: item.id,
      ...(needsPickerPreparation(item) && { choice: item }),
      mediaKind: isImage ? 'image' : 'video',
      filename: item.filename,
      duration: item.duration ?? null,
      ...(isImage ? { still: { libraryId: item.id } } : {}),
    };
  };

  const toggleCardSelection = (item: PresentationCard) => {
    setSelectedCards((current) => {
      const next = new Map(current);
      if (next.has(item.id)) next.delete(item.id);
      else next.set(item.id, toBatchSource(item));
      return next;
    });
  };

  const handleFilesChosen = (files: File[]) => {
    if (!files.length || busy) return;
    if (files.length === 1) {
      const only = files[0]!;
      const kind = classifyBatchFile(only);
      if (batchFilesEnabled && kind === 'audio') {
        props.onBatchFiles?.(files);
        return;
      }
      if (props.onStill && kind === 'image') {
        props.onStill({ file: only }, only.name);
        return;
      }
      if (canImport && kind === 'video') {
        void importer.upload(only);
        return;
      }
      if (batchFilesEnabled && kind !== 'image') {
        props.onBatchFiles?.(files);
        return;
      }
      if (props.onUpload) {
        props.onUpload(only);
        return;
      }
      if (batchFilesEnabled) {
        props.onBatchFiles?.(files);
        return;
      }
      if (canImport) void importer.upload(only);
      return;
    }
    if (batchFilesEnabled) {
      props.onBatchFiles?.(files);
      return;
    }
    const first = files[0];
    if (!first) return;
    if (canImport) void importer.upload(first);
    else props.onUpload?.(first);
  };

  const thumbnail = (item: PresentationCard) =>
    props.imagePicker && !connection ? (
      <BackgroundLibraryThumbnail mediaId={item.id} fit="contain" />
    ) : (
      <PresentationLibraryThumbnail
        mediaId={item.id}
        sequence={sequence}
        microphone={props.microphone}
        duration={item.duration}
        fit="contain"
      />
    );
  const importer = useSequenceImport((id, filename, file) => {
    setImported({ id, filename });
    retry();
    props.onSelect(id, file);
  });
  function select(id: string) {
    const item = items.find((item) => item.id === id);
    if (!item || item.remote?.conflict || busy) return;
    setPrepareFailed(false);
    setPreparing(true);
    void preparation
      .run([item], ([target]) => {
        if (!target) return;
        if (props.onStill && !sequence) props.onStill({ libraryId: target }, item.filename);
        else props.onSelect(target);
      })
      .catch(() => setPrepareFailed(true))
      .finally(() => setPreparing(false));
  }
  const canImport = sequence && !props.microphone && importer.available;
  const busy = props.busy || importer.busy || preparing;
  const fileDrop = useLibraryFileDrop(busy, batchFilesEnabled ? handleFilesChosen : undefined);
  const title =
    props.inspectorTitle ??
    translate(
      props.microphone
        ? 'gallery.videoReview.sequenceReplaceSource'
        : 'gallery.videoReview.sequenceInsert'
    );
  const selection = props.selection;
  const selected =
    selection &&
    (selection.filename
      ? { filename: selection.filename }
      : (items.find((item) => (item.folderItem?.id ?? item.id) === selection.id) ??
        (imported?.id === selection.id ? imported : undefined)));
  const options = presentationLibraryOptions({ kind: props.kind, views });
  if (props.microphone && options[0]) options[0].label = translate('gallery.videoReview.musicAll');
  const label = translate(
    props.microphone
      ? 'gallery.videoReview.musicSearch'
      : props.kind === 'media'
        ? 'gallery.videoReview.presentationSearchMedia'
        : props.kind === 'image'
          ? 'settings.editor.backgrounds.search'
          : 'gallery.videoReview.presentationSearchVideo'
  );
  const renderCard = (item: PresentationCard, card: ReactNode) => {
    const wrapped = preview.card(item, card, busy);
    if (!multiSelectEnabled || item.remote?.conflict) return wrapped;
    const isChecked = selectedCards.has(item.id);
    return (
      <div
        key={item.id}
        className="relative"
        draggable={!busy}
        data-batch-selected={isChecked ? 'true' : undefined}
        onClickCapture={(event) => {
          if ((event.ctrlKey || event.metaKey) && !busy) {
            event.preventDefault();
            event.stopPropagation();
            toggleCardSelection(item);
          }
        }}
        onDragStart={(event) => {
          if (busy) return;
          const payloadItems =
            isChecked && selectedCards.size > 0
              ? [...selectedCards.values()]
              : [toBatchSource(item)];
          draggingFromHere.current = true;
          startInternalDrag({
            kind: 'inspector-media',
            items: payloadItems,
            label:
              payloadItems.length === 1
                ? item.filename
                : translate('gallery.videoReview.batchSelectedCount').replace(
                    '{count}',
                    String(payloadItems.length)
                  ),
          });
          event.dataTransfer.effectAllowed = 'copy';
          event.dataTransfer.setData('text/plain', item.filename);
        }}
        onDragEnd={() => {
          draggingFromHere.current = false;
          clearInternalDrag();
        }}
      >
        {wrapped}
        <button
          type="button"
          data-ui="gallery.videoReview.batchCardToggle"
          aria-pressed={isChecked}
          aria-label={translate('gallery.videoReview.batchToggleSelect') + ' · ' + item.filename}
          disabled={busy}
          className={
            'absolute top-1 left-1 z-10 flex h-5 w-5 items-center justify-center rounded ' +
            'border text-[10px] transition-colors ' +
            (isChecked
              ? 'border-[var(--sniptale-color-accent)] ' +
                'bg-[var(--sniptale-color-accent)] ' +
                'text-[var(--sniptale-color-text-inverse)]'
              : 'border-[var(--sniptale-color-border-soft)] ' +
                'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-panel)_88%,transparent)] ' +
                'text-transparent ' +
                'hover:text-[var(--sniptale-color-text-secondary)]')
          }
          onClick={(event) => {
            event.stopPropagation();
            toggleCardSelection(item);
          }}
        >
          <Check size={12} aria-hidden />
        </button>
      </div>
    );
  };
  const selectionBar =
    multiSelectEnabled && selectedCards.size > 0 ? (
      <div
        data-ui="gallery.videoReview.batchSelectionBar"
        className="flex items-center justify-between gap-2 border-t border-[var(--sniptale-color-border-soft)]
          bg-[var(--sniptale-color-surface-panel)] px-2.5 py-2 text-xs"
      >
        <span className="font-medium tabular-nums">
          {translate('gallery.videoReview.batchSelectedCount').replace(
            '{count}',
            String(selectedCards.size)
          )}
        </span>
        <div className="flex items-center gap-1.5">
          <ProductActionButton
            compact
            tone="secondary"
            disabled={busy}
            onClick={() => setSelectedCards(new Map())}
          >
            {translate('gallery.videoReview.batchClearSelection')}
          </ProductActionButton>
          <ProductActionButton
            compact
            data-ui="gallery.videoReview.batchPrepareSelected"
            disabled={busy}
            onClick={() => {
              const itemsToInsert = [...selectedCards.values()];
              setSelectedCards(new Map());
              props.onBatchSelect?.(itemsToInsert);
            }}
          >
            {translate('gallery.videoReview.batchPrepareInsert')}
          </ProductActionButton>
        </div>
      </div>
    ) : null;
  const standalone =
    props.standalone || !props.inspectorTitle
      ? 'gallery.videoReview.presentationLibrary.drawer'
      : undefined;
  return (
    <ReviewSequenceLibrary
      navigation={folders}
      anchor={props.anchor}
      count={browser.rows.length}
      title={
        props.prepareInsert && selection ? translate('gallery.videoReview.prepareInsert') : title
      }
      standalone={standalone}
      query={query}
      controls={browser.controls}
      types={props.types}
      searchLabel={label}
      onQuery={setQuery}
      options={options}
      viewId={activeViewId}
      onViewChange={setViewId}
      onClose={() => {
        preparation.cancel();
        props.onClose();
      }}
      selectionBar={selectionBar}
      dragCollapsed={
        !standalone && dragCount !== null
          ? { count: dragCount, onCancel: clearInternalDrag }
          : undefined
      }
      {...fileDrop}
      choosePreview={
        preview.item
          ? () => {
              if (!preview.item) return;
              preview.close();
              select(preview.item.id);
            }
          : undefined
      }
      onBack={preview.item ? preview.close : selection?.back}
      confirming={selection?.confirming}
      step={
        preview.item
          ? preview.render(thumbnail)
          : selection && (selected || selection.filename !== undefined)
            ? selection.render(selected ?? { filename: selection.filename ?? '' }, true)
            : null
      }
      busy={busy}
      onUpload={
        props.imagePicker?.onUpload ??
        (canImport || props.onUpload || batchFilesEnabled
          ? () => input.current?.click()
          : undefined)
      }
      notice={
        <>
          {props.notice}
          <input
            ref={input}
            hidden
            type="file"
            multiple={batchFilesEnabled}
            accept={
              batchFilesEnabled
                ? `video/webm,video/mp4,video/quicktime,${BACKGROUND_IMAGE_ACCEPT},audio/*`
                : props.onStill && !sequence
                  ? BACKGROUND_IMAGE_ACCEPT
                  : sequence
                    ? 'video/webm,video/mp4,video/quicktime'
                    : props.kind === 'media'
                      ? 'image/*,video/*'
                      : props.kind + '/*'
            }
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = '';
              handleFilesChosen(files);
            }}
          />
          {(importer.busy || preparing) && (
            <p className="review-inspector-notice" role="status">
              {translate('common.states.loading')}
            </p>
          )}
          {(importer.failed || prepareFailed) && (
            <p className="review-inspector-notice" role="alert">
              {translate('gallery.videoReview.mediaImportFailed')}
            </p>
          )}
          {importer.duplicate && (
            <div className="review-inspector-notice space-y-2" role="alert">
              <p>{translate('gallery.videoReview.startDuplicate')}</p>
              <ProductActionButton
                compact
                disabled={busy}
                onClick={() => {
                  if (importer.duplicate) void importer.upload(importer.duplicate, true);
                }}
              >
                {translate('gallery.videoReview.startImportCopy')}
              </ProductActionButton>
            </div>
          )}
        </>
      }
    >
      <MediaLibraryList
        navigation={folders}
        unavailable={(item) => !!item.remote?.conflict}
        label={title}
        status={status}
        total={items.length}
        items={browser.rows}
        busy={busy}
        onSelect={select}
        onRetry={retry}
        emptyLabel={translate(
          props.microphone
            ? 'gallery.videoReview.presentationLibraryEmpty'
            : props.kind === 'image'
              ? 'gallery.videoReview.noImages'
              : props.kind === 'media'
                ? 'gallery.videoReview.presentationLibraryEmpty'
                : 'gallery.videoReview.noVideos'
        )}
        renderCard={renderCard}
        details={preview.details}
        thumbnail={thumbnail}
      />
    </ReviewSequenceLibrary>
  );
}

function presentationLibrarySections(kind: Kind) {
  return kind === 'media'
    ? [
        {
          id: 'all',
          folder: 'all',
          label: translate('gallery.videoReview.presentationLibraryAll'),
        },
        {
          id: 'image',
          folder: 'screenshot',
          label: translate('gallery.videoReview.presentationLibraryImages'),
        },
        {
          id: 'video',
          folder: 'recording',
          label: translate('gallery.videoReview.presentationLibraryVideos'),
        },
      ]
    : [
        {
          id: 'all',
          folder: 'all',
          label: translate(
            kind === 'video' || kind === 'sequence'
              ? 'gallery.videoReview.presentationLibraryVideos'
              : 'gallery.videoReview.presentationLibraryImages'
          ),
        },
      ];
}

function presentationLibraryOptions(props: { kind: Kind; views: GallerySavedView[] }) {
  return presentationLibrarySections(props.kind).flatMap((section) => [
    { value: `section:${section.id}`, label: section.label },
    ...props.views
      .filter((view) => (props.kind === 'media' ? view.folderFilter === section.folder : true))
      .map((view) => ({
        value: `view:${view.id}`,
        label: view.name,
        group: section.label,
      })),
  ]);
}
