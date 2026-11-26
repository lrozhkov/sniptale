import { useEffect, useRef, useState } from 'react';
import {
  QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
  type QuickEditBackgroundSettings,
} from '../../features/video/review/advanced/types';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import {
  admitQuickEditSourceStyle,
  isQuickEditSourceStyleFamilyInherited,
} from '../../features/video/review/advanced/source-style';
import { importReviewBackgroundImage } from '../../workflows/video-review/background-image';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { probeStoredBackgroundRaster } from '../../workflows/background-images/intake';
import type { useReviewAdvanced } from './use-advanced';

type ReviewBackgroundImportTarget = { kind: 'base' } | { kind: 'source-style'; id: string };

/** Import owns admission, pending state and cancellation; the session owns the durable edit. */
export function useReviewBackgroundImport(args: {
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
    file: File,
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
    const controller = new AbortController();
    running.current = controller;
    setPending(true);
    setFailed(false);
    try {
      await args.advanced.flush();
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
            const draftStyle = (args.advanced.readCurrentContent().sourceStyles ?? []).find(
              (style) => style.id === target.id
            );
            if (!draftStyle) throw new Error('Target source style no longer exists.');
            if (
              isQuickEditSourceStyleFamilyInherited(draftStyle, 'background') ||
              !draftStyle.background
            ) {
              throw new Error('Target source style no longer uses a custom background.');
            }
            const styles = before.sourceStyles ?? [];
            const current = styles.find((style) => style.id === target.id);
            if (!current) throw new Error('Target source style no longer exists.');
            if (
              isQuickEditSourceStyleFamilyInherited(current, 'background') ||
              !current.background
            ) {
              throw new Error('Target source style no longer uses a custom background.');
            }
            const admitted = admitQuickEditSourceStyle(styles, {
              ...current,
              background: updateQuickEditBackground(current.background, {
                enabled: true,
                type: 'image',
                assetId,
              }),
            });
            if (!admitted) throw new Error('Target source style update was refused.');
            await args.session.commit({
              id: crypto.randomUUID(),
              at: Date.now(),
              target: 'advancedContent',
              before,
              after: {
                ...before,
                schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
                sourceStyles: admitted,
              },
            });
            return;
          }
          await args.session.commit({
            id: crypto.randomUUID(),
            at: Date.now(),
            target: 'advancedContent',
            before,
            after: {
              ...before,
              background: updateQuickEditBackground(before.background, {
                enabled: true,
                type: 'image',
                assetId,
              }),
            },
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
