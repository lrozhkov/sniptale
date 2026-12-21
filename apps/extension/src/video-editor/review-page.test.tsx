// @vitest-environment jsdom

import { act, useEffect, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VideoReview } from '../composition/video-review';
import { VideoEditorPage } from './review-page';

const db = vi.hoisted(() => ({
  prepare: vi.fn(),
  acquire: vi.fn(),
  release: vi.fn(),
  entry: vi.fn(),
  summaries: vi.fn(),
  library: vi.fn(),
  open: vi.fn(),
}));

vi.mock('../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<object>()),
  prepareDatabaseForRecovery: db.prepare,
  resetDatabaseFromRecovery: vi.fn(),
}));
vi.mock('../composition/persistence/assets/resource-sessions', () => ({
  acquireAssetResourceSession: db.acquire,
}));
vi.mock('../composition/persistence/media-library/index.library', () => ({
  getMediaAssetBlob: vi.fn(),
  getMediaLibraryEntry: db.entry,
  getMediaThumbnail: vi.fn(),
  readMediaLibraryCatalog: db.library,
}));
vi.mock('../composition/persistence/review-workspaces/summaries', () => ({
  listVideoWorkspaceSummaries: db.summaries,
}));
vi.mock('../features/media-hub/events', () => ({ subscribeToMediaHubEvents: () => () => {} }));
vi.mock('../workflows/media-hub/import-file', () => ({ importLocalMediaFile: vi.fn() }));
vi.mock('../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: vi.fn(),
}));
vi.mock('@sniptale/platform/browser/runtime', () => ({
  runtimeInfo: { getURL: (path: string) => location.origin + '/' + path },
}));
vi.mock('../platform/navigation/extension-pages', () => ({ openGalleryPage: vi.fn() }));
vi.mock('../platform/i18n', () => ({
  translate: (key: string) => key,
  useAppLocale: () => 'en',
  usePageLocaleMetadata: () => 'en',
  formatDateTime: (value: number) => String(value),
}));
vi.mock('../composition/video-review', () => ({
  VideoReview: (props: ComponentProps<typeof VideoReview>) => {
    const { route, aggregateId, sourceMediaId, requireExisting } = props;
    useEffect(() => {
      db.open({ aggregateId, sourceMediaId, requireExisting });
      const id = sourceMediaId ?? aggregateId;
      route!.publish(id, sourceMediaId ? 'media' : 'workspace');
      return () => route!.clear(id);
    }, [route, aggregateId, sourceMediaId, requireExisting]);
    return (
      <>
        <button onClick={() => route!.publish(aggregateId, 'workspace')}>publish</button>
        <button onClick={props.onClose}>close</button>
        <button onClick={props.onBack}>back</button>
      </>
    );
  },
}));

const path = '/apps/extension/src/video-editor/index.html';
const display = {
  source: { kind: 'recording', recordingId: 'r' },
  mimeType: 'video/webm',
  filename: 'screen.webm',
  id: 'recording:r',
};
const project = {
  aggregateId: 'recording:quick-project:1',
  name: 'Recent edit',
  lifecycle: {},
  updatedAt: 100,
};
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  db.prepare.mockResolvedValue({ status: 'ready' });
  db.acquire.mockResolvedValue({ release: db.release.mockResolvedValue(undefined) });
  db.summaries.mockResolvedValue([project]);
  db.library.mockResolvedValue({ mediaItems: [display] });
  db.entry.mockResolvedValue(display);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

async function render(search = '') {
  history.replaceState(null, '', path + search);
  await act(async () => root.render(<VideoEditorPage />));
}

async function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (item) => item.textContent?.includes(label) || item.getAttribute('aria-label')?.endsWith(label)
  );
  if (!button) throw Error('missing ' + label);
  await act(async () => button.click());
}

