import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { repoRoot } from '../../../analysis/repository/shared-paths.mjs';
import { getSourceSnapshotStats } from '../../../analysis/source/source-snapshot.mjs';
import { collectRepositoryExecutableOrigins, REGISTRATION_AUTHORITY_PATHS } from './repository.mjs';

const EXPECTED_AUTHORITY_TARGET_PAIRS = [
  ['tooling/ci/local.mjs', 'tooling/ci/local-project-bootstrap.mjs'],
  ['tooling/simplify-lab/index.html', 'tooling/simplify-lab/app.mjs'],
  ['tooling/ci/local.mjs', 'tooling/ci/proof-wrapper.mjs'],
  ['tooling/ci/local.mjs', 'tooling/ci/release-wrapper.mjs'],
  ['tooling/ci/local.mjs', 'tooling/ci/verify-project-toolchain.mjs'],
  ['tooling/ci/ci-contract.test.ts', 'tooling/ci/proof.mjs'],
  ['tooling/ci/run-lane.mjs', 'tooling/ci/seal-lane-in-container.mjs'],
  ['packages/ui/package.json', 'tooling/qa/analysis/source/typescript-cli.mjs'],
  [
    'tooling/ci/selectel/sdk-controller-cleanup.test.py',
    'tooling/ci/selectel/sdk-controller-cleanup.test.py',
  ],
  [
    'tooling/qa/analysis/structural-risk/diff.test.ts',
    'tooling/qa/analysis/structural-risk/check.mjs',
  ],
  ['tooling/qa/hooks/pre-commit.mjs', 'tooling/qa/composition/closeout/verify-task-artifacts.mjs'],
  [
    'tooling/qa/guards/product-contracts/ui-automation/verify-ui-automation-seams.test.ts',
    'tooling/qa/guards/product-contracts/ui-automation/verify-ui-automation-seams.mjs',
  ],
  ['tooling/qa/wrappers/closeout/closeout-build-handoff.mjs', 'tooling/qa/wrappers/build.mjs'],
  [
    'tooling/qa/proof/release/verify-release-archive.mjs',
    'tooling/release/package/package-dist.mjs',
  ],
] as const;

