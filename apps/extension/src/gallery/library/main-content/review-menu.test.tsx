// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMediaItem, createVideoProjectItem } from '../test-support/items';
import type { GalleryItem } from '../items';
import { GalleryThumbnailProvider } from '../ui/thumbnail-provider';
import { useReviewMenu } from './review-menu';

const mocks = vi.hoisted(() => ({
  projects: vi.fn(),
  thumbnail: vi.fn(),
  library: vi.fn(),
  tab: vi.fn(),
  open: vi.fn(),
}));
vi.mock('../preview/remote-project-actions', () => ({ RemoteProjectActions: () => null }));
vi.mock('../snapshot', () => ({ loadGalleryLibrarySnapshot: mocks.library }));
vi.mock('../../../composition/persistence/review-workspaces/summaries', () => ({
  listVideoProjectsForEditing: mocks.projects,
}));
vi.mock('../../../platform/navigation/extension-pages', () => ({ openVideoEditorPage: mocks.tab }));
vi.mock('../../../platform/i18n', () => ({ translate: (key: string) => key }));
vi.mock('../ui/date', () => ({ formatDate: (value: number) => String(value) }));
vi.mock('../items', () => ({ ensureGalleryItemThumbnail: mocks.thumbnail }));

const display = (order: number, role: 'display' | 'webcam' | 'microphone' = 'display') =>
  createMediaItem({
    id: 'recording:' + order,
    kind: 'recording',
    mimeType: 'video/webm',
    source: { kind: 'recording', recordingId: String(order) },
    recordingGroup: { role, groupId: 'g', order, sourceLabel: 'Display' },
  });
const first = display(0);
const second = display(1);
const screens = [second, display(2, 'webcam'), first, display(3, 'microphone')];
let root: Root;
let host: HTMLElement;

