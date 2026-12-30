import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { QA_STEP_OCCURRENCES } from '../../catalog/definitions.mjs';
import { repoRoot as defaultRepoRoot } from '../../../analysis/repository/shared-paths.mjs';
import { analyzeExecutableEntrypoint } from '../executables/check.mjs';
import { collectExecutableOriginProjection } from './index.mjs';
import { createExecutableOriginSourceFile } from './source.mjs';

const TOOLING_SOURCE = /\.(?:[cm]?[jt]s|tsx|py|sh)$/u;
const TEST_SOURCE = /(?:\.test\.|\.spec\.|\.test-support\.)/u;
const EMBEDDED_ENTRY_SOURCE =
  /(?:isExecutedAsScript\(import\.meta\.url\)|runIfExecutedAsScript|require\.main\s*===\s*module|file:\/\/.*process\.argv)/u;
const DOCUMENTED_COMMAND_AUTHORITIES = Object.freeze([
  'docs/tooling/operator-handbook.md',
  'docs/tooling/wsl-setup.md',
]);
const WORKFLOW_AUTHORITIES = Object.freeze([
  '.github/workflows/_additional-reports.yml',
  '.github/workflows/_canonical-proof.yml',
  '.github/workflows/pr.yml',
  '.github/workflows/prepare-version.yml',
  '.github/workflows/provenance-finalize.yml',
  '.github/workflows/provenance.yml',
  '.github/workflows/release.yml',
  '.github/workflows/selectel-maintenance.yml',
  '.github/workflows/selectel-smoke.yml',
]);
const HOOK_AUTHORITIES = Object.freeze(['.husky/pre-commit']);
export const REGISTRATION_AUTHORITY_PATHS = Object.freeze(
  [
    ...WORKFLOW_AUTHORITIES,
    ...HOOK_AUTHORITIES,
    ...DOCUMENTED_COMMAND_AUTHORITIES,
    'package.json',
    'tooling/ci/Dockerfile',
    'tooling/ci/selectel/Dockerfile.controller',
    'tooling/qa/composition/catalog/catalog.data.mjs',
    'tooling/test/mutation/package.json',
  ].sort()
);

const REPOSITORY_SCAN_ROOTS = Object.freeze(['apps', 'packages', 'tooling']);
const GIT_LS_FILES_MAX_BUFFER = 64 * 1024 * 1024;

function hasNodeModulesSegment(repositoryPath) {
  return repositoryPath.split('/').includes('node_modules');
}