describe('repository executable origin projection', () => {
  it('derives the exact committed executable union without promoting authority inputs', () => {
    const snapshotStatsBefore = getSourceSnapshotStats();
    const projection = collectRepositoryExecutableOrigins();
    expect(getSourceSnapshotStats()).toEqual(snapshotStatsBefore);
    expect(projection.targets.length).toBeGreaterThan(0);
    expect(new Set(projection.targets).size).toBe(projection.targets.length);
    expect(projection.inputs).toEqual([
      'tooling/ci/Dockerfile',
      'tooling/ci/selectel/Dockerfile.controller',
      'tooling/configs/ci/toolchain.lock.json',
      'tooling/test/mutation/package-lock.json',
      'tooling/test/mutation/package.json',
    ]);
    expect(projection.embeddedSourceFixtures).toEqual([
      'tooling/qa/composition/control-inventory/discovery.test.ts',
      'tooling/qa/composition/control-inventory/executable-origins/index.test.ts',
      'tooling/qa/composition/control-inventory/executables/check.test.ts',
    ]);
    expect(projection.eagerCandidates).toEqual([]);
    expect(projection.origins.filter(({ kind }) => kind === 'browser-module')).toContainEqual({
      authority: 'tooling/simplify-lab/index.html',
      id: 'browser-module:tooling/simplify-lab/index.html#target.tooling/simplify-lab/app.mjs',
      kind: 'browser-module',
      target: 'tooling/simplify-lab/app.mjs',
    });
    expect(projection.registrationAuthorityPaths).toContain('tooling/simplify-lab/index.html');
    expect(projection.registrationAuthorityPaths).toEqual(
      [...new Set(projection.registrationAuthorityPaths)].sort()
    );
    expect(projection.registrationAuthorityPaths).toEqual(
      expect.arrayContaining([
        'apps/extension/package.json',
        'packages/foundation/package.json',
        'packages/platform/package.json',
        'packages/runtime-contracts/package.json',
        'packages/ui/package.json',
      ])
    );
    expect(projection.registrationAuthorityPaths).not.toEqual(
      expect.arrayContaining(['tooling/configs/qa/control-dispositions.data.json'])
    );
    expect(
      projection.registrationAuthorityPaths.every((authority) =>
        fs.existsSync(`${repoRoot}/${authority}`)
      )
    ).toBe(true);
    expect(
      projection.registrationAuthorityPaths.every(
        (authority) => !projection.targets.includes(authority)
      )
    ).toBe(true);
    const authorityTargetPairs = new Set(
      projection.origins.map(({ authority, target }) => `${authority}\0${target}`)
    );
    for (const [authority, target] of EXPECTED_AUTHORITY_TARGET_PAIRS) {
      expect(authorityTargetPairs, `${authority} -> ${target}`).toContain(
        `${authority}\0${target}`
      );
    }
    expect(projection.origins.every(({ target }) => projection.targets.includes(target))).toBe(
      true
    );
    expect(
      [...projection.targets, ...projection.registrationAuthorityPaths].every(
        (repositoryPath) => !repositoryPath.includes('/node_modules/')
      )
    ).toBe(true);
    expect(projection.inputs).not.toEqual(expect.arrayContaining(projection.targets));
  }, 90_000);

  it('includes tracked and non-ignored untracked candidates while skipping ignored E2E artifacts', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sniptale-exec-origins-'));
    try {
      const writeFixture = (relativePath: string, content: string) => {
        const absolutePath = path.join(tempRoot, relativePath);
        fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
        fs.writeFileSync(absolutePath, content, 'utf8');
      };

      execFileSync('git', ['init'], { cwd: tempRoot, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Sniptale Test'], {
        cwd: tempRoot,
        stdio: 'ignore',
      });
      execFileSync('git', ['config', 'user.email', 'test@sniptale.invalid'], {
        cwd: tempRoot,
        stdio: 'ignore',
      });

      writeFixture('.gitignore', '.tmp/\n');
      for (const authorityPath of REGISTRATION_AUTHORITY_PATHS) {
        writeFixture(authorityPath, authorityPath.endsWith('.json') ? '{}\n' : '');
      }
      writeFixture(
        'tooling/tracked/index.html',
        '<script type="module" src="./entry.mjs"></script>\n'
      );
      writeFixture('tooling/tracked/entry.mjs', 'export const tracked = true;\n');
      execFileSync('git', ['add', '.'], { cwd: tempRoot, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tempRoot, stdio: 'ignore' });

      writeFixture(
        'tooling/candidate/index.html',
        '<script type="module" src="./entry.mjs"></script>\n'
      );
      writeFixture('tooling/candidate/entry.mjs', 'export const candidate = true;\n');

      const ignoredHtml = 'tooling/test/e2e/.tmp/preview-performance/runs/run-1/report/index.html';
      const ignoredModule =
        'tooling/test/e2e/.tmp/preview-performance/runs/run-1/report/generated.mjs';
      writeFixture(ignoredHtml, '<script type="module" src="./generated.mjs"></script>\n');
      writeFixture(ignoredModule, 'export const generated = true;\n');

      const projection = collectRepositoryExecutableOrigins({ repoRoot: tempRoot });

      expect(projection.registrationAuthorityPaths).toContain('tooling/tracked/index.html');
      expect(projection.registrationAuthorityPaths).toContain('tooling/candidate/index.html');
      expect(projection.registrationAuthorityPaths).not.toContain(ignoredHtml);
      expect(projection.targets).toContain('tooling/tracked/entry.mjs');
      expect(projection.targets).toContain('tooling/candidate/entry.mjs');
      expect(projection.targets).not.toContain(ignoredModule);
      expect(
        projection.origins.some(
          ({ authority, target }) => authority === ignoredHtml || target === ignoredModule
        )
      ).toBe(false);
    } finally {
      fs.rmSync(tempRoot, { force: true, recursive: true });
    }
  });

  it('propagates git inventory failures instead of hiding them', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sniptale-exec-origins-nongit-'));
    try {
      for (const authorityPath of REGISTRATION_AUTHORITY_PATHS) {
        const absolutePath = path.join(tempRoot, authorityPath);
        fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
        fs.writeFileSync(absolutePath, authorityPath.endsWith('.json') ? '{}\n' : '', 'utf8');
      }
      expect(() => collectRepositoryExecutableOrigins({ repoRoot: tempRoot })).toThrow(
        /git ls-files/u
      );
    } finally {
      fs.rmSync(tempRoot, { force: true, recursive: true });
    }
  });
});
