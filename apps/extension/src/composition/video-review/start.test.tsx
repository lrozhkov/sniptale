// @vitest-environment jsdom
import { consumePendingStartBatchFiles, peekPendingStartBatchFiles } from './batch-import';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewStart } from './start';
import type { StartProject, StartVideo } from './start-source';
import { emptyFolderSnapshot } from '../../features/media-hub/folders/model';
const fileReader = vi.hoisted(() =>
  vi.fn<(signal: AbortSignal) => (target: unknown) => Promise<Blob>>()
);
vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  createLibraryFileReader: fileReader,
}));
vi.mock('../../platform/i18n', () => ({
  formatNumber: (value: number) => String(value),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
  formatDateTime: (value: number) => String(value),
}));

function project(id: number): StartProject {
  return {
    name: id < 2 ? 'Same title' : 'Project ' + id,
    aggregateId: String(id),
    updatedAt: id + 1,
    sourceMediaId: 'second',
    source: { width: 1200, height: 900, duration: 60 + id, mimeType: 'video/webm', size: 12 },
    unavailableReason: null,
    thumbnailId: 'cover:' + id,
  };
}
function screen(id: string, order: number): StartVideo {
  return {
    id,
    filename: id + '.webm',
    width: 640,
    height: 360,
    revision: 'v1',
    recordingGroup: { role: 'display', groupId: 'g', order, sourceLabel: 'Desktop' },
  };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function byText(text: string) {
  const button = [...document.querySelectorAll('button')].find(
    (item) => item.textContent?.includes(text) || item.getAttribute('aria-label')?.endsWith(text)
  );
  if (!button) throw Error('missing ' + text);
  return button;
}
const click = (text: string) => act(async () => byText(text).click());
const cards = () => [
  ...container.querySelectorAll<HTMLButtonElement>('[data-ui="editor.start.project"]'),
];
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });

async function render(
  projects: StartProject[],
  videos: StartVideo[] = [],
  group?: { id: string; close(): void }
) {
  const source = {
    list: vi.fn().mockResolvedValue({ projects, videos }),
    thumbnail: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn((_refresh: () => void) => () => {}),
    create: vi.fn(),
    open: vi.fn(),
    importVideo: vi.fn(),
  };
  await act(async () => root.render(<ReviewStart source={source} {...(group && { group })} />));
  return source;
}

it('uses the file tree for recording groups independently of the project tree', async () => {
  const snapshot = {
    ...emptyFolderSnapshot(),
    folders: [
      { tree: 'files', id: 'course', name: 'Course', parentId: null, revision: '1' },
      { tree: 'projects', id: 'docs', name: 'Projects', parentId: null, revision: '1' },
    ],
    placements: [
      { item: { kind: 'media', id: 'screen' }, folderId: 'course', revision: '2' },
      { item: { kind: 'video-review', id: '3' }, folderId: 'docs', revision: '2' },
    ],
  };
  vi.stubGlobal('sniptaleConnectedGallery', {
    read: vi.fn().mockResolvedValue({ snapshot, enabled: true }),
  });
  const source = await render([project(3)], [screen('screen', 0)]);
  expect(cards()).toHaveLength(0);
  expect(container.textContent).not.toContain('Course');
  await click('startChooseVideo');
  const dialog = document.querySelector('dialog')!;
  expect(dialog.textContent).toContain('Course');
  expect(dialog.textContent).not.toContain('screen.webm');
  await click('Course');
  await click('screen');
  expect(source.create).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'screen' }),
    expect.anything()
  );
});

