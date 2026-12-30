import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { renderSnapshot } from '../../../apps/editor/render-job.mjs';
import { buildEditorRender } from './server-render.mjs';

it('builds a fresh isolated editor page from the composition owner without a Gallery entrypoint', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'editor-render-'));
  const root = join(parent, 'editor-render');
  try {
    await mkdir(root);
    await writeFile(join(root, 'old.js'), 'stale');
    const page = await buildEditorRender(root);
    expect(page.profileId).toBe('webcodecs-vp9-opus');
    expect(page.allowlist).toEqual(['index.html', 'engine.js']);
    expect(page.resources).toHaveLength(2);
    expect(page.packages.map((dep: { packageName: string }) => dep.packageName)).toEqual([
      '@noble/hashes',
      'mediabunny',
      'zod',
    ]);
    const paths = page.sources.map(({ path }: { path: string }) => path);
    expect(paths).toContain('apps/extension/src/composition/video-review/server-render.ts');
    expect(paths).toContain('apps/extension/src/workflows/video-review/render-export.ts');
    const artwork = 'apps/extension/src/features/browser-frame/appearance.ts';
    expect(paths).toContain('apps/extension/src/workflows/video-review/window-header.ts');
    expect(page.disabled).toContain(artwork);
    expect(paths).not.toContain(artwork);
    expect(paths).not.toContain('apps/extension/src/composition/video-review/desktop-render.ts');
    expect(paths).not.toContain('apps/extension/src/gallery/index.tsx');
    expect((await readdir(root)).sort()).toEqual([
      'LICENSES',
      'engine.js',
      'index.html',
      'manifest.json',
    ]);
    for (const entry of page.resources) {
      const data = await readFile(join(root, entry.file));
      expect(createHash('sha256').update(data).digest('hex')).toBe(entry.sha256);
    }
    const script = await readFile(join(root, 'engine.js'), 'utf8');
    expect(script).toContain('__sniptaleRenderExchange');
    expect(script).not.toContain('sniptaleGalleryCommand');
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}, 15000);

async function fixture() {
  const root = 'packages/runtime-contracts/src/video/render-jobs/fixtures/';
  const { request: prepare } = JSON.parse(await readFile(root + 'prepare.json', 'utf8'));
  prepare.plan.profileId = 'webcodecs-vp9-opus';
  return {
    prepare,
    recipe: new Uint8Array(await readFile(root + 'recipe.json')),
    source: new Uint8Array(await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4')),
  };
}

type Job = { exchange(message: unknown): Promise<{ reply: unknown }> };

it('rejects a stale snapshot before opening the isolated engine and revokes an operation on cancellation', async () => {
  const input = await fixture();
  const controller = new AbortController();
  const running = Promise.withResolvers<Job>();
  const release = Promise.withResolvers<void>();
  const close = vi.fn();
  const openSnapshot = vi.fn(async (job: Job) => ({
    async run() {
      await job.exchange({ op: 'open' });
      running.resolve(job);
      await release.promise;
    },
    close,
  }));
  const engine = { openSnapshot };
  input.prepare.snapshot.revision++;
  await expect(renderSnapshot(engine, input, controller.signal)).rejects.toThrow('render-failed');
  expect(openSnapshot).not.toHaveBeenCalled();
  input.prepare.snapshot.revision--;
  const task = renderSnapshot(engine, input, controller.signal);
  try {
    const job = await Promise.race([
      running.promise,
      task.then(() => {
        throw new Error('early result');
      }),
    ]);
    controller.abort();
    await expect(job.exchange({ op: 'read', role: 'recipe', offset: 0 })).rejects.toThrow(
      'render-exchange-failed'
    );
  } finally {
    release.resolve();
    await expect(task).rejects.toThrow('cancelled');
  }
  expect(close).toHaveBeenCalledOnce();
});

it('refuses non-sequential writes and a false completion after the private engine has read its input', async () => {
  const input = await fixture();
  const close = vi.fn();
  let rejectedBoth = false;
  const openSnapshot = async (job: Job) => ({
    async run() {
      await job.exchange({ op: 'open' });
      for (const [role, data] of [
        ['recipe', input.recipe],
        ['source', input.source],
      ] as const) {
        for (let offset = 0; offset < data.length; offset += 65536) {
          const { reply } = await job.exchange({ op: 'read', role, offset });
          expect(reply).toEqual(data.slice(offset, offset + 65536));
        }
      }
      const write = { op: 'write', offset: 0, data: new Uint8Array(65536) };
      expect((await job.exchange(write)).reply).toBe(65536);
      await expect(job.exchange(write)).rejects.toThrow('render-exchange-failed');
      await expect(job.exchange({ ...write, offset: 65536 })).rejects.toThrow(
        'render-exchange-failed'
      );
      rejectedBoth = true;
      return { finished: 'complete' };
    },
    close,
  });
  await expect(
    renderSnapshot({ openSnapshot }, input, new AbortController().signal)
  ).rejects.toThrow('render-failed');
  expect(rejectedBoth).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});
