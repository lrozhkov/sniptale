import {
  Canvas2dFilterBackend,
  type filters,
  util,
  type FabricImage,
  type T2DPipelineState,
} from 'fabric';
import {
  isSharedSourceFilter,
  toSourceImageFilter,
  type EditorRasterEffect,
} from '../../../features/editor/document/effects';
import { assertRasterSize } from '../../raster-editing/contracts';
import {
  SourceImageFilterError,
  type SourceImageFilter,
} from '../../../features/image-filters/contract';
import { applySourceImageFilters } from '../../../features/image-filters/reference';
import { createRasterComputeWorkerClient } from '../../raster-editing/compute-worker-client';
import { createEditorRasterFilter } from './filter-catalog';

type SourcePass =
  | { kind: 'shared'; effects: SourceImageFilter[] }
  | {
      kind: 'fabric';
      effect: filters.BaseFilter<string>;
    };

function createPasses(effects: readonly EditorRasterEffect[]): SourcePass[] {
  const passes: SourcePass[] = [];
  for (const effect of effects) {
    if (!effect.enabled) continue;
    if (isSharedSourceFilter(effect)) {
      const current = passes.at(-1);
      const entry = toSourceImageFilter(effect);
      if (current?.kind === 'shared') current.effects.push(entry);
      else passes.push({ kind: 'shared', effects: [entry] });
    } else {
      const filter = createEditorRasterFilter(effect);
      if (filter && !filter.isNeutralState()) passes.push({ kind: 'fabric', effect: filter });
    }
  }
  return passes;
}

export function getRasterEffectSourceSize(image: FabricImage) {
  const source = image._originalElement;
  const width = ('naturalWidth' in source && source.naturalWidth) || source.width;
  const height = ('naturalHeight' in source && source.naturalHeight) || source.height;
  return { width, height };
}

function sourcePipeline(image: FabricImage): T2DPipelineState {
  const source = image._originalElement;
  const size = getRasterEffectSourceSize(image);
  assertRasterSize(size);
  const { width, height } = size;
  const output = util.createCanvasElement();
  output.width = width;
  output.height = height;
  const ctx = output.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new SourceImageFilterError();
  ctx.drawImage(source, 0, 0, width, height);
  return {
    sourceWidth: width,
    sourceHeight: height,
    imageData: ctx.getImageData(0, 0, width, height),
    originalEl: source,
    canvasEl: output,
    ctx,
    filterBackend: new Canvas2dFilterBackend(),
  };
}

function finishPipeline(state: T2DPipelineState): HTMLCanvasElement {
  state.ctx.putImageData(state.imageData, 0, 0);
  return state.canvasEl;
}

export function assignSharedSourceFilterOutput(
  image: FabricImage,
  output: HTMLCanvasElement
): void {
  image.removeTexture(`${image.cacheKey}_filtered`);
  // The accepted effect metadata is the serialized source of truth for this pipeline.
  image.filters = [];
  image._filteredEl = output;
  image._element = output;
  image.set('dirty', true);
}

// Synchronous rehydration uses the equivalent reference implementation.
export function renderSharedSourceFilters(image: FabricImage, effects: EditorRasterEffect[]): void {
  const state = sourcePipeline(image);
  for (const pass of createPasses(effects)) {
    if (pass.kind === 'fabric') {
      pass.effect.applyTo(state);
    } else {
      const { imageData } = state;
      imageData.data.set(
        applySourceImageFilters(imageData.data, imageData.width, imageData.height, {
          version: 1,
          filters: pass.effects,
        })
      );
    }
  }
  assignSharedSourceFilterOutput(image, finishPipeline(state));
}

/** Filter the original plane. Fabric applies the crop and transform after publication. */
export async function prepareSharedSourceFilters(
  image: FabricImage,
  effects: readonly EditorRasterEffect[],
  signal?: AbortSignal
): Promise<HTMLCanvasElement> {
  signal?.throwIfAborted();
  const state = sourcePipeline(image);
  const compute = createRasterComputeWorkerClient();
  try {
    for (const pass of createPasses(effects)) {
      if (pass.kind === 'fabric') {
        pass.effect.applyTo(state);
      } else {
        const result = await compute.run(
          {
            kind: 'source-filters',
            image: state.imageData,
            stack: { version: 1, filters: pass.effects },
          },
          signal
        );
        if (result.kind !== 'filtered-source') throw new SourceImageFilterError();
        state.imageData.data.set(result.pixels);
      }
    }
    signal?.throwIfAborted();
    return finishPipeline(state);
  } finally {
    compute.dispose();
  }
}