it('keeps one remote start video preview across its own Library refresh and releases it on replacement', async () => {
  const ready = new Blob(['clip'], { type: 'video/webm' });
  const create = vi.fn(() => 'blob:selected-video');
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = create;
      static override revokeObjectURL = revoke;
    }
  );
  const selection = {
    rootKind: 'media' as const,
    rootId: 'recording:screen',
    operationId: 'op',
    sourceDigest: 'f'.repeat(64),
  };
  const video: StartVideo = {
    id: 'remote',
    filename: 'clip.webm',
    width: 320,
    height: 180,
    revision: '1',
    folderItem: { kind: 'media', id: selection.rootId },
    filters: {
      filename: 'clip.webm',
      size: 4,
      mimeType: 'video/webm',
      createdAt: 1,
      updatedAt: 2,
      tags: [],
    },
    remote: {
      source: 'remote',
      selection,
      kind: 'video',
      label: 'clip.webm',
      tags: [],
      mimeType: 'video/webm',
      size: 4,
      createdAt: 1,
      updatedAt: 2,
      conflict: false,
      deleted: false,
      unavailable: false,
    },
  };
  const source = {
    local: true,
    list: vi.fn(async () => ({ projects: [], videos: [structuredClone(video)] })),
    thumbnail: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn((_refresh: () => void) => () => {}),
    create: vi.fn(),
    open: vi.fn(),
    importVideo: vi.fn(),
  };
  let release!: (blob: Blob) => void;
  const bytes = new Promise<Blob>((resolve) => {
    release = resolve;
  });
  const read = vi.fn(() => bytes);
  fileReader.mockReset().mockReturnValue(read);
  await act(async () => root.render(<ReviewStart source={source} />));
  await click('startChooseVideo');
  await click('mediaPreview · clip.webm');
  await act(async () => vi.dynamicImportSettled());
  expect(read).toHaveBeenCalledExactlyOnceWith({
    kind: 'media',
    id: selection.rootId,
    remote: selection,
  });
  const refresh = source.subscribe.mock.calls[0]![0];
  await act(async () => refresh());
  await act(async () => vi.dynamicImportSettled());
  expect(source.list).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledOnce();
  const signal = fileReader.mock.calls[0]![0];
  expect(signal.aborted).toBe(false);
  await act(async () => release(ready));
  expect(document.querySelector('dialog video')?.getAttribute('src')).toBe('blob:selected-video');
  await act(async () => refresh());
  expect(read).toHaveBeenCalledOnce();
  expect(revoke).not.toHaveBeenCalled();
  selection.operationId = 'new-op';
  const next = vi.fn(async () => new Blob(['changed']));
  fileReader.mockReturnValueOnce(next);
  await act(async () => refresh());
  await act(async () => vi.dynamicImportSettled());
  expect(signal.aborted).toBe(true);
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:selected-video');
  expect(next).toHaveBeenCalledExactlyOnceWith({
    kind: 'media',
    id: selection.rootId,
    remote: selection,
  });
  expect(source.create).not.toHaveBeenCalled();
});

it('opens an empty profile without creating work and restores the picker after cancellation', async () => {
  const source = await render([]);
  expect(container.textContent).toContain('startEmpty');
  expect(container.querySelector('header [data-application-mark="video-editor"]')).not.toBeNull();
  await click('startChooseVideo');
  expect(document.querySelector('dialog')?.textContent).toContain('noVideos');
  await act(async () => {
    document.querySelector('dialog')?.dispatchEvent(new Event('cancel'));
  });
  expect(document.querySelector('dialog')).toBeNull();
  expect(source.create).not.toHaveBeenCalled();
  expect(source.open).not.toHaveBeenCalled();
});

it('offers a project by its inserted screen, excluding removed and incompatible sources', async () => {
  const placements = [
    { mediaId: 'first', clips: 1, sounds: 0 },
    { mediaId: 'second', clips: 2, sounds: 1 },
  ];
  const source = await render(
    [
      { ...project(3), sourceMediaId: 'first', placements },
      { ...project(4), placements: placements.slice(0, 1) },
      { ...project(5), placements: [] },
      { ...project(6), unavailableReason: 'unsupported-version' },
    ],
    [screen('second', 1)]
  );
  await click('startChooseVideo');
  await click('second');
  const dialog = document.querySelector('dialog')!;
  expect(dialog.textContent).toContain('Project 3');
  expect(dialog.textContent).toContain('gallery.preview.reviewClips');
  expect(dialog.textContent).toContain('gallery.preview.reviewSounds');
  expect(dialog.textContent).not.toMatch(/Project [456]/);
  const button = [...dialog.querySelectorAll('button')].find((item) =>
    item.textContent?.includes('Project 3')
  );
  await act(async () => button!.click());
  expect(source.open).toHaveBeenCalledExactlyOnceWith('3');
  expect(source.create).not.toHaveBeenCalled();
});

