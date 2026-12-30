import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Input, InputVideoTrack } from 'mediabunny';
import { afterEach, expect, it, vi } from 'vitest';
import { renderDesktopJob } from './desktop-render';

const dispose = vi.hoisted(() => vi.fn());
vi.mock('../../workflows/video-review/presentation-main', () => ({
  createReviewPresentationMain: async () => ({ dispose }),
}));
vi.mock('../../workflows/video-review/render-export', () => ({
  renderSharedCompositionWindow: async ({
    videoOut,
  }: {
    videoOut: { add(sample: unknown): Promise<void> };
  }) => {
    await videoOut.add({
      displayWidth: 160,
      displayHeight: 90,
      timestamp: 0,
      copyTo: (bytes: Uint8Array) => {
        bytes.fill(255);
        return [{ offset: 0, stride: 640 }];
      },
    });
  },
}));

const root = 'https://sniptale-render.invalid';
const samples = 'packages/runtime-contracts/src/video/render-jobs/fixtures/';

function host() {
  const job = JSON.parse(readFileSync(samples + 'prepare.json', 'utf8')).request;
  const recipe = new Uint8Array(readFileSync(samples + 'recipe.json'));
  const source = new Uint8Array(readFileSync('tooling/test/e2e/fixtures/review-avc-aac.mp4'));
  const frames = { status: 204 };
  const calls: string[] = [];
  const lifetime = new AbortController();
  vi.stubGlobal('location', { origin: root });
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('top', globalThis);
  vi.spyOn(InputVideoTrack.prototype, 'canDecode').mockResolvedValue(true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit) => {
      expect(options).toMatchObject({
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        mode: 'same-origin',
        referrerPolicy: 'no-referrer',
        signal: lifetime.signal,
      });
      const path = url.slice((root + '/job/').length);
      expect(url).toBe(root + '/job/' + path);
      calls.push(path);
      if (path === 'prepare') return new Response(JSON.stringify(job));
      if (path === 'recipe') return new Response(recipe);
      if (path === 'source') return new Response(source);
      if (path === 'frame') return new Response(null, frames);
      expect(options.method).toBe('POST');
      expect(options.body).toBeUndefined();
      return new Response(null, { status: 204 });
    })
  );
  return {
    calls,
    job,
    recipe,
    source,
    frames,
    lifetime,
    run: () => renderDesktopJob(lifetime.signal),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  dispose.mockClear();
});

it('refuses an untrusted origin or frame without contacting the host', async () => {
  const { run, calls } = host();
  vi.stubGlobal('location', { origin: 'https://example.org' });
  await expect(run()).rejects.toThrow();
  vi.stubGlobal('location', { origin: root });
  vi.stubGlobal('top', {});
  await expect(run()).rejects.toThrow();
  expect(calls).toEqual([]);
});

it('refuses unsupported output before asking for any project bytes', async () => {
  const { run, job, calls } = host();
  job.plan.quality = 'HIGH';
  await run();
  expect(calls).toEqual(['prepare', 'failed']);
});

it('applies the 16 MiB limit to the sum before reading the recipe', async () => {
  const { run, job, calls } = host();
  job.snapshot.resources[0].bytes = 16 * 1024 * 1024;
  await run();
  expect(calls).toEqual(['prepare', 'failed']);
});

it.each(['digest', 'overflow', 'truncation'])(
  'refuses recipe %s before asking for the MP4',
  async (failure) => {
    const { run, job, recipe, calls } = host();
    if (failure === 'digest') recipe[0] = 0;
    else job.snapshot.recipe.bytes += failure === 'overflow' ? -1 : 1;
    await run();
    expect(calls).toEqual(['prepare', 'recipe', 'failed']);
  }
);

it('refuses altered source bytes before decoding', async () => {
  const { run, source, calls } = host();
  source[0] = 1;
  await run();
  expect(calls).toEqual(['prepare', 'recipe', 'source', 'failed']);
  expect(InputVideoTrack.prototype.canDecode).not.toHaveBeenCalled();
});

it.each([204, 409])(
  'releases the composition after one frame with status %i and refuses incomplete output',
  async (status) => {
    const { run, calls, frames } = host();
    frames.status = status;
    await run();
    expect(calls).toEqual(['prepare', 'recipe', 'source', 'frame', 'failed']);
    expect(dispose).toHaveBeenCalledTimes(1);
  }
);

it('does not send a terminal message from an aborted surface', async () => {
  const { run, calls, lifetime } = host();
  lifetime.abort();
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls).toEqual([]);
});

it.each([
  ['video', 'elst', 16, 12288],
  ['audio', 'elst', 16, 49024],
  ['short track', 'tkhd', 24, 11000],
  ['short edit', 'elst', 12, 11000],
  ['off-grid frame', 'ctts', 24, 4506],
  ['empty edit', 'elst', 8, 0],
  ['invalid rate', 'elst', 20, 0x00020000],
  ['truncated box', 'elst', -4, 40],
  ['long media', 'mdhd', 20, 13 * 10240],
  ['excess media count', 'stts', 12, 121],
  ['excess offsets', 'ctts', 12, 2],
  ['excess samples per chunk', 'stsc', 16, 3],
  ['wrong sample count', 'stsz', 12, 121],
  ['missing sample bytes', 'stco', 12, 0],
  ['unsupported video leaf', 'btrt', 0, 0x66726565],
  ['unsupported audio leaf', 'btrt', 0, 0x66726565],
  ['unsupported metadata', 'ilst', 0, 0x66726565],
  ['unsupported audio version', 'mp4a', 12, 0x00010000],
] as const)(
  'refuses a correctly hashed %s timeline before sending any frame',
  async (kind, box, delta, value) => {
    const { job, source, recipe, calls, run } = host();
    const mp4 = Buffer.from(source.buffer);
    const demux = vi.spyOn(Input.prototype, 'getPrimaryVideoTrack');
    const table = kind.includes('audio') ? mp4.lastIndexOf(box) : mp4.indexOf(box);
    expect(table).toBeGreaterThan(0);
    mp4.writeUInt32BE(value, table + delta);
    const resource = job.snapshot.resources[0];
    const hash = createHash('sha256').update(source).digest('hex');
    recipe.set(
      new TextEncoder().encode(new TextDecoder().decode(recipe).replace(resource.sha256, hash))
    );
    resource.sha256 = hash;
    job.snapshot.recipe.sha256 = createHash('sha256').update(recipe).digest('hex');
    await run();
    expect(calls).toEqual(['prepare', 'recipe', 'source', 'failed']);
    if (
      ['stts', 'ctts', 'stsc', 'stsz', 'stco', 'mdhd', 'btrt', 'ilst', 'mp4a'].includes(box) &&
      kind !== 'off-grid frame'
    )
      expect(demux).not.toHaveBeenCalled();
    expect(dispose).not.toHaveBeenCalled();
  }
);