function isExistingRegularFile(root, repositoryPath) {
  try {
    return fs.lstatSync(path.join(root, repositoryPath)).isFile();
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

function runGitLsFiles(root, args) {
  try {
    return execFileSync('git', ['ls-files', ...args], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: GIT_LS_FILES_MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`git ls-files ${args.join(' ')} failed in ${root}: ${detail}`, {
      cause: error,
    });
  }
}

function collectRepositoryFiles(root, directories) {
  const output = runGitLsFiles(root, [
    '--cached',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    ...directories,
  ]);
  const files = new Set();
  for (const rawPath of output.split('\0')) {
    if (!rawPath) continue;
    const repositoryPath = rawPath.replaceAll('\\', '/');
    if (hasNodeModulesSegment(repositoryPath)) continue;
    if (!isExistingRegularFile(root, repositoryPath)) continue;
    files.add(repositoryPath);
  }
  return [...files].sort();
}

function selectDirectoryFiles(repositoryFiles, directory, predicate) {
  const prefix = `${directory}/`;
  return repositoryFiles.filter(
    (repositoryPath) => repositoryPath.startsWith(prefix) && predicate(repositoryPath)
  );
}

function read(root, repositoryPath) {
  return fs.readFileSync(path.join(root, repositoryPath), 'utf8');
}

function collectTrackedExecutablePaths(root) {
  const output = runGitLsFiles(root, ['--stage', '-z', '--', 'tooling']);
  return new Set(
    output
      .split('\0')
      .filter(Boolean)
      .flatMap((line) => {
        const match = /^(?<mode>\d+)\s+\S+\s+\d+\t(?<file>.+)$/u.exec(line);
        return match?.groups.mode === '100755' ? [match.groups.file] : [];
      })
  );
}

function collectPackageAuthorities(root, repositoryFiles) {
  const nested = REPOSITORY_SCAN_ROOTS.flatMap((directory) =>
    selectDirectoryFiles(
      repositoryFiles,
      directory,
      (repositoryPath) => path.posix.basename(repositoryPath) === 'package.json'
    )
  );
  return ['package.json', ...nested].map((repositoryPath) => ({
    kind: 'package',
    path: repositoryPath,
    source: read(root, repositoryPath),
  }));
}

function collectSourceAuthorities(root, repositoryFiles) {
  const executablePaths = collectTrackedExecutablePaths(root);
  return selectDirectoryFiles(repositoryFiles, 'tooling', (repositoryPath) =>
    TOOLING_SOURCE.test(repositoryPath)
  )
    .filter(
      (repositoryPath) => repositoryPath !== 'tooling/qa/composition/catalog/catalog.data.mjs'
    )
    .map((repositoryPath) => ({
      executableMode: executablePaths.has(repositoryPath),
      kind: TEST_SOURCE.test(repositoryPath) ? 'test-source' : 'source',
      path: repositoryPath,
      source: read(root, repositoryPath),
    }));
}

function collectCatalogAuthority() {
  return {
    controls: QA_STEP_OCCURRENCES.map(({ execution, id, lane, source }) => ({
      execution,
      id,
      lane,
      source,
    })),
    kind: 'catalog',
    path: 'tooling/qa/composition/catalog/catalog.data.mjs',
  };
}

function collectStaticAuthorities(root, repositoryFiles) {
  const docker = selectDirectoryFiles(repositoryFiles, 'tooling', (repositoryPath) =>
    path.posix.basename(repositoryPath).startsWith('Dockerfile')
  ).map((repositoryPath) => ({
    kind: 'docker',
    path: repositoryPath,
    source: read(root, repositoryPath),
  }));
  const html = selectDirectoryFiles(repositoryFiles, 'tooling', (repositoryPath) =>
    repositoryPath.endsWith('.html')
  ).map((repositoryPath) => ({
    kind: 'html',
    path: repositoryPath,
    source: read(root, repositoryPath),
  }));
  const records = [
    ...WORKFLOW_AUTHORITIES.map((repositoryPath) => ({
      kind: 'workflow',
      path: repositoryPath,
      source: read(root, repositoryPath),
    })),
    ...HOOK_AUTHORITIES.map((repositoryPath) => ({
      kind: 'hook',
      path: repositoryPath,
      source: read(root, repositoryPath),
    })),
    ...DOCUMENTED_COMMAND_AUTHORITIES.map((repositoryPath) => ({
      kind: 'docs',
      path: repositoryPath,
      source: read(root, repositoryPath),
    })),
    ...docker,
    ...html,
  ];
  return records.filter(({ path: repositoryPath }) =>
    fs.existsSync(path.join(root, repositoryPath))
  );
}

function classifyNonTargetPopulations(authorities) {
  const embeddedSourceFixtures = [];
  const eagerCandidates = [];
  for (const authority of authorities) {
    if (
      !['source', 'test-source'].includes(authority.kind) ||
      !/\.(?:[cm]?[jt]s|tsx)$/u.test(authority.path)
    ) {
      continue;
    }
    const sourceFile = createExecutableOriginSourceFile(authority.path, authority.source);
    const analysis = analyzeExecutableEntrypoint(authority.source, authority.path, { sourceFile });
    if (authority.kind === 'source' && analysis.classification === 'eager') {
      eagerCandidates.push(authority.path);
    }
    if (authority.kind === 'test-source') {
      if (EMBEDDED_ENTRY_SOURCE.test(authority.source)) {
        embeddedSourceFixtures.push(authority.path);
      }
    }
  }
  return {
    eagerCandidates: eagerCandidates.sort(),
    embeddedSourceFixtures: embeddedSourceFixtures.sort(),
  };
}

export function collectRepositoryExecutableOrigins({ repoRoot = defaultRepoRoot } = {}) {
  const repositoryFiles = collectRepositoryFiles(repoRoot, REPOSITORY_SCAN_ROOTS);
  const sourceAuthorities = collectSourceAuthorities(repoRoot, repositoryFiles);
  const packageAuthorities = collectPackageAuthorities(repoRoot, repositoryFiles);
  const staticAuthorities = collectStaticAuthorities(repoRoot, repositoryFiles);
  const authorities = [
    ...sourceAuthorities,
    ...packageAuthorities,
    ...staticAuthorities,
    collectCatalogAuthority(),
  ];
  const populations = classifyNonTargetPopulations(sourceAuthorities);
  const authorityInputs = [
    'tooling/ci/Dockerfile',
    'tooling/ci/selectel/Dockerfile.controller',
    'tooling/configs/ci/toolchain.lock.json',
    'tooling/test/mutation/package.json',
    'tooling/test/mutation/package-lock.json',
  ].filter((repositoryPath) => fs.existsSync(path.join(repoRoot, repositoryPath)));
  return collectExecutableOriginProjection({
    authorities,
    embeddedSourceFixtures: populations.embeddedSourceFixtures,
    eagerCandidates: populations.eagerCandidates,
    exists: (target) => fs.existsSync(path.join(repoRoot, target)),
    inputs: authorityInputs,
    registrationAuthorityPaths: [
      ...new Set([
        ...REGISTRATION_AUTHORITY_PATHS,
        ...packageAuthorities.map(({ path: authorityPath }) => authorityPath),
        ...staticAuthorities
          .filter(({ kind }) => kind === 'html')
          .map(({ path: authorityPath }) => authorityPath),
      ]),
    ],
  });
}
