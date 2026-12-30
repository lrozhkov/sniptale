// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { VideoReviewLoadError } from '../../workflows/video-review/source';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { planSequenceEdit } from '../../features/video/review/montage/history';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { SequenceSource } from '../../features/video/review/montage/model';
import { parseSequenceSourceFacts } from '../../features/video/review/source-identity';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { ReviewSessionPersistence } from '../../workflows/video-review/session-types';
import { reviewSessionPersistence } from '../../workflows/video-review/session-durable-access';
import { createReviewSequenceMedia } from '../../workflows/video-review/sequence-media';
import { ReviewFeedbackProvider } from './feedback';
import { ReviewSequenceWorkspace } from './empty-sequence';
import type { LoadedReview, WorkspaceOnlyReview } from './use-session';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('./presentation-library', () => ({
  ReviewPresentationLibrary: ({
    onSelect,
    selection,
  }: {
    onSelect(mediaId: string): void;
    selection?: { render(item: { filename: string }): ReactNode };
  }) =>
    selection ? (
      selection.render({ filename: 'B.webm' })
    ) : (
      <button aria-label="choose" onClick={() => onSelect('media-B')}>
        B
      </button>
    ),
}));

const sequence = sequenceFixture();
const source = sequence.sources[0]!;
const facts = parseSequenceSourceFacts(source)!;
const second = { ...source, id: 'B', mediaId: 'media-B', assetId: 'bytes-B' };
const remove = { kind: 'delete-track', trackId: 'screen' } as const;

function original(source: SequenceSource) {
  const file = new File([new Uint8Array(source.size)], source.id + '.webm', {
    type: source.mimeType,
  });
  return { source, file, url: 'blob:' + source.id };
}

const resources: WorkspaceOnlyReview[] = [];
function project(empty = true, withSound = false, opening?: LoadedReview['original']) {
  const advanced = createQuickEditAdvancedState();
  const microphone: SequenceSource = {
    ...source,
    id: 'mic',
    mediaId: 'recording:mic',
    assetId: 'asset-mic',
    mimeType: 'audio/webm',
    width: 0,
    height: 0,
    recording: { id: 'mic', groupId: 'capture', role: 'microphone' },
  };
  const initial = withSound
    ? {
        ...sequence,
        sources: [source, microphone],
        sounds: [
          {
            id: 'voice',
            lane: 'voiceover' as const,
            sourceId: 'mic',
            start: 0,
            sourceStart: 0,
            sourceEnd: 4,
            holds: [],
            rate: 1 as const,
            offset: 0,
            audio: { muted: false, volume: 1 },
            gains: [],
          },
        ],
      }
    : sequence;
  const removal = planSequenceEdit(initial, remove, () => 'id')!;
  const snapshot: VideoWorkspaceSnapshot = {
    draft: null,
    workspace: {
      aggregateId: 'recording:quick-project:empty',
      sourceAssetId: source.assetId,
      source: facts,
      sourceMediaId: source.mediaId!,
      generation: 'first-generation',
      formatVersion: 5,
      project: {
        name: 'Project',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      },
      baseline: {
        sequence: initial,
        edits: [],
        canvasComments: [],
        annotations: [],
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      advanced,
      cursor: empty ? 1 : 0,
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      history: empty
        ? [
            {
              target: 'sequence',
              action: 'delete-track',
              change: removal.change,
              at: 1,
              id: 'remove',
            },
          ]
        : [],
    },
  };
  let durable = snapshot;
  const save = vi.fn<ReviewSessionPersistence['saveVideoWorkspaceSnapshot']>();
  const session = createVideoReviewSession(
    snapshot,
    {
      ...reviewSessionPersistence,
      readVideoWorkspace: async () => durable,
      saveVideoWorkspaceSnapshot: save,
    },
    opening
  );
  save.mockImplementation(async ({ workspace, expectedRevision }) => {
    const captured = session.getSnapshot().snapshot;
    expect(workspace).toEqual(captured.workspace);
    durable = {
      ...captured,
      workspace: { ...captured.workspace, revision: expectedRevision + 1 },
    };
    return durable;
  });
  session.setAutosaveEnabled(false);
  const resolve = vi.fn(async (source: SequenceSource, _signal: AbortSignal) => original(source));
  const insert = vi.fn(async () => original(second));
  const sequenceMedia = createReviewSequenceMedia({
    signal: new AbortController().signal,
    resolve,
    insert,
  });
  const resource: WorkspaceOnlyReview = { snapshot, session, sequenceMedia, filename: 'Project' };
  const loaded: LoadedReview = {
    ...resource,
    ...(opening && { original: opening }),
    ...original(source),
    source: facts,
    sequenceSource: source,
    telemetry: null,
  };
  resources.push(resource);
  return { session, resource, loaded, resolve, insert, save };
}

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const back = vi.fn();
const close = vi.fn();
const editor = vi.fn((resource: LoadedReview) => <span>{resource.url}</span>);
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  host = document.createElement('div');
  host.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const resource of resources.splice(0)) {
    await resource.sequenceMedia.dispose();
    await resource.session.dispose();
  }
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function render(resource: LoadedReview | WorkspaceOnlyReview) {
  await act(async () =>
    root.render(
      <ReviewFeedbackProvider>
        <ReviewSequenceWorkspace resource={resource} onBack={back} onClose={close}>
          {editor}
        </ReviewSequenceWorkspace>
      </ReviewFeedbackProvider>
    )
  );
}
async function click(label: string) {
  const button = host.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]');
  expect(button?.disabled).toBe(false);
  await act(async () => button!.click());
}

