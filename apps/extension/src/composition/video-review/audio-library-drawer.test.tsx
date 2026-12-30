// @vitest-environment jsdom
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaLibraryItem } from '../persistence/media-library/contracts';
import { emptyFolderSnapshot } from '../../features/media-hub/folders/model';
import type { GallerySavedView } from '../persistence/gallery-saved-views';
import { ReviewAudioLibraryDrawer } from './audio-library-drawer';
import { ReviewPresetDrawerHost, ReviewPresetDrawerProvider } from './preset-drawer';
import {
  clearInternalDrag,
  getInternalDrag,
  subscribeTimelineDrop,
  type TimelineDropRequest,
} from './batch-import';

const io = vi.hoisted(() => ({
  list: vi.fn(),
  views: vi.fn(),
}));

vi.mock('../persistence/media-library', () => ({
  listMediaLibrary: io.list,
}));
vi.mock('../persistence/gallery-saved-views', () => ({
  listGallerySavedViews: io.views,
}));
vi.mock('../../platform/i18n', () => ({
  formatDateTime: (value: number) => String(value),
  translate: (key: string) =>
    key === 'gallery.videoReview.musicAddPartial' ? 'Add {count} of {total}' : key,
  useAppLocale: () => 'en',
}));

const emptyFacets = {
  created: [],
  updated: [],
  format: [],
  size: [],
  resolution: [],
  duration: [],
  source: [],
};

function makeAudio(index: number, overrides: Partial<MediaLibraryItem> = {}): MediaLibraryItem {
  const label = `Track ${String(index).padStart(2, '0')}.wav`;
  return {
    id: `audio-${index}`,
    kind: 'audio',
    filename: label,
    originalFilename: label,
    createdAt: 100 - index,
    updatedAt: 100 - index,
    mimeType: 'audio/wav',
    size: 1024,
    width: null,
    height: null,
    duration: 4 + index,
    source: { kind: 'project-asset', projectAssetId: `asset-${index}` },
    tags: index % 2 === 0 ? ['music'] : [],
    sourceUrl: null,
    sourceTitle: null,
    sourceFavicon: null,
    hasThumbnail: false,
    ...overrides,
  };
}

const savedViews: GallerySavedView[] = [
  {
    id: 'audio-tagged',
    name: 'Music tagged',
    folderFilter: 'audio',
    createdAt: 1,
    updatedAt: 1,
    filters: { activeTags: ['music'], scope: 'all', facetFilters: emptyFacets },
  },
  {
    id: 'all-media',
    name: 'All media',
    folderFilter: 'all',
    createdAt: 1,
    updatedAt: 1,
    filters: { activeTags: [], scope: 'all', facetFilters: emptyFacets },
  },
  {
    id: 'screenshots-only',
    name: 'Screenshots only',
    folderFilter: 'screenshot',
    createdAt: 1,
    updatedAt: 1,
    filters: { activeTags: [], scope: 'all', facetFilters: emptyFacets },
  },
];

let host: HTMLDivElement;
let root: Root;
let intersect: VoidFunction;

