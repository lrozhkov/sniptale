import type { SourceImageFilterStack } from './contract';
import { applySourceImageFilters } from './reference';
import { renderStaticSourceFilters } from './static-render';

const pointwiseFilters = new Set<SourceImageFilterStack['filters'][number]['kind']>([
  'color',
  'monochrome',
  'sepia',
  'vignette',
  'grain',
]);

function hasSmallPointwiseWorkload(image: ImageData, stack: SourceImageFilterStack) {
  const active = stack.filters.filter((filter) => filter.enabled);
  return (
    image.width * image.height * active.length <= 2 * 1024 * 1024 &&
    active.every((filter) => pointwiseFilters.has(filter.kind))
  );
}

/** Small pointwise stacks cost less on CPU than a cold GPU pipeline and readback. */
export async function renderSourceFiltersForEditor(
  image: ImageData,
  stack: SourceImageFilterStack
) {
  return hasSmallPointwiseWorkload(image, stack)
    ? applySourceImageFilters(image.data, image.width, image.height, stack)
    : renderStaticSourceFilters(image, stack);
}
