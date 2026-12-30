import { existsSync } from 'node:fs';
import { posix, resolve } from 'node:path';

import {
  collectImportEdges,
  collectProductionImportEdges,
  isProductionImportTarget,
} from '../architecture-guardrails/helpers.mjs';
import { runOwnerCheck } from '../../../analysis/source-index/owner-syntax.mjs';
import { collectRepositoryFiles } from '../../../analysis/git/git-fallback-repository.mjs';
import { collectCodeFiles } from '../../../analysis/repository/shared-files.mjs';
import {
  isCodeFile,
  repoRoot,
  toRelativePath,
} from '../../../analysis/repository/shared-paths.mjs';
import { isExecutedAsScript } from '../../../runtime/process/shared-cli.mjs';
import { readAppCoreOwnerPolicy } from './app-core-owner-policy.mjs';
import { getRuntimeRoots } from '../runtime-topology/model.mjs';

const OWNER_TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

function within(path, root) {
  return path === root || path.startsWith(`${root}/`);
}

function broadBarrelErrors(policy, allFiles) {
  return policy.forbiddenBroadBarrels
    .filter((path) => allFiles.includes(path))
    .map((path) => `broad app-core barrel remains: ${path}`);
}

function authorityErrors(root, policy) {
  return policy.authorityOwners.flatMap((ownerPath) =>
    existsSync(resolve(root, ownerPath)) ? [] : [`authority owner is missing: ${ownerPath}`]
  );
}

function featureOwner(path) {
  return path.startsWith('apps/extension/src/features/') ? path.split('/')[4] : null;
}

function runtimeOwner(path, runtimeRoots) {
  return runtimeRoots.find((root) => within(path, root)) ?? null;
}

function persistenceOwner(path) {
  return path.startsWith('apps/extension/src/composition/persistence/')
    ? path.split('/').slice(0, 6).join('/')
    : null;
}

function appCoreOwner(path) {
  const prefix = 'apps/extension/src/';
  if (!path.startsWith(prefix)) return null;
  const owner = path.slice(prefix.length).split('/')[0];
  return [
    'composition',
    'contracts',
    'features',
    'foundation',
    'platform',
    'ui',
    'workflows',
  ].includes(owner)
    ? owner
    : null;
}

function isFeaturePublicTarget(path, policy) {
  return policy.featurePublicEntrypoints.some(
    (entry) =>
      path === entry || (posix.basename(entry) === 'index.ts' && path === posix.dirname(entry))
  );
}

function isAllowedFeaturePersistenceEdge(from, to, policy) {
  return policy.sameConcernPersistenceEdges.some(
    ([featureRoot, persistenceRoot]) => within(from, featureRoot) && within(to, persistenceRoot)
  );
}

function forbiddenEdgeErrors(root, policy, codeFiles, syntaxIndex) {
  const edges = collectProductionImportEdges(codeFiles, { root, syntaxIndex });
  const runtimeRoots = getRuntimeRoots(root);
  return edges.flatMap((edge) => {
    const from = toRelativePath(edge.from);
    const to = toRelativePath(edge.to);
    const fromFeature = featureOwner(from);
    const toFeature = featureOwner(to);
    if (
      fromFeature &&
      toFeature &&
      fromFeature !== toFeature &&
      !isFeaturePublicTarget(to, policy)
    ) {
      return [`cross-feature deep import: ${from} -> ${to}`];
    }
    const toRuntime = runtimeOwner(to, runtimeRoots);
    if (fromFeature && persistenceOwner(to) && !isAllowedFeaturePersistenceEdge(from, to, policy)) {
      return [`feature imports foreign concrete persistence: ${from} -> ${to}`];
    }
    if (
      persistenceOwner(from) &&
      (toRuntime ||
        within(to, 'apps/extension/src/ui') ||
        within(to, 'apps/extension/src/workflows'))
    ) {
      return [`persistence imports UI/runtime/workflow implementation: ${from} -> ${to}`];
    }
    if (appCoreOwner(from) && toRuntime) {
      return [`app-core imports runtime implementation: ${from} -> ${to}`];
    }
    const forbidden = policy.forbiddenOwnerEdges.find(
      ([fromRoot, toRoot]) => within(from, fromRoot) && within(to, toRoot)
    );
    return forbidden ? [`forbidden app-core owner import: ${from} -> ${to}`] : [];
  });
}

function ownerTestEdgeErrors(root, codeFiles, syntaxIndex) {
  const runtimeRoots = getRuntimeRoots(root);
  const testFiles = codeFiles.filter((file) => OWNER_TEST_FILE_PATTERN.test(toRelativePath(file)));
  return collectImportEdges(testFiles, { root, syntaxIndex })
    .filter((edge) => isProductionImportTarget(edge.to))
    .flatMap((edge) => {
      const from = toRelativePath(edge.from);
      const to = toRelativePath(edge.to);
      return appCoreOwner(from) && runtimeOwner(to, runtimeRoots)
        ? [`app-core owner test imports runtime implementation: ${from} -> ${to}`]
        : [];
    });
}

function collectOwnerCodeFiles(root, allFiles) {
  // The legacy default scan is relative to the process workspace, even for an injected root.
  if (root !== repoRoot || process.cwd() !== repoRoot) return collectCodeFiles();
  return [...new Set(allFiles.filter(isCodeFile))];
}

export function appCoreOwnerErrors({
  root = repoRoot,
  policy = readAppCoreOwnerPolicy(root),
  codeFiles,
  syntaxIndex,
} = {}) {
  const allFiles = collectRepositoryFiles(root);
  const sources = codeFiles === undefined ? collectOwnerCodeFiles(root, allFiles) : codeFiles;
  return [
    ...broadBarrelErrors(policy, allFiles),
    ...authorityErrors(root, policy),
    ...forbiddenEdgeErrors(root, policy, sources, syntaxIndex),
    ...ownerTestEdgeErrors(root, sources, syntaxIndex),
  ].sort();
}

export function runAppCoreOwnerCheck(options = {}) {
  return runOwnerCheck(
    {
      root: options.root ?? repoRoot,
      owner: 'app-core',
      reuseSyntax: options.reuseSyntax,
      implementation: [
        new URL(import.meta.url),
        new URL('../architecture-guardrails/helpers.mjs', import.meta.url),
      ],
    },
    (syntaxIndex) => appCoreOwnerErrors({ ...options, syntaxIndex })
  );
}

if (isExecutedAsScript(import.meta.url)) {
  const errors = appCoreOwnerErrors();
  if (errors.length) {
    process.stderr.write(`App-core owner violations found:\n${errors.join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write('App-core owners: OK\n');
}
