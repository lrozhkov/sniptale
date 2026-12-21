// @vitest-environment jsdom
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { parseVideoWorkspace } from '../persistence/review-workspaces/parser';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { useReviewAdvanced, useReviewUiBuffer, ReviewUiBufferContext } from './use-advanced';
import { useSequenceResource } from './use-sequence';
import type { LoadedReview } from './use-session';
import { sequenceFixture } from '../../features/video/review/montage/test-support';

let root: Root;
let writer: ReturnType<typeof useReviewAdvanced>;
function setup() {
  let stored: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const read = vi.fn(async () => structuredClone(stored));
  const save = vi.fn(
    async (
      args: Parameters<
        NonNullable<Parameters<typeof createVideoReviewSession>[1]>['saveVideoWorkspaceSnapshot']
      >[0]
    ) => {
      const workspace = parseVideoWorkspace(args.workspace);
      if (!workspace) throw new Error('Invalid fixture workspace.');
      stored = { ...stored, workspace: { ...workspace, revision: args.expectedRevision + 1 } };
      return structuredClone(stored);
    }
  );
  const session = createVideoReviewSession(stored, {
    saveVideoWorkspaceAdvanced: read,
    readVideoWorkspace: read,
    saveVideoWorkspaceSnapshot: save,
    saveVideoWorkspaceDraft: read,
    commitVideoWorkspace: read,
    moveVideoWorkspaceHistory: read,
  });
  function Harness() {
    writer = useReviewAdvanced(session);
    return null;
  }
  act(() => root.render(<Harness />));
  return { session, save };
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  root = createRoot(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shows edits made during a write and preserves the new UI debounce after its old acknowledgement', async () => {
  const { save } = setup();
  const implementation = save.getMockImplementation()!;
  let release!: () => void;
  save.mockImplementationOnce(async (args) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return implementation(args);
  });
  act(() => writer.setOverlaysVisible(false));
  await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay + 1));
  act(() => writer.setOverlaysVisible(true));
  expect(writer.advanced.ui.overlaysVisible).toBe(true);
  await act(async () => {
    release();
    await Promise.resolve();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(writer.pending).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1));
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(save).toHaveBeenCalledTimes(2);
  expect(writer.pending).toBe(false);
});

it('does not transfer content acknowledgement through a UI-only barrier', async () => {
  const { session, save } = setup();
  const initialContent = session.getSnapshot().document.advancedContent;
  act(() => {
    writer.setActionsEnabled(false);
    writer.setOverlaysVisible(false);
  });
  await act(async () => session.flushAutosave(['advanced']));
  expect(save).toHaveBeenCalledOnce();
  const published = parseVideoWorkspace(save.mock.lastCall?.[0].workspace);
  expect(published?.history).toHaveLength(0);
  expect(published?.advanced.ui.overlaysVisible).toBe(false);
  expect(writer.pending).toBe(true);
  expect(session.getSnapshot().document.advancedContent).toEqual(initialContent);
  act(() => writer.reset());
  expect(writer.pending).toBe(false);
});

it('coalesces rapid separate content groups into one durable save while preserving separate undo steps', async () => {
  const { session, save } = setup();
  act(() =>
    writer.setAudio((audio) => ({ ...audio, original: { ...audio.original, volume: 1.25 } }), true)
  );
  await act(async () => vi.advanceTimersByTimeAsync(250));
  act(() =>
    writer.setAudio((audio) => ({ ...audio, original: { ...audio.original, volume: 1.5 } }), true)
  );
  await act(async () => vi.advanceTimersByTimeAsync(250));
  act(() =>
    writer.setAudio((audio) => ({ ...audio, original: { ...audio.original, volume: 1.75 } }), true)
  );
  await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1));
  expect(save).toHaveBeenCalledTimes(0);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(save).toHaveBeenCalledTimes(1);
  expect(writer.pending).toBe(false);
  expect(session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  const published = parseVideoWorkspace(save.mock.lastCall?.[0].workspace);
  expect(published?.history).toHaveLength(3);
  expect(published?.cursor).toBe(3);
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.75);

  session.setAutosaveEnabled(false);
  await act(async () => {
    await session.history('undo');
  });
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.5);
  await act(async () => {
    await session.history('undo');
  });
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
  await act(async () => {
    await session.history('undo');
  });
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1);
  expect(save).toHaveBeenCalledTimes(1);
});

