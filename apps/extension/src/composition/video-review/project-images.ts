import { withScene } from '../../features/video/review/montage/composition';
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

export type ReviewLayerTarget = { compositionId: string };

type ImageTarget = {
  layer?: ReviewLayerTarget;
  target: (typeof editingImageTargets)[number];
  styleId?: string | undefined;
  originMediaId?: string | undefined;
};
export type ImageAction = ImageTarget & {
  kind: 'image';
  signal: AbortSignal;
  assertCurrent(): void;
} & ({ file: File } | { libraryId: string });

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
  const value = sequence.composition;
  const point = value?.points.find((entry) => entry.id === target.compositionId);
  if (!value || !point?.background) throw Error('stale');
  const background = updateQuickEditBackground(point.background, {
    enabled: true,
    type: 'image',
    assetId,
    layout: {
      padding: 0,
      cornerRadius: 0,
      blur: point.background.enabled ? (point.background.layout.blur ?? 0) : 0,
    },
  });
  const plan = planSequenceEdit(
    sequence,
    {
      kind: 'composition',
      value: withScene(value, point.id, { background }),
    },
    () => crypto.randomUUID()
  );
  if (!plan) throw Error('stale');
  return {
    target: 'sequence' as const,
    id: crypto.randomUUID(),
    at: Date.now(),
    action: 'composition' as const,
    change: plan.change,
  };
}

export function withBackgroundImage(
  before: QuickEditAdvancedContent,
  assetId: string,
  styleId?: string,
  composition = false
): QuickEditAdvancedContent {
  const patch = {
    enabled: true,
    type: 'image' as const,
    assetId,
    ...(composition && !styleId && !before.background.enabled
      ? { layout: { padding: 0, cornerRadius: 0 } }
      : {}),
  };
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
  if (sequence && request.target === 'background' && request.styleId) throw Error('invalid');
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
          return commit(assetId, withBackgroundImage(before, assetId, request.styleId, !!sequence));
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
