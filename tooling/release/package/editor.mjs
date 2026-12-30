import { describeEditorTracks } from './editor-tracks.mjs';
import { buildEditorRender } from './server-render.mjs';
import { editorBuildId, packageEditorWeb } from './editor-render.mjs';
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = JSON.parse(await readFile('package.json', 'utf8'));
const output = resolve('.tmp/editor-package');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await packageEditorWeb(output, { buildRender: buildEditorRender });
await writeFile(output + '/tracks.json', JSON.stringify(describeEditorTracks()));
for (const file of ['commands.mjs', 'client.mjs', 'viewer.mjs'])
  await cp('apps/editor/' + file, output + '/web/' + file);
await cp('apps/editor/skills', output + '/skills', { recursive: true });
const mcpServerVersion =
  root.dependencies?.['@modelcontextprotocol/server'] ??
  root.devDependencies?.['@modelcontextprotocol/server'];
if (typeof mcpServerVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(mcpServerVersion)) {
  throw new Error('missing-mcp-server-version');
}
const dependencies = {
  ws: createRequire(import.meta.url)('ws/package.json').version,
  playwright: createRequire(import.meta.url)('playwright/package.json').version,
  '@modelcontextprotocol/server': mcpServerVersion,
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
const manifest = {
  name: '@sniptale/editor',
  version: root.version,
  type: 'module',
  license: root.license,
  engines: { node: '>=22.18.0' },
  repository: root.repository,
  bin: { 'sniptale-editor': 'editor.mjs' },
  dependencies,
};
const sniptaleBuildId = await editorBuildId(output, manifest);
await writeFile(
  output + '/package.json',
  JSON.stringify({ ...manifest, sniptaleBuildId }, null, 2) + '\n',
  { flag: 'wx' }
);