it.each([
  ['?id=r&groupId=g', 'startInvalidLink'],
  ['?project=one', 'startLegacyLink'],
  ['?review=one&reviewRevision=3', 'startLegacyLink'],
])('rejects %s before mounting library admission and offers a clean start', async (search, key) => {
  await render(search);
  expect(container.textContent).toContain(key);
  expect(db.prepare).not.toHaveBeenCalled();
  expect(db.acquire).not.toHaveBeenCalled();
  expect(db.entry).not.toHaveBeenCalled();
  expect(db.open).not.toHaveBeenCalled();
  await click('startGoHome');
  expect(location.search).toBe('');
  expect(container.textContent).toContain(project.name);
});

it('waits for admission before listing and refreshes recent projects on return', async () => {
  const gate = Promise.withResolvers<{ status: string }>();
  db.prepare.mockReturnValueOnce(gate.promise);
  await render();
  expect(db.acquire).not.toHaveBeenCalled();
  expect(db.library).not.toHaveBeenCalled();
  await act(async () => gate.resolve({ status: 'ready' }));
  expect(db.acquire).toHaveBeenCalledOnce();
  expect(db.open).not.toHaveBeenCalled();
  await click(project.name);
  expect(db.release).toHaveBeenCalledOnce();
  expect(location.pathname).toBe(path);
  expect(new URLSearchParams(location.search).get('workspaceId')).toBe(project.aggregateId);
  expect(db.open).toHaveBeenCalledWith(
    expect.objectContaining({ aggregateId: project.aggregateId, requireExisting: true })
  );
  db.summaries.mockResolvedValue([{ ...project, name: 'Updated edit' }]);
  await click('close');
  expect(location.search).toBe('');
  expect(container.textContent).toContain('Updated edit');
  expect(container.querySelector('[data-ui="gallery.page.root"]')).toBeNull();
});

it('opens an explicit workspace without listing or clearing a later address on unmount', async () => {
  await render('?workspaceId=one');
  expect(db.summaries).not.toHaveBeenCalled();
  expect(db.entry).not.toHaveBeenCalled();
  expect(db.open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ aggregateId: 'one', requireExisting: true })
  );
  history.replaceState(null, '', path + '?workspaceId=two');
  await act(async () => root.render(null));
  expect(location.search).toBe('?workspaceId=two');
});

it('retains the original link up to first publication and supports a failed source retry', async () => {
  db.entry.mockRejectedValueOnce(Error('read'));
  await render('?id=r');
  expect(container.textContent).toContain('startFailed');
  expect(db.summaries).not.toHaveBeenCalled();
  expect(db.open).not.toHaveBeenCalled();
  await click('shared.editorStart.retry');
  expect(new URLSearchParams(location.search).get('mediaId')).toBe(display.id);
  const target = db.open.mock.calls[0]![0];
  expect(target.requireExisting).toBe(false);
  await click('publish');
  expect(new URLSearchParams(location.search).get('workspaceId')).toBe(target.aggregateId);
  await click('back');
  expect(location.search).toBe('');
  expect(container.textContent).toContain(project.name);
});

it('does not open a late original after leaving the page', async () => {
  const read = Promise.withResolvers<typeof display>();
  db.entry.mockReturnValueOnce(read.promise);
  await render('?mediaId=recording%3Ar');
  expect(db.entry).toHaveBeenCalledWith(display.id);
  await act(async () => root.render(null));
  await act(async () => read.resolve(display));
  expect(db.open).not.toHaveBeenCalled();
  expect(db.release).toHaveBeenCalledOnce();
});

it('keeps the group until a display is selected and returns to start on cancellation', async () => {
  const group = { groupId: 'g', role: 'display', sourceLabel: 'Desktop' };
  db.library.mockResolvedValue({
    mediaItems: [
      { ...display, recordingGroup: { ...group, order: 0 } },
      { ...display, id: 'recording:b', recordingGroup: { ...group, order: 1 } },
    ],
  });
  await render('?groupId=g');
  expect(document.querySelector('dialog')?.textContent).toContain('startMainScreen');
  expect(container.querySelector('[data-ui="editor.start.project"]')).toBeNull();
  expect(db.entry).not.toHaveBeenCalled();
  await click('startBack');
  expect(db.open).not.toHaveBeenCalled();
  expect(location.search).toBe('');
  expect(container.textContent).toContain(project.name);
});
