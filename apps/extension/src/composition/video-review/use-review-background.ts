import type { BackgroundImageSource } from '../background-resources/picker';
import { useEffect, useRef, useState } from 'react';
import type { QuickEditBackgroundSettings } from '../../features/video/review/advanced/types';
import { type ReviewLayerTarget, layerImageOperation, withBackgroundImage } from './project-images';
import type { LoadedReview } from './use-session';
import { isQuickEditSourceStyleFamilyInherited } from '../../features/video/review/advanced/source-style';
import { importReviewBackgroundImage } from '../../workflows/video-review/background-image';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { probeStoredBackgroundRaster } from '../../workflows/background-images/intake';
import type { useReviewAdvanced } from './use-advanced';

type ReviewBackgroundImportTarget =
  | { kind: 'layer'; layer: ReviewLayerTarget }
  | { kind: 'base' }
  | { kind: 'source-style'; id: string };

/** Import owns admission, pending state and cancellation; the session owns the durable edit. */
export function useReviewBackgroundImport(args: {
  upload?: LoadedReview['upload'];
  advanced: ReturnType<typeof useReviewAdvanced>;
  session: ReturnType<
    typeof import('../../workflows/video-review/session').createVideoReviewSession
  >;
  allowed(): boolean;
  isTargetActive?(target: ReviewBackgroundImportTarget): boolean;
}) {
  const running = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(
    () => () => {
      running.current?.abort();
    },
    []
  );
  const importImage = async (
    file: BackgroundImageSource,
    originMediaId?: string,
    target: ReviewBackgroundImportTarget = { kind: 'base' }
  ) => {
    if (running.current || !args.allowed()) return;
    if (args.isTargetActive && !args.isTargetActive(target)) return;
    if (target.kind === 'source-style') {
      const initialStyle = (args.advanced.readCurrentContent().sourceStyles ?? []).find(
        (style) => style.id === target.id
      );
      if (
        !initialStyle ||
        isQuickEditSourceStyleFamilyInherited(initialStyle, 'background') ||
        !initialStyle.background
      )
        return;
    }
    const sequence =
      target.kind !== 'base' ? args.session.getSnapshot().document.sequence : undefined;
    if (sequence && target.kind === 'source-style') return;
    const controller = new AbortController();
    running.current = controller;
    setPending(true);
    setFailed(false);
    try {
      await args.advanced.flush();
      if (args.upload) {
        await args.upload({
          kind: 'image',
          target: 'background',
          ...('libraryId' in file ? file : { file, originMediaId }),
          signal: controller.signal,
          ...(target.kind === 'layer' ? { layer: target.layer } : {}),
          styleId: target.kind === 'source-style' ? target.id : undefined,
          assertCurrent() {
            controller.signal.throwIfAborted();
            if (args.isTargetActive && !args.isTargetActive(target)) throw Error('stale');
          },
        });
        return;
      }
      if ('libraryId' in file) throw Error('remote-image-required');
      await importReviewBackgroundImage({
        file,
        ...(originMediaId ? { originMediaId } : {}),
        signal: controller.signal,
        attach: async (assetId) => {
          controller.signal.throwIfAborted();
          if (args.isTargetActive && !args.isTargetActive(target)) {
            throw new Error('Background import target changed before settle.');
          }
          const before = args.session.getSnapshot().document.advancedContent;
          if (target.kind === 'source-style') {
            const draft = (args.advanced.readCurrentContent().sourceStyles ?? []).find(
              (style) => style.id === target.id
            );
            if (!draft?.background || isQuickEditSourceStyleFamilyInherited(draft, 'background'))
              throw Error('stale');
          }
          if (target.kind === 'layer') {
            if (!sequence) throw new Error('stale');
            await args.session.commit(layerImageOperation(sequence, target.layer, assetId));
            return;
          }
          await args.session.commit({
            id: crypto.randomUUID(),
            at: Date.now(),
            target: 'advancedContent',
            before,
            after: withBackgroundImage(
              before,
              assetId,
              target.kind === 'source-style' ? target.id : undefined,
              !!args.session.getSnapshot().document.sequence
            ),
          });
        },
      });
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      running.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  };
  return { importImage, pending, failed };
}

/** Resolves the background reference and revokes obsolete preview URLs on change or close. */
export function useReviewBackgroundImage(
  background: QuickEditBackgroundSettings,
  pending = false,
  options?: { verifyRaster?: boolean }
) {
  const id = background.enabled && background.type === 'image' ? background.assetId : null;
  const verifyRaster = options?.verifyRaster ?? false;
  const [image, setImage] = useState<{ id: string; verified: boolean; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    let url: string | null = null;
    setImage(null);
    setFailed(false);
    if (id && !pending)
      void resolveReviewAssetBytes(id)
        .then(async (blob) => {
          if (!current || controller.signal.aborted) return;
          if (!blob) throw new Error('Missing background.');
          if (verifyRaster) await probeStoredBackgroundRaster(blob, controller.signal);
          if (!current || controller.signal.aborted) return;
          url = URL.createObjectURL(blob);
          setImage({ id, verified: verifyRaster, url });
        })
        .catch(() => {
          if (current && !controller.signal.aborted) setFailed(true);
        });
    return () => {
      current = false;
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, attempt, pending, verifyRaster]);
  return {
    url: image && image.id === id && (!verifyRaster || image.verified) ? image.url : undefined,
    failed,
    retry: () => setAttempt((value) => value + 1),
  };
}
