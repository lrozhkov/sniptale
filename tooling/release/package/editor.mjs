import { describeEditorTracks } from './editor-tracks.mjs';
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = JSON.parse(await readFile('package.json', 'utf8'));
const output = resolve('.tmp/editor-package');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await writeFile(output + '/tracks.json', JSON.stringify(describeEditorTracks()));
await cp('.tmp/editor-web', output + '/web', { recursive: true });
for (const file of ['commands.mjs', 'client.mjs', 'viewer.mjs', 'viewer-worklet.mjs'])
  await cp('apps/editor/' + file, output + '/web/' + file);
await cp('apps/editor/skills', output + '/skills', { recursive: true });
for (const item of ['LICENSE', 'LICENSES'])
  await cp(item, output + '/' + item, { recursive: true });
const dependencies = {
  ws: createRequire(import.meta.url)('ws/package.json').version,
  playwright: createRequire(import.meta.url)('playwright/package.json').version,
  '@modelcontextprotocol/sdk': '1.32.2',
};
await build({
  entryPoints: ['apps/editor/cli.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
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
      engines: { node: '>=22.18.0' },
      repository: root.repository,
      bin: { 'sniptale-editor': 'editor.mjs' },
      dependencies,
    },
    null,
    2
  ) + '\n'
);
