import { prepareBackgroundImage } from '../../workflows/background-images/intake';
import { Eye } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatDateTime, translate, useAppLocale } from '../../platform/i18n';
import { formatBytes } from '../../platform/i18n/format-bytes';
import {
  getLibraryFacetValue,
  type LibraryFilterItem,
} from '../../features/media-hub/library-filters';
import { getMediaAssetBlob } from '../persistence/media-library';
import { readLibraryBackground } from '../background-resources/acquisition';
import { formatPreciseTime } from '../library-preview/time-format';

type Entry = { id: string; filename: string };

/** A separate preview action never calls the insertion handler. */
export function useMediaPreview<T extends Entry>(
  items: readonly T[],
  facts: (item: T) => LibraryFilterItem | undefined,
  local: boolean,
  singleAction = false
) {
  const [id, setId] = useState<string>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const item = items.find((row) => row.id === id);

  function close() {
    setId(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  const locale = useAppLocale();
  function details(row: T) {
    const data = facts(row);
    return data
      ? [
          row.filename,
          formatDateTime(data.createdAt, { dateStyle: 'medium' }, locale),
          data.width && data.height ? data.width + ' × ' + data.height : '',
          formatBytes(data.size),
        ]
          .filter(Boolean)
          .join(' · ')
      : row.filename;
  }
  function card(row: T, content: ReactNode) {
    return (
      <div key={row.id} className="review-media-card">
        {content}
        {!singleAction && (
          <button
            type="button"
            className="review-media-eye"
            aria-label={translate('gallery.videoReview.mediaPreview') + ' · ' + row.filename}
            title={translate('gallery.videoReview.mediaPreview')}
            onClick={(event) => {
              trigger.current = event.currentTarget;
              setId(row.id);
            }}
          >
            <Eye size={16} aria-hidden />
          </button>
        )}
      </div>
    );
  }
  function render(thumbnail: (item: T) => ReactNode) {
    return item ? (
      <MediaPreview key={item.id} item={item} data={facts(item)} local={local}>
        {thumbnail(item)}
      </MediaPreview>
    ) : null;
  }
  return { card, render, close, item, details };
}

function MediaPreview({
  item,
  data,
  local,
  children,
}: {
  item: Entry;
  data: LibraryFilterItem | undefined;
  local: boolean;
  children: ReactNode;
}) {
  const locale = useAppLocale();
  const image = data?.mimeType.startsWith('image/');
  const audio = data?.mimeType.startsWith('audio/');
  const { url, fail } = useMediaUrl(item.id, !!image, local);
  const info = data
    ? [
        [
          translate('gallery.app.facetTitle.created'),
          formatDateTime(data.createdAt, { dateStyle: 'medium', timeStyle: 'short' }, locale),
        ],
        [
          translate('gallery.app.facetTitle.format'),
          getLibraryFacetValue(data, 'format', 0)?.toUpperCase(),
        ],
        [
          translate('gallery.app.facetTitle.resolution'),
          data.width && data.height ? data.width + ' × ' + data.height : null,
        ],
        [
          translate('gallery.app.facetTitle.duration'),
          data.duration ? formatPreciseTime(data.duration) : null,
        ],
        [translate('gallery.app.facetTitle.size'), formatBytes(data.size)],
      ]
    : [];
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
      <div
        className="grid aspect-video place-items-center overflow-hidden rounded
        bg-[var(--sniptale-color-surface-canvas)]"
      >
        {!url ? (
          children
        ) : image ? (
          <img
            src={url}
            alt={item.filename}
            className="h-full min-h-0 w-full object-contain"
            onError={fail}
          />
        ) : audio ? (
          <audio controls src={url} className="w-full" onError={fail} />
        ) : (
          <video
            controls
            playsInline
            preload="metadata"
            src={url}
            className="h-full min-h-0 w-full"
            onError={fail}
          />
        )}
      </div>
      <h3 className="break-all text-sm font-medium">{item.filename}</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-2">
        {info.map(
          ([label, value]) =>
            value && (
              <div className="contents" key={label}>
                <dt className="text-[var(--sniptale-color-text-secondary)]">{label}</dt>
                <dd className="text-end">{value}</dd>
              </div>
            )
        )}
      </dl>
    </div>
  );
}

export function useMediaUrl(id: string, image: boolean, local: boolean, file?: File) {
  const [source, setSource] = useState<{ url: string; blob: Blob }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!local && !file) return;
    const controller = new AbortController();
    let src: string | undefined;
    void (async () => {
      const blob = file
        ? image
          ? await prepareBackgroundImage(file, controller.signal)
          : file
        : image
          ? (await readLibraryBackground(id, controller.signal)).file
          : await getMediaAssetBlob(id);
      if (controller.signal.aborted) return;
      if (!blob) throw Error('unavailable');
      src = URL.createObjectURL(blob);
      setSource({ url: src, blob });
    })().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [image, id, local, file]);
  return {
    url: failed ? undefined : source?.url,
    blob: source?.blob,
    failed,
    fail: () => setFailed(true),
  };
}
