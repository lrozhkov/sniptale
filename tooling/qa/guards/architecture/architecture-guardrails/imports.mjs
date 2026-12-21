import { LAYER_LEAKAGE_BASELINE } from './data.mjs';
import { repoRoot } from '../../../analysis/repository/shared-paths.mjs';
import {
  collectExactBaselineViolations,
  collectProductionImportEdges,
  createViolation,
  isProductionSourceFile,
} from './helpers.mjs';

export function collectLayerLeakageViolations(
  files,
  { baseline = LAYER_LEAKAGE_BASELINE, root = repoRoot } = {}
) {
  const rawViolations = collectProductionImportEdges(files, { root })
    .map(createLayerLeakageViolation)
    .filter(Boolean);
  return collectExactBaselineViolations(rawViolations, baseline, formatExactScopeDrift);
}

function createLayerLeakageViolation(edge) {
  if (
    edge.from.startsWith('apps/extension/src/content/parser/') &&
    edge.to.startsWith('apps/extension/src/content/overlay/')
  ) {
    return createViolation(
      'content-parser-imports-content-overlay',
      edge.from,
      'content/parser must not import content/overlay; move shared behavior to parser contracts or a stable adapter.',
      edge.line
    );
  }
  return null;
}

function formatExactScopeDrift(rule, { added, removed }) {
  return [
    `${rule} exact occurrence scope changed;`,
    `added=[${added.join(', ')}]; removed=[${removed.join(', ')}].`,
    'Update the baseline only after owner review.',
  ].join(' ');
}

export function filterProductionSourceFiles(files) {
  return files.filter(isProductionSourceFile);
}
