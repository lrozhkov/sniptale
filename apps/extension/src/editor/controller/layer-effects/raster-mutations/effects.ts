import {
  isSharedSourceFilter,
  type EditorRasterEffect,
  type EditorRasterEffectId,
} from '../../../../features/editor/document/effects';
import type { FabricImage } from 'fabric';
import { RasterComputeError } from '../../../raster-editing/compute';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../../history/transition-queue';
import { createRasterEffectProjectionBudget, prepareEditorRasterEffects } from '../raster-effects';
import { getEditorLayerEffectDefinitionsByCategory } from '../registry';
import { isEditorRasterObject, previewEditorRasterEffects } from '../filters';
import {
  applyRasterEffectsToObject,
  commitLayerMutation,
  getRasterEffectObject,
  ensureRasterObject,
  type LayerMutationContext,
  upsertEditorRasterEffect,
} from '../mutation-shared';

export async function applyEditorLayerRasterEffect(
  context: LayerMutationContext & {
    effect: EditorRasterEffect;
    id: string;
  }
): Promise<void> {
  const object = getRasterEffectObject(context.canvas, context.id);
  if (!context.canvas || !object) throw new RasterComputeError('cancelled');
  if (hasPendingEditorDocumentTransition(context.canvas)) throw new RasterComputeError('cancelled');
  if (object.sniptaleRole === 'background') {
    await context.rasterCorrections?.apply(
      context.id,
      (accepted) => upsertEditorRasterEffect(accepted, context.effect),
      false
    );
    return;
  }
  context.rasterCorrections?.reset();
  const { canvas, effect } = context;
  const revision = getEditorDocumentTransitionRevision(canvas);
  const token = context.createLayerMutationToken();
  const isCurrent = (mutation: number) =>
    context.isLayerMutationTokenCurrent(mutation) &&
    !hasPendingEditorDocumentTransition(canvas) &&
    getEditorDocumentTransitionRevision(canvas) === revision;
  const prepareReplacement =
    effect.enabled && isSharedSourceFilter(effect)
      ? async (replacement: FabricImage) => {
          createRasterEffectProjectionBudget(canvas.getObjects())(replacement);
          await prepareEditorRasterEffects(replacement, [effect]);
        }
      : undefined;
  const target = await ensureRasterObject(
    { ...context, isLayerMutationTokenCurrent: isCurrent },
    object,
    token,
    prepareReplacement
  );
  if (!target || !isCurrent(token) || !isEditorRasterObject(target))
    throw new RasterComputeError('cancelled');
  if (prepareReplacement && target !== object) {
    commitLayerMutation(context, canvas);
    return;
  }
  await applyRasterEffectsToObject(
    context,
    target,
    upsertEditorRasterEffect(target.sniptaleEffects ?? [], context.effect),
    context.canvas
  );
}

async function changeExistingRasterEffects(
  context: LayerMutationContext & { id: string },
  updateEffects: (accepted: EditorRasterEffect[]) => EditorRasterEffect[]
): Promise<void> {
  const object = getRasterEffectObject(context.canvas, context.id);
  if (!context.canvas || !object) {
    throw new RasterComputeError('cancelled');
  }
  if (hasPendingEditorDocumentTransition(context.canvas)) throw new RasterComputeError('cancelled');

  if (object.sniptaleRole === 'background') {
    await context.rasterCorrections?.apply(context.id, updateEffects, false);
    return;
  }

  const accepted = object.sniptaleEffects ?? [];
  const next = updateEffects(accepted);
  if (next === accepted) return;
  context.rasterCorrections?.reset();
  await applyRasterEffectsToObject(context, object, next, context.canvas);
}

export async function updateEditorLayerRasterEffect(
  context: LayerMutationContext & {
    effect: EditorRasterEffect;
    id: string;
    moveBy?: -1 | 1 | undefined;
  }
): Promise<void> {
  const { effect, moveBy } = context;
  await changeExistingRasterEffects(context, (accepted) =>
    moveBy === undefined
      ? upsertEditorRasterEffect(accepted, effect)
      : moveRasterFilter(accepted, effect.id, moveBy)
  );
}

const filterIds = new Set(getEditorLayerEffectDefinitionsByCategory('filters').map(({ id }) => id));

function moveRasterFilter(
  accepted: EditorRasterEffect[],
  id: EditorRasterEffectId,
  moveBy: -1 | 1
): EditorRasterEffect[] {
  const indices = accepted.flatMap((effect, index) => (filterIds.has(effect.id) ? [index] : []));
  const index = indices.findIndex((position) => accepted[position]?.id === id);
  const from = indices[index];
  const to = indices[index + moveBy];
  if (from === undefined || to === undefined) return accepted;
  const next = [...accepted];
  [next[from], next[to]] = [accepted[to]!, accepted[from]!];
  return next;
}

export async function previewEditorLayerRasterEffect(
  context: LayerMutationContext & {
    effect: EditorRasterEffect;
    id: string;
  }
): Promise<void> {
  const object = getRasterEffectObject(context.canvas, context.id);
  if (
    object &&
    context.rasterCorrections &&
    (object.sniptaleRole === 'background' || isEditorRasterObject(object))
  ) {
    await context.rasterCorrections?.apply(
      context.id,
      (accepted) => upsertEditorRasterEffect(accepted, context.effect),
      true
    );
    return;
  }
  if (!context.canvas || !object || !isEditorRasterObject(object)) {
    return;
  }

  previewEditorRasterEffects(
    object,
    upsertEditorRasterEffect(object.sniptaleEffects ?? [], context.effect)
  );
  context.canvas.requestRenderAll();
}

export function resetEditorLayerRasterEffectPreview(
  context: LayerMutationContext & {
    id: string;
  }
): void {
  if (context.rasterCorrections) {
    context.rasterCorrections.reset();
    return;
  }
  const object = getRasterEffectObject(context.canvas, context.id);
  if (
    !context.canvas ||
    !object ||
    object.sniptaleRole === 'background' ||
    !isEditorRasterObject(object)
  ) {
    return;
  }

  previewEditorRasterEffects(object, object.sniptaleEffects ?? []);
  context.canvas.requestRenderAll();
}

export async function removeEditorLayerRasterEffect(
  context: LayerMutationContext & {
    effectId: EditorRasterEffectId;
    id: string;
  }
): Promise<void> {
  await changeExistingRasterEffects(context, (accepted) =>
    accepted.filter((effect) => effect.id !== context.effectId)
  );
}
