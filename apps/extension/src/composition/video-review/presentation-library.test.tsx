// @vitest-environment jsdom
import { ReviewPresentationContext } from './review-resources';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MediaLibraryItem } from '../persistence/media-library/contracts';
import { ReviewPresentationLibrary, ReviewImageLibrary } from './presentation-library';
import { ReviewPresetDrawerHost, ReviewPresetDrawerProvider } from './preset-drawer';
import { clearInternalDrag, getInternalDrag } from './batch-import';
import { usePresentationLibrary } from './use-presentation-library';
import type { GallerySavedView } from '../persistence/gallery-saved-views';
import { emptyFolderSnapshot } from '../../features/media-hub/folders/model';

const library = vi.hoisted(() => ({
  list: vi.fn<() => Promise<MediaLibraryItem[]>>(),
  thumbnail: vi.fn(),
  views: vi.fn<() => Promise<GallerySavedView[]>>(),
}));
vi.mock('../persistence/media-library', () => ({
  listMediaLibrary: library.list,
  getMediaThumbnail: library.thumbnail,
  getMediaAssetBlob: vi.fn(),
}));
vi.mock('../persistence/gallery-saved-views', () => ({
  listGallerySavedViews: library.views,
}));

let host: HTMLDivElement;
let parent: HTMLDialogElement;
let trigger: HTMLButtonElement;
let root: Root;
let closedWhileConnected: boolean[];
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  closedWhileConnected = [];
  library.list.mockReset().mockResolvedValue([]);
  library.thumbnail.mockReset();
  library.views.mockResolvedValue([]);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
      this.querySelector<HTMLElement>('button')?.focus();
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      closedWhileConnected.push(this.isConnected);
      this.open = false;
    },
  });
  parent = document.createElement('dialog');
  parent.open = true;
  trigger = document.createElement('button');
  trigger.textContent = 'Library';
  host = document.createElement('div');
  parent.append(trigger, host);
  document.body.append(parent);
  root = createRoot(host);
  trigger.focus();
});
afterEach(async () => {
  act(() => clearInternalDrag());
  await act(async () => root.unmount());
  parent.remove();
  vi.unstubAllGlobals();
});
function Surface() {
  const [open, setOpen] = useState(true);
  return open ? (
    <ReviewPresentationLibrary
      anchor={host}
      kind="video"
      busy={false}
      onSelect={vi.fn()}
      onClose={() => setOpen(false)}
    />
  ) : null;
}
it('allows retry after listing failure without retaining a failed status', async () => {
  library.list.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce([]);
  function Listing() {
    const { status, retry, visibleItems } = usePresentationLibrary('image', '', '');
    return (
      <button onClick={retry}>
        {status}:{visibleItems.length}
      </button>
    );
  }
  await act(async () => root.render(<Listing />));
  expect(host.textContent).toBe('failed:0');
  await act(async () => host.querySelector('button')!.click());
  expect(host.textContent).toBe('ready:0');
});

it('ignores a stale listing after switching the requested media kind', async () => {
  let resolveOld!: (items: MediaLibraryItem[]) => void;
  library.list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      })
  );
  library.list.mockResolvedValueOnce([item('still.png', 'image')]);
  function Listing({ kind }: { kind: 'video' | 'image' }) {
    const { status, retry, visibleItems } = usePresentationLibrary(kind, '', '');
    return (
      <button onClick={retry}>
        {status}:{visibleItems.map((row) => row.filename).join(',')}
      </button>
    );
  }
  await act(async () => root.render(<Listing kind="video" />));
  expect(host.textContent).toBe('loading:');
  await act(async () => root.render(<Listing kind="image" />));
  expect(library.list).toHaveBeenCalledTimes(1);
  await act(async () => host.querySelector('button')!.click());
  expect(host.textContent).toBe('ready:still.png');
  await act(async () => resolveOld([item('old.webm', 'video')]));
  expect(host.textContent).toBe('ready:still.png');
});
it('closes a nested drawer while connected and restores its trigger after native cancel', async () => {
  expect(document.activeElement).toBe(trigger);
  await act(async () => root.render(<Surface />));
  const drawer = document.querySelector<HTMLDialogElement>('dialog[aria-label]')!;
  expect(drawer.open).toBe(true);
  expect(drawer.contains(document.activeElement)).toBe(true);
  const cancel = new Event('cancel', { cancelable: true });
  await act(async () => drawer.dispatchEvent(cancel));
  expect(cancel.defaultPrevented).toBe(true);
  expect(drawer.isConnected).toBe(false);
  expect(closedWhileConnected).toEqual([true]);
  expect(document.activeElement).toBe(trigger);
  expect(parent.open).toBe(true);
});
it('does not focus a disconnected trigger when the drawer unmounts', async () => {
  await act(async () => root.render(<Surface />));
  const focus = vi.spyOn(trigger, 'focus');
  trigger.remove();
  await act(async () => root.render(null));
  expect(closedWhileConnected).toEqual([true]);
  expect(focus).not.toHaveBeenCalled();
  expect(parent.open).toBe(true);
});

