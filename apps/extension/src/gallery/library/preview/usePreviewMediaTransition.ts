import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { GalleryItem } from '../items';
import { hasPreviewBlob } from './resources';
import type { GalleryPreviewPresentation } from '../types';

interface PreviewTransitionFrame {
  item: GalleryItem;
  naturalSize: { height: number; width: number } | null;
  previewUrl: string | null;
  requestKey: string;
}

/** Keeps the last decoded frame while the selected request prepares its replacement. */
export function usePreviewMediaTransition(args: {
  item: GalleryItem;
  previewUrl: string | null;
  loadStatus?: 'loading' | 'ready' | 'missing' | 'error' | undefined;
  requestRevision?: number | undefined;
  onPresented?: ((presentation: GalleryPreviewPresentation) => void) | undefined;
}) {
  const requestKey = `${args.requestRevision ?? 0}:${args.item.id}:${args.previewUrl ?? ''}`;
  const request = useRef(requestKey);
  request.current = requestKey;
  const callback = useRef(args.onPresented);
  callback.current = args.onPresented;
  const [frame, setFrame] = useState<PreviewTransitionFrame | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const media = hasPreviewBlob(args.item);
  const terminal = media && (args.loadStatus === 'missing' || args.loadStatus === 'error');
  const invalid = failure === requestKey;
  const pending = !terminal && !invalid && frame?.requestKey !== requestKey;
  const video =
    media &&
    (args.item.kind === 'video' || args.item.kind === 'recording') &&
    args.previewUrl !== null;
  const { item, previewUrl, loadStatus, requestRevision } = args;
  const commit = useCallback(
    (naturalSize: PreviewTransitionFrame['naturalSize']) => {
      if (request.current !== requestKey) return;
      setFrame((current) =>
        current?.requestKey === requestKey
          ? current
          : {
              item,
              previewUrl,
              naturalSize,
              requestKey,
            }
      );
    },
    [item, previewUrl, requestKey]
  );
  const fail = useCallback(() => {
    if (request.current === requestKey) setFailure(requestKey);
  }, [requestKey]);

  useEffect(() => {
    if (terminal || invalid) {
      setFrame(null);
      return;
    }
    if (media && (!previewUrl || loadStatus === 'loading')) return;
    if (video) return;
    let disposed = false;
    if (
      media &&
      previewUrl &&
      (item.kind === 'image' || item.kind === 'screenshot' || item.kind === 'web-archive')
    ) {
      const image = new Image();
      image.onload = () => {
        if (!disposed) commit({ height: image.naturalHeight, width: image.naturalWidth });
      };
      image.onerror = () => {
        if (!disposed) fail();
      };
      image.src = previewUrl;
      return () => {
        disposed = true;
        image.onload = null;
        image.onerror = null;
        image.src = '';
      };
    }
    commit(null);
    return () => {
      disposed = true;
    };
  }, [terminal, invalid, loadStatus, media, video, previewUrl, item.kind, commit, fail]);

  const outcome = terminal || invalid ? 'terminal' : pending ? null : 'presented';
  useEffect(() => {
    if (outcome)
      callback.current?.({
        requestRevision: requestRevision ?? 0,
        url: outcome === 'presented' ? previewUrl : null,
        outcome,
      });
  }, [requestKey, outcome, requestRevision, previewUrl]);
  return {
    frame: terminal || invalid ? null : frame,
    pending,
    invalid,
    commitVideo: () => commit(null),
    fail,
    prepareVideo: video && pending && args.loadStatus !== 'loading',
  };
}

export function usePreviewMediaTransitionAnimation(
  elementRef: RefObject<HTMLDivElement | null>,
  frame: PreviewTransitionFrame | null
) {
  const key = frame?.requestKey;
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (
      !key ||
      !element?.animate ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const animation = element.animate([{ opacity: 0.9 }, { opacity: 1 }], {
      duration: 120,
      easing: 'ease-out',
    });
    return () => animation.cancel();
  }, [elementRef, key]);
}
