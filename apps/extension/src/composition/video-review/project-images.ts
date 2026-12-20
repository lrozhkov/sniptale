import { planSequenceEdit } from '../../features/video/review/montage/history';
import { importReviewBackgroundImage } from '../../workflows/video-review/background-image';
import { createReviewWatermarkImageAttachment } from '../../workflows/video-review/watermark-image';
import { prepareStaticLogo } from '../../workflows/background-images/static-logo';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import { translate } from '../../platform/i18n';
import {
  QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
  type QuickEditAdvancedContent,
} from '../../features/video/review/advanced/types';
import {
  admitQuickEditSourceStyle,
  isQuickEditSourceStyleFamilyInherited,
} from '../../features/video/review/advanced/source-style';

import type { editingImageTargets } from '@sniptale/runtime-contracts/video/editing';
import { createReviewPresentationAttachment } from '../../workflows/video-review/presentation-attachment';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import {
  admitPresentationSelection,
  attachedPresentationSettings,
  type ReviewPresentationSelection,
} from './presentation-selection';

export type ReviewLayerTarget = { trackId: string; clipId?: string };

type ImageTarget = {
  layer?: ReviewLayerTarget;
  target: (typeof editingImageTargets)[number];
  styleId?: string | undefined;
  originMediaId?: string | undefined;
};
export type ImageAction = ImageTarget & {
  kind: 'image';
  file: File;
  signal: AbortSignal;
  assertCurrent(): void;
};

export type PresentationAction = {
  kind: 'presentation';
  slot: 'intro' | 'outro';
  muted: boolean;
  signal: AbortSignal;
  assertCurrent(): void;
} & ({ file: File } | { libraryId: string });

export function layerImageOperation(
  sequence: import('../../features/video/review/montage/model').ReviewSequence,
  target: ReviewLayerTarget,
  assetId: string
) {
  const track = sequence.tracks.find((item) => item.id === target.trackId);
  const clip = target.clipId && track?.clips.find((item) => item.id === target.clipId);
  const original = target.clipId ? (clip ? clip.appearance : undefined) : track?.appearance;
  if (!track || !original?.background) throw new Error('stale');
  const background = updateQuickEditBackground(original.background, {
    enabled: true,
    type: 'image',
    assetId,
  });
  const plan = planSequenceEdit(
    sequence,
    {
      kind: 'appearance',
      ...target,
      value: {
        background,
        ...(original.windowHeader !== undefined ? { windowHeader: original.windowHeader } : {}),
        ...(original.sourceFilters !== undefined ? { sourceFilters: original.sourceFilters } : {}),
      },
    },
    () => crypto.randomUUID()
  );
  if (!plan) throw new Error('stale');
  return {
    target: 'sequence' as const,
    id: crypto.randomUUID(),
    at: Date.now(),
    action: 'appearance' as const,
    change: plan.change,
  };
}

export function sequenceBackgroundOperation(
  sequence: import('../../features/video/review/montage/model').ReviewSequence,
  styleId: string,
  assetId: string
) {
  const tracks = sequence.tracks.filter((t) => t.styles.some((style) => style.id === styleId));
  const track = tracks[0];
  const style = track?.styles.find((item) => item.id === styleId);
  if (!track || tracks.length !== 1 || !style?.appearance.background) throw new Error('stale');
  const background = updateQuickEditBackground(style.appearance.background, {
    enabled: true,
    type: 'image',
    assetId,
  });
  const planned = planSequenceEdit(
    sequence,
    {
      kind: 'style',
      trackId: track.id,
      replace: false,
      style: { ...style, appearance: { ...style.appearance, background } },
    },
    () => crypto.randomUUID()
  );
  if (!planned) throw new Error('stale');
  return {
    target: 'sequence' as const,
    id: crypto.randomUUID(),
    at: Date.now(),
    action: 'style' as const,
    change: planned.change,
  };
}

export function withBackgroundImage(
  before: QuickEditAdvancedContent,
  assetId: string,
  styleId?: string
): QuickEditAdvancedContent {
  const patch = { enabled: true, type: 'image' as const, assetId };
  if (!styleId)
    return { ...before, background: updateQuickEditBackground(before.background, patch) };
  const styles = before.sourceStyles ?? [];
  const current = styles.find((style) => style.id === styleId);
  if (!current?.background || isQuickEditSourceStyleFamilyInherited(current, 'background'))
    throw Error('stale');
  const sourceStyles = admitQuickEditSourceStyle(styles, {
    ...current,
    background: updateQuickEditBackground(current.background, patch),
  });
  if (!sourceStyles) throw Error('invalid');
  return { ...before, schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION, sourceStyles };
}