const select = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const press = (target: HTMLElement, key: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
const setInputValue = (input: HTMLInputElement, value: string) => {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = () =>
          callback(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          );
      }
      observe = vi.fn();
      disconnect = vi.fn();
    }
  );
  io.list.mockResolvedValue(Array.from({ length: 18 }, (_, i) => makeAudio(i)));
  io.views.mockResolvedValue(savedViews);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ReviewAudioLibraryDrawer', () => {
  it('keeps the connected audio row on refused insertion and retries the same selection', async () => {
    const folderItem = { kind: 'media', id: 'audio-0' };
    const prepared = vi
      .fn()
      .mockResolvedValueOnce({ id: 'different' })
      .mockResolvedValue({ id: 'audio-0' });
    const read = vi.fn(async (query: { kind: string }) => {
      const { kind } = query;
      if (kind === 'library-folders') return { snapshot: emptyFolderSnapshot(), enabled: true };
      if (kind === 'audio-library') return [[{ ...makeAudio(0), id: 'opaque', folderItem }], []];
      if (kind === 'prepare-library-item') return prepared(query);
      throw new Error('Unexpected request');
    });
    vi.stubGlobal('sniptaleConnectedGallery', { read });
    const onSelect = vi.fn(async () => undefined);
    await act(async () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={vi.fn()}
            onSelect={onSelect}
            onUpload={vi.fn(async () => undefined)}
            onPreview={vi.fn(async () => undefined)}
            onStopPreview={vi.fn()}
            playingId={null}
            loadingId={null}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      )
    );
    const folderMode = select<HTMLButtonElement>('.review-preset-tools button[data-folder-view]');
    expect(folderMode.getAttribute('aria-pressed')).toBe('true');
    const row = () => select<HTMLButtonElement>('[data-preset-value="opaque"]');
    const apply = () => select<HTMLButtonElement>('.review-preset-footer-apply');
    await act(async () => row().click());
    expect(prepared).not.toHaveBeenCalled();
    await act(async () => apply().click());
    expect(onSelect).not.toHaveBeenCalled();
    expect(row().getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      window.dispatchEvent(new Event('sniptale-library-changed'));
    });
    expect(prepared).toHaveBeenCalledOnce();
    await act(async () => apply().click());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('audio-0');
    const request = { kind: 'prepare-library-item', id: 'opaque' };
    expect(prepared.mock.calls).toEqual([[request], [request]]);
  });

  it('focuses search on open, filters by query and saved view, and excludes non-audio views', async () => {
    io.list.mockResolvedValue([
      makeAudio(0),
      makeAudio(1),
      makeAudio(2, {
        lifecycle: { storageClass: 'library', updatedAt: 123, savedAt: 1, trashedAt: 123 },
      }),
      { ...makeAudio(3), kind: 'video', filename: 'Video.webm' },
    ]);

    await act(async () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div data-test-inspector>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            label="Music from Library"
            anchor={null}
            onClose={vi.fn()}
            onSelect={vi.fn(async () => undefined)}
            onUpload={vi.fn(async () => undefined)}
            onPreview={vi.fn(async () => undefined)}
            onStopPreview={vi.fn()}
            playingId={null}
            loadingId={null}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      )
    );

    const drawer = select<HTMLElement>(
      '.review-preset-host > [data-ui="gallery.videoReview.presetDrawer"]'
    );
    expect(drawer).not.toBeNull();
    expect(drawer.querySelector('[data-ui="music.library.drawer"]')).not.toBeNull();
    expect(document.querySelector('dialog')).toBeNull();
    expect(select('[data-test-inspector]').closest('[inert]')).not.toBeNull();

    const search = select<HTMLInputElement>('input[type="search"]');
    expect(document.activeElement).toBe(search);
    expect(drawer.querySelectorAll('.review-preset-card')).toHaveLength(2);

    const filterToggle = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.mediaFilters"]'
    );
    await act(async () => filterToggle.click());
    const views = select<HTMLButtonElement>(
      'button[aria-label="settings.editor.backgrounds.filter"]'
    );
    await act(async () => views.click());
    const viewButtons = [...document.querySelectorAll('[role="option"]')].map(
      (node) => node.textContent
    );
    expect(viewButtons).toEqual(['gallery.videoReview.musicAll', 'Music tagged', 'All media']);
    expect(viewButtons).not.toContain('Screenshots only');

    const musicTagged = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (node) => node.textContent === 'Music tagged'
    )!;
    await act(async () => musicTagged.click());
    expect(drawer.querySelectorAll('.review-preset-card')).toHaveLength(1);
    expect(drawer.textContent).toContain('Track 00.wav');

    setInputValue(search, 'Track 01');
    press(search, 'Enter');
    expect(drawer.querySelectorAll('.review-preset-card')).toHaveLength(0);
    const empty = select('.review-audio-library-empty');
    expect(empty.textContent).toBe('gallery.videoReview.musicSearchEmpty');

    setInputValue(search, '');
    expect(empty.textContent).toBe('gallery.videoReview.musicSearchEmpty');
    press(search, 'Enter');
    expect(drawer.querySelectorAll('.review-preset-card')).toHaveLength(1);
  });

  it('auditions a row independently of draft selection and stops preview on close or commit', async () => {
    const onSelect = vi.fn(async () => undefined);
    const onPreview = vi.fn<(id: string) => Promise<void>>(async () => undefined);
    const onStopPreview = vi.fn();
    const onClose = vi.fn();

    function Harness() {
      const [playingId, setPlayingId] = useState<string | null>(null);
      return (
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={onClose}
            onSelect={onSelect}
            onUpload={vi.fn(async () => undefined)}
            onPreview={async (id) => {
              await onPreview(id);
              setPlayingId(id);
            }}
            onStopPreview={() => {
              onStopPreview();
              setPlayingId(null);
            }}
            playingId={playingId}
            loadingId={null}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      );
    }

    await act(async () => root.render(<Harness />));

    const playButton = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicPlay: Track 00.wav"]'
    );
    await act(async () => playButton.click());
    expect(onPreview).toHaveBeenCalledWith('audio-0');
    expect(onSelect).not.toHaveBeenCalled();

    const addButton = select<HTMLButtonElement>('.review-preset-footer-apply');
    expect(addButton.disabled).toBe(true);

    const card = select<HTMLButtonElement>('[data-preset-value="audio-0"]');
    await act(async () => card.click());
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(addButton.disabled).toBe(false);

    await act(async () => addButton.click());
    expect(onStopPreview).toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledWith('audio-0');
  });

  it('supports keyboard navigation across one-column and two-column grids and commits with Enter', async () => {
    const onSelect = vi.fn(async () => undefined);

    await act(async () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={vi.fn()}
            onSelect={onSelect}
            onUpload={vi.fn(async () => undefined)}
            onPreview={vi.fn(async () => undefined)}
            onStopPreview={vi.fn()}
            playingId={null}
            loadingId={null}
            unavailable={(item) => (item.id === 'audio-1' ? 'Too long' : null)}
          />
        </ReviewPresetDrawerProvider>
      )
    );

    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(12);
    const search = select<HTMLInputElement>('input[type="search"]');
    press(search, 'ArrowDown');
    expect(document.activeElement).toBe(select('[data-preset-value="audio-0"]'));

    // Skips disabled audio-1.
    press(select('[data-preset-value="audio-0"]'), 'ArrowRight');
    expect(document.activeElement).toBe(select('[data-preset-value="audio-2"]'));

    // Two-column grid navigation crosses into paginated items.
    select<HTMLDivElement>('.review-preset-grid').style.gridTemplateColumns = '250px 250px';
    press(select('[data-preset-value="audio-11"]'), 'ArrowDown');
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(18);
    expect(document.activeElement).toBe(select('[data-preset-value="audio-13"]'));

    await act(async () => {
      select('[data-preset-value="audio-13"]').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    });
    expect(onSelect).toHaveBeenCalledWith('audio-13');
  });

  it('uploads from footer, blocks busy duplicates, and keeps alert/retry on failure', async () => {
    let finishUpload!: () => void;
    const onUpload = vi.fn<() => Promise<void>>().mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          finishUpload = () => reject(new Error('upload-failed'));
        })
    );
    const onRetry = vi.fn(async () => undefined);
    const onSelect = vi.fn(async () => undefined);

    await act(async () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={vi.fn()}
            onSelect={onSelect}
            onUpload={onUpload}
            onRetry={onRetry}
            onPreview={vi.fn(async () => undefined)}
            onStopPreview={vi.fn()}
            playingId={null}
            loadingId={null}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      )
    );

    const uploadBtn = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicUpload"]'
    );
    const file = new File(['audio'], 'upload.wav', { type: 'audio/wav' });
    const input = select<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => {
      uploadBtn.focus();
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onUpload).toHaveBeenCalledTimes(1);
    expect(uploadBtn.disabled).toBe(false);
    expect(uploadBtn.getAttribute('aria-disabled')).toBe('true');
    expect(uploadBtn.getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(uploadBtn);

    // Duplicate click while busy is ignored without natively disabling available controls.
    const card = select<HTMLButtonElement>('[data-preset-value="audio-0"]');
    expect(card.disabled).toBe(false);
    expect(card.getAttribute('aria-disabled')).toBe('true');
    await act(async () => card.click());
    expect(card.getAttribute('aria-pressed')).toBe('false');
    expect(onSelect).not.toHaveBeenCalled();

    await act(async () => finishUpload());
    expect(select('[role="alert"]').textContent).toContain('gallery.videoReview.musicFailed');

    const retry = select<HTMLButtonElement>('button[aria-label="gallery.videoReview.musicRetry"]');
    await act(async () => retry.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps focus in drawer through pending Add, card Enter, and upload, and respects outside focus', async () => {
    let resolveSelect!: () => void;
    let resolveUpload!: () => void;
    const onSelect = vi.fn<(id: string) => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          resolveSelect = resolve;
        })
    );
    const onUpload = vi.fn<(file: File) => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          resolveUpload = resolve;
        })
    );

    function Harness() {
      const [open, setOpen] = useState(false);
      const trigger = useRef<HTMLButtonElement>(null);
      return (
        <ReviewPresetDrawerProvider>
          <button ref={trigger} data-test-opener onClick={() => setOpen(true)}>
            Open audio
          </button>
          <button data-test-outside>Outside control</button>
          <ReviewPresetDrawerHost scope="voiceover">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          {open ? (
            <ReviewAudioLibraryDrawer
              restoreOnRemoval
              anchor={trigger.current}
              onClose={() => setOpen(false)}
              onSelect={async (id) => {
                await onSelect(id);
                setOpen(false);
              }}
              onUpload={async (file) => {
                await onUpload(file);
                setOpen(false);
              }}
              onPreview={vi.fn(async () => undefined)}
              onStopPreview={vi.fn()}
              playingId={null}
              loadingId={null}
              unavailable={(item) => (item.id === 'audio-1' ? 'Too long' : null)}
            />
          ) : null}
        </ReviewPresetDrawerProvider>
      );
    }

    await act(async () => root.render(<Harness />));
    const opener = select<HTMLButtonElement>('[data-test-opener]');
    const outside = select<HTMLButtonElement>('[data-test-outside]');

    // Pending footer Add keeps focus on Add button (not natively disabled) and restores to opener.
    await act(async () => opener.click());
    const unavailableCard = select<HTMLButtonElement>('[data-preset-value="audio-1"]');
    expect(unavailableCard.disabled).toBe(true);
    const card0 = select<HTMLButtonElement>('[data-preset-value="audio-0"]');
    const addFooter = select<HTMLButtonElement>('.review-preset-footer-apply');
    expect(addFooter.disabled).toBe(true);
    await act(async () => card0.click());
    expect(addFooter.disabled).toBe(false);
    await act(async () => {
      addFooter.focus();
      addFooter.click();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(addFooter.disabled).toBe(false);
    expect(addFooter.getAttribute('aria-disabled')).toBe('true');
    expect(addFooter.getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(addFooter);
    expect(unavailableCard.disabled).toBe(true);
    await act(async () => {
      addFooter.click();
      select<HTMLButtonElement>('[data-preset-value="audio-2"]').click();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(card0.getAttribute('aria-pressed')).toBe('true');
    await act(async () => resolveSelect());
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Pending card Enter keeps focus on the card and restores to opener on close.
    await act(async () => opener.click());
    const cardEnter = select<HTMLButtonElement>('[data-preset-value="audio-0"]');
    await act(async () => {
      cardEnter.focus();
      cardEnter.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(cardEnter.disabled).toBe(false);
    expect(cardEnter.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(cardEnter);
    await act(async () => resolveSelect());
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Pending upload keeps focus on Upload button and restores to opener on close.
    await act(async () => opener.click());
    const uploadBtn = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicUpload"]'
    );
    const input = select<HTMLInputElement>('input[type="file"]');
    const file = new File(['audio'], 'upload.wav', { type: 'audio/wav' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => {
      uploadBtn.focus();
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onUpload).toHaveBeenCalledTimes(1);
    expect(uploadBtn.disabled).toBe(false);
    expect(uploadBtn.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(uploadBtn);
    await act(async () => resolveUpload());
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Intentional focus move outside during pending Add is preserved when the drawer closes.
    await act(async () => opener.click());
    await act(async () => select<HTMLButtonElement>('[data-preset-value="audio-0"]').click());
    const addAgain = select<HTMLButtonElement>('.review-preset-footer-apply');
    await act(async () => {
      addAgain.focus();
      addAgain.click();
    });
    act(() => outside.focus());
    expect(document.activeElement).toBe(outside);
    await act(async () => resolveSelect());
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('restores focus to the opener on Escape or Cancel and closes cleanly when inspector scope changes', async () => {
    const onClose = vi.fn();

    function Harness({ scope }: { scope: string }) {
      const [open, setOpen] = useState(false);
      const trigger = useRef<HTMLButtonElement>(null);
      return (
        <ReviewPresetDrawerProvider>
          <button ref={trigger} data-test-opener onClick={() => setOpen(true)}>
            Open audio
          </button>
          <ReviewPresetDrawerHost scope={scope}>
            <button data-test-inspector-btn>Inspector control</button>
          </ReviewPresetDrawerHost>
          {open ? (
            <ReviewAudioLibraryDrawer
              anchor={trigger.current}
              onClose={() => {
                onClose();
                setOpen(false);
              }}
              onSelect={vi.fn(async () => undefined)}
              onUpload={vi.fn(async () => undefined)}
              onPreview={vi.fn(async () => undefined)}
              onStopPreview={vi.fn()}
              playingId={null}
              loadingId={null}
              unavailable={() => null}
            />
          ) : null}
        </ReviewPresetDrawerProvider>
      );
    }

    await act(async () => root.render(<Harness scope="music" />));
    const opener = select<HTMLButtonElement>('[data-test-opener]');

    await act(async () => opener.click());
    expect(host.querySelector('[data-ui="music.library.drawer"]')).not.toBeNull();
    press(select<HTMLInputElement>('input[type="search"]'), 'Escape');
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    const cancelBtn = [
      ...host.querySelectorAll<HTMLButtonElement>('.review-preset-footer button'),
    ].find((btn) => btn.textContent === 'common.actions.cancel')!;
    await act(async () => cancelBtn.click());
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Scope change closes the drawer without stealing focus back to the opener.
    await act(async () => opener.click());
    const inspectorBtn = select<HTMLButtonElement>('[data-test-inspector-btn]');
    await act(async () => root.render(<Harness scope="voiceover" />));
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(inspectorBtn.closest('[inert]')).toBeNull();
    expect(document.activeElement).not.toBe(opener);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('loads additional paginated items on IntersectionObserver and retries failed library load', async () => {
    io.list.mockRejectedValueOnce(new Error('storage'));

    await act(async () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={vi.fn()}
            onSelect={vi.fn(async () => undefined)}
            onUpload={vi.fn(async () => undefined)}
            onPreview={vi.fn(async () => undefined)}
            onStopPreview={vi.fn()}
            playingId={null}
            loadingId={null}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      )
    );

    expect(select('[role="alert"]').textContent).toContain('gallery.videoReview.musicListFailed');
    const retryBtn = [...host.querySelectorAll<HTMLButtonElement>('[role="alert"] button')][0]!;
    await act(async () => retryBtn.click());
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(12);
    act(() => intersect());
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(18);
  });

  it('keeps audition focus during async loading, guards duplicate activation, and handles Escape', async () => {
    let resolvePreview!: () => void;
    const onPreview = vi.fn<(id: string) => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          resolvePreview = resolve;
        })
    );
    const onStopPreview = vi.fn();
    const onClose = vi.fn();

    function Harness() {
      const [open, setOpen] = useState(false);
      const [loadingId, setLoadingId] = useState<string | null>(null);
      const [playingId, setPlayingId] = useState<string | null>(null);
      const trigger = useRef<HTMLButtonElement>(null);
      return (
        <ReviewPresetDrawerProvider>
          <button ref={trigger} data-test-opener onClick={() => setOpen(true)}>
            Open audio
          </button>
          <ReviewPresetDrawerHost scope="voiceover">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          {open ? (
            <ReviewAudioLibraryDrawer
              anchor={trigger.current}
              onClose={() => {
                onClose();
                setLoadingId(null);
                setPlayingId(null);
                setOpen(false);
              }}
              onSelect={vi.fn(async () => undefined)}
              onUpload={vi.fn(async () => undefined)}
              onPreview={async (id) => {
                setPlayingId(null);
                setLoadingId(id);
                await onPreview(id);
                setLoadingId(null);
                setPlayingId(id);
              }}
              onStopPreview={() => {
                onStopPreview();
                setLoadingId(null);
                setPlayingId(null);
              }}
              playingId={playingId}
              loadingId={loadingId}
              unavailable={(item) => (item.id === 'audio-1' ? 'Too long' : null)}
            />
          ) : null}
        </ReviewPresetDrawerProvider>
      );
    }

    await act(async () => root.render(<Harness />));
    const opener = select<HTMLButtonElement>('[data-test-opener]');

    await act(async () => opener.click());
    const unavailableListen = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicPlay: Track 01.wav"]'
    );
    expect(unavailableListen.disabled).toBe(true);

    const listen = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicPlay: Track 00.wav"]'
    );
    await act(async () => {
      listen.focus();
      listen.click();
    });
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(listen.disabled).toBe(false);
    expect(listen.getAttribute('aria-busy')).toBe('true');
    expect(listen.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(listen);

    // Duplicate activation while loading is ignored without losing focus.
    await act(async () => listen.click());
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(listen);

    // Finish async load -> Stop state retains focus so Escape closes and restores focus to opener.
    await act(async () => resolvePreview());
    expect(listen.getAttribute('aria-label')).toBe('gallery.videoReview.musicStop: Track 00.wav');
    expect(listen.getAttribute('aria-busy')).toBe('false');
    expect(listen.getAttribute('aria-disabled')).toBeNull();
    expect(document.activeElement).toBe(listen);

    press(document.activeElement as HTMLElement, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Escape also closes cleanly while audition is still loading.
    await act(async () => opener.click());
    const listenAgain = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicPlay: Track 00.wav"]'
    );
    await act(async () => {
      listenAgain.focus();
      listenAgain.click();
    });
    expect(listenAgain.getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(listenAgain);
    press(document.activeElement as HTMLElement, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('restores opener focus on Add and Upload across same-commit scope change', async () => {
    let resolveSelect!: () => void;
    let resolveUpload!: () => void;

    function Harness() {
      const [scope, setScope] = useState('track:music');
      const [open, setOpen] = useState(false);
      const trigger = useRef<HTMLButtonElement>(null);
      return (
        <ReviewPresetDrawerProvider>
          <button ref={trigger} data-test-opener onClick={() => setOpen(true)}>
            Open audio
          </button>
          <button data-test-outside>Outside control</button>
          <ReviewPresetDrawerHost scope={scope}>
            <div data-test-inspector>Inspector</div>
          </ReviewPresetDrawerHost>
          {open ? (
            <ReviewAudioLibraryDrawer
              restoreOnRemoval
              anchor={trigger.current}
              onClose={() => setOpen(false)}
              onSelect={async () => {
                await new Promise<void>((resolve) => {
                  resolveSelect = resolve;
                });
                setScope('selected:clip-1');
                setOpen(false);
              }}
              onUpload={async () => {
                await new Promise<void>((resolve) => {
                  resolveUpload = resolve;
                });
                setScope('selected:clip-2');
                setOpen(false);
              }}
              onPreview={vi.fn(async () => undefined)}
              onStopPreview={vi.fn()}
              playingId={null}
              loadingId={null}
              unavailable={() => null}
            />
          ) : null}
        </ReviewPresetDrawerProvider>
      );
    }

    await act(async () => root.render(<Harness />));
    const opener = select<HTMLButtonElement>('[data-test-opener]');
    const outside = select<HTMLButtonElement>('[data-test-outside]');

    // Accepted Add changes scope and closes in same commit -> focus restores to opener.
    await act(async () => opener.click());
    await act(async () => select<HTMLButtonElement>('[data-preset-value="audio-0"]').click());
    const addFooter = select<HTMLButtonElement>('.review-preset-footer-apply');
    await act(async () => {
      addFooter.focus();
      addFooter.click();
    });
    await act(async () => resolveSelect());
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(select('[data-test-inspector]').closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Accepted Upload changes scope and closes in same commit -> focus restores to opener.
    await act(async () => opener.click());
    const uploadBtn = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicUpload"]'
    );
    const input = select<HTMLInputElement>('input[type="file"]');
    const file = new File(['audio'], 'upload.wav', { type: 'audio/wav' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => {
      uploadBtn.focus();
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => resolveUpload());
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Focus moved outside during pending Add is still preserved across same-commit scope change.
    await act(async () => opener.click());
    await act(async () => select<HTMLButtonElement>('[data-preset-value="audio-0"]').click());
    const addAgain = select<HTMLButtonElement>('.review-preset-footer-apply');
    await act(async () => {
      addAgain.focus();
      addAgain.click();
    });
    act(() => outside.focus());
    await act(async () => resolveSelect());
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('keeps held Import Retry mounted and focused across error clear, retry, and Escape', async () => {
    let settleRetry!: (action: 'resolve' | 'reject') => void;
    const onRetry = vi.fn<() => Promise<void>>();
    const onClose = vi.fn();

    function Harness() {
      const [open, setOpen] = useState(false);
      const [scope, setScope] = useState('track:music');
      const [error, setError] = useState<string | null>('Initial import error');
      const trigger = useRef<HTMLButtonElement>(null);
      return (
        <ReviewPresetDrawerProvider>
          <button
            ref={trigger}
            data-test-opener
            onClick={() => {
              setError('Initial import error');
              setOpen(true);
            }}
          >
            Open audio
          </button>
          <button data-test-outside>Outside control</button>
          <ReviewPresetDrawerHost scope={scope}>
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          {open ? (
            <ReviewAudioLibraryDrawer
              restoreOnRemoval
              anchor={trigger.current}
              error={error}
              onClose={() => {
                onClose();
                setOpen(false);
              }}
              onSelect={vi.fn(async () => undefined)}
              onUpload={vi.fn(async () => undefined)}
              onRetry={async () => {
                onRetry();
                setError(null);
                try {
                  await new Promise<void>((resolve, reject) => {
                    settleRetry = (action) =>
                      action === 'resolve' ? resolve() : reject(new Error('retry-failed'));
                  });
                  setScope('selected:retried-clip');
                  setOpen(false);
                } catch (cause) {
                  setError('Retry failed again');
                  throw cause;
                }
              }}
              onPreview={vi.fn(async () => undefined)}
              onStopPreview={vi.fn()}
              playingId={null}
              loadingId={null}
              unavailable={() => null}
            />
          ) : null}
        </ReviewPresetDrawerProvider>
      );
    }

    await act(async () => root.render(<Harness />));
    const opener = select<HTMLButtonElement>('[data-test-opener]');
    const outside = select<HTMLButtonElement>('[data-test-outside]');

    await act(async () => opener.click());
    const retryBtn = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicRetry"]'
    );
    await act(async () => {
      retryBtn.focus();
      retryBtn.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(retryBtn.isConnected).toBe(true);
    expect(retryBtn.getAttribute('aria-disabled')).toBe('true');
    expect(retryBtn.getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(retryBtn);

    // Duplicate click while held is ignored.
    await act(async () => retryBtn.click());
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Rejection preserves alert, updates message, re-enables Retry, and keeps focus.
    await act(async () => settleRetry('reject'));
    expect(select('[role="alert"]').textContent).toContain('Retry failed again');
    expect(retryBtn.isConnected).toBe(true);
    expect(retryBtn.getAttribute('aria-disabled')).toBeNull();
    expect(retryBtn.getAttribute('aria-busy')).toBe('false');
    expect(document.activeElement).toBe(retryBtn);

    // Next retry stays focused while held so immediate Escape closes drawer and restores opener focus.
    await act(async () => retryBtn.click());
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(retryBtn);
    press(document.activeElement as HTMLElement, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Outside focus moved during held retry is not stolen when retry rejects.
    await act(async () => opener.click());
    const retryAgain = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicRetry"]'
    );
    await act(async () => {
      retryAgain.focus();
      retryAgain.click();
    });
    act(() => outside.focus());
    await act(async () => settleRetry('reject'));
    expect(document.activeElement).toBe(outside);

    // Succeeding from focused Import Retry restores focus to opener across same-commit scope change.
    await act(async () => {
      retryAgain.focus();
      retryAgain.click();
    });
    expect(document.activeElement).toBe(retryAgain);
    await act(async () => settleRetry('resolve'));
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('transfers owned focus to search on held catalog Retry for immediate Escape', async () => {
    let settleList!: (action: 'resolve' | 'reject') => void;
    const onClose = vi.fn();

    io.list
      .mockRejectedValueOnce(new Error('storage-1'))
      .mockImplementationOnce(
        () =>
          new Promise<MediaLibraryItem[]>((resolve, reject) => {
            settleList = (action) =>
              action === 'resolve' ? resolve([makeAudio(0)]) : reject(new Error('storage-2'));
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<MediaLibraryItem[]>((resolve, reject) => {
            settleList = (action) =>
              action === 'resolve' ? resolve([makeAudio(0)]) : reject(new Error('storage-3'));
          })
      )
      .mockRejectedValueOnce(new Error('storage-4'))
      .mockImplementationOnce(
        () =>
          new Promise<MediaLibraryItem[]>((resolve, reject) => {
            settleList = (action) =>
              action === 'resolve' ? resolve([makeAudio(0)]) : reject(new Error('storage-5'));
          })
      );

    function Harness() {
      const [open, setOpen] = useState(false);
      const trigger = useRef<HTMLButtonElement>(null);
      return (
        <ReviewPresetDrawerProvider>
          <button ref={trigger} data-test-opener onClick={() => setOpen(true)}>
            Open audio
          </button>
          <button data-test-outside>Outside control</button>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          {open ? (
            <ReviewAudioLibraryDrawer
              restoreOnRemoval
              anchor={trigger.current}
              onClose={() => {
                onClose();
                setOpen(false);
              }}
              onSelect={vi.fn(async () => undefined)}
              onUpload={vi.fn(async () => undefined)}
              onPreview={vi.fn(async () => undefined)}
              onStopPreview={vi.fn()}
              playingId={null}
              loadingId={null}
              unavailable={() => null}
            />
          ) : null}
        </ReviewPresetDrawerProvider>
      );
    }

    await act(async () => root.render(<Harness />));
    const opener = select<HTMLButtonElement>('[data-test-opener]');
    const outside = select<HTMLButtonElement>('[data-test-outside]');

    // Failed load -> focus catalog Retry -> click -> status transitions to loading, focus moves to search.
    await act(async () => opener.click());
    const search = select<HTMLInputElement>('input[type="search"]');
    const catalogRetry = select<HTMLButtonElement>('[data-ui="music.library.list"] button');
    await act(async () => {
      catalogRetry.focus();
      catalogRetry.click();
    });
    expect(select('[role="status"]').textContent).toContain('gallery.videoReview.musicLoading');
    expect(document.activeElement).toBe(search);

    // Rejection restores failed state and next retry transitions back to loading while keeping search focus.
    await act(async () => settleList('reject'));
    expect(select('[role="alert"]').textContent).toContain('gallery.videoReview.musicListFailed');
    const catalogRetry2 = select<HTMLButtonElement>('[data-ui="music.library.list"] button');
    await act(async () => {
      catalogRetry2.focus();
      catalogRetry2.click();
    });
    expect(document.activeElement).toBe(search);

    // Immediate Escape while catalog retry is held closes drawer and restores opener focus.
    press(document.activeElement as HTMLElement, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-ui="music.library.drawer"]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Clicking catalog Retry while focus is outside does not steal outside focus.
    await act(async () => opener.click());
    const catalogRetry3 = select<HTMLButtonElement>('[data-ui="music.library.list"] button');
    await act(async () => {
      outside.focus();
      catalogRetry3.click();
    });
    expect(document.activeElement).toBe(outside);
    await act(async () => settleList('resolve'));
    expect(document.activeElement).toBe(outside);
  });

  it('keeps Back separate from audio selection and guards Add while busy', async () => {
    let resolveSelect!: () => void;
    const onSelect = vi.fn<(id: string) => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          resolveSelect = resolve;
        })
    );
    const onStopPreview = vi.fn();

    await act(async () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={vi.fn()}
            onSelect={onSelect}
            onUpload={vi.fn(async () => undefined)}
            onPreview={vi.fn(async () => undefined)}
            onStopPreview={onStopPreview}
            playingId="audio-0"
            loadingId={null}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      )
    );

    const headerAction = select<HTMLButtonElement>('.review-preset-header .review-preset-apply');
    expect(headerAction.getAttribute('aria-label')).toBe('gallery.videoReview.startBack');
    expect(headerAction.getAttribute('title')).toBe('gallery.videoReview.startBack');
    expect(headerAction.querySelector('svg.lucide-arrow-left')).not.toBeNull();
    expect(headerAction.querySelector('svg.lucide-check')).toBeNull();
    expect(headerAction.disabled).toBe(false);
    const add = select<HTMLButtonElement>('.review-preset-footer-apply');
    expect(add.disabled).toBe(true);

    const card = select<HTMLButtonElement>('[data-preset-value="audio-0"]');
    await act(async () => card.click());
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(card.querySelector('.review-preset-check svg.lucide-check')).not.toBeNull();
    expect(add.disabled).toBe(false);

    await act(async () => add.click());
    expect(onStopPreview).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('audio-0');
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.getAttribute('aria-busy')).toBe('true');

    await act(async () => add.click());
    expect(onSelect).toHaveBeenCalledTimes(1);

    await act(async () => resolveSelect());
    expect(add.getAttribute('aria-disabled')).toBeNull();
    expect(add.getAttribute('aria-busy')).toBe('false');
  });

  it('supports multi-select cards, multi-file upload, and internal drag payload for audio cards', async () => {
    io.list.mockResolvedValue([makeAudio(0), makeAudio(1)]);
    const onSelect = vi.fn(async () => undefined);
    const onSelectMultiple = vi.fn(async () => undefined);
    const onUploadMultiple = vi.fn(async () => undefined);

    await act(async () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div data-test-inspector>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={vi.fn()}
            onSelect={onSelect}
            onSelectMultiple={onSelectMultiple}
            onUpload={vi.fn(async () => undefined)}
            onUploadMultiple={onUploadMultiple}
            onPreview={vi.fn(async () => undefined)}
            onStopPreview={vi.fn()}
            playingId={null}
            loadingId={null}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      )
    );

    const card0 = select<HTMLButtonElement>('[data-preset-value="audio-0"]');
    const card1 = select<HTMLButtonElement>('[data-preset-value="audio-1"]');
    await act(async () => card0.click());
    await act(async () => {
      card1.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    });
    const add = select<HTMLButtonElement>('.review-preset-footer-apply');
    await act(async () => add.click());
    expect(onSelectMultiple).toHaveBeenCalledWith(['audio-0', 'audio-1']);

    const search = select<HTMLInputElement>('input[type="search"]');
    setInputValue(search, 'Track 00');
    press(search, 'Enter');
    expect(host.querySelector('[data-preset-value="audio-1"]')).toBeNull();
    expect(add.textContent).toBe('Add 1 of 2');
    const status = select('.review-preset-notice [role="status"]');
    expect(status.textContent).toBe('gallery.videoReview.musicSelectionSkipped');
    expect(add.getAttribute('aria-describedby')).toBe(status.id);
    await act(async () => add.click());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('audio-0');
    expect(onSelectMultiple).toHaveBeenCalledOnce();

    const input = select<HTMLInputElement>('input[type="file"]');
    expect(input.multiple).toBe(true);
    const a1 = new File(['a1'], 'one.wav', { type: 'audio/wav' });
    const a2 = new File(['a2'], 'two.wav', { type: 'audio/wav' });
    Object.defineProperty(input, 'files', { configurable: true, value: [a1, a2] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onUploadMultiple).toHaveBeenCalledWith([a1, a2]);

    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true });
    Object.defineProperty(dragStart, 'dataTransfer', {
      value: { effectAllowed: '', setData: vi.fn() },
    });
    await act(async () => {
      card0.dispatchEvent(dragStart);
    });
    expect(getInternalDrag()?.kind).toBe('inspector-media');
    expect(
      getInternalDrag()?.items.map((entry) => entry.kind === 'library' && entry.mediaId)
    ).toEqual(['audio-0']);
    await act(async () => {
      card0.dispatchEvent(new Event('dragend', { bubbles: true }));
    });
    expect(getInternalDrag()).toBeNull();
    clearInternalDrag();

    setInputValue(search, 'no results');
    press(search, 'Enter');
    expect(add.textContent).toBe('Add 0 of 2');
    expect(add.disabled).toBe(true);
    await act(async () => select<HTMLButtonElement>('.review-preset-notice button').click());
    expect(document.activeElement).toBe(search);
    expect(add.hasAttribute('aria-describedby')).toBe(false);
    setInputValue(search, '');
    press(search, 'Enter');
    expect(add.disabled).toBe(true);
    expect(host.querySelector('.review-preset-card[aria-pressed="true"]')).toBeNull();
  });

  it('syncs mini-player playback times, handles toggle/close focus, and guards loading', async () => {
    io.list.mockResolvedValue([makeAudio(0, { duration: 65 }), makeAudio(1, { duration: null })]);
    const onStopPreview = vi.fn();
    const onPreview = vi.fn(async () => undefined);
    const audio = document.createElement('audio');
    let currentTime = 5;
    let duration = 65;
    Object.defineProperty(audio, 'currentTime', { configurable: true, get: () => currentTime });
    Object.defineProperty(audio, 'duration', { configurable: true, get: () => duration });

    const renderDrawer = (playingId: string | null, loadingId: string | null) =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={vi.fn()}
            onSelect={vi.fn(async () => undefined)}
            onUpload={vi.fn(async () => undefined)}
            onPreview={onPreview}
            onStopPreview={onStopPreview}
            getPreviewAudio={() => audio}
            playingId={playingId}
            loadingId={loadingId}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      );

    await act(async () => renderDrawer('audio-0', null));
    const mini = select<HTMLElement>('[data-ui="music.library.miniPlayer"]');
    expect(mini.textContent).toContain('0:05 / 1:05');

    // Identical timeupdate leaves state unchanged; changed values update formatted time.
    await act(async () => {
      audio.dispatchEvent(new Event('timeupdate'));
    });
    expect(mini.textContent).toContain('0:05 / 1:05');

    currentTime = 12;
    await act(async () => {
      audio.dispatchEvent(new Event('timeupdate'));
    });
    expect(mini.textContent).toContain('0:12 / 1:05');

    // Sub-second duration formats with two decimals.
    duration = 0.5;
    currentTime = 0.25;
    await act(async () => {
      audio.dispatchEvent(new Event('durationchange'));
    });
    expect(mini.textContent).toContain('0.25 / 0.50');

    const toggleBtn = mini.querySelector<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicStop"]'
    )!;
    toggleBtn.focus();
    await act(async () => toggleBtn.click());
    expect(onStopPreview).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(select('[data-audio-listen-id="audio-0"]'));

    const closeBtn = mini.querySelector<HTMLButtonElement>(
      'button[aria-label="common.actions.close"]'
    )!;
    closeBtn.focus();
    await act(async () => closeBtn.click());
    expect(onStopPreview).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(select('[data-audio-listen-id="audio-0"]'));

    const search = select<HTMLInputElement>('input[type="search"]');
    setInputValue(search, 'Track 01');
    press(search, 'Enter');
    expect(host.querySelector('[data-audio-listen-id="audio-0"]')).toBeNull();
    closeBtn.focus();
    await act(async () => closeBtn.click());
    expect(onStopPreview).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe('Track 01');

    // Unknown duration renders elapsed time only.
    duration = Number.NaN;
    currentTime = 3;
    await act(async () => renderDrawer('audio-1', null));
    expect(select('[data-ui="music.library.miniPlayer"]').textContent).toContain('0:03');

    // Loading state ignores mini-player toggle clicks.
    await act(async () => renderDrawer(null, 'audio-0'));
    const loadingToggle = select<HTMLButtonElement>(
      '[data-ui="music.library.miniPlayer"] button[aria-label="gallery.videoReview.musicPlay"]'
    );
    await act(async () => loadingToggle.click());
    expect(onPreview).not.toHaveBeenCalled();
    expect(onStopPreview).toHaveBeenCalledTimes(3);
  });

  it('handles row stop, preview failure alert, double-click, ctrl deselect, and upload button', async () => {
    io.list.mockResolvedValue([makeAudio(0), makeAudio(1), makeAudio(2)]);
    const onStopPreview = vi.fn();
    const onPreview = vi.fn(async () => {
      throw new Error('decode-failed');
    });
    let resolveSelect!: () => void;
    const onSelect = vi.fn<(id: string) => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          resolveSelect = resolve;
        })
    );

    await act(async () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={vi.fn()}
            onSelect={onSelect}
            onUpload={vi.fn(async () => undefined)}
            onPreview={onPreview}
            onStopPreview={onStopPreview}
            playingId="audio-0"
            loadingId={null}
            unavailable={(item) => (item.id === 'audio-2' ? 'Too long' : null)}
          />
        </ReviewPresetDrawerProvider>
      )
    );

    // Clicking listen button on the currently playing row stops preview.
    await act(async () => select<HTMLButtonElement>('[data-audio-listen-id="audio-0"]').click());
    expect(onStopPreview).toHaveBeenCalledTimes(1);

    // Failed preview surfaces an alert message.
    await act(async () => select<HTMLButtonElement>('[data-audio-listen-id="audio-1"]').click());
    expect(onPreview).toHaveBeenCalledWith('audio-1');
    expect(select('[role="alert"]').textContent).toContain('gallery.videoReview.musicFailed');

    // Ctrl-click toggles selection on and off.
    const card0 = select<HTMLButtonElement>('[data-preset-value="audio-0"]');
    const card1 = select<HTMLButtonElement>('[data-preset-value="audio-1"]');
    await act(async () => card0.click());
    await act(async () => {
      card1.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    });
    expect(card0.getAttribute('aria-pressed')).toBe('true');
    expect(card1.getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      card0.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    });
    expect(card0.getAttribute('aria-pressed')).toBe('false');

    // Upload button opens hidden file input when idle.
    const fileInput = select<HTMLInputElement>('input[type="file"]');
    const inputClick = vi.spyOn(fileInput, 'click').mockImplementation(() => {});
    const uploadBtn = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.musicUpload"]'
    );
    await act(async () => uploadBtn.click());
    expect(inputClick).toHaveBeenCalledTimes(1);

    // Double-click on unavailable card is ignored; available card commits and blocks upload while busy.
    await act(async () => {
      select('[data-preset-value="audio-2"]').dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, cancelable: true })
      );
    });
    expect(onSelect).not.toHaveBeenCalled();

    await act(async () => {
      card1.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    });
    expect(onSelect).toHaveBeenCalledWith('audio-1');

    await act(async () => uploadBtn.click());
    expect(inputClick).toHaveBeenCalledTimes(1);

    await act(async () => resolveSelect());
    inputClick.mockRestore();
  });

  it('shows library/view empty states, tracks IME composition, and handles file drag-and-drop', async () => {
    io.list.mockResolvedValueOnce([]);
    const onUpload = vi.fn(async () => undefined);

    const renderDrawer = () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            onClose={vi.fn()}
            onSelect={vi.fn(async () => undefined)}
            onUpload={onUpload}
            onPreview={vi.fn(async () => undefined)}
            onStopPreview={vi.fn()}
            playingId={null}
            loadingId={null}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      );

    await act(async () => renderDrawer());
    expect(select('.review-audio-library-empty').textContent).toBe(
      'gallery.videoReview.musicLibraryEmpty'
    );

    const search = select<HTMLInputElement>('input[type="search"]');
    await act(async () => {
      search.dispatchEvent(new Event('compositionstart', { bubbles: true }));
      search.dispatchEvent(new Event('compositionend', { bubbles: true }));
    });

    // Non-file dragover/drop is ignored; file dragover/drop uploads.
    const drawer = select<HTMLElement>('[data-ui="gallery.videoReview.presetDrawer"]');
    const nonFileOver = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(nonFileOver, 'dataTransfer', {
      value: { files: [], types: ['text/plain'], dropEffect: '' },
    });
    await act(async () => {
      drawer.dispatchEvent(nonFileOver);
    });
    expect(nonFileOver.defaultPrevented).toBe(false);

    const dropped = new File(['wav'], 'drop.wav', { type: 'audio/wav' });
    const fileTransfer = { files: [dropped], types: ['Files'], dropEffect: '' };
    const fileOver = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(fileOver, 'dataTransfer', { value: fileTransfer });
    await act(async () => {
      drawer.dispatchEvent(fileOver);
    });
    expect(fileOver.defaultPrevented).toBe(true);
    expect(fileTransfer.dropEffect).toBe('copy');

    const fileDrop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(fileDrop, 'dataTransfer', { value: fileTransfer });
    await act(async () => {
      drawer.dispatchEvent(fileDrop);
    });
    expect(fileDrop.defaultPrevented).toBe(true);
    expect(onUpload).toHaveBeenCalledWith(dropped);

    // Remount with untagged audio and select a tag-filtered view to trigger view-empty state.
    await act(async () => root.render(null));
    io.list.mockResolvedValueOnce([makeAudio(1)]);
    await act(async () => renderDrawer());
    const filterToggle = select<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.mediaFilters"]'
    );
    await act(async () => filterToggle.click());
    const views = select<HTMLButtonElement>(
      'button[aria-label="settings.editor.backgrounds.filter"]'
    );
    await act(async () => views.click());
    const musicTagged = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (node) => node.textContent === 'Music tagged'
    )!;
    await act(async () => musicTagged.click());
    expect(select('.review-audio-library-empty').textContent).toBe(
      'gallery.videoReview.musicViewEmpty'
    );
  });

  it('transfers single and group audio drags and falls back to timeline drop or sequential adds', async () => {
    io.list.mockResolvedValue([makeAudio(0), makeAudio(1), makeAudio(2)]);
    const onSelect = vi.fn(async () => undefined);
    const onUpload = vi.fn(async () => undefined);
    const onClose = vi.fn();

    await act(async () =>
      root.render(
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope="music">
            <div>Inspector</div>
          </ReviewPresetDrawerHost>
          <ReviewAudioLibraryDrawer
            anchor={null}
            lane="voiceover"
            onClose={onClose}
            onSelect={onSelect}
            onUpload={onUpload}
            onPreview={vi.fn(async () => undefined)}
            onStopPreview={vi.fn()}
            playingId={null}
            loadingId={null}
            unavailable={() => null}
          />
        </ReviewPresetDrawerProvider>
      )
    );

    const card0 = select<HTMLButtonElement>('[data-preset-value="audio-0"]');
    const card1 = select<HTMLButtonElement>('[data-preset-value="audio-1"]');
    const card2 = select<HTMLButtonElement>('[data-preset-value="audio-2"]');

    const startDrag = (card: HTMLButtonElement) => {
      const ev = new Event('dragstart', { bubbles: true, cancelable: true });
      const dataTransfer = { effectAllowed: '', setData: vi.fn() };
      Object.defineProperty(ev, 'dataTransfer', { value: dataTransfer });
      act(() => {
        card.dispatchEvent(ev);
      });
      return dataTransfer;
    };

    // Single card drag transfers only that card.
    const singleDt = startDrag(card0);
    expect(singleDt.effectAllowed).toBe('copy');
    expect(getInternalDrag()).toEqual({
      kind: 'inspector-media',
      label: 'Track 00.wav',
      items: [
        {
          kind: 'library',
          mediaId: 'audio-0',
          mediaKind: 'audio',
          filename: 'Track 00.wav',
          duration: 4,
        },
      ],
    });
    act(() => {
      card0.dispatchEvent(new Event('dragend', { bubbles: true }));
    });
    expect(getInternalDrag()).toBeNull();

    // Multi-selected group drag transfers all selected items; dragging unselected transfers only itself.
    await act(async () => card0.click());
    await act(async () => {
      card1.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    });
    startDrag(card0);
    expect(getInternalDrag()).toEqual({
      kind: 'inspector-media',
      label: 'gallery.videoReview.batchSelectedCount',
      items: [
        {
          kind: 'library',
          mediaId: 'audio-0',
          mediaKind: 'audio',
          filename: 'Track 00.wav',
          duration: 4,
        },
        {
          kind: 'library',
          mediaId: 'audio-1',
          mediaKind: 'audio',
          filename: 'Track 01.wav',
          duration: 5,
        },
      ],
    });
    act(() => {
      card0.dispatchEvent(new Event('dragend', { bubbles: true }));
    });

    startDrag(card2);
    expect(
      getInternalDrag()?.items.map((entry) => entry.kind === 'library' && entry.mediaId)
    ).toEqual(['audio-2']);
    act(() => {
      card2.dispatchEvent(new Event('dragend', { bubbles: true }));
    });

    // Without onSelectMultiple/onUploadMultiple, timeline drop handler receives batch requests.
    const received: TimelineDropRequest[] = [];
    const unsubscribe = subscribeTimelineDrop((req) => received.push(req));
    try {
      await act(async () => select<HTMLButtonElement>('.review-preset-footer-apply').click());
      expect(received).toHaveLength(1);
      expect(received[0]).not.toHaveProperty('time');
      expect(received[0]).toMatchObject({ kind: 'inspector', audioLane: 'voiceover' });
      expect(onClose).toHaveBeenCalledTimes(1);

      const input = select<HTMLInputElement>('input[type="file"]');
      const f1 = new File(['a1'], 'one.wav', { type: 'audio/wav' });
      const f2 = new File(['a2'], 'two.wav', { type: 'audio/wav' });
      Object.defineProperty(input, 'files', { configurable: true, value: [f1, f2] });
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(received).toHaveLength(2);
      expect(received[1]).toEqual({ kind: 'files', files: [f1, f2], audioLane: 'voiceover' });
      expect(onClose).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }

    // Without a timeline drop handler, falls back to sequential onSelect / onUpload calls.
    await act(async () => select<HTMLButtonElement>('.review-preset-footer-apply').click());
    expect(onSelect).toHaveBeenNthCalledWith(1, 'audio-0');
    expect(onSelect).toHaveBeenNthCalledWith(2, 'audio-1');

    const input = select<HTMLInputElement>('input[type="file"]');
    const f3 = new File(['a3'], 'three.wav', { type: 'audio/wav' });
    const f4 = new File(['a4'], 'four.wav', { type: 'audio/wav' });
    Object.defineProperty(input, 'files', { configurable: true, value: [f3, f4] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onUpload).toHaveBeenNthCalledWith(1, f3);
    expect(onUpload).toHaveBeenNthCalledWith(2, f4);
    clearInternalDrag();
  });
});
