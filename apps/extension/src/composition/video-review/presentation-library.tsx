import { MediaLibraryList } from '../../ui/media-library-list';
import { Film, Mic } from 'lucide-react';
import { formatPreciseTime } from '../library-preview/time-format';
import { NativeDrawer } from '@sniptale/ui/product-modal/native-drawer';
import { ProductModal } from '@sniptale/ui/product-modal';
import { ReviewSequenceLibrary } from './sequence-library';
import { DebouncedMediaLibraryHeader } from '../../ui/media-library-header';
import { useState, type ReactNode } from 'react';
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
    <span ref={anchor} className="block h-full w-full">
      {url ? (
        <img
          src={url}
          alt=""
          className={`h-full w-full ${fit === 'contain' ? 'object-contain' : 'object-cover'}`}
        />
      ) : sequence ? (
        <span
          className={
            'flex h-full flex-col items-center justify-center gap-2 text-xs ' +
            'text-[var(--sniptale-color-text-secondary)]'
          }
        >
          {microphone ? <Mic size={24} aria-hidden /> : <Film size={24} aria-hidden />}
          {duration && duration > 0 ? formatPreciseTime(duration) : null}
        </span>
      ) : null}
    </span>
  );
}

type Kind = 'image' | 'video' | 'media' | 'sequence';
type LibraryProps = {
  kind: Kind;
  microphone?: boolean;
  inspectorTitle?: string | undefined;
  anchor: HTMLElement | null;
  onClose(): void;
  onSelect(id: string): void;
  busy: boolean;
  selection?:
    | {
        id: string;
        back?(): void;
        confirming?: boolean;
        render(item: PresentationCard, inline?: boolean): ReactNode;
      }
    | undefined;
};

/** Native modal owns focus trapping, Escape and restoration, including inside quick-editor dialogs. */
export function ReviewPresentationLibrary(props: LibraryProps) {
  if (props.kind === 'sequence' && props.inspectorTitle)
    return <PresentationLibraryContent {...props} />;
  return (
    <NativeDrawer
      anchor={props.anchor}
      onClose={props.onClose}
      title={translate('settings.editor.backgrounds.library')}
      dataUi="gallery.videoReview.presentationLibrary.drawer"
      containKeys
    >
      <PresentationLibraryContent {...props} />
    </NativeDrawer>
  );
}

/** Library listing owns its read/search/retry lifecycle independently of modal placement. */
function PresentationLibraryContent(props: LibraryProps) {
  const [appliedQuery, setAppliedQuery] = useState('');
  const [viewId, setViewId] = useState('section:all');
  const { items, views, visibleItems, activeViewId, status, retry } = usePresentationLibrary(
    props.kind,
    appliedQuery,
    viewId,
    props.microphone
  );
  const title = translate('settings.editor.backgrounds.library');
  const selected = props.selection && items.find((item) => item.id === props.selection?.id);
  const list = (
    <MediaLibraryList
      label={title}
      status={status}
      total={items.length}
      items={visibleItems}
      busy={props.busy}
      onSelect={props.onSelect}
      onRetry={retry}
      emptyLabel={translate('gallery.videoReview.presentationLibraryEmpty')}
      thumbnail={(item) => (
        <PresentationLibraryThumbnail
          mediaId={item.id}
          sequence={props.kind === 'sequence'}
          microphone={props.microphone}
          duration={item.duration}
          fit="contain"
        />
      )}
    />
  );
  if (props.kind === 'sequence' && props.inspectorTitle)
    return (
      <ReviewSequenceLibrary
        anchor={props.anchor}
        title={props.inspectorTitle}
        query={appliedQuery}
        onQuery={setAppliedQuery}
        microphone={props.microphone}
        options={presentationLibraryOptions({ kind: props.kind, views })}
        viewId={activeViewId}
        onViewChange={setViewId}
        onClose={props.onClose}
        onBack={props.selection?.back}
        confirming={props.selection?.confirming}
        step={selected && props.selection ? props.selection.render(selected, true) : null}
      >
        {list}
      </ReviewSequenceLibrary>
    );
  const step = selected && props.selection ? props.selection.render(selected) : null;
  return (
    <>
      <div className="contents" inert={!!selected}>
        <PresentationLibraryHeader
          kind={props.kind}
          views={views}
          viewId={activeViewId}
          onViewChange={setViewId}
          onQuery={setAppliedQuery}
          onClose={props.onClose}
        />
        {list}
      </div>
      {step && props.kind === 'sequence' ? (
        <ProductModal
          onClose={props.onClose}
          width="min(440px, calc(100vw - 32px))"
          maxHeight="calc(100dvh - 24px)"
          dialogClassName="sniptale-compact-workspace flex min-h-0 flex-col overflow-hidden"
        >
          {step}
        </ProductModal>
      ) : (
        step
      )}
    </>
  );
}

/** Header owns transient typing; applied filters remain with the listing. */
function PresentationLibraryHeader(props: {
  kind: Kind;
  views: GallerySavedView[];
  viewId: string;
  onViewChange(id: string): void;
  onQuery(query: string): void;
  onClose(): void;
}) {
  return (
    <DebouncedMediaLibraryHeader
      title={translate('settings.editor.backgrounds.library')}
      dataUi="gallery.videoReview.presentationLibrary"
      onQuery={props.onQuery}
      searchLabel={translate(
        props.kind === 'media'
          ? 'gallery.videoReview.presentationSearchMedia'
          : props.kind === 'video' || props.kind === 'sequence'
            ? 'gallery.videoReview.presentationSearchVideo'
            : 'settings.editor.backgrounds.search'
      )}
      filterLabel={translate('settings.editor.backgrounds.filter')}
      viewId={props.viewId}
      onViewChange={props.onViewChange}
      options={presentationLibraryOptions(props)}
      onClose={props.onClose}
    />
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