function Card({ item, group }: { item: GalleryItem; group: boolean }) {
  const menu = useReviewMenu(
    item,
    mocks.open,
    group ? 'g' : undefined,
    group ? [first] : undefined
  );
  return (
    <article tabIndex={0} {...menu.events}>
      {menu.trigger}
      <button type="button" data-review-member={first.id}>
        Member
      </button>
      {menu.panel}
    </article>
  );
}
function render(item: GalleryItem = first, group = false) {
  act(() => root.render(<Card item={item} group={group} />));
}
function trigger() {
  return host.querySelector<HTMLButtonElement>('[aria-haspopup=menu]')!;
}
function click(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find(
    (element) => element.textContent?.includes(label)
  );
  expect(button).toBeDefined();
  return act(async () => button!.click());
}
function key(value: string, element: Element = document.activeElement!) {
  act(() => {
    element.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: value,
        bubbles: true,
        cancelable: true,
        shiftKey: value === 'F10',
      })
    );
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetAllMocks();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  mocks.projects.mockResolvedValue([]);
  mocks.thumbnail.mockResolvedValue(undefined);
  mocks.library.mockResolvedValue({ nextItems: screens });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each(['ContextMenu', 'F10'])(
  'uses %s to open a keyboard menu and restores focus on Escape',
  (value) => {
    render();
    host.setAttribute('data-theme', 'dark');
    const opener = host.querySelector('article')!;
    opener.focus();
    key(value);
    expect(
      document.querySelector('[role=menu]')?.closest('[data-theme]')?.getAttribute('data-theme')
    ).toBe('dark');
    expect(document.activeElement?.textContent).toContain('gallery.videoReview.enter');
    key('ArrowDown');
    expect(document.activeElement?.textContent).toContain('gallery.preview.reviewNewTab');
    key('Escape');
    expect(document.querySelector('[role=menu]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(mocks.open).not.toHaveBeenCalled();
  }
);

it('loads both screen thumbnails from the complete group even under a filtered grid provider', async () => {
  const visible = { ...first };
  act(() =>
    root.render(
      <GalleryThumbnailProvider snapshot={[visible]}>
        <Card item={visible} group />
      </GalleryThumbnailProvider>
    )
  );
  act(() => trigger().click());
  await click('gallery.videoReview.enter');
  expect(mocks.thumbnail.mock.calls.map(([item]) => item)).toEqual([first, second]);
  key('Escape');
  for (const [, signal] of mocks.thumbnail.mock.calls) expect(signal.aborted).toBe(true);
});

it('preserves the tab destination through selection of a filtered-out display and its second project', async () => {
  mocks.projects.mockResolvedValue([
    { aggregateId: 'one', name: 'Project A', updatedAt: 2 },
    {
      aggregateId: 'two',
      name: 'Project B',
      updatedAt: 1,
      placements: [{ mediaId: second.id, clips: 3, sounds: 0 }],
    },
  ]);
  render(first, true);
  act(() => trigger().click());
  await click('reviewNewTab');
  const menu = document.querySelector('[role=menu]')!;
  expect(menu.textContent).toContain('gallery.videoReview.startMainHint');
  expect(menu.textContent).toContain('1 · Display · 1280 × 720');
  expect(menu.querySelectorAll('button')).toHaveLength(3);
  await click('2 · Display');
  expect(mocks.projects).toHaveBeenCalledExactlyOnceWith(second.id);
  expect(document.querySelector('[role=menu]')?.textContent).toContain(
    'gallery.preview.reviewClips'
  );
  await click('Project B');
  expect(mocks.tab).toHaveBeenCalledExactlyOnceWith({ kind: 'workspace', id: 'two' });
  expect(mocks.open).not.toHaveBeenCalled();
});

it('does not replace a disappeared display with the first screen or start an editor', async () => {
  render(first, true);
  act(() => trigger().click());
  await click('gallery.videoReview.enter');
  mocks.library.mockResolvedValue({ nextItems: [first, { ...second, savedIndependently: false }] });
  await click('2 · Display');
  expect(mocks.open).not.toHaveBeenCalled();
  expect(document.querySelector('[role=alert]')).not.toBeNull();
  expect(document.body.textContent).not.toContain('2 · Display');
  expect(document.body.textContent).toContain('gallery.videoReview.startIncomplete');
  key('Escape');
  act(() => trigger().click());
  await click('gallery.videoReview.enter');
  expect(document.body.textContent).toContain('gallery.videoReview.startIncomplete');
  await click('1 · Display');
  expect(mocks.open).toHaveBeenCalledExactlyOnceWith(first, 'new');
});

it('targets a specific member on right-click and allows retrying a refused browser tab', async () => {
  render(first, true);
  mocks.tab.mockRejectedValueOnce(Error('refused'));
  act(() => {
    host
      .querySelector('[data-review-member]')!
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  });
  await click('reviewNewTab');
  expect(document.querySelector('[role=alert]')).not.toBeNull();
  await click('reviewNewTab');
  expect(mocks.library).not.toHaveBeenCalled();
  expect(mocks.tab).toHaveBeenCalledTimes(2);
  expect(mocks.tab).toHaveBeenLastCalledWith({ kind: 'media', id: first.id });
});

it('drops delayed project lookups after switching to a different card', async () => {
  const pending = Promise.withResolvers<never[]>();
  mocks.projects.mockReturnValueOnce(pending.promise);
  render();
  act(() => trigger().click());
  await click('gallery.videoReview.enter');
  render(second);
  await act(async () => pending.resolve([]));
  expect(mocks.open).not.toHaveBeenCalled();
  expect(document.querySelector('[role=menu]')).toBeNull();
});

it('offers no video menu on old montage cards, cameras and trashed materials', () => {
  for (const item of [
    createVideoProjectItem(),
    display(3, 'webcam'),
    {
      ...first,
      lifecycle: { savedAt: 1, storageClass: 'library' as const, updatedAt: 2, trashedAt: 2 },
    },
  ]) {
    render(item);
    expect(trigger()).toBeNull();
  }
});

it('leaves room around the trigger and flips above it near the bottom edge', () => {
  render(first, true);
  const anchor = trigger();
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 40, 28, 28));
  act(() => anchor.click());
  const menu = document.querySelector<HTMLElement>('[role=menu]')!;
  const surface = menu.closest<HTMLElement>('.fixed')!;
  expect(surface.style.top).toBe('74px');
  key('Escape');
  vi.mocked(anchor.getBoundingClientRect).mockReturnValue(
    new DOMRect(100, window.innerHeight - 28, 28, 28)
  );
  act(() => anchor.click());
  const above = document.querySelector<HTMLElement>('[role=menu]')!.closest<HTMLElement>('.fixed')!;
  expect(above.style.top).toBe(window.innerHeight - 34 + 'px');
});

it('closes on a second trigger press without reopening on click', () => {
  render();
  act(() => trigger().click());
  expect(trigger().getAttribute('aria-expanded')).toBe('true');
  act(() => {
    trigger().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  });
  act(() => trigger().click());
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('[role=menu]')).toBeNull();
  expect(document.activeElement).toBe(trigger());
});

it('closes on external scroll while allowing scroll inside the menu surface', () => {
  render();
  act(() => trigger().click());
  const menu = document.querySelector<HTMLElement>('[role=menu]')!;
  expect(menu).not.toBeNull();

  act(() => {
    menu.dispatchEvent(new Event('scroll'));
  });
  expect(document.querySelector('[role=menu]')).not.toBeNull();
  expect(trigger().getAttribute('aria-expanded')).toBe('true');

  act(() => {
    host.dispatchEvent(new Event('scroll'));
  });
  expect(document.querySelector('[role=menu]')).toBeNull();
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
});

it('offers a direct new tab instead of repeating the project open action', async () => {
  const { createQuickEditProjectGalleryItem } = await import('../items/adapters');
  const item = createQuickEditProjectGalleryItem({
    aggregateId: 'original',
    name: 'Test edit',
    createdAt: 1,
    updatedAt: 2,
    revision: 1,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    source: null,
    unavailableReason: null,
  });
  render(item);
  expect(trigger()).toBeNull();
  const tab = host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.newTab"]')!;
  await act(async () => tab.click());
  expect(mocks.tab).toHaveBeenCalledWith({ kind: 'workspace', id: item.entityId });
  expect(mocks.open).not.toHaveBeenCalled();
});