it('keeps the microphone and the missing clip while a different video is selected for preview', async () => {
  const { resource, session, resolve } = project(false, true);
  resolve.mockImplementation(async (member) => {
    if (member.id === source.id) throw new VideoReviewLoadError('source', 'unavailable');
    return original(member);
  });
  await render(resource);
  expect(host.textContent).toContain('gallery.videoReview.sequenceMissingSource');
  expect(host.textContent).toContain('12.0');
  await act(async () => {
    await session.commitSequence({
      kind: 'insert',
      newTrack: true,
      trackId: 'next',
      source: second,
      time: 0,
      ripple: false,
    });
  });
  expect(editor.mock.calls.at(-1)?.[0].sequenceSource).toEqual(second);
  const current = session.getSnapshot().document.sequence;
  expect(current?.tracks[0]?.clips[0]?.sourceId).toBe('A');
  expect(current?.sounds[0]?.sourceId).toBe('mic');
});

it('confirms replacement with no live video and reopens the same missing material on undo', async () => {
  const { resource, session, resolve, insert } = project(false);
  resolve.mockImplementation(async (member) => {
    if (member.id === source.id) throw new VideoReviewLoadError('source', 'unavailable');
    return original(member);
  });
  await render(resource);
  const replace = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sequenceReplaceSource"]');
  await act(async () => replace()!.click());
  await click('choose');
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(0);
  const confirm = () =>
    host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.sequenceConfirmReplacement"]'
    );
  await act(async () => confirm()!.click());
  expect(insert).toHaveBeenCalledTimes(2);
  expect(host.textContent).toBe('blob:B');
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(1);
  await act(async () => {
    await session.history('undo');
  });
  expect(replace()).not.toBeNull();
  await act(async () => {
    await session.history('redo');
  });
  expect(host.textContent).toBe('blob:B');
});

it('keeps standalone microphone audio and chooses the newly inserted video for the next preview', async () => {
  const { loaded, session } = project(false, true);
  await render(loaded);
  await act(async () => {
    await session.commitSequence(remove);
  });
  expect(editor.mock.calls.at(-1)?.[0]).toMatchObject({
    session,
    url: '',
    file: { index: null },
    telemetry: null,
  });
  expect(editor.mock.calls.at(-1)?.[0].sequenceSource).toBeUndefined();
  expect(host.querySelector('h1')).toBeNull();
  await act(async () => {
    await session.commitSequence({
      kind: 'insert',
      newTrack: true,
      trackId: 'next',
      source: second,
      time: 0,
      ripple: false,
    });
  });
  expect(editor.mock.calls.at(-1)?.[0].sequenceSource).toEqual(second);
  expect(session.getSnapshot().document.sequence?.sounds[0]?.sourceId).toBe('mic');
});

