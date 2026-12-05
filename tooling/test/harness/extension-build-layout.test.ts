import { expect, it } from 'vitest';

import path from 'node:path';

import {
  createExtensionBuildLayout,
  extensionHarnessInputs,
  extensionRollupInputs,
  isDeclaredExtensionBuildInput,
} from '../../../apps/extension/build/layout';
import { extensionHtmlInputSource } from '../../../apps/extension/build/extension-html-inputs';

const appRoot = path.resolve('apps/extension');
const layout = createExtensionBuildLayout(appRoot);

it('resolves one app root, repository output and exact external inputs', () => {
  expect(layout.appRoot).toBe(appRoot);
  expect(layout.outputRoot).toBe(path.resolve('dist'));
  expect(layout.externalInputRoots).toEqual(
    [
      'node_modules',
      'packages/foundation',
      'packages/platform',
      'packages/runtime-contracts',
      'packages/ui',
      'tooling/build/shims',
      'tooling/test/harness',
    ].map((entry) => path.resolve(entry))
  );
  expect(
    isDeclaredExtensionBuildInput(layout, path.resolve('tooling/qa/runtime/process/shared-cli.mjs'))
  ).toBe(false);
});

it('maps physical app and harness sources to stable legacy output ids', () => {
  const releaseInputs = extensionRollupInputs(layout, 'release');
  expect(releaseInputs.editor).toBe(path.join(appRoot, 'apps/extension/src/editor/index.html'));
  expect(releaseInputs.designSystem).toBeUndefined();

  expect(extensionRollupInputs(layout, 'test-e2e')).toEqual(
    extensionRollupInputs(layout, 'production')
  );
  expect(extensionRollupInputs(layout, 'security-e2e')).toEqual(
    extensionRollupInputs(layout, 'production')
  );
  const e2eInputs = extensionHarnessInputs(layout, 'test-e2e');
  expect(e2eInputs.testHarnessPopup).toBe(path.join(appRoot, 'tooling/test/harness/popup.html'));
  expect(e2eInputs.testHarnessHighlighterGeometry).toBe(
    path.join(appRoot, 'tooling/test/harness/highlighter-geometry.html')
  );
  expect(e2eInputs.testHarnessFullPageCapture).toBe(
    path.join(appRoot, 'tooling/test/harness/full-page-capture.html')
  );
  expect(extensionHtmlInputSource(layout, e2eInputs.testHarnessPopup)).toBe(
    path.resolve('tooling/test/harness/popup.html')
  );
  expect(e2eInputs.testHarnessSecurityControl).toBeUndefined();
  const securityInputs = extensionHarnessInputs(layout, 'security-e2e');
  expect(securityInputs.testHarnessSecurityControl).toBe(
    path.join(appRoot, 'tooling/test/harness/security-control.html')
  );
  expect(securityInputs.testHarnessPopup).toBeUndefined();
  expect(extensionHarnessInputs(layout, 'release')).toEqual({});
  expect(layout.manifestModuleInputs).toEqual([
    {
      sourceAbsolutePath: path.resolve('apps/extension/src/background/index.ts'),
      virtualAbsolutePath: path.join(appRoot, 'apps/extension/src/background/index.ts'),
    },
  ]);
});

it('includes sync capture proof only in the test build', () => {
  const input = extensionHarnessInputs(layout, 'test-e2e').testHarnessSyncCapture;
  expect(input).toBe(path.join(appRoot, 'tooling/test/harness/sync-capture.html'));
  expect(extensionHarnessInputs(layout, 'release').testHarnessSyncCapture).toBeUndefined();
  expect(extensionHarnessInputs(layout, 'security-e2e').testHarnessSyncCapture).toBeUndefined();
});

it('includes WebDAV proof in functional and optional-permission security builds only', () => {
  for (const mode of ['test-e2e', 'security-e2e']) {
    expect(extensionHarnessInputs(layout, mode).testHarnessWebdavTransfer).toBe(
      path.join(appRoot, 'tooling/test/harness/webdav-transfer.html')
    );
  }
  for (const mode of ['release', 'development']) {
    expect(extensionHarnessInputs(layout, mode).testHarnessWebdavTransfer).toBeUndefined();
  }
});

it('includes content preparation harness only in the test-e2e build', () => {
  const input = extensionHarnessInputs(layout, 'test-e2e').testHarnessContentPreparation;
  expect(input).toBe(path.join(appRoot, 'tooling/test/harness/content-preparation.html'));
  expect(extensionHarnessInputs(layout, 'release').testHarnessContentPreparation).toBeUndefined();
  expect(
    extensionHarnessInputs(layout, 'security-e2e').testHarnessContentPreparation
  ).toBeUndefined();
});
