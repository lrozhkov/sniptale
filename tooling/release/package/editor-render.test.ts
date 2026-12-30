import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cp,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { get, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startRenderHost } from '../../../apps/editor/render-host.mjs';
import { openRenderStorage } from '../../../apps/editor/render-storage.mjs';
import dependencies from '../../../THIRD_PARTY_DEPENDENCIES.json';
import { collectReleaseLegalSourceFiles } from '../policy/oss-release-policy.mjs';
import { editorBuildId, packageEditorWeb } from './editor-render.mjs';

let work: string;
beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'editor-render-'));
});
afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

it('keeps the render owner exclusive until shutdown drains and permits a retry', async () => {
  const started = Promise.withResolvers<void>();
  const draining = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const service = {
    async handleJobRequest(_request: unknown, response: ServerResponse) {
      started.resolve();
      await release.promise;
      response.end();
    },
    close: vi.fn(async () => {
      draining.resolve();
      await release.promise;
    }),
  };
  const createRenderService = vi.fn(() => service);
  const input = { home: work, createRenderService };
  const host = await startRenderHost(input);
  const disconnected = Promise.withResolvers<void>();
  const client = get({ host: '127.0.0.1', port: host.port });
  client.on('error', (error) => started.reject(error));
  client.on('close', () => disconnected.resolve());
  try {
    await started.promise;
    const closed = host.close();
    expect(host.close()).toBe(closed);
    await Promise.all([draining.promise, disconnected.promise]);
    await expect(startRenderHost(input)).rejects.toThrow('render-storage-in-use');
    expect(createRenderService).toHaveBeenCalledTimes(1);
    release.resolve();
    await closed;
    expect(service.close).toHaveBeenCalledTimes(1);
    const retry = await startRenderHost({ ...input, port: host.port });
    await retry.close();
    expect(createRenderService).toHaveBeenCalledTimes(2);
    expect(await readdir(work)).toEqual(['.sniptale-render']);
  } finally {
    release.resolve();
    client.destroy();
    await host.close();
  }
});

it('rolls back a failed render startup without taking another listener', async () => {
  const service = { handleJobRequest: vi.fn(), close: vi.fn() };
  const createRenderService = () => service;
  const home = join(work, 'other');
  await mkdir(home);
  const original = await startRenderHost({ home: work, createRenderService });
  try {
    await expect(
      startRenderHost({ home, port: original.port, createRenderService })
    ).rejects.toThrow('render-port-in-use');
    expect(service.close).toHaveBeenCalledTimes(1);
    const retry = await startRenderHost({ home, createRenderService });
    try {
      expect(retry.port).not.toBe(original.port);
      expect(() => openRenderStorage({ home: work })).toThrow('render-storage-in-use');
    } finally {
      await retry.close();
    }
  } finally {
    await original.close();
  }
});

it('separates the standalone store from a matching profile and refuses linked jobs', async () => {
  const external = openRenderStorage({ home: work });
  const embedded = openRenderStorage({ home: work, profile: 'external' });
  try {
    expect(external.storage.root).not.toBe(embedded.storage.root);
    expect(() => openRenderStorage({ home: work, profile: '..' })).toThrow('invalid-profile');
  } finally {
    external.close();
    embedded.close();
  }
  await rm(external.storage.root, { recursive: true });
  await symlink(embedded.storage.root, external.storage.root, 'junction');
  expect(() => openRenderStorage({ home: work })).toThrow('unsafe-render-storage');
  await rm(external.storage.root);
  openRenderStorage({ home: work }).close();
});

const resources = [
  { file: 'index.html', body: '<!doctype html><script type="module" src="./engine.js"></script>' },
  { file: 'engine.js', body: 'await window.__sniptaleRenderExchange("open")' },
];

async function prepare() {
  const output = join(work, 'output');
  const input = join(work, 'editor-render');
  await mkdir(join(work, 'editor-web'));
  await mkdir(input);
  await mkdir(output);
  const entry = dependencies.entries.find((item) => item.packageName === 'mediabunny');
  if (!entry?.modifiedSource) throw new Error('Missing media dependency');
  for (const { archivePath } of [entry, ...entry.modifiedSource.files])
    await cp(archivePath, join(input, archivePath));
  for (const { file, body } of resources) await writeFile(join(input, file), body);
  const metadata = {
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    allowlist: resources.map(({ file }) => file),
    resources: resources.map(({ file, body }) => ({
      file,
      sha256: createHash('sha256').update(body).digest('hex'),
    })),
    packages: [entry],
  };
  const buildRender = async (target: string) => {
    expect(target).toBe(input);
    await writeFile(join(input, 'manifest.json'), JSON.stringify(metadata));
  };
  return { input, output, metadata, buildRender };
}

it('ignores a previous render build unless the package requests a new one', async () => {
  const { output, input, buildRender } = await prepare();
  await buildRender(input);
  await packageEditorWeb(output, { work });
  expect(await readdir(output)).not.toContain('render');
  expect(await readdir(join(output, 'web'))).toEqual([]);
});

