import fs from 'node:fs';

import { createFileContentFingerprint } from '../cache/file-fingerprint.mjs';
import { collectRepositoryContext } from '../observability/repository-context.mjs';
import { resolveFocusedFiles } from '../../composition/checkpoint/focused-qa-helpers.mjs';
import { collectCodeFiles } from '../../analysis/repository/shared-files.mjs';
import { fromRelativePath } from '../../analysis/repository/shared-paths.mjs';
import {
  filterImportOnlyDiffFiles,
  filterImportOrMockOnlyDiffFiles,
} from '../../analysis/imports/import-only-diff/check.mjs';
import { collectChangedTargets } from './changed-targets.helpers.mjs';

const JS_LIKE_FILE_PATTERN = /\.(?:ts|tsx|js|mjs|cjs)$/u;

export function addBehavioralDiffScope(context) {
  const qualityCodeFiles = filterImportOrMockOnlyDiffFiles(
    filterImportOnlyDiffFiles(context.codeFiles)
  );
  const codeFileSet = new Set(context.codeFiles);
  const qualityCodeFileSet = new Set(qualityCodeFiles);
  const qualityTargetFiles = context.targetFiles.filter(
    (file) => !codeFileSet.has(file) || qualityCodeFileSet.has(file)
  );
  const qualityTargetFileSet = new Set(qualityTargetFiles);

  return {
    ...context,
    qualityCodeFiles,
    qualityJsLikeFiles: context.jsLikeFiles.filter((file) => qualityTargetFileSet.has(file)),
    qualityTargetFiles,
  };
}

function repositoryMatches(repository) {
  const current = collectRepositoryContext();
  return Boolean(
    repository?.head &&
    repository.head === current.head &&
    repository.treeFingerprint &&
    repository.treeFingerprint === current.treeFingerprint &&
    repository.diffFingerprint &&
    repository.diffFingerprint === current.diffFingerprint &&
    repository.changedFileCount === current.changedFileCount
  );
}

// Compare the admitted input without replacing the run identity or repeating the scope analysis.
export function verificationInputIssue(context, { contextCollector, repository }) {
  try {
    // The repository snapshot covers additions outside the original target list.
    const current = repository ? context : contextCollector();
    const targetFiles = current.allTargetFiles ?? current.targetFiles;
    if (!Array.isArray(targetFiles)) throw new Error('Missing QA input list');
    if (
      createFileContentFingerprint(targetFiles) !== context.allFingerprint ||
      (repository !== undefined && !repositoryMatches(repository))
    ) {
      return 'QA inputs changed during verification. Run the wrapper again for the current diff.';
    }
    return null;
  } catch {
    return 'Unable to verify the current QA inputs. Run the wrapper again.';
  }
}

export function collectCurrentDiffContext() {
  const targetFiles = resolveFocusedFiles();
  const existingTargetFiles = targetFiles.filter((file) => fs.existsSync(fromRelativePath(file)));
  const changedTargets = collectChangedTargets({ scope: 'workspace' });
  const targetFileSet = new Set(targetFiles);

  return addBehavioralDiffScope({
    targetFiles,
    existingTargetFiles,
    codeFiles: collectCodeFiles(existingTargetFiles),
    jsLikeFiles: existingTargetFiles.filter((file) => JS_LIKE_FILE_PATTERN.test(file)),
    addedFiles: [...(changedTargets.addedFiles ?? [])].filter((file) => targetFileSet.has(file)),
    untrackedFiles: [...changedTargets.untrackedFiles].filter((file) => targetFileSet.has(file)),
    fingerprint: createFileContentFingerprint(targetFiles),
  });
}