it('searches beyond six recent projects and opens the exact namesake by ID', async () => {
  const source = await render(Array.from({ length: 7 }, (_, id) => project(id)));
  expect(cards()).toHaveLength(6);
  expect(cards()[0]?.title).toBe('Project 6');
  expect(
    source.thumbnail.mock.calls.map(([id]) => id).filter((id) => id.startsWith('cover:'))
  ).toHaveLength(6);
  expect(source.thumbnail).toHaveBeenCalledWith('second', expect.any(AbortSignal));
  await click('startOpenProject');
  type(container.querySelector('input')!, 'same');
  expect(cards().map((card) => card.title)).toEqual(['Same title', 'Same title']);
  expect(cards()[1]?.textContent).toContain('1:00');
  await act(async () => cards()[1]!.click());
  expect(source.open).toHaveBeenCalledExactlyOnceWith('0');
  expect(source.create).not.toHaveBeenCalled();
});

it('guards duplicate selection and retries a refused open', async () => {
  const source = await render([project(3)]);
  const refusal = Promise.withResolvers<void>();
  source.open.mockReturnValueOnce(refusal.promise);
  const card = cards()[0]!;
  act(() => {
    card.click();
    card.click();
  });
  expect(source.open).toHaveBeenCalledOnce();
  await act(async () => refusal.reject(Error('busy')));
  expect(container.textContent).toContain('startFailed');
  await click('Project 3');
  expect(source.open).toHaveBeenCalledTimes(2);
});

it('recovers the unavailable source after a catalog refresh', async () => {
  const source = await render([{ ...project(1), unavailableReason: 'missing-source' }]);
  expect(cards()[0]?.disabled).toBe(true);
  expect(source.thumbnail).not.toHaveBeenCalled();
  source.list.mockResolvedValueOnce({ projects: [project(1)], videos: [] });
  await click('shared.editorStart.retry');
  expect(cards()[0]?.disabled).toBe(false);
});

it('shows all screens in recording order after search and chooses an existing project or a new one', async () => {
  const second = screen('second', 1);
  const source = await render([project(0), project(1)], [second, screen('first', 0)]);
  await click('startChooseVideo');
  type(document.querySelector('dialog input:not([type=file])')!, 'second');
  await click('second');
  const dialog = document.querySelector('dialog')!;
  expect(dialog.textContent).toContain('startMainScreen');
  expect(
    [...dialog.querySelectorAll('button[title*="Desktop"]')].map((button) => button.textContent)
  ).toEqual(['1 · Desktop · 640 × 360', '2 · Desktop · 640 × 360']);
  await click('2 · Desktop');
  expect(source.create).not.toHaveBeenCalled();
  await act(async () =>
    dialog.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      if (button.textContent?.includes('1:01')) button.click();
    })
  );
  expect(source.open).toHaveBeenCalledExactlyOnceWith('1');
  await click('newProjectAction');
  expect(source.create).toHaveBeenCalledExactlyOnceWith(
    second,
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  );
});

it('returns from a nested screen preview to the same group card without choosing it', async () => {
  const close = vi.fn();
  const source = await render([], [screen('first', 0), screen('second', 1)], { id: 'g', close });
  const eye = byText('mediaPreview · 2 · Desktop · 640 × 360');
  eye.focus();
  await act(async () => eye.click());
  expect(document.activeElement).toBe(byText('startBack'));
  expect(eye.closest('[inert]')).not.toBeNull();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  await click('startBack');
  act(() => {
    frames.forEach((callback) => callback(0));
  });
  expect(eye.closest('[inert]')).toBeNull();
  expect(document.activeElement).toBe(eye);
  expect(close).not.toHaveBeenCalled();
  expect(source.create).not.toHaveBeenCalled();
  expect(source.open).not.toHaveBeenCalled();
});