it('keeps the complete npm notice and source inventory outside the editor pages', async () => {
  const { output, buildRender } = await prepare();
  await packageEditorWeb(output, { work, buildRender });
  expect(await readFile(join(output, 'NOTICE'))).toEqual(await readFile('NOTICE'));
  const files = await collectReleaseLegalSourceFiles(process.cwd(), { includeSource: true });
  for (const { relativePath, contents } of files)
    expect((await readFile(join(output, relativePath))).equals(contents), relativePath).toBe(true);
  expect(await readdir(join(output, 'web'))).toEqual([]);
  expect((await readdir(join(output, 'render'))).sort()).toEqual(['engine.js', 'index.html']);
});

const clark = 'apps/extension/src/features/video/composition/export-enhancement/vendor/clark-x2';
const packageMetadata = { name: '@sniptale/editor' };

async function completeEditor() {
  const { output, buildRender } = await prepare();
  await cp(join(clark, 'model.bin'), join(work, 'editor-web/assets/model.bin'));
  await packageEditorWeb(output, { work, buildRender });
  await writeFile(join(output, 'editor.mjs'), 'export {};');
  await writeFile(join(output, 'tracks.json'), '{}');
  return output;
}

it('reproduces the build ID after writing the manifest and detects a changed client', async () => {
  const output = await completeEditor();
  const sniptaleBuildId = await editorBuildId(output, packageMetadata);
  expect(sniptaleBuildId).toMatch(/^[a-f0-9]{64}$/u);
  await writeFile(
    join(output, 'package.json'),
    JSON.stringify({ ...packageMetadata, sniptaleBuildId })
  );
  expect(await editorBuildId(output, packageMetadata)).toBe(sniptaleBuildId);
  await writeFile(join(output, 'editor.mjs'), 'changed');
  expect(await editorBuildId(output, packageMetadata)).not.toBe(sniptaleBuildId);
});

it.each([
  ['missing', 'NOTICE', 'Missing editor package file'],
  ['changed', clark + '/NOTICE.txt', 'Editor package digest mismatch'],
  ['changed', 'web/assets/model.bin', 'Editor package digest mismatch'],
  ['extra', 'LICENSES/private.pem', 'Unexpected editor package file'],
  ['extra', 'apps/extension/ffmpeg', 'Unexpected editor package file'],
  ['symlink', 'NOTICE', 'Invalid editor package entry'],
  ['hardlink', 'NOTICE', 'Invalid editor package entry'],
])('rejects a %s npm file at %s', async (problem, name, reason) => {
  const output = await completeEditor();
  const path = join(output, name);
  if (problem === 'changed' || problem === 'extra') await writeFile(path, 'unexpected');
  else {
    await rm(path);
    if (problem === 'symlink') await symlink(join(output, 'LICENSE'), path);
    if (problem === 'hardlink') {
      const copy = join(work, 'copy');
      await cp('NOTICE', copy);
      await link(copy, path);
    }
  }
  await expect(editorBuildId(output, packageMetadata)).rejects.toThrow(reason + ': ' + name);
});

it('requires the modified source payload in the npm package', async () => {
  const output = await completeEditor();
  const entry = dependencies.entries.find((item) => item.packageName === 'mediabunny');
  const source = entry?.modifiedSource?.files.find((item) =>
    item.archivePath.endsWith('/source.patch')
  );
  if (!source) throw new Error('Missing media source patch');
  await rm(join(output, source.archivePath));
  await expect(editorBuildId(output, packageMetadata)).rejects.toThrow(
    'Missing editor package file: ' + source.archivePath
  );
});

it('installs only verified render assets outside web and leaves license archives private', async () => {
  const { output, buildRender } = await prepare();
  await packageEditorWeb(output, { work, buildRender });
  expect((await readdir(join(output, 'render'))).sort()).toEqual(['engine.js', 'index.html']);
  expect(await readdir(join(output, 'web'))).toEqual([]);
  for (const { file, body } of resources)
    expect(await readFile(join(output, 'render', file), 'utf8')).toBe(body);
});

it.each(['revision', 'duplicate', 'digest', 'license', 'link', 'hardlink', 'extra', 'escape'])(
  'refuses a render build with an invalid %s before installing its page',
  async (problem) => {
    const { input, output, metadata, buildRender: build } = await prepare();
    const script = join(input, 'engine.js');
    if (problem === 'revision') metadata.revision = '0'.repeat(40);
    if (problem === 'duplicate') metadata.resources[1] = metadata.resources[0]!;
    if (problem === 'digest') await writeFile(script, 'changed');
    if (problem === 'link') {
      await rm(script);
      await symlink(join(input, 'index.html'), script);
    }
    if (problem === 'hardlink') await link(script, join(work, 'other.js'));
    if (problem === 'extra') await writeFile(join(input, 'ffmpeg'), 'unexpected');
    if (problem === 'escape') metadata.allowlist[1] = '../engine.js';
    await expect(
      packageEditorWeb(output, {
        work,
        async buildRender(target: string) {
          await build(target);
          if (problem === 'license')
            await writeFile(join(output, metadata.packages[0]!.archivePath), 'x');
        },
      })
    ).rejects.toThrow();
    expect(await readdir(output)).not.toContain('render');
  }
);