export async function attachProjectImage(
  session: ReturnType<
    typeof import('../../workflows/video-review/session').createVideoReviewSession
  >,
  request: ImageTarget,
  file: File,
  signal: AbortSignal,
  assertCurrent: () => void
) {
  if (request.layer && (request.target !== 'background' || request.styleId)) throw Error('invalid');
  if (request.target === 'intro' || request.target === 'outro') {
    if (request.styleId || request.originMediaId) throw Error('invalid');
    return attachProjectVisual(
      session,
      {
        target: 'presentation',
        selection: {
          picker: { slot: request.target, kind: 'image', source: 'computer' },
          input: { file },
          muted: false,
        },
      },
      signal,
      assertCurrent
    );
  }
  return attachProjectVisual(
    session,
    { ...request, target: request.target, file },
    signal,
    assertCurrent
  );
}

export async function attachProjectVisual(
  session: Parameters<typeof attachProjectImage>[0],
  request:
    | (ImageTarget & { target: 'background' | 'watermark'; file: File })
    | { target: 'presentation'; selection: ReviewPresentationSelection },
  signal: AbortSignal,
  assertCurrent: () => void
) {
  assertCurrent();
  const origin =
    request.target !== 'presentation' && request.originMediaId
      ? { originMediaId: request.originMediaId }
      : {};
  const {
    document: { advancedContent: before, sequence },
    snapshot: { workspace },
  } = session.getSnapshot();
  let attached: string | undefined;
  async function commit(assetId: string, after: typeof before) {
    assertCurrent();
    await session.commitDurable(
      { id: crypto.randomUUID(), at: Date.now(), target: 'advancedContent', before, after },
      assertCurrent
    );
    attached = assetId;
  }
  try {
    if (request.target === 'presentation') {
      const slot = request.selection.picker.slot;
      const admitted = await admitPresentationSelection(request.selection, signal);
      assertCurrent();
      await createReviewPresentationAttachment({
        aggregateId: workspace.aggregateId,
        slot,
        kind: admitted.media.kind,
        acquisition: admitted.acquisition,
        signal,
        assertCurrentTarget: assertCurrent,
        attach: (assetId) =>
          commit(assetId, {
            ...before,
            schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
            presentation: attachedPresentationSettings(
              before.presentation ?? createNeutralPresentationSettings(),
              slot,
              admitted.media,
              assetId
            ),
          }),
      }).run();
    } else if (request.target === 'background') {
      await importReviewBackgroundImage({
        file: request.file,
        ...origin,
        signal,
        attach: async (assetId) => {
          if (request.layer) {
            if (!sequence) throw Error('stale');
            assertCurrent();
            await session.commitDurable(
              layerImageOperation(sequence, request.layer, assetId),
              assertCurrent
            );
            attached = assetId;
            return;
          }
          if (!request.styleId || !sequence)
            return commit(assetId, withBackgroundImage(before, assetId, request.styleId));
          assertCurrent();
          await session.commitDurable(
            sequenceBackgroundOperation(sequence, request.styleId, assetId),
            assertCurrent
          );
          attached = assetId;
        },
      });
    } else {
      const logo = await prepareStaticLogo(request.file, signal);
      assertCurrent();
      const bitmap = await createImageBitmap(logo);
      const { width, height } = bitmap;
      bitmap.close();
      const initial =
        before.watermark ??
        createQuickEditWatermark(translate('gallery.videoReview.watermarkSeed'));
      await createReviewWatermarkImageAttachment({
        file: logo,
        ...origin,
        signal,
        aggregateId: workspace.aggregateId,
        assertCurrentTarget: assertCurrent,
        attach: (assetId) =>
          commit(assetId, {
            ...before,
            watermark: {
              ...initial,
              mode: 'image',
              image: {
                assetId,
                width,
                height,
                size: initial.image?.size ?? 0.2,
                opacity: initial.image?.opacity ?? 1,
              },
            },
          }),
      }).run();
    }
  } catch (error) {
    if (attached) throw new Error('unknown-result', { cause: error });
    throw error;
  }
  if (!attached) throw new Error('unknown-result');
  return attached;
}