it.each(['panel', 'dialog'])(
  'restores an empty workspace on Undo with focus on the %s',
  async (focus) => {
    const { resource, session, resolve, save } = project();
    await render(resource);
    expect(host.querySelector('h1')?.textContent).toBe('Project');
    expect(resolve).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    const undo = new KeyboardEvent('keydown', {
      bubbles: true,
      ctrlKey: true,
      key: 'я',
      code: 'KeyZ',
    });
    await act(async () => {
      if (focus === 'dialog') {
        host.tabIndex = -1;
        host.focus();
      }
      document.activeElement?.dispatchEvent(undo);
    });
    expect(editor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        session,
        source: facts,
        sequenceSource: source,
        url: 'blob:A',
      })
    );
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(0);
    await act(async () => {
      await session.history('redo');
    });
    expect(host.querySelector('h1')?.textContent).toBe('Project');
    expect(resolve.mock.calls[0]![1].aborted).toBe(true);
  }
);

it('keeps the same loaded resource across deleting the final track and restoring it', async () => {
  const { loaded, session, resolve } = project(false);
  await render(loaded);
  await act(async () => session.setAutosaveEnabled(true));
  expect(editor).toHaveBeenCalledOnce();
  await act(async () => {
    session.setAutosaveEnabled(false);
    await session.commitSequence(remove);
  });
  expect(host.querySelector('h1')?.textContent).toBe('Project');
  await click('gallery.videoReview.undo');
  expect(editor.mock.calls.at(-1)?.[0]).toBe(loaded);
  expect(editor).toHaveBeenCalledTimes(2);
  expect(resolve).not.toHaveBeenCalled();
});

it('inserts the first library video at zero and mounts the prepared media in the same project', async () => {
  const { resource, resolve, session, insert } = project();
  await render(resource);
  await click('gallery.videoReview.sequenceInsert');
  await click('choose');
  expect(session.getSnapshot().document.sequence?.sources).toEqual([]);
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sequenceConfirm"]')!
      .click()
  );
  expect(insert).toHaveBeenCalledWith(second.mediaId, expect.any(AbortSignal));
  expect(resolve).not.toHaveBeenCalled();
  expect(editor).toHaveBeenCalledWith(expect.objectContaining({ session, url: 'blob:B' }));
  const current = session.getSnapshot();
  expect(current.document.sequence?.tracks[0]?.clips[0]).toMatchObject({ start: 0, sourceId: 'B' });
  expect(current.snapshot.workspace.aggregateId).toBe(resource.snapshot.workspace.aggregateId);
});

it('allows retry after a failed Undo read without moving history again', async () => {
  const { resource, resolve, session } = project();
  resolve.mockRejectedValueOnce(new Error('missing'));
  await render(resource);
  await click('gallery.videoReview.undo');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('gallery.videoReview.loadFailed');
  await click('gallery.videoReview.retry');
  expect(host.textContent).toBe('blob:A');
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(0);
});

it('rejects late material from a different owner of the same workspace', async () => {
  const previous = project();
  const pending = Promise.withResolvers<ReturnType<typeof original>>();
  previous.resolve.mockReturnValueOnce(pending.promise);
  await render(previous.resource);
  await click('gallery.videoReview.undo');
  await render(project().resource);
  expect(previous.resolve.mock.calls[0]![1].aborted).toBe(true);
  await act(async () => pending.resolve(original(source)));
  expect(editor).not.toHaveBeenCalled();
  expect(host.querySelector('h1')?.textContent).toBe('Project');
});

