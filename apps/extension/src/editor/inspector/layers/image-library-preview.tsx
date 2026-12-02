import { useEffect, useState } from 'react';
import { translate } from '../../../platform/i18n';
import {
  readImageLayerLibraryFile,
  type ImageLayerLibraryItem,
} from '../../workflows/image-layer-library';

/** Owns the full-size preview URL for one selected library image. */
export function ImageLayerLibraryPreview(props: {
  item: ImageLayerLibraryItem;
  onLoad: () => void;
  onFailure: () => void;
}) {
  const { item } = props;
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [dimensions, setDimensions] = useState('');
  useEffect(() => {
    const request = new AbortController();
    let objectUrl: string | undefined;
    void readImageLayerLibraryFile(item, request.signal).then(
      (file) => {
        if (request.signal.aborted) return;
        objectUrl = URL.createObjectURL(file);
        setUrl(objectUrl);
      },
      () => {
        if (!request.signal.aborted) setFailed(true);
      }
    );
    return () => {
      request.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item]);

  if (failed)
    return (
      <p role="alert" className="p-3">
        {translate('editor.imageLayerLibrary.unavailable')}
      </p>
    );
  if (!url)
    return (
      <p role="status" className="p-3">
        {translate('editor.imageLayerLibrary.loading')}
      </p>
    );
  return (
    <figure className="m-0 flex h-full min-h-0 flex-col gap-2 p-2">
      <img
        data-ui="editor.layers.image-library.preview-image"
        src={url}
        alt={item.title}
        onLoad={(event) => {
          const image = event.currentTarget;
          setDimensions(`${image.naturalWidth} × ${image.naturalHeight}`);
          props.onLoad();
        }}
        onError={() => {
          setFailed(true);
          props.onFailure();
        }}
        className="min-h-0 w-full flex-1 rounded bg-[var(--sniptale-color-surface-canvas)] object-contain"
      />
      {dimensions ? (
        <figcaption className="shrink-0 text-xs text-[var(--sniptale-color-text-secondary)]">
          {dimensions}
        </figcaption>
      ) : null}
    </figure>
  );
}
