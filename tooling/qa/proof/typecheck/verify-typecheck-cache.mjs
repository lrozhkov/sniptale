import { isDeepStrictEqual } from 'node:util';

import {
  createExecutionFingerprint,
  recordSuccessfulExecution,
  resolveReusableExecution,
} from '../../runtime/cache/execution-cache.mjs';
import { collectRepositoryContext } from '../../runtime/observability/repository-context.mjs';
import {
  FULL_TYPECHECK_PROJECT_IDS,
  TYPECHECK_PROJECTS,
} from './typecheck-project-definitions.mjs';

const TYPECHECK_TOOL = 'verify-typecheck.mjs';
const TYPECHECK_MODE = 'workspace-state-v2';
const TYPECHECK_CONFIG_FILES = [
  'tooling/ci/mediabunny/normalize.mjs',
  'tooling/ci/mediabunny/patch-manifest.json',
  'tooling/ci/mediabunny/patch-payload.json.gz',
  'tooling/ci/mediabunny/source.patch',
  'tooling/ci/mediabunny/LICENSE',

  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.node.json',
  'packages/ui/src/styles/imports.d.ts',
  'tooling/dev-surface/vite.config.ts',
  'tooling/dev-surface/profiles.mjs',
  'tooling/test/harness/dev-surface.ts',
  'tooling/release/package/axe-static.mjs',
  'apps/extension/vite.config.ts',
  'apps/extension/build/content-runtime-build-id.ts',
  'apps/extension/build/injected-build.ts',
  'apps/extension/build/injected-build-shim-guard.ts',
  'apps/extension/build/injected-build-support.ts',
  'apps/extension/build/layout.data.json',
  'apps/extension/build/layout.ts',
  'apps/extension/build/extension-html-inputs.ts',
  'tooling/qa/proof/typecheck/typecheck-project-definitions.mjs',
  'tooling/qa/proof/typecheck/typecheck-project-map.mjs',
  'tooling/qa/analysis/source/typescript-cli.mjs',
  'tooling/qa/proof/typecheck/execution/check.mjs',
  'tooling/qa/proof/typecheck/verify-typecheck-cache.mjs',
];

function hasValidProjects(mode, ids) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) return false;
  if (mode === 'full') {
    return (
      ids.length === FULL_TYPECHECK_PROJECT_IDS.length &&
      FULL_TYPECHECK_PROJECT_IDS.every((id) => ids.includes(id))
    );
  }
  return (
    mode === 'affected' &&
    ids.every((id) => TYPECHECK_PROJECTS.some((project) => project.id === id))
  );
}

export function createTypecheckStateFingerprint({ cwd = process.cwd(), targetFiles = [] } = {}) {
  const { head, treeFingerprint, diffFingerprint, changedFileCount } = collectRepositoryContext({
    rootDir: cwd,
  });
  if (!head || !treeFingerprint || !diffFingerprint) return null;
  const { fingerprint } = createExecutionFingerprint({
    cwd,
    targetFiles,
    configFiles: TYPECHECK_CONFIG_FILES,
  });
  return { head, treeFingerprint, diffFingerprint, changedFileCount, fingerprint };
}

function createTypecheckKeyInputs({ checkedProjectIds, cwd, mode, targetFiles }) {
  if (!hasValidProjects(mode, checkedProjectIds)) return null;
  const snapshot = createTypecheckStateFingerprint({ cwd, targetFiles });
  if (!snapshot) return null;
  return {
    checkedProjectIds: [...checkedProjectIds].sort(),
    mode,
    snapshot,
    targetFiles: [...targetFiles].sort(),
  };
}

export function recordSuccessfulTypecheck({
  checkedProjectIds = [],
  cwd = process.cwd(),
  mode = 'full',
  targetFiles = [],
  snapshot,
  source = 'unknown',
} = {}) {
  const keyInputs = createTypecheckKeyInputs({ checkedProjectIds, cwd, mode, targetFiles });
  if (!keyInputs || !isDeepStrictEqual(snapshot, keyInputs.snapshot)) return null;
  return recordSuccessfulExecution({
    cwd,
    tool: TYPECHECK_TOOL,
    mode: TYPECHECK_MODE,
    source,
    targetFiles,
    configFiles: TYPECHECK_CONFIG_FILES,
    keyInputs,
  });
}

export function resolveReusableTypecheckState({
  checkedProjectIds = [],
  cwd = process.cwd(),
  mode = 'full',
  targetFiles = [],
} = {}) {
  const keyInputs = createTypecheckKeyInputs({ checkedProjectIds, cwd, mode, targetFiles });
  if (!keyInputs) return { matched: false, reason: 'typecheck proof inputs are incomplete' };
  const reusableState = resolveReusableExecution({
    cwd,
    tool: TYPECHECK_TOOL,
    mode: TYPECHECK_MODE,
    targetFiles,
    configFiles: TYPECHECK_CONFIG_FILES,
    keyInputs,
  });

  if (reusableState.matched) {
    return reusableState;
  }

  if (reusableState.reason === 'no cached execution state') {
    return {
      matched: false,
      reason: 'no cached typecheck state',
    };
  }

  return {
    matched: false,
    reason: 'workspace state changed since the last successful typecheck',
  };
}