function item(id: string, kind: MediaLibraryItem['kind']): MediaLibraryItem {
  return {
    id,
    kind,
    filename: id,
    originalFilename: id,
    source: { kind: 'stored-asset', assetId: id },
    createdAt: 1,
    updatedAt: 1,
    size: 100,
    mimeType: kind === 'video' ? 'video/webm' : 'image/png',
    width: 100,
    height: 100,
    duration: null,
    sourceUrl: null,
    sourceTitle: null,
    sourceFavicon: null,
    tags: [],
    hasThumbnail: false,
  };
}
it('does not present a microphone WebM as video when choosing and replacing footage', async () => {
  const audio = {
    ...item('mic.webm', 'recording'),
    mimeType: 'video/webm',
    microphone: true as const,
  };
  library.list.mockResolvedValue([
    item('video.webm', 'video'),
    audio,
    { ...audio, id: 'hidden', savedIndependently: false },
  ]);
  function Listing({ microphone }: { microphone: boolean }) {
    const state = usePresentationLibrary('sequence', '', '', microphone);
    return <span>{state.visibleItems.map((row) => row.id).join(',')}</span>;
  }
  await act(async () => root.render(<Listing microphone={false} />));
  expect(host.textContent).toBe('video.webm');
  await act(async () => root.render(<Listing microphone />));
  expect(host.textContent).toBe('mic.webm');
});

it('keeps the connected picker open when a selected folder row is refused and admits only the retried id', async () => {
  const prepare = vi.fn().mockRejectedValueOnce(Error('refused')).mockResolvedValue({ id: 'clip' });
  const folders = vi.fn(async () => ({
    enabled: true,
    snapshot: {
      ...emptyFolderSnapshot(),
      folders: [{ tree: 'files', id: 'one', name: 'Course', parentId: null, revision: '1' }],
      placements: [{ item: { kind: 'media', id: 'clip' }, folderId: 'one', revision: '2' }],
    },
  }));
  function read(query: { kind: string }): Promise<unknown> {
    if (query.kind === 'library-folders') return folders();
    if (query.kind === 'prepare-library-item') return prepare(query);
    throw new Error('Unexpected request');
  }
  vi.stubGlobal('sniptaleConnectedGallery', { read });
  const select = vi.fn();
  const close = vi.fn();
  const list = vi.fn().mockResolvedValue([
    [
      {
        ...item('clip.webm', 'video'),
        id: 'token',
        folderItem: { kind: 'media', id: 'clip' },
      },
    ],
    [],
  ]);
  await act(async () =>
    root.render(
      <ReviewPresentationContext.Provider value={{ list, thumbnail: vi.fn() }}>
        <ReviewPresentationLibrary
          anchor={host}
          kind="video"
          busy={false}
          onSelect={select}
          onClose={close}
        />
      </ReviewPresentationContext.Provider>
    )
  );
  const drawer = document.querySelector<HTMLDialogElement>('dialog[aria-label]')!;
  const folderMode = drawer.querySelector<HTMLButtonElement>(
    '.review-preset-tools button[data-folder-view]'
  )!;
  expect(folderMode.getAttribute('aria-pressed')).toBe('true');
  expect(drawer.querySelector('[data-ui="library-picker.navigation"] [aria-pressed]')).toBeNull();
  const card = () => drawer.querySelector<HTMLButtonElement>('button[title="clip"]');
  expect(card()).toBeNull();
  await act(async () =>
    drawer
      .querySelector<HTMLButtonElement>('[data-ui="library-picker.directories"] button')!
      .click()
  );
  expect(folders).toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  await act(async () => card()!.click());
  expect(close).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
  expect(drawer.querySelector('[role=alert]')).toBeTruthy();
  await act(async () => card()!.click());
  const request = { kind: 'prepare-library-item', id: 'token' };
  expect(prepare.mock.calls).toEqual([[request], [request]]);
  expect(select).toHaveBeenCalledExactlyOnceWith('clip');
  expect(library.list).not.toHaveBeenCalled();
});