async function confirmExit() {
  const dialog = document.querySelector('dialog[open]');
  const button = [...dialog!.querySelectorAll('button')].find(
    (item) => item.textContent === 'gallery.videoReview.saveAndClose'
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

it('waits for confirmation and a durable write when autosave is off', async () => {
  const { session, loaded, save } = project(false);
  await render(loaded);
  await act(async () => {
    await session.commitSequence(remove);
  });
  const pending = Promise.withResolvers<void>();
  const write = save.getMockImplementation()!;
  save.mockImplementationOnce(async (input) => {
    await pending.promise;
    return write(input);
  });
  await click('gallery.videoReview.back');
  expect(save).not.toHaveBeenCalled();
  await act(async () => {
    document
      .querySelector('dialog[open]')!
      .dispatchEvent(new Event('cancel', { cancelable: true }));
  });
  expect(back).not.toHaveBeenCalled();
  expect(session.getSnapshot().dirty).toBe(true);
  await click('gallery.videoReview.back');
  await confirmExit();
  expect(save).toHaveBeenCalledOnce();
  expect(back).not.toHaveBeenCalled();
  await act(async () => pending.resolve());
  expect(session.getSnapshot()).toMatchObject({ error: null, dirty: false, pending: 0 });
  expect(back).toHaveBeenCalledOnce();
});

it('does not close a replacement session while the previous owner drains', async () => {
  const first = project();
  const pending = Promise.withResolvers<void>();
  vi.spyOn(first.session, 'flush').mockReturnValueOnce(pending.promise);
  await render(first.resource);
  await click('common.actions.close');
  await render(project().resource);
  await act(async () => pending.resolve());
  expect(close).not.toHaveBeenCalled();
  await click('common.actions.close');
  expect(close).toHaveBeenCalledOnce();
});

it('offers a single save retry after a failed write with the last clip removed', async () => {
  const { session, loaded, save } = project(false);
  await render(loaded);
  await act(async () => {
    await session.commitSequence(remove);
  });
  save.mockRejectedValueOnce(new Error('failed'));
  await click('gallery.videoReview.save');
  expect(host.querySelectorAll('[data-review-issue]')).toHaveLength(1);
  expect(host.querySelector('[data-review-issue="save"]')?.textContent).toContain(
    'gallery.videoReview.saveFailed'
  );
  expect(host.querySelector('[aria-label="gallery.videoReview.nextIssue"]')).toBeNull();
  await click('gallery.videoReview.retry');
  expect(session.getSnapshot().dirty).toBe(false);
  expect(session.getSnapshot().document.sequence?.sources).toEqual([]);
  expect(host.querySelector('[data-review-issue]')).toBeNull();
});

it('keeps the last edit after write failure and accepts an explicit save and close', async () => {
  const { session, loaded, save } = project(false);
  await render(loaded);
  await act(async () => {
    await session.commitSequence(remove);
  });
  save.mockRejectedValueOnce(new Error('failed'));
  await click('common.actions.close');
  expect(save).not.toHaveBeenCalled();
  await confirmExit();
  expect(save).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(session.getSnapshot().dirty).toBe(true);
  expect(session.getSnapshot().document.sequence?.sources).toEqual([]);
  await click('gallery.videoReview.save');
  expect(session.getSnapshot().dirty).toBe(false);
  await click('common.actions.close');
  expect(close).toHaveBeenCalledOnce();
});

it('rebinds the mounted editor after Undo removes the opening original without an empty step', async () => {
  const { session, loaded, resolve } = project(false);
  await session.commitSequence({
    kind: 'insert',
    newTrack: true,
    trackId: 'next',
    source: second,
    time: 0,
    ripple: false,
  });
  await session.commitSequence(remove);
  const editing = vi.fn();
  await render({ ...loaded, ...original(second), source: facts, sequenceSource: second, editing });
  expect(host.textContent).toBe('blob:B');
  await act(async () => {
    await session.history('undo');
  });
  expect(resolve).not.toHaveBeenCalled();
  await act(async () => {
    await session.history('undo');
  });
  expect(host.textContent).toBe('blob:A');
  expect(editor.mock.calls.at(-1)?.[0].editing).toBe(editing);
  expect(resolve).toHaveBeenCalledOnce();
});

it('dismisses pending exit when a different session opens', async () => {
  const { session, loaded, save } = project(false);
  await render(loaded);
  await act(async () => {
    await session.commitSequence(remove);
  });
  await click('common.actions.close');
  expect(document.querySelector('dialog[open]')).not.toBeNull();
  await render(project().resource);
  expect(document.querySelector('dialog[open]')).toBeNull();
  expect(save).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('keeps the first opening identity on a different video before the first save', async () => {
  const opening = {
    mediaId: source.mediaId!,
    sequenceSource: source,
    generation: null,
    createdAt: 1,
  };
  const { session, loaded, save } = project(false, false, opening);
  await render(loaded);
  await act(async () => {
    await session.commitSequence({
      kind: 'insert',
      newTrack: true,
      trackId: 'next',
      source: second,
      time: 0,
      ripple: false,
    });
    await session.commitSequence(remove);
  });
  const result = editor.mock.calls.at(-1)?.[0];
  expect(result?.url).toBe('blob:B');
  expect(result?.sequenceSource).toEqual(second);
  expect(result?.session.hasPendingOriginal()).toBe(true);
  expect(result?.original).toEqual(opening);
  expect(result?.snapshot).toBe(loaded.snapshot);
  expect(save).not.toHaveBeenCalled();
});
