// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { SequenceSource } from '../../features/video/review/montage/model';
import { parseSequenceSourceFacts } from '../../features/video/review/source-identity';
import { translate } from '../../platform/i18n';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { ReviewModeChoice } from './mode-choice';

const list = vi.hoisted(() => vi.fn());
vi.mock('../persistence/media-library', async (original) => ({
  ...(await original<typeof import('../persistence/media-library')>()),
  listMediaLibrary: list,
}));

const sequence = sequenceFixture();
function source(
  id: string,
  role: NonNullable<SequenceSource['recording']>['role'],
  startedAt?: number
): SequenceSource {
  return {
    ...sequence.sources[0]!,
    id,
    assetId: 'asset-' + id,
    mediaId: 'recording:' + id,
    recording: { id, groupId: 'group', role, ...(startedAt === undefined ? {} : { startedAt }) },
    ...(role === 'microphone' ? { width: 0, height: 0, mimeType: 'audio/webm' } : {}),
    ...(role === 'camera' ? { hasAudio: false } : {}),
  };
}
const base = source('A', 'display', 5);
const second = source('B', 'display', 7);
const camera = source('C', 'camera', 4);
const mic = source('M', 'microphone');
const members = [base, second, camera, mic];
const entries = members.map(({ mediaId, recording }, order) => ({
  id: mediaId,
  filename: recording!.id + '.webm',
  source: { kind: 'recording', recordingId: recording!.id },
  recordingGroup: {
    groupId: 'group',
    order,
    role: recording!.role === 'camera' ? 'webcam' : recording!.role,
    startedAt: recording!.startedAt,
  },
}));
const read = async (id: string) => members.find((item) => item.mediaId === id)!;

let cleanup: (() => Promise<void>) | undefined;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  list.mockReset().mockResolvedValue(entries);
});
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
});

async function mount(fresh = true) {
  const advanced = createQuickEditAdvancedState();
  const snapshot: VideoWorkspaceSnapshot = {
    draft: null,
    workspace: {
      aggregateId: 'recording:quick-project:group',
      sourceAssetId: base.assetId,
      source: parseSequenceSourceFacts(base)!,
      sourceMediaId: base.mediaId!,
      generation: 'generation',
      formatVersion: 5,
      project: { name: 'Group', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 } },
      baseline: {
        sequence: { ...sequence, sources: [base] },
        edits: [],
        canvasComments: [],
        annotations: [],
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      advanced,
      cursor: 0,
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      history: [],
    },
  };
  const session = createVideoReviewSession(
    snapshot,
    undefined,
    fresh
      ? {
          mediaId: base.mediaId!,
          createdAt: 1,
          generation: null,
          sequenceSource: base,
        }
      : undefined
  );
  session.setAutosaveEnabled(false);
  const prepareInsert = vi.fn<(id: string, signal: AbortSignal) => Promise<SequenceSource>>(read);
  const resource = {
    session,
    sequenceSource: base,
    file: new File(['A'], 'A.webm'),
    sequenceMedia: { prepareInsert, dispose: vi.fn(), bind: vi.fn() },
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onSelect = vi.fn();
  const unmount = () => act(async () => root.unmount());
  cleanup = async () => {
    await unmount();
    host.remove();
    await session.dispose();
  };
  await act(async () =>
    root.render(
      <ReviewModeChoice
        filename="A.webm"
        resource={resource}
        onSelect={onSelect}
        onBack={vi.fn()}
      />
    )
  );
  const click = async () =>
    act(async () =>
      host
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.modeChoice.advanced"]')!
        .click()
    );
  const checkboxes = () =>
    Array.from(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
  return { host, onSelect, click, checkboxes, session, prepareInsert, unmount };
}

it('selects additional screens and pre-aligns camera and microphone with one undoable edit', async () => {
  const { host, onSelect, click, checkboxes, session } = await mount();
  expect(checkboxes().map((item) => item.checked)).toEqual([false, true, true]);
  expect(host.textContent).toContain(translate('gallery.videoReview.groupManual'));
  expect(host.textContent).toContain('2.0–14.0');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  await act(async () => checkboxes()[0]!.click());
  const input = host.querySelectorAll<HTMLInputElement>('input[type="text"]')[2]!;
  await act(async () => input.focus());
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '1.75');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => input.blur());
  await click();
  expect(onSelect).toHaveBeenCalledWith('advanced');
  const current = session.getSnapshot();
  expect(current.snapshot.workspace.history).toHaveLength(1);
  expect(current.document.sequence?.tracks.map((item) => item.clips[0]?.sourceId)).toEqual([
    'A',
    'B',
    'C',
  ]);
  expect(current.document.sequence?.tracks[1]?.clips[0]?.start).toBe(2);
  expect(current.document.sequence?.tracks[2]?.clips[0]?.sourceStart).toBe(1);
  expect(current.document.sequence?.sounds[0]).toMatchObject({ sourceId: 'M', start: 1.75 });
  expect(current.snapshot.workspace.advanced.ui.tracks.voiceover).toBe(true);
  await session.history('undo');
  expect(session.getSnapshot().document.sequence?.sources).toEqual([base]);
});

it('does not re-offer a removed camera or any siblings of a saved project', async () => {
  const view = await mount(false);
  expect(list).not.toHaveBeenCalled();
  expect(view.checkboxes()).toHaveLength(0);
  await view.click();
  expect(view.onSelect).toHaveBeenCalledWith('advanced');
  expect(view.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
});

it('keeps unavailable participants out and permits proceeding without any group edit', async () => {
  list.mockResolvedValue([entries[0], entries[1], { ...entries[2], lifecycle: { trashedAt: 5 } }]);
  const view = await mount();
  expect(view.prepareInsert).toHaveBeenCalledTimes(1);
  expect(view.host.textContent).toContain(translate('gallery.videoReview.groupFailed'));
  expect(view.host.textContent).not.toContain('C.webm');
  await view.click();
  expect(view.onSelect).toHaveBeenCalledWith('advanced');
  expect(view.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
});

it('rejects stale selection and retries', async () => {
  const view = await mount();
  view.prepareInsert.mockResolvedValueOnce({ ...base, assetId: 'replacement' });
  await view.click();
  expect(view.onSelect).not.toHaveBeenCalled();
  expect(view.host.textContent).toContain(translate('gallery.videoReview.groupChanged'));
  expect(view.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  await view.click();
  expect(view.onSelect).toHaveBeenCalledOnce();
  expect(view.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
});

it('discards delayed confirmation when the session is left', async () => {
  const view = await mount();
  let resolve!: (source: SequenceSource) => void;
  view.prepareInsert.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  await view.click();
  await view.unmount();
  await act(async () => resolve(base));
  expect(view.onSelect).not.toHaveBeenCalled();
  expect(view.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
});