it('offers only live matching media and passes identity without reading source bytes', async () => {
  const video = item('video.webm', 'video');
  library.list.mockResolvedValue([
    video,
    item('still.png', 'image'),
    item('shot.png', 'screenshot'),
    {
      ...item('trash.webm', 'video'),
      lifecycle: { storageClass: 'library', updatedAt: 2, savedAt: 1, trashedAt: 2 },
    },
  ]);
  const select = vi.fn();
  await act(async () =>
    root.render(
      <ReviewPresentationLibrary
        anchor={host}
        kind="video"
        busy={false}
        onSelect={select}
        onClose={vi.fn()}
      />
    )
  );
  const drawer = document.querySelector<HTMLDialogElement>('dialog[aria-label]')!;
  expect(drawer.querySelectorAll('button[title="video"]')).toHaveLength(1);
  expect(drawer.textContent).not.toContain('still');
  expect(drawer.textContent).not.toContain('trash');
  act(() => drawer.querySelector<HTMLButtonElement>('button[title="video"]')!.click());
  expect(select).toHaveBeenCalledExactlyOnceWith('video.webm');
  expect(library.thumbnail).not.toHaveBeenCalled();
  await act(async () =>
    root.render(
      <ReviewPresentationLibrary
        anchor={host}
        kind="image"
        busy={false}
        onSelect={select}
        onClose={vi.fn()}
      />
    )
  );
  expect(drawer.textContent).toContain('still');
  expect(drawer.textContent).toContain('shot');
  expect(drawer.querySelector('button[title="video"]')).toBeNull();
});

it('loads only a visible thumbnail and revokes its URL when the drawer closes', async () => {
  library.list.mockResolvedValue([item('clip.webm', 'video')]);
  library.thumbnail.mockResolvedValue({ blob: new Blob(['thumb'], { type: 'image/webp' }) });
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe() {
        this.callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        );
      }
      disconnect() {}
    }
  );
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumbnail');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await act(async () => root.render(<Surface />));
  expect(library.thumbnail).toHaveBeenCalledExactlyOnceWith('clip.webm');
  expect(create).toHaveBeenCalledOnce();
  expect(document.querySelector('img')?.getAttribute('src')).toBe('blob:thumbnail');
  await act(async () => root.render(null));
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:thumbnail');
  create.mockRestore();
  revoke.mockRestore();
});

function savedView(folderFilter: GallerySavedView['folderFilter']): GallerySavedView {
  return {
    id: `${folderFilter}-filter`,
    name: 'Work',
    folderFilter,
    createdAt: 1,
    updatedAt: 1,
    filters: {
      activeTags: ['work'],
      scope: 'all',
      facetFilters: {
        created: [],
        updated: [],
        format: [],
        size: [],
        resolution: [],
        duration: [],
        source: [],
      },
    },
  };
}

it('includes live video recordings and exports only for montage, including saved video filters', async () => {
  const entry = (kind: MediaLibraryItem['kind']): MediaLibraryItem => ({
    ...item(kind, kind),
    mimeType: 'video/webm',
    tags: ['work'],
  });
  library.list.mockResolvedValue([
    entry('video'),
    entry('recording'),
    entry('export'),
    { ...entry('recording'), id: 'hidden', savedIndependently: false },
    { ...entry('export'), id: 'audio', mimeType: 'audio/mp4' },
    {
      ...entry('recording'),
      id: 'trash',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1, trashedAt: 2 },
    },
    { ...entry('recording'), id: 'other', tags: [] },
  ]);
  library.views.mockResolvedValue([savedView('recording'), savedView('screenshot')]);
  function Listing({ kind }: { kind: 'sequence' | 'video' }) {
    const { visibleItems, views } = usePresentationLibrary(kind, '', 'view:recording-filter');
    return (
      <span>
        {views.length}:{visibleItems.map((row) => row.id).join(',')}
      </span>
    );
  }
  await act(async () => root.render(<Listing kind="sequence" />));
  expect(host.textContent).toBe('1:video,recording,export');
  await act(async () => root.render(<Listing kind="video" />));
  expect(host.textContent).toBe('1:video');
});

