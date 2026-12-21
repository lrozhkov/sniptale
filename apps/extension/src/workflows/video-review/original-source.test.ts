import { afterEach, expect, it, vi } from 'vitest';
const io = vi.hoisted(() => ({
  created: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('mediabunny', async (importOriginal) => {
  const actual = await importOriginal<typeof import('mediabunny')>();
  return {
    ...actual,
    Input: class {
      dispose = io.dispose;
      constructor(options: { source: unknown; formats: unknown }) {
        io.created(options);
      }
    },
  };
});
import { ALL_FORMATS, BlobSource, UrlSource } from 'mediabunny';
import { originalSource, withOriginalInput, type ConnectedOriginal } from './original-source';

const connectedDescriptor: ConnectedOriginal = {
  name: 'movie.webm',
  type: 'video/webm',
  size: 247140355,
  url: 'http://127.0.0.1/original/test',
  index: {
    duration: 7200,
    boundaries: [0, 3600],
    videoCodec: 'vp9',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  },
};

afterEach(() => {
  vi.clearAllMocks();
});

it('keeps extension files local and opens the connected original through the range decoder', () => {
  expect(originalSource(new File(['video'], connectedDescriptor.name))).toBeInstanceOf(BlobSource);
  expect(originalSource(connectedDescriptor)).toBeInstanceOf(UrlSource);
});

it(
  'opens BlobSource and UrlSource with ALL_FORMATS, disposes once, ' +
    'and removes the abort listener on success',
  async () => {
    const localController = new AbortController();
    const localAdd = vi.spyOn(localController.signal, 'addEventListener');
    const localRemove = vi.spyOn(localController.signal, 'removeEventListener');
    const localResult = await withOriginalInput(
      new File(['video'], connectedDescriptor.name),
      localController.signal,
      async () => 'local-ok'
    );
    expect(localResult).toBe('local-ok');
    expect(io.created).toHaveBeenCalledOnce();
    expect(io.created.mock.calls[0]?.[0]).toMatchObject({ formats: ALL_FORMATS });
    expect(io.created.mock.calls[0]?.[0].source).toBeInstanceOf(BlobSource);
    expect(io.dispose).toHaveBeenCalledOnce();
    expect(localAdd).toHaveBeenCalledOnce();
    expect(localRemove).toHaveBeenCalledWith('abort', localAdd.mock.calls[0]?.[1]);
    localController.abort(new Error('late-abort'));
    expect(io.dispose).toHaveBeenCalledOnce();

    vi.clearAllMocks();
    const connectedController = new AbortController();
    const connectedResult = await withOriginalInput(
      connectedDescriptor,
      connectedController.signal,
      async () => 'connected-ok'
    );
    expect(connectedResult).toBe('connected-ok');
    expect(io.created).toHaveBeenCalledOnce();
    expect(io.created.mock.calls[0]?.[0]).toMatchObject({ formats: ALL_FORMATS });
    expect(io.created.mock.calls[0]?.[0].source).toBeInstanceOf(UrlSource);
    expect(io.dispose).toHaveBeenCalledOnce();
    connectedController.abort(new Error('late-abort'));
    expect(io.dispose).toHaveBeenCalledOnce();
  }
);

it('stops before opening Input when already aborted', async () => {
  const controller = new AbortController();
  controller.abort(new Error('pre-aborted'));
  const read = vi.fn();
  await expect(withOriginalInput(new Blob(), controller.signal, read)).rejects.toThrow(
    'pre-aborted'
  );
  expect(io.created).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(io.dispose).not.toHaveBeenCalled();
});

it('disposes immediately on in-flight abort and removes the listener when the read settles', async () => {
  const controller = new AbortController();
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const pending = withOriginalInput(connectedDescriptor, controller.signal, async () => {
    entered.resolve();
    await gate.promise;
    controller.signal.throwIfAborted();
    return 'unreachable';
  });
  await entered.promise;
  expect(io.dispose).not.toHaveBeenCalled();
  controller.abort(new Error('cancelled-in-flight'));
  expect(io.dispose).toHaveBeenCalledOnce();
  gate.resolve();
  await expect(pending).rejects.toThrow('cancelled-in-flight');
});

it('preserves the primary error, disposes once, and removes the abort listener on failure', async () => {
  const controller = new AbortController();
  const add = vi.spyOn(controller.signal, 'addEventListener');
  const remove = vi.spyOn(controller.signal, 'removeEventListener');
  const primary = new Error('primary-failure');
  await expect(
    withOriginalInput(new Blob(), controller.signal, async () => {
      throw primary;
    })
  ).rejects.toBe(primary);
  expect(io.dispose).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0]?.[1]);
  controller.abort(new Error('late-abort'));
  expect(io.dispose).toHaveBeenCalledOnce();
});
