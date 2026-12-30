import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

import { createTempRoot, importFresh, withCwd } from '../../test-support/test-helpers';
import { collectFocusedCoverageOwnerMapInventoryViolations } from '../../proof/focused-coverage/focused-coverage-owner-map.mjs';

it('assigns just the browser spec suffix to Playwright in the e2e tree', async () => {
  const { isBrowserSpecFile } = await import('./qa-scope.mjs');
  expect(
    isBrowserSpecFile('tooling/test/e2e/extension-critical/editor-compound-shapes.spec.ts')
  ).toBe(true);
  for (const file of [
    'tooling/test/e2e/support/browser-viewport.test.ts',
    'tooling/test/e2e/support/mock.spec.tsx',
    'tooling/test/e2e-extra/check.spec.ts',
    'tooling/ci/add.spec.ts',
    'apps/editor/service.test.mjs',
  ])
    expect(isBrowserSpecFile(file)).toBe(false);
});

it('keeps local Actions in both product and executable harness scope', async () => {
  const { partitionQaScopeFiles, isHarnessVerificationQaFile } = await import('./qa-scope.mjs');
  const action = '.github/actions/setup-locked-node/action.yml';
  const helper = '.github/actions/example/scripts/prepare.sh';
  const neighbor = '.github/actions-other/action.yml';
  const files = [action, helper, neighbor];
  expect(partitionQaScopeFiles(files)).toEqual({
    productFiles: files,
    harnessFiles: [action, helper],
  });
  expect(files.filter(isHarnessVerificationQaFile)).toEqual([action, helper]);
});

it('routes harness-owned policy and shared guidance without blind spots', async () => {
  const root = createTempRoot('qa-scope-guidance-');

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./qa-scope.mjs')>(
      '../composition/scope/qa-scope.mjs'
    );
    expect(
      module.partitionQaScopeFiles([
        'docs/agent-tooling/agent-tooling.zip',
        'tooling/configs/qa/guardrail-policy.data.json',
        'src/example.ts',
      ])
    ).toEqual({
      productFiles: ['docs/agent-tooling/agent-tooling.zip', 'src/example.ts'],
      harnessFiles: [
        'docs/agent-tooling/agent-tooling.zip',
        'tooling/configs/qa/guardrail-policy.data.json',
      ],
    });
  });
});

it('separates generated inventories from executable harness changes', async () => {
  const root = createTempRoot('qa-scope-inventory-only-');

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./qa-scope.mjs')>(
      '../composition/scope/qa-scope.mjs'
    );

    expect(module.isHarnessQaFile('tooling/configs/qa/technical-debt.data.json')).toBe(true);
    expect(module.isHarnessInventoryOnlyFile('tooling/configs/qa/technical-debt.data.json')).toBe(
      true
    );
    expect(module.isHarnessVerificationQaFile('tooling/configs/qa/technical-debt.data.json')).toBe(
      false
    );
    expect(
      module.isHarnessVerificationQaFile(
        'tooling/qa/proof/coverage/test-coverage/rollout-files.data.mjs'
      )
    ).toBe(false);
    expect(
      module.isHarnessInventoryOnlyFile('tooling/configs/qa/instance-ownership.data.json')
    ).toBe(true);
    expect(
      module.isHarnessVerificationQaFile(
        'tooling/qa/guards/architecture/ownership/instance-ownership/inventory-owner.mjs'
      )
    ).toBe(true);
    expect(
      module.isHarnessVerificationQaFile(
        'tooling/qa/proof/focused-coverage/maps/cast-cleanup-content.mjs'
      )
    ).toBe(false);
    expect(
      module.isFocusedCoverageOwnerMapInventoryFile(
        'tooling/qa/proof/focused-coverage/maps/cast-cleanup-content.mjs'
      )
    ).toBe(true);
    expect(
      module.isHarnessVerificationQaFile(
        'tooling/qa/proof/focused-coverage/maps/popup-recording.mjs'
      )
    ).toBe(false);
    expect(
      module.isHarnessVerificationQaFile(
        'tooling/qa/proof/focused-coverage/maps/popup-page-access.mjs'
      )
    ).toBe(false);
    expect(
      module.isHarnessVerificationQaFile(
        'tooling/qa/proof/focused-coverage/maps/content-selection.mjs'
      )
    ).toBe(false);
    expect(
      module.isHarnessVerificationQaFile('tooling/qa/proof/focused-coverage/maps/local.mjs')
    ).toBe(false);
    expect(
      module.isFocusedCoverageOwnerMapInventoryFile(
        'tooling/qa/proof/focused-coverage/maps/cast-cleanup.mjs'
      )
    ).toBe(false);
    expect(
      module.isFocusedCoverageOwnerMapInventoryFile(
        'tooling/qa/proof/focused-coverage/maps/index.mjs'
      )
    ).toBe(false);
    expect(
      module.isFocusedCoverageOwnerMapInventoryFile(
        'tooling/qa/core/focused-coverage/maps/unregistered-owner-map.mjs'
      )
    ).toBe(false);
    expect(
      module.isHarnessVerificationQaFile(
        'tooling/qa/core/focused-coverage/maps/unregistered-owner-map.mjs'
      )
    ).toBe(true);
    expect(
      module.isHarnessInventoryOnlyFile('tooling/qa/proof/focused-coverage/maps/shared-facade.mjs')
    ).toBe(true);
    expect(
      module.isHarnessInventoryOnlyFile('tooling/qa/proof/focused-coverage/maps/settings.mjs')
    ).toBe(true);
    expect(
      module.isHarnessVerificationQaFile('tooling/qa/proof/coverage/test-coverage/registry.mjs')
    ).toBe(true);
    expect(module.isHarnessInventoryOnlyFile('tooling/configs/qa/quality-baseline.json')).toBe(
      true
    );
    expect(module.isHarnessVerificationQaFile('tooling/configs/qa/quality-baseline.json')).toBe(
      false
    );
    expect(module.isHarnessInventoryOnlyFile('tooling/configs/qa/jscpd-baseline.json')).toBe(true);
    expect(
      module.isHarnessInventoryOnlyFile('tooling/configs/qa/structural-risk-allowances.data.json')
    ).toBe(true);
    expect(module.isHarnessInventoryOnlyFile('tooling/configs/qa/audit-profiles.data.json')).toBe(
      false
    );
    expect(module.isHarnessVerificationQaFile('tooling/qa/composition/scope/qa-scope.mjs')).toBe(
      true
    );
  });
});