it('intersects a saved image filter with its parent section instead of admitting tagged videos', async () => {
  library.list.mockResolvedValue(
    [item('still.png', 'image'), item('clip.webm', 'video')].map((row) => ({
      ...row,
      tags: ['work'],
    }))
  );
  library.views.mockResolvedValue([
    savedView('screenshot'),
    savedView('recording'),
    savedView('audio'),
  ]);
  function Listing() {
    const { views, visibleItems } = usePresentationLibrary('media', '', 'view:screenshot-filter');
    return (
      <span>
        {views.map((view) => view.folderFilter).join(',')}:
        {visibleItems.map((row) => row.filename).join(',')}
      </span>
    );
  }
  await act(async () => root.render(<Listing />));
  expect(host.textContent).toBe('screenshot,recording:still.png');
});

it.each(['image', 'video'] as const)(
  'selects the %s parent independently of saved filters',
  async (section) => {
    library.list.mockResolvedValue([item('still.png', 'image'), item('clip.webm', 'video')]);
    function Listing() {
      const { visibleItems } = usePresentationLibrary('media', '', `section:${section}`);
      return <span>{visibleItems.map((row) => row.filename).join(',')}</span>;
    }
    await act(async () => root.render(<Listing />));
    expect(host.textContent).toBe(section === 'image' ? 'still.png' : 'clip.webm');
  }
);

it('falls back to all supported media when a saved filter no longer exists, preserving the query', async () => {
  library.list.mockResolvedValue([
    item('work.png', 'image'),
    item('work.webm', 'video'),
    item('other.png', 'image'),
  ]);
  function Listing() {
    const { visibleItems, activeViewId } = usePresentationLibrary('media', 'work', 'view:removed');
    return (
      <span>
        {activeViewId}:{visibleItems.map((row) => row.filename).join(',')}
      </span>
    );
  }
  await act(async () => root.render(<Listing />));
  expect(host.textContent).toBe('section:all:work.png,work.webm');
});

it('uses the connected presentation catalog instead of opening the local database', async () => {
  const read = vi.fn().mockResolvedValue([[{ kind: 'video', filename: 'card.mp4' }], []]);
  const source = { list: read, thumbnail: vi.fn() };
  function Listing() {
    const { status, visibleItems } = usePresentationLibrary('media', '', 'section:all');
    return (
      <>
        {status}:{visibleItems[0]?.filename}
      </>
    );
  }
  await act(async () =>
    root.render(
      <ReviewPresentationContext value={source}>
        <Listing />
      </ReviewPresentationContext>
    )
  );
  expect(read).toHaveBeenCalledOnce();
  expect(host.textContent).toBe('ready:card.mp4');
  read.mockRejectedValueOnce(Error('closed'));
  await act(async () =>
    root.render(
      <ReviewPresentationContext value={{ ...source }}>
        <Listing />
      </ReviewPresentationContext>
    )
  );
  expect(host.textContent).toContain('failed:');
});

it('selects a local image in the inspector and allows recovery from an acquisition failure', async () => {
  library.list.mockResolvedValue([item('poster.png', 'image')]);
  const onSelect = vi.fn(),
    onRemoteSelect = vi.fn();
  await act(async () =>
    root.render(
      <ReviewImageLibrary
        anchor={host}
        busy={false}
        failed
        onClose={vi.fn()}
        onSelect={onSelect}
        onRemoteSelect={onRemoteSelect}
        onUpload={vi.fn()}
      />
    )
  );
  expect(document.querySelector('[role=alert]')).not.toBeNull();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('button[title="poster"]')!.click()
  );
  expect(onSelect).toHaveBeenCalledWith('poster.png');
  expect(onRemoteSelect).not.toHaveBeenCalled();
});

