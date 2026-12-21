// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImageEditorActions, VideoReviewActions } from './image-editor-actions';

const mocks = vi.hoisted(() => ({
  projects: vi.fn(),
  openTab: vi.fn(),
  list: vi.fn(),
  createTab: vi.fn(),
  editorUrl: vi.fn(),
}));
vi.mock('../../../platform/navigation/extension-pages', () => ({
  openVideoEditorPage: mocks.openTab,
}));
vi.mock('../../../composition/persistence/review-workspaces/summaries', () => ({
  listVideoProjectsForEditing: mocks.projects,
}));
vi.mock('../../../composition/persistence/image-workspaces/read', () => ({
  listImageProjectsForEditing: mocks.list,
}));
vi.mock('@sniptale/platform/browser/tabs', () => ({ browserTabs: { create: mocks.createTab } }));
vi.mock('@sniptale/platform/security/secure-random-id', () => ({
  createSecureRandomUuid: () => 'allocated-project',
}));
vi.mock('../../../platform/navigation/extension-pages/editor', () => ({
  buildEditorUrl: mocks.editorUrl,
}));
vi.mock('../../../platform/i18n', async (original) => ({
  ...(await original()),
  translate: (key: string) => key,
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => root.render(<ImageEditorActions mediaId="original" />));
}

async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find((node) =>
    node.textContent?.includes(label)
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

it('opens a new project on an unused original', async () => {
  mocks.list.mockResolvedValue([]);
  await mount();
  await click('gallery.preview.openInEditor');
  expect(mocks.editorUrl).toHaveBeenCalledExactlyOnceWith({
    assetId: 'allocated-project',
    originalId: 'original',
  });
});

it('offers existing projects and opens the selected project by its own ID', async () => {
  mocks.list.mockResolvedValue([
    { id: 'stored-project', name: 'Saved composition', updatedAt: 100 },
  ]);
  await mount();
  await click('gallery.preview.openInEditor');
  expect(mocks.createTab).not.toHaveBeenCalled();
  expect(host.textContent).toContain('gallery.preview.newImageProject');
  await click('Saved composition');
  expect(mocks.editorUrl).toHaveBeenCalledExactlyOnceWith({ assetId: 'stored-project' });
  mocks.editorUrl.mockClear();
  await click('gallery.preview.newImageProject');
  expect(mocks.editorUrl).toHaveBeenCalledExactlyOnceWith({
    assetId: 'allocated-project',
    originalId: 'original',
  });
});

it('does not open a tab when the original preview closes during lookup', async () => {
  const result = Promise.withResolvers<[]>();
  mocks.list.mockReturnValue(result.promise);
  await mount();
  await click('gallery.preview.openInEditor');
  await act(async () => root.render(null));
  await act(async () => result.resolve([]));
  expect(mocks.createTab).not.toHaveBeenCalled();
});

it('shows choices once for a request from another Gallery entry point', async () => {
  mocks.list.mockResolvedValue([{ id: 'saved', name: 'Saved composition', updatedAt: 100 }]);
  const acknowledge = vi.fn();
  const view = (
    <ImageEditorActions mediaId="original" request="command" onRequested={acknowledge} />
  );
  await act(async () => root.render(view));
  expect(acknowledge).toHaveBeenCalledExactlyOnceWith('command');
  expect(mocks.list).toHaveBeenCalledExactlyOnceWith('original');
  expect(host.textContent).toContain('Saved composition');
  expect(mocks.createTab).not.toHaveBeenCalled();
  await act(async () =>
    root.render(
      <ImageEditorActions mediaId="original" request="command" onRequested={acknowledge} />
    )
  );
  expect(mocks.list).toHaveBeenCalledTimes(1);
  await click('Saved composition');
  expect(mocks.editorUrl).toHaveBeenCalledExactlyOnceWith({ assetId: 'saved' });
});

function tabActions() {
  return [...host.querySelectorAll<HTMLButtonElement>('[data-ui="gallery.videoReview.newTab"]')];
}

it('opens the chosen project or original in either destination once per request', async () => {
  const open = vi.fn();
  const projects = [
    { aggregateId: 'first', name: 'First', updatedAt: 123 },
    {
      aggregateId: 'second',
      name: 'Second',
      updatedAt: 234,
      placements: [{ mediaId: 'recording:source', clips: 0, sounds: 2 }],
    },
  ];
  mocks.projects.mockResolvedValue(projects);
  await act(async () =>
    root.render(<VideoReviewActions mediaId="recording:source" onOpen={open} />)
  );
  await act(async () => tabActions()[0]!.click());
  expect(mocks.openTab).not.toHaveBeenCalled();
  expect(tabActions()).toHaveLength(3);
  expect(host.textContent).toContain('gallery.preview.reviewSounds');
  await click('Second');
  expect(open).toHaveBeenCalledExactlyOnceWith('second');
  mocks.openTab.mockRejectedValueOnce(Error('tabs'));
  await act(async () => tabActions()[1]!.click());
  expect(host.querySelector('[role=alert]')?.textContent).toContain(
    'gallery.preview.reviewTabFailed'
  );
  await act(async () => {
    tabActions()[1]!.click();
    tabActions()[1]!.click();
  });
  expect(mocks.openTab).toHaveBeenCalledTimes(2);
  expect(mocks.openTab).toHaveBeenLastCalledWith({ kind: 'workspace', id: 'second' });
  await act(async () => tabActions()[2]!.click());
  expect(mocks.openTab).toHaveBeenLastCalledWith({ kind: 'media', id: 'recording:source' });
  await click('videoEditor.app.newProjectAction');
  expect(open).toHaveBeenLastCalledWith();
});

it('does not open a stale source when its empty project list resolves after navigation', async () => {
  let finish!: (projects: never[]) => void;
  mocks.projects.mockReturnValueOnce(
    new Promise<never[]>((resolve) => {
      finish = resolve;
    })
  );
  const open = vi.fn();
  await act(async () => root.render(<VideoReviewActions mediaId="recording:old" onOpen={open} />));
  await act(async () => tabActions()[0]!.click());
  await act(async () => root.render(<VideoReviewActions mediaId="recording:new" onOpen={open} />));
  await act(async () => finish([]));
  expect(mocks.openTab).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  mocks.projects.mockResolvedValue([]);
  await act(async () => tabActions()[0]!.click());
  expect(mocks.openTab).toHaveBeenCalledExactlyOnceWith({ kind: 'media', id: 'recording:new' });
});

it('uses the connected client without a second tab', async () => {
  const read = vi.fn().mockResolvedValue([{ id: 'connected', name: 'Connected', updatedAt: 42 }]);
  vi.stubGlobal('sniptaleConnectedGallery', { read });
  const open = vi.fn();
  await act(async () =>
    root.render(<VideoReviewActions mediaId="recording:source" onOpen={open} />)
  );
  await click('gallery.videoReview.enter');
  expect(tabActions()).toHaveLength(0);
  await click('Connected');
  expect(open).toHaveBeenCalledExactlyOnceWith('connected');
  expect(read).toHaveBeenCalledWith({ kind: 'projects', id: 'recording:source' });
});