it('keeps an imported video selectable if opening it failed', async () => {
  const source = await render([]);
  await click('startChooseVideo');
  source.importVideo.mockRejectedValueOnce(Error('busy'));
  source.list.mockResolvedValue({ projects: [], videos: [screen('saved', 0)] });
  const input = document.querySelector<HTMLInputElement>('dialog input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [new File(['file'], 'saved.webm')] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('saved');
  expect(source.importVideo).toHaveBeenCalledOnce();
  expect(source.create).toHaveBeenCalledOnce();
});

it('opens only the requested group and never substitutes another display after deletion', async () => {
  const close = vi.fn();
  const first = screen('first', 0);
  const other = screen('other', 2);
  other.recordingGroup!.groupId = 'another';
  const source = await render([project(0)], [screen('second', 1), first, other], {
    id: 'g',
    close,
  });
  expect(cards()).toHaveLength(0);
  const dialog = document.querySelector('dialog')!;
  expect(dialog.textContent).toContain('startMainScreen');
  expect(dialog.querySelectorAll('button[title*="Desktop"]')).toHaveLength(2);
  await click('2 · Desktop');
  expect(byText('newProjectAction')).toBeTruthy();
  source.list.mockResolvedValue({ projects: [], videos: [first, other] });
  await act(async () => source.subscribe.mock.calls[0]![0]());
  expect(dialog.textContent).toContain('startUnavailable');
  expect(dialog.textContent).not.toContain('newProjectAction');
  await click('startBack');
  expect(dialog.querySelectorAll('button[title*="Desktop"]')).toHaveLength(1);
  await click('startBack');
  expect(close).toHaveBeenCalledOnce();
  expect(source.open).not.toHaveBeenCalled();
  expect(source.create).not.toHaveBeenCalled();
});

it('reports a missing member instead of silently choosing the only remaining screen', async () => {
  const source = await render([], [{ ...screen('first', 0), incompleteGroup: true }]);
  await click('startChooseVideo');
  await click('first');
  expect(document.querySelector('dialog')?.textContent).toContain('startIncomplete');
  expect(source.create).not.toHaveBeenCalled();
  await click('startBack');
  expect(byText('first.webm')).toBeTruthy();
});

it('holds the picker through server admission after sending an open command', async () => {
  const source = await render([project(1)], [screen('second', 1)]);
  const admission = Promise.withResolvers<void>();
  source.open.mockReturnValueOnce(admission.promise);
  await click('startChooseVideo');
  await click('second');
  await click('1:01');
  await act(async () => {
    document.querySelector('dialog')?.dispatchEvent(new Event('cancel'));
  });
  expect(document.querySelector('dialog[open]')).not.toBeNull();
  expect(cards()[0]?.disabled).toBe(true);
  await act(async () => admission.reject(Error('busy')));
  expect(document.querySelector('dialog')?.textContent).toContain('startFailed');
  await act(async () => {
    document.querySelector('dialog')?.dispatchEvent(new Event('cancel'));
  });
  expect(document.querySelector('dialog[open]')).not.toBeNull();
  await act(async () => {
    document.querySelector('dialog')?.dispatchEvent(new Event('cancel'));
  });
  expect(document.querySelector('dialog')).toBeNull();
  expect(source.open).toHaveBeenCalledOnce();
});

it('offers an explicit copy if the matching bytes are only in trash', async () => {
  const source = await render([]);
  source.importVideo.mockResolvedValueOnce('duplicate').mockResolvedValueOnce(vi.fn());
  await click('startChooseVideo');
  const input = document.querySelector<HTMLInputElement>('dialog input[type=file]')!;
  const file = new File(['file'], 'trash.webm');
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(source.importVideo).toHaveBeenCalledOnce();
  await click('startImportCopy');
  expect(source.importVideo).toHaveBeenCalledTimes(2);
  expect(source.importVideo.mock.calls[1]?.[0]).toBe(file);
});

it('cancels selection during validation and blocks cancellation after dispatch', async () => {
  const source = await render([], [screen('first', 0)]);
  const read = Promise.withResolvers<void>();
  const admission = Promise.withResolvers<void>();
  const dispatch = vi.fn();
  source.create.mockImplementation(async (_video, operation) => {
    await read.promise;
    operation.opening();
    dispatch();
    await admission.promise;
  });
  const escape = () =>
    act(async () => {
      document.querySelector('dialog')?.dispatchEvent(new Event('cancel'));
    });
  await click('startChooseVideo');
  await click('first');
  await escape();
  await act(async () => read.resolve());
  expect(dispatch).not.toHaveBeenCalled();
  await click('startChooseVideo');
  await click('first');
  await escape();
  expect(document.querySelector('dialog[open]')).not.toBeNull();
  expect(dispatch).toHaveBeenCalledOnce();
  await act(async () => admission.resolve());
});

it('retries the confirmed copy without picking between two identical cards or uploading again', async () => {
  const first = { id: 'first', filename: 'clip.webm', revision: 'one', width: 640, height: 360 };
  const copy = { ...first, id: 'copy' };
  const source = await render([], [first, copy]);
  const open = vi.fn().mockRejectedValueOnce(Error('busy')).mockResolvedValueOnce(undefined);
  source.importVideo.mockResolvedValueOnce('duplicate').mockResolvedValueOnce(open);
  await click('startChooseVideo');
  const input = document.querySelector<HTMLInputElement>('dialog input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [new File(['video'], first.filename)] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('startImportCopy');
  expect(document.querySelector('dialog')?.textContent).toContain('startSaved');
  await click('startRetryOpen');
  expect(open).toHaveBeenCalledTimes(2);
  expect(source.importVideo).toHaveBeenCalledTimes(2);
  expect(source.create).not.toHaveBeenCalled();
});

it('retries a failed catalog read without dispatching the pending copy open', async () => {
  const source = await render([]);
  const open = vi.fn().mockRejectedValueOnce(Error('busy')).mockResolvedValueOnce(undefined);
  source.importVideo.mockResolvedValueOnce(open);
  source.list.mockRejectedValueOnce(Error('busy'));
  await click('startChooseVideo');
  const input = document.querySelector<HTMLInputElement>('dialog input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [new File(['video'], 'clip.webm')] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('settings.editor.backgrounds.retry');
  expect(source.list).toHaveBeenCalledTimes(3);
  expect(open).toHaveBeenCalledOnce();
  expect(document.querySelector('dialog')?.textContent).toContain('startSaved');
  await click('startRetryOpen');
  expect(open).toHaveBeenCalledTimes(2);
  expect(source.importVideo).toHaveBeenCalledOnce();
});

it('stages a dropped image, clears it and forwards only the remaining files on mixed video start', async () => {
  const source = await render([]);
  source.importVideo.mockResolvedValue(vi.fn());
  await click('startChooseVideo');
  const input = document.querySelector<HTMLInputElement>('dialog input[type=file]')!;
  const audio = new File(['audio'], 'take.wav', { type: 'audio/wav' });
  const image = new File(['image'], 'cover.png', { type: 'image/png' });
  const video = new File(['video'], 'first.webm', { type: 'video/webm' });
  const next = new File(['video'], 'second.mp4', { type: 'video/mp4' });
  async function drag(type: string, files: File[]) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const dataTransfer = { files, types: ['Files'], dropEffect: 'none' };
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    await act(async () => {
      input.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    return dataTransfer;
  }
  try {
    await drag('dragenter', []);
    expect((await drag('dragover', [])).dropEffect).toBe('copy');
    await drag('dragleave', []);
    await drag('drop', [image]);
    expect(source.importVideo).not.toHaveBeenCalled();
    expect(
      document.querySelector('[data-ui="gallery.videoReview.startBatchNotice"]')?.textContent
    ).toContain('batchStartVideoRequired');
    await click('batchClearSelection');
    expect(document.querySelector('[data-ui="gallery.videoReview.startBatchNotice"]')).toBeNull();
    await drag('drop', [audio]);
    expect(peekPendingStartBatchFiles()).toHaveLength(0);
    await drag('drop', [video, next]);
    expect(source.importVideo).toHaveBeenCalledOnce();
    expect(source.importVideo.mock.calls[0]?.[0]).toBe(video);
    expect(consumePendingStartBatchFiles()).toEqual([audio, next]);
    expect(peekPendingStartBatchFiles()).toHaveLength(0);
  } finally {
    consumePendingStartBatchFiles();
  }
});