it('switches in place, chooses a previewed still and routes an image upload without a video import', async () => {
  library.list.mockResolvedValue([item('poster.png', 'image'), item('movie.webm', 'video')]);
  const onSelect = vi.fn(),
    onStill = vi.fn();
  await act(async () =>
    root.render(
      <ReviewPresentationLibrary
        kind="sequence"
        anchor={host}
        busy={false}
        onClose={vi.fn()}
        onSelect={onSelect}
        onStill={onStill}
      />
    )
  );
  const dialog = document.querySelector('dialog[aria-label]')!;
  await act(async () =>
    dialog.querySelectorAll<HTMLButtonElement>('.review-media-types button')[1]!.click()
  );
  expect(document.querySelector('dialog[aria-label]')).toBe(dialog);
  expect(library.list).toHaveBeenCalledOnce();
  await act(async () => dialog.querySelector<HTMLButtonElement>('.review-media-eye')!.click());
  expect(onStill).not.toHaveBeenCalled();
  await act(async () =>
    dialog.querySelector<HTMLButtonElement>('.review-preset-footer-apply')!.click()
  );
  expect(onStill).toHaveBeenCalledWith({ libraryId: 'poster.png' }, 'poster.png');
  const input = dialog.querySelector<HTMLInputElement>('input[type=file]')!;
  const file = new File(['pixels'], 'cover.png', { type: 'image/png' });
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(onStill).toHaveBeenCalledWith({ file }, 'cover.png');
  expect(onSelect).not.toHaveBeenCalled();
});