it('coalesces rapid content groups and UI edits into one durable save on pagehide', async () => {
  const { session, save } = setup();
  act(() => {
    writer.setAudio((audio) => ({ ...audio, original: { ...audio.original, volume: 1.25 } }), true);
    writer.setAudio((audio) => ({ ...audio, original: { ...audio.original, volume: 1.5 } }), true);
    writer.setOverlaysVisible(false);
  });
  expect(save).toHaveBeenCalledTimes(0);
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(writer.pending).toBe(false);
  expect(session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  const published = parseVideoWorkspace(save.mock.lastCall?.[0].workspace);
  expect(published?.history).toHaveLength(2);
  expect(published?.advanced.ui.overlaysVisible).toBe(false);
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.5);
});

it('coalesces drainLocal edits and UI-only track visibility toggles until idle with distinct undo', async () => {
  const { session, save } = setup();
  act(() =>
    writer.setAudio((audio) => ({ ...audio, original: { ...audio.original, volume: 1.25 } }), true)
  );
  await act(async () => writer.drainLocal());
  expect(save).toHaveBeenCalledTimes(0);
  expect(writer.pending).toBe(false);
  expect(session.getSnapshot().dirty).toBe(true);

  await act(async () => vi.advanceTimersByTimeAsync(250));
  act(() =>
    writer.setAudio((audio) => ({ ...audio, original: { ...audio.original, volume: 1.5 } }), true)
  );
  await act(async () => writer.drainLocal());
  expect(save).toHaveBeenCalledTimes(0);

  await act(async () => vi.advanceTimersByTimeAsync(250));
  await act(async () => writer.setTrackVisibility('annotationEffects', false));
  expect(save).toHaveBeenCalledTimes(0);

  await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1));
  expect(save).toHaveBeenCalledTimes(0);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(save).toHaveBeenCalledTimes(1);
  expect(session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  const published = parseVideoWorkspace(save.mock.lastCall?.[0].workspace);
  expect(published?.history).toHaveLength(2);
  expect(published?.cursor).toBe(2);
  expect(published?.advanced.ui.tracks.annotationEffects).toBe(false);

  session.setAutosaveEnabled(false);
  await act(async () => {
    await session.history('undo');
  });
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.annotationEffects).toBe(false);
  await act(async () => {
    await session.history('undo');
  });
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1);
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.annotationEffects).toBe(false);
  expect(save).toHaveBeenCalledTimes(1);
});

it('publishes locally drained edits durably on pagehide before the idle timer expires', async () => {
  const { session, save } = setup();
  act(() =>
    writer.setAudio((audio) => ({ ...audio, original: { ...audio.original, volume: 1.25 } }), true)
  );
  await act(async () => writer.drainLocal());
  expect(writer.pending).toBe(false);
  expect(save).toHaveBeenCalledTimes(0);
  expect(session.getSnapshot().dirty).toBe(true);

  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  const published = parseVideoWorkspace(save.mock.lastCall?.[0].workspace);
  expect(published?.history).toHaveLength(1);
  expect(session.getSnapshot().document.advancedContent.audio.original.volume).toBe(1.25);
});

it('collapses a hidden hold for the transport before the mode autosave and restores it on reversal', async () => {
  const { session } = setup();
  act(() => root.render(null));
  const snapshot = session.getSnapshot();
  const sequence = sequenceFixture(4);
  sequence.tracks[0]!.clips[0]!.holds = [
    {
      id: 'pause',
      at: 2,
      frameTime: 2,
      frameDuration: 1 / 30,
      duration: 2,
      shiftAudio: true,
      shiftCamera: false,
    },
  ];
  const mounted = { ...snapshot, document: { ...snapshot.document, sequence } };
  vi.spyOn(session, 'getSnapshot').mockReturnValue(mounted);
  const loaded = {
    session,
    snapshot: mounted.snapshot,
    source: mounted.snapshot.workspace.source,
    sequenceMedia: {},
  } as unknown as LoadedReview;
  let duration = 0;
  function Inspector() {
    writer = useReviewAdvanced(session);
    return null;
  }
  function Harness() {
    const buffer = useReviewUiBuffer();
    duration = useSequenceResource(loaded, buffer[0]?.value.ui).resource.source.duration;
    return (
      <ReviewUiBufferContext.Provider value={buffer}>
        <Inspector />
      </ReviewUiBufferContext.Provider>
    );
  }
  act(() => root.render(<Harness />));
  act(() => writer.setMode('advanced'));
  expect(duration).toBe(6);
  act(() => writer.setMode('basic'));
  expect(writer.pending).toBe(true);
  expect(duration).toBe(4);
  act(() => writer.setMode('advanced'));
  expect(duration).toBe(6);
  act(() => writer.reset());
});
