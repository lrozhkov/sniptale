import { expect, it } from 'vitest';

import { writeRuntimeTopology } from './test-support';
import {
  createTempRoot,
  importFresh,
  withCwd,
  writeFile,
} from '../../../test-support/test-helpers';

async function loadModule(root: string) {
  return withCwd(root, async () =>
    importFresh<typeof import('./check.mjs')>('./check.mjs', import.meta.url)
  );
}

it('blocks content parser imports of the overlay', async () => {
  const root = createTempRoot('architecture-guardrails-layers-');
  writeRuntimeTopology(root);
  const parser = 'apps/extension/src/content/parser/thing.ts';
  writeFile(root, 'apps/extension/src/content/overlay/thing.ts', 'export const thing = 1;\n');
  writeFile(root, parser, "import { thing } from '../overlay/thing';\n");
  const module = await loadModule(root);

  expect(module.collectLayerLeakageViolations([parser], { root })).toEqual([
    expect.objectContaining({
      rule: 'content-parser-imports-content-overlay',
      message: expect.stringContaining(`${parser}:1`),
    }),
  ]);
});