it('asks for confirmation before importing a duplicate video and refreshes the connected list', async () => {
  const file = new File(['video'], 'movie.webm', { type: 'video/webm' });
  const onSelect = vi.fn();
  const list = vi.fn<NonNullable<React.ContextType<typeof ReviewPresentationContext>>['list']>(
    async () => [[], []]
  );
  const importVideo = vi
    .fn()
    .mockResolvedValueOnce('duplicate')
    .mockResolvedValueOnce('recording:copy');
  await act(async () =>
    root.render(
      <ReviewPresentationContext.Provider value={{ list, importVideo, thumbnail: vi.fn() }}>
        <ReviewPresentationLibrary
          kind="sequence"
          anchor={host}
          busy={false}
          onClose={vi.fn()}
          onSelect={onSelect}
        />
      </ReviewPresentationContext.Provider>
    )
  );
  const dialog = document.querySelector('dialog[aria-label]')!;
  const input = dialog.querySelector<HTMLInputElement>('input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(importVideo).toHaveBeenCalledWith(file, false, expect.any(AbortSignal));
  expect(onSelect).not.toHaveBeenCalled();
  await act(async () => dialog.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
  expect(importVideo).toHaveBeenCalledWith(file, true, expect.any(AbortSignal));
  expect(onSelect).toHaveBeenCalledWith('recording:copy', file);
  expect(list).toHaveBeenCalledTimes(2);
});

it('supports multi-card selection and multi-file upload while preserving single-file fast path', async () => {
  const videoA = {
    id: 'recording:a',
    kind: 'video' as const,
    source: { kind: 'recording' as const, recordingId: 'a' },
    filename: 'a.mp4',
    originalFilename: 'a.mp4',
    createdAt: 100,
    updatedAt: 100,
    size: 100,
    mimeType: 'video/mp4',
    width: 1280,
    height: 720,
    duration: 4,
    sourceUrl: null,
    sourceTitle: null,
    sourceFavicon: null,
    tags: [],
    hasThumbnail: false,
  };
  const videoB = { ...videoA, id: 'recording:b', filename: 'b.mp4', originalFilename: 'b.mp4' };
  library.list.mockResolvedValue([videoA, videoB]);
  const onBatchSelect = vi.fn();
  const onBatchFiles = vi.fn();
  const onSelect = vi.fn();

  await act(async () =>
    root.render(
      <ReviewPresentationLibrary
        kind="sequence"
        anchor={host}
        busy={false}
        onClose={vi.fn()}
        onSelect={onSelect}
        onBatchSelect={onBatchSelect}
        onBatchFiles={onBatchFiles}
      />
    )
  );
  const dialog = document.querySelector('dialog[aria-label]')!;
  const toggles = dialog.querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.batchCardToggle"]'
  );
  expect(toggles).toHaveLength(2);
  await act(async () => {
    toggles[0]!.click();
    toggles[1]!.click();
  });
  const prepare = dialog.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.batchPrepareSelected"]'
  )!;
  expect(prepare).toBeTruthy();
  await act(async () => prepare.click());
  expect(onBatchSelect).toHaveBeenCalledWith([
    expect.objectContaining({ kind: 'library', mediaId: 'recording:a', mediaKind: 'video' }),
    expect.objectContaining({ kind: 'library', mediaId: 'recording:b', mediaKind: 'video' }),
  ]);

  const input = dialog.querySelector<HTMLInputElement>('input[type=file]')!;
  expect(input.multiple).toBe(true);
  const f1 = new File(['v1'], 'one.mp4', { type: 'video/mp4' });
  const f2 = new File(['v2'], 'two.mp4', { type: 'video/mp4' });
  Object.defineProperty(input, 'files', { configurable: true, value: [f1, f2] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(onBatchFiles).toHaveBeenCalledWith([f1, f2]);
});

it('supports single/group inspector drag, collapse/restore, ctrl-toggle, clear, and unmount cleanup', async () => {
  const videoA = { ...item('recording:a', 'video'), filename: 'a.mp4', originalFilename: 'a.mp4' };
  const videoB = { ...item('recording:b', 'video'), filename: 'b.mp4', originalFilename: 'b.mp4' };
  const videoC = { ...item('recording:c', 'video'), filename: 'c.mp4', originalFilename: 'c.mp4' };
  library.list.mockResolvedValue([videoA, videoB, videoC]);
  const onSelect = vi.fn();
  const onBatchSelect = vi.fn();

  const renderInline = (busy = false) =>
    root.render(
      <ReviewPresetDrawerProvider>
        <ReviewPresetDrawerHost scope="sequence">
          <div>Inspector</div>
        </ReviewPresetDrawerHost>
        <ReviewPresentationLibrary
          kind="sequence"
          inspectorTitle="Insert media"
          anchor={host}
          busy={busy}
          onClose={vi.fn()}
          onSelect={onSelect}
          onBatchSelect={onBatchSelect}
        />
      </ReviewPresetDrawerProvider>
    );

  await act(async () => renderInline(false));
  const drawer = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.sequenceLibrary"]'
  )!;
  const toggles = drawer.querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.batchCardToggle"]'
  );
  const cardWrapperA = toggles[0]!.parentElement!;
  const cardWrapperB = toggles[1]!.parentElement!;
  const cardWrapperC = toggles[2]!.parentElement!;

  // Ctrl-click toggles selection without triggering normal onSelect.
  await act(async () => {
    cardWrapperA
      .querySelector<HTMLButtonElement>('button[title="a"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
  });
  expect(onSelect).not.toHaveBeenCalled();
  expect(drawer.querySelector('[data-ui="gallery.videoReview.batchSelectionBar"]')).not.toBeNull();

  // Single drag of unselected card transfers only that card and collapses the inline drawer.
  const dispatchDragStart = (target: HTMLElement) => {
    const ev = new Event('dragstart', { bubbles: true, cancelable: true });
    const dt = { effectAllowed: '', setData: vi.fn() };
    Object.defineProperty(ev, 'dataTransfer', { value: dt });
    act(() => {
      target.dispatchEvent(ev);
    });
    return dt;
  };

  const singleDt = dispatchDragStart(cardWrapperC);
  expect(singleDt.effectAllowed).toBe('copy');
  expect(singleDt.setData).toHaveBeenCalledWith('text/plain', 'c.mp4');
  expect(getInternalDrag()).toEqual({
    kind: 'inspector-media',
    label: 'c.mp4',
    items: [
      {
        kind: 'library',
        mediaId: 'recording:c',
        mediaKind: 'video',
        filename: 'c.mp4',
        duration: null,
      },
    ],
  });
  expect(drawer.querySelector('[data-ui="gallery.videoReview.batchDragCollapsed"]')).not.toBeNull();

  await act(async () => {
    cardWrapperC.dispatchEvent(new Event('dragend', { bubbles: true }));
  });
  expect(getInternalDrag()).toBeNull();
  expect(drawer.querySelector('[data-ui="gallery.videoReview.batchDragCollapsed"]')).toBeNull();

  // Select second card and drag a selected card -> group drag with both items.
  await act(async () => {
    cardWrapperB
      .querySelector<HTMLButtonElement>('button[title="b"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }));
  });
  dispatchDragStart(cardWrapperA);
  expect(getInternalDrag()?.items).toEqual([
    expect.objectContaining({ kind: 'library', mediaId: 'recording:a', mediaKind: 'video' }),
    expect.objectContaining({ kind: 'library', mediaId: 'recording:b', mediaKind: 'video' }),
  ]);
  expect(
    drawer.querySelector('[data-ui="gallery.videoReview.batchDragCollapsed"]')?.textContent
  ).toContain(getInternalDrag()!.label);
  await act(async () => {
    cardWrapperA.dispatchEvent(new Event('dragend', { bubbles: true }));
  });
  expect(getInternalDrag()).toBeNull();

  // Clear selection button empties selected cards and hides selection bar.
  const clearBtn = drawer.querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.batchSelectionBar"] button'
  )[0]!;
  await act(async () => clearBtn.click());
  expect(drawer.querySelector('[data-ui="gallery.videoReview.batchSelectionBar"]')).toBeNull();

  // Busy drawer ignores dragstart.
  await act(async () => renderInline(true));
  dispatchDragStart(cardWrapperA);
  expect(getInternalDrag()).toBeNull();

  // Unmounting while a drag is active clears the internal drag payload.
  await act(async () => renderInline(false));
  dispatchDragStart(cardWrapperA);
  expect(getInternalDrag()).not.toBeNull();
  await act(async () => root.render(null));
  expect(getInternalDrag()).toBeNull();
});

it('handles file drag-and-drop overlay depth, drop upload, and footer upload button click', async () => {
  library.list.mockResolvedValue([item('clip.mp4', 'video')]);
  const onBatchFiles = vi.fn();

  await act(async () =>
    root.render(
      <ReviewPresentationLibrary
        kind="sequence"
        anchor={host}
        busy={false}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        onBatchFiles={onBatchFiles}
      />
    )
  );

  const dialog = document.querySelector('dialog[aria-label]')!;
  const section = dialog.querySelector<HTMLElement>('[data-review-drop-scope]')!;

  // Footer upload button triggers the hidden file input.
  const input = dialog.querySelector<HTMLInputElement>('input[type=file]')!;
  const inputClick = vi.spyOn(input, 'click').mockImplementation(() => {});
  await act(async () => {
    dialog.querySelector<HTMLButtonElement>('.review-preset-audio-reference')!.click();
  });
  expect(inputClick).toHaveBeenCalledTimes(1);
  inputClick.mockRestore();

  // Non-file drags and unmatched dragleave are ignored.
  const nonFileEnter = new Event('dragenter', { bubbles: true, cancelable: true });
  Object.defineProperty(nonFileEnter, 'dataTransfer', {
    value: { files: [], types: ['text/plain'], dropEffect: '' },
  });
  await act(async () => {
    section.dispatchEvent(nonFileEnter);
    section.dispatchEvent(new Event('dragleave', { bubbles: true, cancelable: true }));
  });
  expect(nonFileEnter.defaultPrevented).toBe(false);
  expect(dialog.querySelector('[data-ui="gallery.videoReview.libraryDropOverlay"]')).toBeNull();

  // Nested file dragenter/dragleave keeps overlay until depth returns to zero.
  const f1 = new File(['v1'], 'one.mp4', { type: 'video/mp4' });
  const f2 = new File(['v2'], 'two.mp4', { type: 'video/mp4' });
  const fileTransfer = { files: [f1, f2], types: ['Files'], dropEffect: '' };
  const makeDrag = (type: string) => {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: fileTransfer });
    return ev;
  };

  await act(async () => {
    section.dispatchEvent(makeDrag('dragenter'));
    section.dispatchEvent(makeDrag('dragenter'));
  });
  expect(dialog.querySelector('[data-ui="gallery.videoReview.libraryDropOverlay"]')).not.toBeNull();

  const over = makeDrag('dragover');
  await act(async () => {
    section.dispatchEvent(over);
  });
  expect(over.defaultPrevented).toBe(true);
  expect(fileTransfer.dropEffect).toBe('copy');

  await act(async () => {
    section.dispatchEvent(makeDrag('dragleave'));
  });
  expect(dialog.querySelector('[data-ui="gallery.videoReview.libraryDropOverlay"]')).not.toBeNull();

  await act(async () => {
    section.dispatchEvent(makeDrag('dragleave'));
  });
  expect(dialog.querySelector('[data-ui="gallery.videoReview.libraryDropOverlay"]')).toBeNull();

  // Drop clears overlay and forwards dropped files to onBatchFiles.
  await act(async () => {
    section.dispatchEvent(makeDrag('dragenter'));
    section.dispatchEvent(makeDrag('drop'));
  });
  expect(dialog.querySelector('[data-ui="gallery.videoReview.libraryDropOverlay"]')).toBeNull();
  expect(onBatchFiles).toHaveBeenCalledWith([f1, f2]);
});