it('registers exactly the current leaf focused owner maps as inventory-only', async () => {
  const module = await importFresh<typeof import('./qa-scope.mjs')>(
    '../composition/scope/qa-scope.mjs'
  );
  const mapRoot = 'tooling/qa/proof/focused-coverage/maps';
  const mapFiles = fs
    .readdirSync(mapRoot)
    .filter((file) => file.endsWith('.mjs'))
    .sort();

  for (const file of mapFiles) {
    const relativePath = `${mapRoot}/${file}`;
    const composesOtherMaps =
      collectFocusedCoverageOwnerMapInventoryViolations([relativePath]).length > 0;
    expect(module.isFocusedCoverageOwnerMapInventoryFile(relativePath)).toBe(!composesOtherMaps);
  }
});

describe('shared QA controls', () => {
  it('classifies executable configuration, hooks, and active tooling guidance in both suites', async () => {
    const root = createTempRoot('qa-scope-shared-controls-');

    await withCwd(root, async () => {
      const module = await importFresh<typeof import('./qa-scope.mjs')>(
        '../composition/scope/qa-scope.mjs'
      );
      const controls = [
        '.nvmrc',
        'package.json',
        'package-lock.json',
        '.oxlintrc.json',
        'tsconfig.json',
        'apps/extension/tsconfig.runtime.json',
        'vitest.config.ts',
        'apps/extension/vite.config.ts',
        '.dependency-cruiser.cjs',
        '.oxfmtignore',
        '.oxfmtrc.json',
        '.github/workflows/_canonical-proof.yml',
        '.husky/pre-push',
        'docs/agent-tooling/agent-tooling.zip',
        'docs/tooling/code-quality.md',
      ];

      expect(module.partitionQaScopeFiles(controls)).toEqual({
        productFiles: controls,
        harnessFiles: controls,
      });
    });
  });

  it('keeps implementation and harness-owner files exclusive where no shared control exists', async () => {
    const root = createTempRoot('qa-scope-exclusive-owners-');

    await withCwd(root, async () => {
      const module = await importFresh<typeof import('./qa-scope.mjs')>(
        '../composition/scope/qa-scope.mjs'
      );

      expect(
        module.partitionQaScopeFiles([
          'apps/extension/src/background/index.ts',
          'tooling/qa/wrappers/checkpoint.mjs',
        ])
      ).toEqual({
        productFiles: ['apps/extension/src/background/index.ts'],
        harnessFiles: ['tooling/qa/wrappers/checkpoint.mjs'],
      });
    });
  });
});
