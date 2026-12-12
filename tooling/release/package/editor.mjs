import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = JSON.parse(await readFile('package.json', 'utf8'));
const output = resolve('.tmp/editor-package');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp('.tmp/editor-web', output + '/web', { recursive: true });
for (const item of ['LICENSE', 'LICENSES'])
  await cp(item, output + '/' + item, { recursive: true });
const dependencies = {
  playwright: createRequire(import.meta.url)('playwright/package.json').version,
  '@modelcontextprotocol/sdk': '1.32.2',
};
await build({
  entryPoints: ['apps/editor/cli.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  external: Object.keys(dependencies),
  banner: { js: '#!/usr/bin/env node' },
  outfile: output + '/editor.mjs',
});
await writeFile(
  output + '/package.json',
  JSON.stringify(
    {
      name: '@sniptale/editor',
      version: root.version,
      type: 'module',
      license: root.license,
      engines: { node: root.engines.node },
      repository: root.repository,
      bin: { 'sniptale-editor': 'editor.mjs' },
      dependencies,
    },
    null,
    2
  ) + '\n'
);