it('routes single/multi file uploads across batch, upload, import, still, and saved view options', async () => {
  library.list.mockResolvedValue([item('poster.png', 'image'), item('clip.webm', 'video')]);
  library.views.mockResolvedValue([savedView('screenshot'), savedView('recording')]);

  const chooseFiles = async (files: File[]) => {
    const input = document.querySelector<HTMLInputElement>('dialog[aria-label] input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: files });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  // Single audio and unknown files route to onBatchFiles when enabled.
  const onBatchFiles = vi.fn();
  await act(async () =>
    root.render(
      <ReviewPresentationLibrary
        kind="media"
        anchor={host}
        busy={false}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        onBatchFiles={onBatchFiles}
      />
    )
  );
  const audioFile = new File(['wav'], 'sound.wav', { type: 'audio/wav' });
  const textFile = new File(['txt'], 'notes.txt', { type: 'text/plain' });
  await chooseFiles([audioFile]);
  await chooseFiles([textFile]);
  expect(onBatchFiles).toHaveBeenNthCalledWith(1, [audioFile]);
  expect(onBatchFiles).toHaveBeenNthCalledWith(2, [textFile]);

  // Direct onUpload handles single file and falls back to first file when multiple are chosen.
  const onUpload = vi.fn();
  await act(async () =>
    root.render(
      <ReviewPresentationLibrary
        kind="video"
        anchor={host}
        busy={false}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        onUpload={onUpload}
      />
    )
  );
  const v1 = new File(['v1'], 'first.mp4', { type: 'video/mp4' });
  const v2 = new File(['v2'], 'second.mp4', { type: 'video/mp4' });
  await chooseFiles([v1]);
  await chooseFiles([v1, v2]);
  expect(onUpload).toHaveBeenNthCalledWith(1, v1);
  expect(onUpload).toHaveBeenNthCalledWith(2, v1);

  // Connected importer handles non-video single fallback and multi-file first fallback when batch is off.
  const importVideo = vi.fn().mockResolvedValue('recording:imported-1');
  await act(async () =>
    root.render(
      <ReviewPresentationContext.Provider
        value={{ list: async () => [[], []], thumbnail: vi.fn(), importVideo }}
      >
        <ReviewPresentationLibrary
          kind="sequence"
          anchor={host}
          busy={false}
          onClose={vi.fn()}
          onSelect={vi.fn()}
        />
      </ReviewPresentationContext.Provider>
    )
  );
  await chooseFiles([textFile]);
  await chooseFiles([v1, v2]);
  expect(importVideo).toHaveBeenNthCalledWith(1, textFile, false, expect.any(AbortSignal));
  expect(importVideo).toHaveBeenNthCalledWith(2, v1, false, expect.any(AbortSignal));

  // The image-mode adapter must leave other files to the batch validator.
  const onStill = vi.fn();
  await act(async () =>
    root.render(
      <ReviewPresentationLibrary
        onBatchFiles={onBatchFiles}
        kind="sequence"
        anchor={host}
        busy={false}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        onStill={onStill}
      />
    )
  );
  const dialog = document.querySelector('dialog[aria-label]')!;
  await act(async () =>
    dialog.querySelectorAll<HTMLButtonElement>('.review-media-types button')[1]!.click()
  );
  await chooseFiles([textFile]);
  await chooseFiles([v1]);
  expect(onStill).not.toHaveBeenCalled();
  expect(onBatchFiles).toHaveBeenNthCalledWith(3, [textFile]);
  expect(onBatchFiles).toHaveBeenNthCalledWith(4, [v1]);
});
