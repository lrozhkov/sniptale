import { BACKGROUND_IMAGE_ACCEPT } from '../../workflows/background-images/intake';
import type { StillInput } from './sequence-image';
import { useMediaPreview } from './media-preview';
import { useMediaBrowser } from './media-browser';
import { MediaLibraryList } from '../../ui/media-library-list';
import { Film, Mic } from 'lucide-react';
import { BackgroundLibraryThumbnail } from '../background-resources/library';
import type { BackgroundLibraryProps } from '../background-resources/picker';
import { ReviewPresentationContext } from './review-resources';
import { useSequenceImport } from './use-sequence-import';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { MediaDuration, ReviewSequenceLibrary } from './sequence-library';
import { useContext, useRef, useState, type ReactNode } from 'react';
import type { PresentationCard } from './review-resources';

import type { GallerySavedView } from '../persistence/gallery-saved-views';
import {
  usePresentationLibrary,
  usePresentationLibraryThumbnail,
} from './use-presentation-library';
import { translate } from '../../platform/i18n';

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
  const input = useRef<HTMLInputElement>(null);
  const { items, views, visibleItems, activeViewId, status, retry } = usePresentationLibrary(
    props.kind,
    query,
    viewId,
    props.microphone
  );
  const sequence = props.kind === 'sequence';
  const browser = useMediaBrowser(visibleItems, (item) => item, props.kind !== 'image');
  const preview = useMediaPreview(browser.rows, (item) => item, !connection, props.prepareInsert);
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
    const image = items.find((item) => item.id === id);
    if (props.onStill && !sequence && image) props.onStill({ libraryId: id }, image.filename);
    else props.onSelect(id);
  }
  const canImport = sequence && !props.microphone && importer.available;
  const busy = props.busy || importer.busy;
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
      : (items.find((item) => item.id === selection.id) ??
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
  return (
    <ReviewSequenceLibrary
      anchor={props.anchor}
      count={browser.rows.length}
      title={
        props.prepareInsert && selection ? translate('gallery.videoReview.prepareInsert') : title
      }
      standalone={
        props.standalone || !props.inspectorTitle
          ? 'gallery.videoReview.presentationLibrary.drawer'
          : undefined
      }
      query={query}
      controls={browser.controls}
      types={props.types}
      searchLabel={label}
      onQuery={setQuery}
      options={options}
      viewId={activeViewId}
      onViewChange={setViewId}
      onClose={props.onClose}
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
        preview.render(thumbnail) ??
        (selected && selection ? selection.render(selected, true) : null)
      }
      busy={busy}
      onUpload={
        props.imagePicker?.onUpload ??
        (canImport || props.onUpload ? () => input.current?.click() : undefined)
      }
      notice={
        <>
          {props.notice}
          <input
            ref={input}
            hidden
            type="file"
            accept={
              props.onStill && !sequence
                ? BACKGROUND_IMAGE_ACCEPT
                : sequence
                  ? 'video/webm,video/mp4,video/quicktime'
                  : props.kind === 'media'
                    ? 'image/*,video/*'
                    : props.kind + '/*'
            }
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!file || busy) return;
              if (canImport) void importer.upload(file);
              else props.onUpload?.(file);
            }}
          />
          {importer.busy && (
            <p className="review-inspector-notice" role="status">
              {translate('common.states.loading')}
            </p>
          )}
          {importer.failed && (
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
        renderCard={preview.card}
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
