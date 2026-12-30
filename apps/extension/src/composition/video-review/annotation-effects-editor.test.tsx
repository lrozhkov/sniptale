// @vitest-environment jsdom
import { connectorWidth } from '@sniptale/runtime-contracts/video/rectangle';
import {
  bundledAnimationSource,
  prepareAnimationFixture,
} from '../../features/video/review/annotation-effects/bundled-animation.test-support';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewSelection } from '../../features/video/review/types';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { parseVideoWorkspace } from '../persistence/review-workspaces/parser';
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { useReviewAdvanced } from './use-advanced';
import { useReviewSnapshot } from './use-session';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { useReviewAnnotationEffects } from './annotation-effects-editor';
import { AnnotationNumeric } from './annotation-effects-numeric';
import { ReviewAnnotationInspector } from './annotation-effects-inspector';
import { ReviewAnnotationIssue } from './annotation-feedback';
import { ReviewFeedbackHost, ReviewFeedbackProvider } from './feedback';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { translate } from '../../platform/i18n';
import {
  readReviewAnnotationEffectDocument,
  verifyReviewAnnotationEffectSnapshot,
} from '../../features/video/review/annotation-effects/validation';
import {
  ReviewAnnotationAcquisitionError,
  type applyReviewAnnotationCatalogDocument,
} from '../../workflows/video-review/annotation-acquisition';

const source = bundledAnimationSource('title');
const { snapshot } = prepareAnimationFixture(source);
let title: Awaited<ReturnType<typeof verifyReviewAnnotationEffectSnapshot>>;

// Hold the real, immutable package while the editor opens fresh workspaces and histories.
beforeAll(async () => {
  title = await verifyReviewAnnotationEffectSnapshot(
    snapshot,
    async () => {
      throw new Error('Unexpected external asset in bundled title');
    },
    new AbortController().signal
  );
  expect(title.document.id).toBe('sniptale-title');
});
const instance: ReviewAnnotationEffect = {
  id: 'first',
  snapshotId: snapshot.id,
  start: 1,
  end: 3,
  enabled: true,
  attachment: 'content',
  transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.2, rotation: 0 },
  controls: {},
  order: 0,
};
let root: Root;
let host: HTMLDivElement;
let editor: ReturnType<typeof useReviewAnnotationEffects>;
let advanced: ReturnType<typeof useReviewAdvanced>;
let session: ReturnType<typeof createVideoReviewSession>;
let blocked = false;
let holdFlush: (() => Promise<void>) | null = null;
function setup(
  inspect = false,
  withCommands = false,
  retainedSnapshot = structuredClone(title.snapshot),
  withDrainLocal = false
) {
  const renders = vi.fn();
  const initial = createQuickEditAdvancedState();
  initial.ui.mode = 'advanced';
  const initialInstance = { ...structuredClone(instance), snapshotId: retainedSnapshot.id };
  initial.annotationEffects = { enabled: true, instances: [initialInstance] };
  let stored: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: initial,
      effectSnapshots: [retainedSnapshot],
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
      stored = {
        workspace: { ...workspace, revision: stored.workspace.revision + 1 },
        draft: null,
      };
      return structuredClone(stored);
    }
  );
  session = createVideoReviewSession(stored, {
    readVideoWorkspace: read,
    moveVideoWorkspaceHistory: read,
    saveVideoWorkspaceAdvanced: read,
    saveVideoWorkspaceDraft: read,
    commitVideoWorkspace: read,
    saveVideoWorkspaceSnapshot: save,
  });
  session.setAutosaveEnabled(false);
  const select = vi.fn<(selection: ReviewSelection) => void>();
  const pause = vi.fn();
  const commands = withCommands
    ? createReviewCommandFixture(() => ({
        duration: 4,
        time: 0,
        session,
        document: session.getSnapshot().document,
        advanced: advanced.advanced,
      }))
    : undefined;
  const acquire = vi.fn<typeof applyReviewAnnotationCatalogDocument>(async (args) => {
    args.signal.throwIfAborted();
    args.assertCurrentTarget?.();
    const id = args.instanceId ?? crypto.randomUUID();
    await args.session.applyAnnotationEffect({
      expectedSourceAssetId: 'source',
      snapshot: retainedSnapshot,
      instance: {
        ...structuredClone(instance),
        snapshotId: retainedSnapshot.id,
        id,
        start: args.start,
        end: args.end ?? 4,
      },
      resources: [],
      signal: args.signal,
    });
    return id;
  });
  function Harness() {
    renders();
    const current = useReviewSnapshot(session);
    const content = useReviewAdvanced(session);
    advanced = content;
    editor = useReviewAnnotationEffects(
      {
        session,
        lane: content.advanced.annotationEffects,
        readLane: () => content.readCurrentContent().annotationEffects,
        setLane: content.setAnnotationEffects,
        setOutputVisible: (visible) =>
          content.setTrackOutputVisibility('annotationEffects', visible),
        readContentCapture: content.readContentCapture,
        readPendingContentCaptures: content.readPendingContentCaptures,
        flush: async () => {
          await holdFlush?.();
          await content.flush();
        },
        ...(withDrainLocal
          ? {
              drainLocal: async () => {
                await holdFlush?.();
                await content.drainLocal();
              },
            }
          : {}),
        allowed: () => !blocked && current.snapshot.workspace.advanced.ui.mode === 'advanced',
        pause,
        select,
        ...(commands ? { commands } : {}),
      },
      acquire
    );
    return (
      <>
        <ReviewAnnotationIssue editor={editor} busy={blocked} admit={admit} />
        {inspect && (
          <ReviewAnnotationInspector
            editor={editor}
            id="first"
            source={retainedSnapshot.source}
            sourceDigest={retainedSnapshot.sha256}
            duration={4}
            busy={false}
          />
        )}
      </>
    );
  }
  const admit = vi.fn((action: () => void) => action());
  const render = () =>
    root.render(
      <ReviewFeedbackProvider>
        <Harness />
        <ReviewFeedbackHost />
      </ReviewFeedbackProvider>
    );
  act(render);
  const choice = {
    catalog: {
      assets: [],
      createdAt: 1,
      updatedAt: 1,
      documents: [],
      enabled: true,
      label: { en: 'Title', ru: 'Заголовок' },
      description: { en: '', ru: '' },
      packId: 'pack',
      retainedByteLength: 1,
      source: 'builtin' as const,
      sourceSha256: 'a'.repeat(64),
      version: '1',
    },
    documentId: 'sniptale-title',
    start: 0,
    end: 2,
    locale: 'en',
    plane: { width: 640, height: 360 },
  };
  return {
    save,
    select,
    pause,
    acquire,
    choice,
    renders,
    commands,
    render,
    admit,
  };
}
const warning = () =>
  host.querySelector('[data-ui="gallery.videoReview.feedback"] [role="status"]');
const settle = async (action: () => void) => {
  await act(async () => {
    action();
    await vi.advanceTimersByTimeAsync(0);
  });
};
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  blocked = false;
  holdFlush = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await session.dispose();
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('explains an unsupported catalog choice without admitting an instance or retrying it', async () => {
  const { acquire, choice } = setup(true);
  acquire.mockRejectedValueOnce(new ReviewAnnotationAcquisitionError('unsupported-kind'));
  const before = structuredClone(session.getSnapshot().snapshot.workspace);
  let result: unknown;
  await settle(() => {
    result = editor.add(choice);
  });
  expect(await result).toBeNull();
  expect(editor.failure).toBe('unsupported');
  expect(editor.pending).toBe(false);
  expect(warning()?.classList.contains('sniptale-toast-warning')).toBe(true);
  expect(warning()?.textContent).toBe(
    translate('gallery.videoReview.annotationEffectsUnsupported')
  );
  expect(warning()?.querySelector('button')).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(session.getSnapshot().snapshot.workspace).toEqual(before);
  await settle(() => editor.retry());
  expect(acquire).toHaveBeenCalledOnce();
});

it('keeps drag drafts outside history, cancels exactly, and commits each completed gesture once', async () => {
  const { save } = setup();
  act(() => {
    expect(editor.beginGesture('first')).toBe(true);
    editor.previewGesture({ start: 0.5, end: 2.5 });
  });
  expect(editor.previewLane?.instances[0]?.start).toBe(0.5);
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.start
  ).toBe(1);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  act(() => editor.cancelGesture());
  expect(editor.previewLane).toEqual(editor.lane);
  await settle(() => {
    editor.beginGesture('first');
    editor.previewGesture({ start: 0.25, end: 2.25 });
    editor.commitGesture();
  });
  await settle(() => {
    editor.beginGesture('first');
    editor.previewGesture({ start: 0.5, end: 2.5 });
    editor.commitGesture();
  });
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
  expect(session.getSnapshot().snapshot.workspace.revision).toBe(1);
  expect(save).not.toHaveBeenCalled();
  await act(async () => session.history('undo'));
  expect(editor.lane?.instances[0]?.start).toBe(0.25);
  await act(async () => session.history('redo'));
  expect(editor.lane?.instances[0]?.start).toBe(0.5);
});

it('allows overlapping duplicates and enabled toggles without allocating another immutable source', async () => {
  const { select, save } = setup();
  await settle(() => editor.duplicate('first'));
  expect(editor.lane?.instances.map((item) => [item.start, item.end, item.order])).toEqual([
    [1, 3, 0],
    [1, 3, 1],
  ]);
  const id = editor.lane!.instances[1]!.id;
  expect(select).toHaveBeenLastCalledWith({ kind: 'annotation-effect', id }, undefined, {
    kind: 'preserve',
  });
  await settle(() => editor.enabled(false));
  await settle(() => editor.change(id, { enabled: false }));
  expect(editor.lane).toMatchObject({
    enabled: false,
    instances: [{ enabled: true }, { enabled: false }],
  });
  expect(session.getSnapshot().snapshot.workspace.effectSnapshots).toHaveLength(1);
  await settle(() => editor.remove(id));
  expect(editor.lane?.instances).toHaveLength(1);
  await act(async () => session.history('undo'));
  expect(editor.lane?.instances).toHaveLength(2);
  expect(save).not.toHaveBeenCalled();
});

it('buffers lane toggles without a blocking flush or invalidating unrelated tracks', async () => {
  const { pause } = setup();
  const audio = advanced.advanced.audio;
  const zoom = advanced.advanced.zoom;
  const instances = editor.lane!.instances;
  const gate = Promise.withResolvers<void>();
  const flush = vi.fn(() => gate.promise);
  holdFlush = flush;
  try {
    act(() => editor.enabled(false));
    expect(editor.pending).toBe(false);
    expect(editor.lane?.enabled).toBe(false);
    expect(editor.lane?.instances).toBe(instances);
    expect(advanced.advanced.audio).toBe(audio);
    expect(advanced.advanced.zoom).toBe(zoom);
    expect(flush).not.toHaveBeenCalled();
    expect(pause).toHaveBeenCalled();
  } finally {
    await settle(() => gate.resolve());
    holdFlush = null;
  }
  await act(async () => advanced.flush());
  expect(session.getSnapshot().document.advancedContent.annotationEffects?.enabled).toBe(false);
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.independentGraphics).toBe(true);
  await act(async () => session.history('undo'));
  expect(editor.lane?.enabled).toBe(true);
  await act(async () => session.history('redo'));
  expect(editor.lane?.enabled).toBe(false);
});

it('rejects invalid timing and SDK controls before they poison the content buffer', async () => {
  setup();
  for (const patch of [
    { end: 5 },
    { end: 1 },
    { controls: { unknown: 42 } },
    { transform: { ...instance.transform, width: 0 } },
  ]) {
    await settle(() => editor.change('first', patch));
    expect(editor.failure).toBe('invalid');
    await act(async () => vi.advanceTimersByTimeAsync(4000));
    expect(warning()?.textContent).toBe(translate('gallery.videoReview.annotationInvalid'));
  }
  await act(async () => vi.advanceTimersByTimeAsync(1300));
  expect(warning()).toBeNull();
  expect(advanced.pending).toBe(false);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  await settle(() => editor.change('first', { start: 0 }));
  expect(editor.failure).toBeNull();
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
});

it('rebases over flushed unrelated field edits, while refusing a stale body draft', async () => {
  setup();
  act(() => {
    advanced.setActionsEnabled(false);
    editor.beginGesture('first');
    editor.previewGesture({ start: 0 });
  });
  await settle(() => editor.commitGesture());
  expect(session.getSnapshot().document.advancedContent.actionsEnabled).toBe(false);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
  act(() => {
    editor.beginGesture('first');
    editor.previewGesture({ start: 0.5 });
    advanced.setAnnotationEffects(
      (lane) => lane && { ...lane, instances: lane.instances.map((item) => ({ ...item, end: 2 })) }
    );
  });
  await settle(() => editor.commitGesture());
  expect(editor.failure).toBe('stale');
  expect(warning()).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    translate('gallery.videoReview.annotationStale')
  );
  expect(editor.lane?.instances[0]).toMatchObject({ start: 0, end: 2 });
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(3);
});

it('blocks duplicate acquisition while pending and retries an admitted Save without adding again', async () => {
  const { choice, save, acquire, select } = setup();
  session.setAutosaveEnabled(true);
  save.mockRejectedValueOnce(new Error('Quota')).mockRejectedValueOnce(new Error('Still quota'));
  let result: unknown;
  await settle(() => {
    result = editor.add(choice);
    editor.add(choice);
  });
  expect(acquire).toHaveBeenCalledOnce();
  expect(editor.failure).toBe('save');
  expect(editor.lane?.instances).toHaveLength(2);
  const id = editor.lane!.instances[1]!.id;
  expect(await result).toBe(id);
  expect(select).toHaveBeenLastCalledWith({ kind: 'annotation-effect', id }, undefined, {
    kind: 'preserve',
  });
  expect(session.getSnapshot().dirty).toBe(true);
  await settle(() => editor.retry());
  expect(editor.failure).toBe('save');
  expect(session.getSnapshot().dirty).toBe(true);
  await settle(() => editor.retry());
  expect(acquire).toHaveBeenCalledOnce();
  expect(editor.lane?.instances).toHaveLength(2);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  expect(session.getSnapshot().dirty).toBe(false);
});

it('retries an unadmitted choice and refuses all mutations while another editor action owns admission', async () => {
  const { choice, acquire } = setup();
  blocked = true;
  await settle(() => {
    editor.add(choice);
    editor.remove('first');
    editor.change('first', { start: 0 });
    editor.enabled(false);
  });
  expect(acquire).not.toHaveBeenCalled();
  expect(editor.lane?.enabled).toBe(true);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  blocked = false;
  acquire.mockRejectedValueOnce(new Error('Unavailable'));
  await settle(() => editor.add(choice));
  expect(editor.failure).toBe('acquisition');
  expect(editor.lane?.instances).toHaveLength(1);
  let retried: unknown;
  await settle(() => {
    retried = editor.retry();
  });
  expect(await retried).toBe(editor.lane?.instances[1]?.id);
  expect(editor.failure).toBeNull();
  expect(editor.lane?.instances).toHaveLength(2);
});

it('aborts a pending choice on actual unmount and ignores its late completion', async () => {
  const { choice, acquire, select } = setup();
  let release!: () => void;
  let signal!: AbortSignal;
  acquire.mockImplementationOnce(async (args) => {
    signal = args.signal;
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    args.signal.throwIfAborted();
    return 'late';
  });
  await settle(() => editor.add(choice));
  expect(editor.pending).toBe(true);
  await act(async () => root.unmount());
  expect(signal.aborted).toBe(true);
  await act(async () => {
    release();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(select).not.toHaveBeenCalled();
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
});

it('joins a same-turn field draft before explicit Save and reports its completion', async () => {
  const { save } = setup();
  await act(async () => {
    expect(editor.beginGesture('first')).toBe(true);
    editor.previewGesture({ controls: { title: 'Last typed title' } });
    await editor.flush();
    await session.saveBuffered();
  });
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.controls[
      'title'
    ]
  ).toBe('Last typed title');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  expect(save).toHaveBeenCalledOnce();
  expect(editor.previewLane).toEqual(editor.lane);
});

it('keeps Save behind held publication and retains the field draft after flush failure', async () => {
  const { save } = setup();
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  holdFlush = () => held;
  let saved = false;
  let saving: Promise<void> | undefined;
  await act(async () => {
    editor.beginGesture('first', 'field');
    editor.previewGesture({ controls: { title: 'Held title' } });
    saving = editor.flush().then(async () => {
      await session.saveBuffered();
      saved = true;
    });
    await Promise.resolve();
  });
  expect(saved).toBe(false);
  expect(save).not.toHaveBeenCalled();
  expect(editor.pending).toBe(false);
  expect(editor.hasPending()).toBe(true);
  await act(async () => {
    release?.();
    await saving;
  });
  expect(saved).toBe(true);
  expect(save).toHaveBeenCalledOnce();
  holdFlush = async () => {
    throw new Error('Synthetic write failure');
  };
  await act(async () => {
    editor.beginGesture('first');
    editor.previewGesture({ controls: { title: 'Recoverable title' } });
    await expect(editor.flush()).rejects.toThrow('Annotation draft was not committed.');
  });
  expect(editor.previewLane?.instances[0]?.controls['title']).toBe('Recoverable title');
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.controls[
      'title'
    ]
  ).toBe('Held title');
  expect(save).toHaveBeenCalledOnce();
  holdFlush = null;
  await act(async () => {
    await editor.flush();
    await session.saveBuffered();
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
});

it('retains a confirmed field in the buffer and retries the failed publication', async () => {
  const { admit } = setup(true);
  holdFlush = async () => {
    throw new Error('Synthetic field publication failure');
  };
  await act(async () => {
    expect(editor.beginGesture('first', 'field')).toBe(true);
    editor.previewGesture({ controls: { title: 'Confirmed field to retry' } });
    expect(await editor.commitGesture()).toBe(false);
  });
  expect(editor.gestureId).toBeNull();
  expect(editor.pending).toBe(false);
  expect(editor.hasPending()).toBe(true);
  expect(editor.failure).toBe('edit');
  expect(editor.lane?.instances[0]?.controls['title']).toBe('Confirmed field to retry');
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.controls[
      'title'
    ]
  ).toBeUndefined();

  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);

  holdFlush = null;
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
  await settle(() => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(admit).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(editor.hasPending()).toBe(false);
  expect(editor.failure).toBeNull();
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.controls[
      'title'
    ]
  ).toBe('Confirmed field to retry');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
});

it('does not acknowledge an old field write in a replacement editor', async () => {
  setup(true);
  const previous = session;
  const held = Promise.withResolvers<void>();
  holdFlush = () => held.promise;
  let late!: Promise<boolean>;
  await act(async () => {
    expect(editor.beginGesture('first', 'field')).toBe(true);
    editor.previewGesture({ controls: { title: 'Old editor title' } });
    late = editor.commitGesture();
  });
  expect(editor.lane?.instances[0]?.controls['title']).toBe('Old editor title');
  act(() => root.render(null));
  setup(true);
  holdFlush = null;

  await act(async () => {
    expect(editor.beginGesture('first', 'field')).toBe(true);
    editor.previewGesture({ controls: { title: 'Replacement title' } });
    expect(await editor.commitGesture()).toBe(true);
    held.resolve();
    expect(await late).toBe(false);
  });
  expect(editor.hasPending()).toBe(false);
  expect(editor.failure).toBeNull();
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.controls[
      'title'
    ]
  ).toBe('Replacement title');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await previous.dispose();
});

it('keeps the latest field edit when the user changes it again during publication', async () => {
  setup();
  const held = Promise.withResolvers<void>();
  holdFlush = () => held.promise;
  let first!: Promise<boolean>;
  let second!: Promise<boolean>;
  await act(async () => {
    expect(editor.beginGesture('first', 'field')).toBe(true);
    editor.previewGesture({ controls: { title: 'First edit' } });
    first = editor.commitGesture();
  });
  await act(async () => {
    expect(editor.beginGesture('first', 'field')).toBe(true);
    editor.previewGesture({ controls: { title: 'Latest edit' } });
    second = editor.commitGesture();
    held.resolve();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
  });
  expect(editor.hasPending()).toBe(false);
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.controls[
      'title'
    ]
  ).toBe('Latest edit');
});

it.each(['title first', 'rotation first', 'two text fields'] as const)(
  'keeps distinct fields after a held annotation publication with %s',
  async (order) => {
    setup();
    const held = Promise.withResolvers<void>();
    holdFlush = () => held.promise;
    const title = { controls: { title: 'Kept title' } };
    const rotation = { transform: { ...instance.transform, rotation: 0.5 } };
    const subtitle = { controls: { subtitle: 'Kept subtitle' } };
    const [initial, next] =
      order === 'title first'
        ? [title, rotation]
        : order === 'rotation first'
          ? [rotation, title]
          : [title, subtitle];
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    await act(async () => {
      expect(editor.beginGesture('first', 'field')).toBe(true);
      editor.previewGesture(initial);
      first = editor.commitGesture();
    });
    await act(async () => {
      expect(editor.beginGesture('first', 'field')).toBe(true);
      editor.previewGesture(next);
      second = editor.commitGesture();
      held.resolve();
      expect(await first).toBe(true);
      expect(await second).toBe(true);
    });
    expect(
      session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]
    ).toMatchObject({
      ...(order === 'two text fields'
        ? { controls: { ...title.controls, ...subtitle.controls } }
        : { ...title, ...rotation }),
    });
  }
);

it('keeps the next text draft visible after a preceding value reaches the optimistic lane', async () => {
  setup(true);
  const postStage = Promise.withResolvers<void>();
  holdFlush = () =>
    advanced.readCurrentContent().annotationEffects?.instances[0]?.controls['title'] ===
    'Submitted title'
      ? postStage.promise
      : Promise.resolve();
  let saving!: Promise<boolean>;
  await act(async () => {
    expect(editor.beginGesture('first', 'field')).toBe(true);
    editor.previewGesture({ controls: { title: 'Submitted title' } });
    saving = editor.commitGesture();
    await Promise.resolve();
  });
  expect(editor.lane?.instances[0]?.controls['title']).toBe('Submitted title');
  const input = host.querySelector('textarea')!;
  expect(input.value).toBe('Submitted title');
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(input, 'New live text');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(input.value).toBe('New live text');
  expect(editor.previewLane?.instances[0]?.controls['title']).toBe('New live text');
  await act(async () => {
    postStage.resolve();
    expect(await saving).toBe(true);
  });
});

it.each([true, false])(
  'keeps the confirmed value apart from later typing (Escape=%s)',
  async (escape) => {
    setup(true);
    const gate = Promise.withResolvers<void>();
    holdFlush = () => gate.promise;
    const type = (title: string) => {
      if (!editor.gestureId) expect(editor.beginGesture('first', 'field')).toBe(true);
      editor.previewGesture({ controls: { title } });
    };
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    await act(async () => {
      type('First accepted');
      first = editor.commitGesture();
    });
    await act(async () => {
      type('Second accepted');
      second = editor.commitGesture();
    });
    await act(async () => {
      type('Third draft');
      if (escape) editor.cancelGesture();
      gate.resolve();
      expect(await first).toBe(true);
      expect(await second).toBe(true);
    });
    expect(
      session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.controls[
        'title'
      ]
    ).toBe('Second accepted');
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
    expect(editor.previewLane?.instances[0]?.controls['title']).toBe(
      escape ? 'Second accepted' : 'Third draft'
    );
  }
);

it.each(['toggle', 'duplicate', 'delete'] as const)(
  'accepts the mounted inspector %s after a pending field write',
  async (action) => {
    setup(true);
    if (action === 'toggle') await settle(() => editor.change('first', { enabled: false }));
    const held = Promise.withResolvers<void>();
    holdFlush = () => held.promise;
    let publication!: Promise<boolean>;
    await act(async () => {
      expect(editor.beginGesture('first', 'field')).toBe(true);
      editor.previewGesture({ controls: { title: 'Confirmed title' } });
      publication = editor.commitGesture();
    });

    if (action === 'toggle') {
      const appearance = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
        (node) => node.getAttribute('aria-controls')?.endsWith('-sdk:appearance')
      );
      act(() => appearance?.click());
    }
    const button =
      action === 'toggle'
        ? (() => {
            const labelText = translate('gallery.videoReview.annotationEnabled');
            const group = [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')].find(
              (node) => {
                const labelledBy = node.getAttribute('aria-labelledby');
                const label = labelledBy
                  ? [...host.querySelectorAll<HTMLElement>('[id]')].find(
                      (element) => element.id === labelledBy
                    )?.textContent
                  : node.getAttribute('aria-label');
                return label === labelText;
              }
            );
            return (
              group?.querySelector<HTMLButtonElement>(
                `[role="radio"][aria-label="${translate('shared.ui.stateChoice.on')}"]`
              ) ?? null
            );
          })()
        : host.querySelector<HTMLButtonElement>(`[data-selection-action="${action}"]`);
    expect(button).not.toBeNull();
    if (action === 'toggle') expect(button!.getAttribute('aria-checked')).toBe('false');
    expect(button!.disabled).toBe(false);
    act(() => button!.click());
    expect(editor.lane?.instances).toHaveLength(1);

    await act(async () => {
      held.resolve();
      expect(await publication).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
    });
    const items = session.getSnapshot().document.advancedContent.annotationEffects?.instances;
    if (action === 'delete') {
      expect(items).toHaveLength(0);
      await act(async () => session.history('undo'));
      expect(editor.lane?.instances[0]?.controls['title']).toBe('Confirmed title');
    } else if (action === 'duplicate') {
      expect(items?.map((item) => item.controls['title'])).toEqual([
        'Confirmed title',
        'Confirmed title',
      ]);
    } else {
      expect(items).toMatchObject([{ enabled: true, controls: { title: 'Confirmed title' } }]);
      expect(host.textContent).not.toContain(translate('gallery.videoReview.annotationEnabled'));
    }
  }
);

it('protects the field on unload, retains cancelled edits and removes the guard on teardown', async () => {
  setup();
  act(() => {
    editor.beginGesture('first');
  });
  const unchanged = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unchanged);
  expect(unchanged.defaultPrevented).toBe(false);
  act(() => editor.previewGesture({ controls: { title: 'Unflushed title' } }));
  const changed = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(changed);
  expect(changed.defaultPrevented).toBe(true);
  expect(editor.previewLane?.instances[0]?.controls['title']).toBe('Unflushed title');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  act(() => root.render(null));
  const after = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(after);
  expect(after.defaultPrevented).toBe(false);
});

it('reports the actual draft lifetime synchronously for atomic idle selection admission', async () => {
  setup();
  expect(editor.hasPending()).toBe(false);
  act(() => {
    expect(editor.beginGesture('first')).toBe(true);
    expect(editor.hasPending()).toBe(true);
    editor.previewGesture({ controls: { title: 'Pending field' } });
    expect(editor.hasPending()).toBe(true);
    editor.cancelGesture();
    expect(editor.hasPending()).toBe(false);
  });
  await act(async () => {
    await editor.flush();
  });
  expect(editor.hasPending()).toBe(false);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
});

it('retries the retained live field before clearing a completed edit failure', async () => {
  setup();
  holdFlush = async () => {
    throw new Error('Held field save failed.');
  };
  act(() => {
    editor.beginGesture('first');
    editor.previewGesture({ controls: { title: 'Recovered field' } });
  });
  await settle(() => editor.commitGesture());
  expect(editor.failure).toBe('edit');
  expect(editor.gestureId).toBe('first');
  expect(editor.previewLane?.instances[0]?.controls['title']).toBe('Recovered field');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  holdFlush = null;
  await settle(() => editor.retry());
  expect(editor.failure).toBeNull();
  expect(editor.gestureId).toBeNull();
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.controls[
      'title'
    ]
  ).toBe('Recovered field');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
});

it('commits exact inspector edits once, restores Undo/Redo and cancels without history', async () => {
  const { save } = setup(true);
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-placement"]')!.click()
  );
  const field = () =>
    host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('gallery.videoReview.annotationX')}"]`
    )!;
  const press = (key: string) =>
    field().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }));
  const propose = (value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  };
  act(() => {
    field().focus();
    propose('25');
    propose('30');
  });
  expect(field().value).toBe('30');
  expect(editor.previewLane?.instances[0]?.transform.x).toBe(0.2);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  await settle(() => press('Enter'));
  expect(editor.previewLane?.instances[0]?.transform.x).toBe(0.3);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await act(async () => session.history('undo'));
  expect(field().value).toBe('20');
  await act(async () => session.history('redo'));
  expect(field().value).toBe('30');
  act(() => {
    field().focus();
    propose('40');
    press('Escape');
  });
  expect(field().value).toBe('30');
  expect(editor.gestureId).toBeNull();
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await settle(() => press('Enter'));
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  expect(save).not.toHaveBeenCalled();
});

it('derives preset presentation through canonical history, rejected edits and persisted reopen', async () => {
  const theme = { id: 'midnight', label: { en: 'Midnight' } };
  const preset = {
    id: 'blue',
    label: { en: 'Blue' },
    theme,
    style: { id: 'blue', label: { en: 'Blue' } },
    values: { accent: '#73acff' },
  };
  const presetSource = JSON.stringify({
    ...readReviewAnnotationEffectDocument(source),
    controlPresets: [
      {
        id: 'amber',
        label: { en: 'Amber' },
        theme,
        style: { id: 'amber', label: { en: 'Amber' } },
        values: { accent: '#F2B705' },
      },
      preset,
    ],
    defaultControlPresetId: 'amber',
  });
  const { save, render } = setup(true, false, prepareAnimationFixture(presetSource).snapshot);
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-sdk:appearance"]')!.click()
  );
  const label = () =>
    host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.annotationPresets')}"]`
    )!.textContent;
  const before = label();
  await settle(() => editor.change('first', { controls: { ...preset.values } }));
  const accepted = label();
  expect(accepted).not.toBe(before);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await act(async () => session.history('undo'));
  expect(label()).toBe(before);
  await act(async () => session.history('redo'));
  expect(label()).toBe(accepted);
  await settle(() => editor.change('first', { controls: { unknown: 1 } }));
  expect(editor.failure).toBe('invalid');
  expect(label()).toBe(accepted);
  await act(async () => session.saveBuffered());
  const stored = save.mock.lastCall![0].workspace;
  const reopened = createVideoReviewSession({
    workspace: parseVideoWorkspace(stored)!,
    draft: null,
  });
  expect(
    reopened.getSnapshot().document.advancedContent.annotationEffects?.instances[0]?.controls
  ).toEqual(preset.values);
  const previous = session;
  await act(async () => {
    session = reopened;
    render();
  });
  expect(label()).toBe(accepted);
  await previous.dispose();
});

it('keeps a placement edit made after switching attachment during a held field write', async () => {
  setup(true);
  const { createReviewAnnotationGeometry } = await import('./annotation-effects-geometry');
  act(() =>
    editor.setGeometry(
      createReviewAnnotationGeometry({
        source: { width: 640, height: 360 },
        output: { width: 1280, height: 720 },
        camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
        background: { enabled: false },
      })
    )
  );
  const hold = Promise.withResolvers<void>();
  holdFlush = () => hold.promise;
  let first!: Promise<boolean>;
  await act(async () => {
    expect(editor.beginGesture('first', 'field')).toBe(true);
    editor.previewGesture({ controls: { title: 'Accepted title' } });
    first = editor.commitGesture();
  });
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-placement"]')!.click()
  );
  const trigger = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('gallery.videoReview.annotationAttachment')}"]`
  )!;
  await act(async () => {
    trigger.click();
    await vi.advanceTimersByTimeAsync(16);
  });
  const option = [...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (node) =>
      node.textContent?.includes(translate('gallery.videoReview.annotationViewportAttachment'))
  )!;
  await settle(() => option.click());
  expect(editor.lane?.instances[0]?.attachment).toBe('viewport');
  const rotation = host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.annotationRotation')}"]`
  )!;
  act(() => {
    rotation.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(rotation, '35');
    rotation.dispatchEvent(new Event('input', { bubbles: true }));
    rotation.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
  });
  await act(async () => {
    hold.resolve();
    expect(await first).toBe(true);
  });
  const accepted = session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]!;
  expect(accepted.attachment).toBe('viewport');
  expect(accepted.controls['title']).toBe('Accepted title');
  expect(accepted.transform.rotation).toBeCloseTo((35 * Math.PI) / 180, 10);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(3);
});

it('switches attachment with current perspective geometry, no root update and one restorable edit', async () => {
  const { save, render, renders } = setup(true);
  const { createReviewAnnotationGeometry, convertReviewAnnotationAttachment } =
    await import('./annotation-effects-geometry');
  const { quickEditSpatialTargetCamera } =
    await import('../../features/video/review/advanced/spatial');
  const { DEFAULT_CAMERA_PERSPECTIVE: DEFAULT_QUICK_EDIT_PERSPECTIVE } =
    await import('../../features/video/project/motion/spatial');
  const { createQuickEditZoomRegion } = await import('../../features/video/review/advanced/zoom');
  const region = {
    ...createQuickEditZoomRegion({ id: 'tilt', at: 0, duration: 4 }),
    transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: -45 },
  };
  const geometry = createReviewAnnotationGeometry({
    source: { width: 640, height: 360 },
    output: { width: 1280, height: 720 },
    camera: quickEditSpatialTargetCamera(region),
    background: { enabled: false },
  })!;
  const count = renders.mock.calls.length;
  act(() =>
    editor.setGeometry(
      createReviewAnnotationGeometry({
        source: { width: 640, height: 360 },
        output: { width: 1280, height: 720 },
        camera: { scale: 1, centerX: 0.2, centerY: 0.3 },
        background: { enabled: false },
      })
    )
  );
  act(() => editor.setGeometry(geometry));
  expect(renders).toHaveBeenCalledTimes(count);
  const before = structuredClone(
    session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]!
  );
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-placement"]')!.click()
  );
  const trigger = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('gallery.videoReview.annotationAttachment')}"]`
  )!;
  await act(async () => {
    trigger.click();
    await vi.advanceTimersByTimeAsync(16);
  });
  const option = [...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (node) =>
      node.textContent?.includes(translate('gallery.videoReview.annotationViewportAttachment'))
  )!;
  expect(option.disabled).toBe(false);
  await settle(() => option.click());
  const after = session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]!;
  expect(after.attachment).toBe('viewport');
  expect(after.transform).toEqual(
    convertReviewAnnotationAttachment(before, 'viewport', geometry)!.transform
  );
  expect(after).toMatchObject({
    id: before.id,
    snapshotId: before.snapshotId,
    start: before.start,
    end: before.end,
    controls: before.controls,
    order: before.order,
  });
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await act(async () => session.history('undo'));
  expect(session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]).toEqual(
    before
  );
  await act(async () => session.history('redo'));
  expect(session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]).toEqual(
    after
  );
  await act(async () => {
    trigger.click();
    await vi.advanceTimersByTimeAsync(16);
  });
  const contentOption = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'),
  ].find((node) =>
    node.textContent?.includes(translate('gallery.videoReview.annotationContentAttachment'))
  )!;
  expect(contentOption.disabled).toBe(false);
  await settle(() => contentOption.click());
  const back = session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]!;
  expect(back.attachment).toBe('content');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
  await act(async () => session.history('undo'));
  expect(session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]).toEqual(
    after
  );
  await act(async () => session.history('redo'));
  expect(session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]).toEqual(
    back
  );
  await act(async () => session.saveBuffered());
  const stored = save.mock.lastCall![0].workspace;
  const reopened = createVideoReviewSession({
    workspace: parseVideoWorkspace(stored)!,
    draft: null,
  });
  expect(reopened.getSnapshot().document.advancedContent.annotationEffects!.instances[0]).toEqual(
    back
  );
  const previous = session;
  await act(async () => {
    session = reopened;
    render();
  });
  expect(
    host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.annotationAttachment')}"]`
    )!.textContent
  ).toContain(translate('gallery.videoReview.annotationContentAttachment'));
  await previous.dispose();
});

it('retains picked alpha through actual Apply, canonical Undo/Redo and persisted reopen', async () => {
  const { save } = setup(true);
  const { parseColor } = await import('@sniptale/foundation/color');
  const { getCurrentLocale } = await import('../../platform/i18n');
  const { resolveEffectLocaleText } = await import('@sniptale/runtime-contracts/effect-controls');
  const definition = readReviewAnnotationEffectDocument(source)!;
  const control = definition.controls.find((item) => item.id === 'accent')!;
  const label = resolveEffectLocaleText(control.label, getCurrentLocale());
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-sdk:appearance"]')!.click()
  );
  const row = [
    ...host.querySelectorAll<HTMLElement>('[data-ui="shared.ui.compact-inspector.color-field"]'),
  ].find((node) => node.querySelector(`[title="${label}"]`))!;
  await act(async () => {
    row
      .querySelector<HTMLButtonElement>('[data-ui="shared.ui.color-selector.trigger"] button')!
      .click();
    await vi.advanceTimersByTimeAsync(16);
  });
  const input = document.body.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('shared.ui.colorSelectorHex')}"]`
  )!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      '#4488cc80'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const apply = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === translate('shared.ui.colorSelectorApply')
  )!;
  await settle(() => apply.click());
  const after = session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]!;
  const ink = after.controls['accent'];
  if (typeof ink !== 'string') throw new Error('Accepted ink is absent');
  expect(parseColor(ink)).toMatchObject({ red: 68, green: 136, blue: 204 });
  expect(parseColor(ink)!.alpha).toBeCloseTo(128 / 255, 2);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await act(async () => session.history('undo'));
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]!.controls
  ).toEqual({});
  await act(async () => session.history('redo'));
  expect(session.getSnapshot().document.advancedContent.annotationEffects!.instances[0]).toEqual(
    after
  );
  await act(async () => session.saveBuffered());
  const reopened = createVideoReviewSession({
    workspace: parseVideoWorkspace(save.mock.lastCall![0].workspace)!,
    draft: null,
  });
  expect(reopened.getSnapshot().document.advancedContent.annotationEffects!.instances[0]).toEqual(
    after
  );
  await reopened.dispose();
});

it('does not schedule another editor render when the stage reports equal geometry', async () => {
  const { renders, save } = setup();
  const { createReviewAnnotationGeometry } = await import('./annotation-effects-geometry');
  const geometry = createReviewAnnotationGeometry({
    source: { width: 640, height: 360 },
    output: { width: 640, height: 360 },
    background: { enabled: false },
    camera: { scale: 2, centerX: 0.4, centerY: 0.3 },
  });
  expect(geometry).not.toBeNull();
  act(() => editor.setGeometry(geometry));
  const count = renders.mock.calls.length;
  for (let i = 0; i < 80; i++) act(() => editor.setGeometry(structuredClone(geometry)));
  expect(renders).toHaveBeenCalledTimes(count);
  expect(editor.geometry.read()).toEqual(geometry);
  expect(save).not.toHaveBeenCalled();
});

it.each([false, true])(
  'keeps changing presented camera geometry outside the root owner with inspector=%s',
  async (inspect) => {
    const { renders, save } = setup(inspect);
    const { createReviewAnnotationGeometry } = await import('./annotation-effects-geometry');
    const count = renders.mock.calls.length;
    for (const centerX of [0.3, 0.4, 0.6, 0.7]) {
      const geometry = createReviewAnnotationGeometry({
        source: { width: 640, height: 360 },
        output: { width: 640, height: 360 },
        background: { enabled: false },
        camera: { scale: 2, centerX, centerY: 0.3 },
      });
      act(() => editor.setGeometry(geometry));
    }
    expect(renders).toHaveBeenCalledTimes(count);
    expect(save).not.toHaveBeenCalled();
  }
);

it('publishes changed geometry and readmits the same geometry after a session reset', async () => {
  const { render } = setup();
  const { createReviewAnnotationGeometry } = await import('./annotation-effects-geometry');
  const geometry = (centerX: number) =>
    createReviewAnnotationGeometry({
      source: { width: 640, height: 360 },
      output: { width: 640, height: 360 },
      background: { enabled: false },
      camera: { scale: 2, centerX, centerY: 0.3 },
    });
  const first = geometry(0.4),
    changed = geometry(0.6);
  act(() => {
    editor.setGeometry(first);
    editor.setGeometry(changed);
  });
  expect(editor.geometry.read()).toEqual(changed);
  act(() => {
    editor.setGeometry(first);
    editor.setGeometry(changed);
    editor.setGeometry(null);
  });
  expect(editor.geometry.read()).toBeNull();
  act(() => editor.setGeometry(changed));
  expect(editor.geometry.read()).toEqual(changed);
  const previous = session;
  const previousGeometry = editor.geometry;
  const previousReport = editor.setGeometry;
  session = createVideoReviewSession(previous.getSnapshot().snapshot);
  session.setAutosaveEnabled(false);
  act(render);
  expect(editor.geometry).not.toBe(previousGeometry);
  expect(editor.geometry.read()).toBeNull();
  act(() => previousReport(changed));
  expect(editor.geometry.read()).toBeNull();
  act(() => editor.setGeometry(changed));
  expect(editor.geometry.read()).toEqual(changed);
  await previous.dispose();
});

it('keeps cached geometry snapshots equal and detaches local subscribers without root work', async () => {
  const { renders, render } = setup();
  const { createReviewAnnotationGeometry } = await import('./annotation-effects-geometry');
  const next = createReviewAnnotationGeometry({
    source: { width: 640, height: 360 },
    output: { width: 640, height: 360 },
    background: { enabled: false },
    camera: { scale: 2, centerX: 0.3, centerY: 0.4 },
  });
  const port = editor.geometry;
  const listener = vi.fn();
  const unsubscribe = port.subscribe(listener);
  const count = renders.mock.calls.length;
  act(() => editor.setGeometry(next));
  const accepted = port.read();
  act(() => editor.setGeometry(structuredClone(next)));
  expect(port.read()).toBe(accepted);
  expect(listener).toHaveBeenCalledOnce();
  expect(renders).toHaveBeenCalledTimes(count);
  unsubscribe();
  act(() => editor.setGeometry(null));
  expect(port.read()).toBeNull();
  expect(listener).toHaveBeenCalledOnce();
  act(render);
  expect(editor.geometry).toBe(port);
});

it.each([true, false])(
  'guards captured temporal attachment after acquisition await (changesMap=%s)',
  async (changesMap) => {
    const { acquire, choice, commands, select } = setup(false, true);
    const cut = {
      id: 'pending-cut',
      kind: 'cut' as const,
      start: 3,
      end: 4,
      requestedStart: 3,
      requestedEnd: 4,
    };
    await act(async () =>
      session.commit({ id: 'add-cut', at: 1, target: 'edit', before: null, after: cut })
    );
    const context = commands!.capture()!;
    expect(context).not.toBeNull();
    const implementation = acquire.getMockImplementation()!;
    let reportReached!: () => void;
    let resume!: () => void;
    const reached = new Promise<void>((resolve) => {
      reportReached = resolve;
    });
    const held = new Promise<void>((resolve) => {
      resume = resolve;
    });
    acquire.mockImplementationOnce(async (...args) => {
      reportReached();
      await held;
      return implementation(...args);
    });
    const apply = vi.spyOn(session, 'applyAnnotationEffect');
    let pending!: Promise<string | null>;
    let id: string | null = null;
    try {
      await act(async () => {
        pending = editor.add({ ...choice, timeDomain: 'result' }, context);
        await reached;
        await session.commit({
          id: 'change-cut',
          at: 2,
          target: 'edit',
          before: cut,
          after: { ...cut, requestedStart: 2.5, ...(changesMap ? { start: 2.5 } : {}) },
        });
        expect(commands!.isCurrent(context, 'temporal')).toBe(!changesMap);
        resume();
        id = await pending;
      });
      expect(acquire.mock.calls[0]![0].assertCurrentTarget).toBeTypeOf('function');
      if (changesMap) {
        expect(id).toBeNull();
        expect(apply).not.toHaveBeenCalled();
        expect(select).not.toHaveBeenCalled();
        expect(editor.lane?.instances.map((item) => item.id)).toEqual(['first']);
        expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
      } else {
        expect(id).not.toBeNull();
        expect(apply).toHaveBeenCalledOnce();
        expect(select).toHaveBeenCalledWith({ kind: 'annotation-effect', id }, context, {
          kind: 'preserve',
        });
        expect(editor.lane?.instances.map((item) => item.id)).toEqual(['first', id]);
        expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(3);
      }
      expect(editor.pending).toBe(false);
    } finally {
      resume();
      await pending;
      apply.mockRestore();
    }
  }
);

it('keeps an editable text clip with its identity after refusal and saves it once on retry', async () => {
  const { commands, save, select, acquire } = setup(false, true);
  const context = commands!.capture();
  if (!context) throw new Error('Text insertion command unavailable');
  await act(async () => {
    expect(await editor.addText({ start: 0.5, end: 3.5 }, 'Title', context)).toBe(true);
  });
  const title = editor.lane?.textClips?.[0];
  if (!title) throw new Error('Native text was not accepted locally');
  expect(title).toMatchObject({ start: 0.5, end: 3.5, order: 1 });
  expect(select).toHaveBeenCalledWith({ kind: 'annotation-effect', id: title.id }, context, {
    kind: 'preserve',
  });
  expect(acquire).not.toHaveBeenCalled();
  save.mockRejectedValueOnce(new DOMException('Workspace full', 'QuotaExceededError'));
  await act(async () => {
    await expect(session.saveBuffered()).rejects.toMatchObject({ name: 'QuotaExceededError' });
  });
  expect(editor.lane?.textClips).toEqual([title]);
  await settle(() =>
    editor.changeText(title.id, (clip) => ({
      ...clip,
      text: 'After refusal',
      attachment: 'content',
      exit: { ...clip.exit, preset: 'blur' },
    }))
  );
  await act(async () => {
    const saved = await session.saveBuffered();
    expect(saved.workspace.history).toHaveLength(2);
  });
  expect(editor.lane?.textClips).toMatchObject([
    { id: title.id, text: 'After refusal', attachment: 'content', exit: { preset: 'blur' } },
  ]);
  expect(editor.lane?.instances).toEqual([instance]);
});

it.each(['package', 'duplicate', 'text'] as const)(
  'appends %s after restoring the largest valid text stacking order',
  async (kind) => {
    const { commands, choice } = setup(false, true);
    const { createReviewAnnotationTextClip } =
      await import('../../features/video/review/annotation-effects/text-animation');
    const retained = createReviewAnnotationTextClip(
      'retained',
      'Retained title',
      0.5,
      2,
      Number.MAX_SAFE_INTEGER
    );
    await act(async () => {
      advanced.setAnnotationEffects((lane) => lane && { ...lane, textClips: [retained] });
      await advanced.flush();
      await session.saveBuffered();
    });
    expect(editor.lane?.textClips?.[0]).toEqual(retained);
    if (kind === 'duplicate') {
      await settle(() => editor.duplicate(retained.id));
    } else {
      const context = commands!.capture();
      if (!context) throw new Error('Annotation command unavailable');
      await act(async () => {
        if (kind === 'package') expect(await editor.add(choice, context)).toBeTruthy();
        else expect(await editor.addText({ start: 1, end: 2 }, 'New title', context)).toBe(true);
      });
    }
    const lane = session.getSnapshot().document.advancedContent.annotationEffects!;
    const stacked = [...lane.instances, ...(lane.textClips ?? [])].sort(
      (a, b) => a.order - b.order
    );
    expect(stacked.map(({ order }) => order)).toEqual([0, 1, 2]);
    expect(stacked.slice(0, 2).map(({ id }) => id)).toEqual([instance.id, retained.id]);
  }
);

it('retries a staged native placement after refusal without keeping a stale gesture or repeating history', async () => {
  const { save } = setup();
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const title = createReviewAnnotationTextClip('title', 'Hold', 0, 2, 1);
  await act(async () => {
    advanced.setAnnotationEffects((lane) => lane && { ...lane, textClips: [title] });
    await advanced.flush();
    await session.saveBuffered();
    session.setAutosaveEnabled(true);
  });
  const moved = { ...title.transform, x: 0.4 };
  holdFlush = async () => {
    throw new Error('Placement publication refused');
  };
  await act(async () => {
    expect(editor.beginGesture(title.id)).toBe(true);
    editor.previewGesture({ transform: moved });
    expect(await editor.commitGesture()).toBe(false);
  });
  expect(editor.gestureId).toBeNull();
  expect(editor.failure).toBe('edit');
  expect(editor.lane?.textClips?.[0]?.transform).toEqual(moved);
  holdFlush = null;
  await settle(() => editor.retry());
  expect(editor.hasPending()).toBe(false);
  expect(editor.failure).toBeNull();
  expect(
    session.getSnapshot().document.advancedContent.annotationEffects?.textClips?.[0]?.transform
  ).toEqual(moved);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
  await act(async () => session.saveBuffered());
  expect(parseVideoWorkspace(save.mock.lastCall?.[0].workspace)?.history).toHaveLength(2);
  act(() => {
    expect(editor.beginGesture(title.id)).toBe(true);
    editor.cancelGesture();
  });
});

it('forwards owner capture receipts on admitted text mutations and equality no-ops, never on refusal', async () => {
  setup();
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const title = createReviewAnnotationTextClip('title', 'Receipt', 0, 2, 1);
  await act(async () => {
    advanced.setAnnotationEffects((lane) => lane && { ...lane, textClips: [title] }, true);
    await advanced.flush();
  });
  const baseOpId = session.getSnapshot().snapshot.workspace.history[0]?.id;
  expect(baseOpId).toBeTruthy();

  // Refused when not allowed: onAdmitted must not be invoked.
  const refusedAdmit = vi.fn();
  blocked = true;
  await settle(() =>
    editor.changeText(title.id, (clip) => ({ ...clip, text: 'Blocked' }), refusedAdmit)
  );
  expect(refusedAdmit).not.toHaveBeenCalled();
  blocked = false;

  // Equality no-op on committed state: invokes onAdmitted with already-accepted checkpoint, no new op.
  const noopAdmit = vi.fn();
  await settle(() => editor.changeText(title.id, (clip) => ({ ...clip }), noopAdmit));
  expect(noopAdmit).toHaveBeenCalledTimes(1);
  expect(noopAdmit.mock.calls[0]?.[0]?.readOutcome()).toEqual({
    status: 'accepted',
    checkpoint: baseOpId,
  });
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);

  // Held mutation + equality no-op share the exact same pending receipt, which settles on publish.
  const gate = Promise.withResolvers<void>();
  holdFlush = () => gate.promise;
  const stagedAdmit = vi.fn();
  const heldNoopAdmit = vi.fn();
  act(() => {
    editor.changeText(title.id, (clip) => ({ ...clip, text: 'Updated' }), stagedAdmit);
    editor.changeText(title.id, (clip) => ({ ...clip }), heldNoopAdmit);
  });
  expect(stagedAdmit).toHaveBeenCalledTimes(1);
  expect(heldNoopAdmit).toHaveBeenCalledTimes(1);
  const receipt = stagedAdmit.mock.calls[0]?.[0];
  expect(heldNoopAdmit.mock.calls[0]?.[0]).toBe(receipt);
  expect(receipt?.readOutcome()).toBeNull();

  holdFlush = null;
  await settle(() => gate.resolve());
  const secondOpId = session.getSnapshot().snapshot.workspace.history[1]?.id;
  expect(secondOpId).toBeTruthy();
  expect(receipt?.readOutcome()).toEqual({ status: 'accepted', checkpoint: secondOpId });
});

it('keeps annotation timeline drag pointermove previews out of parent editor rerenders until commit', async () => {
  const { renders } = setup();
  const { ReviewAnnotationEffectsTrack } = await import('./annotation-effects-track');
  const laneHost = document.createElement('div');
  document.body.append(laneHost);
  const laneRoot = createRoot(laneHost);
  let now = 1000;
  const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    act(() => {
      laneRoot.render(
        <ReviewAnnotationEffectsTrack
          instances={editor.lane?.instances ?? []}
          snapshots={[snapshot]}
          duration={4}
          time={0}
          enabled={editor.lane?.enabled !== false}
          busy={false}
          selectedId="first"
          snapTimes={[]}
          onEnabled={editor.enabled}
          onSelect={vi.fn()}
          onBegin={editor.beginGesture}
          onPreview={editor.previewGesture}
          onCommit={() => {
            void editor.commitGesture();
          }}
          onCancel={editor.cancelGesture}
        />
      );
    });
    const lane = laneHost.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.annotationEffectsLane"]'
    )!;
    const item = laneHost.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 36));
    Object.assign(item, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        clientX,
        button: 0,
        altKey: true,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };

    act(() => {
      item.dispatchEvent(pointer('pointerdown', 100));
    });
    renders.mockClear();
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;

    // Baseline before fix: each pointermove calls onPreview -> editor.previewGesture({ start, end })
    // which calls setGesture(next) in useReviewAnnotationEffects, triggering 1 parent editor render per move (6 total).
    for (const x of [110, 120, 130, 140, 150, 160]) {
      act(() => {
        item.dispatchEvent(pointer('pointermove', x));
      });
    }
    const moveRenders = renders.mock.calls.length;

    await settle(() => {
      item.dispatchEvent(pointer('pointerup', 160));
    });
    expect(editor.lane?.instances[0]?.start).toBeCloseTo(1.6);
    expect(editor.lane?.instances[0]?.end).toBeCloseTo(3.6);
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    expect(moveRenders).toBe(0);
  } finally {
    nowSpy.mockRestore();
    await act(async () => laneRoot.unmount());
    laneHost.remove();
  }
});

it.each(['escape', 'pointercancel'] as const)(
  'updates clip geometry live during annotation drag and cancels cleanly on %s without parent rerenders',
  async (cancelKind) => {
    const { renders } = setup();
    const { ReviewAnnotationEffectsTrack } = await import('./annotation-effects-track');
    const laneHost = document.createElement('div');
    document.body.append(laneHost);
    const laneRoot = createRoot(laneHost);
    let now = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      act(() => {
        laneRoot.render(
          <ReviewAnnotationEffectsTrack
            instances={editor.lane?.instances ?? []}
            snapshots={[snapshot]}
            duration={4}
            time={0}
            enabled={editor.lane?.enabled !== false}
            busy={false}
            selectedId="first"
            snapTimes={[]}
            onEnabled={editor.enabled}
            onSelect={vi.fn()}
            onBegin={editor.beginGesture}
            onPreview={editor.previewGesture}
            onCommit={() => {
              void editor.commitGesture();
            }}
            onCancel={editor.cancelGesture}
          />
        );
      });
      const lane = laneHost.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.annotationEffectsLane"]'
      )!;
      const item = laneHost.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 36));
      const releasePointerCapture = vi.fn();
      Object.assign(item, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture,
      });
      const pointer = (type: string, clientX: number) => {
        const event = new MouseEvent(type, {
          bubbles: true,
          clientX,
          button: 0,
          altKey: true,
        });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        return event;
      };

      expect(item.style.left).toBe('25%');
      act(() => {
        item.dispatchEvent(pointer('pointerdown', 100));
      });
      renders.mockClear();
      now += REVIEW_TIMELINE_DRAG_HOLD_MS;

      for (const x of [120, 140, 160]) {
        act(() => {
          item.dispatchEvent(pointer('pointermove', x));
        });
      }
      expect(item.style.left).toBe('40%');
      expect(renders).not.toHaveBeenCalled();

      act(() => {
        if (cancelKind === 'escape') {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        } else {
          item.dispatchEvent(pointer('pointercancel', 160));
        }
      });
      expect(item.style.left).toBe('25%');
      expect(editor.gestureId).toBeNull();
      expect(editor.hasPending()).toBe(false);
      expect(releasePointerCapture).toHaveBeenCalledWith(1);

      await settle(() => {
        item.dispatchEvent(pointer('pointerup', 160));
      });
      expect(editor.lane?.instances[0]?.start).toBe(1);
      expect(editor.lane?.instances[0]?.end).toBe(3);
      expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    } finally {
      nowSpy.mockRestore();
      await act(async () => laneRoot.unmount());
      laneHost.remove();
    }
  }
);

it('handles phase tempo preview, cancel, history commit, undo/redo, and retry', async () => {
  setup(true);
  const openAnimationTab = () => {
    const tab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((node) =>
      node.getAttribute('aria-controls')?.endsWith('-sdk:animation')
    );
    if (tab) act(() => tab.click());
  };
  const phaseInput = (phase: 'enter' | 'hold' | 'exit') => {
    openAnimationTab();
    const row = host.querySelector<HTMLElement>(`[data-annotation-phase-tempo="${phase}"]`);
    expect(row, `Missing phase tempo row for ${phase}`).not.toBeNull();
    const field = row!.querySelector<HTMLInputElement>('input:not([type="range"])');
    if (!field) throw new Error(`Missing numeric input for phase ${phase}`);
    return field;
  };
  const setFieldValue = (field: HTMLInputElement, value: string) => {
    act(() => {
      field.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (!setter) throw new Error('Missing native input value setter');
      setter.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const readCommittedPhaseTempo = () =>
    (
      session.getSnapshot().document.advancedContent.annotationEffects?.instances[0] as
        | { phaseTempo?: { enter?: number; hold?: number; exit?: number } }
        | undefined
    )?.phaseTempo;
  const readPreviewPhaseTempo = () =>
    (
      editor.previewLane?.instances[0] as
        | { phaseTempo?: { enter?: number; hold?: number; exit?: number } }
        | undefined
    )?.phaseTempo;

  // 1. Live dial slider gesture preview + Escape cancel keeps history clean and restores baseline.
  const enterField = phaseInput('enter');
  const enterRange = host.querySelector<HTMLInputElement>(
    '[data-annotation-phase-tempo="enter"] input[type="range"]'
  );
  expect(enterRange).not.toBeNull();
  const pointerDown = new MouseEvent('pointerdown', { bubbles: true, button: 0 });
  Object.defineProperty(pointerDown, 'pointerId', { value: 1 });
  act(() => {
    enterRange!.dispatchEvent(pointerDown);
  });
  setFieldValue(enterRange!, '1.05');
  expect(readPreviewPhaseTempo()).toEqual({ enter: 1.05 });
  expect(readCommittedPhaseTempo()).toBeUndefined();
  expect(editor.gestureId).toBe('first');
  expect(editor.hasPending()).toBe(true);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  expect(readPreviewPhaseTempo()).toBeUndefined();
  expect(editor.gestureId).toBeNull();
  expect(editor.hasPending()).toBe(false);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);

  // Draft text entry cancelled with Escape reverts locally without starting a gesture or history.
  setFieldValue(enterField, '2');
  expect(readPreviewPhaseTempo()).toBeUndefined();
  act(() => {
    enterField.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(enterField.value).toBe('1');
  expect(readCommittedPhaseTempo()).toBeUndefined();
  expect(editor.gestureId).toBeNull();
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);

  // 2. Commit records one history entry without stretching clip bounds, and supports undo/redo.
  setFieldValue(phaseInput('enter'), '2');
  await settle(() => {
    phaseInput('enter').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );
  });
  expect(readCommittedPhaseTempo()).toEqual({ enter: 2 });
  expect(editor.lane?.instances[0]?.start).toBe(1);
  expect(editor.lane?.instances[0]?.end).toBe(3);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await act(async () => session.history('undo'));
  expect(readCommittedPhaseTempo()).toBeUndefined();
  await act(async () => session.history('redo'));
  expect(readCommittedPhaseTempo()).toEqual({ enter: 2 });

  // 3. Returning to default 1 omits phaseTempo from committed state.
  setFieldValue(phaseInput('enter'), '1');
  await settle(() => {
    phaseInput('enter').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );
  });
  expect(readCommittedPhaseTempo()).toBeUndefined();
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);

  // 4. Publication failure retains optimistic draft and recovers on retry without duplicating history.
  holdFlush = async () => {
    throw new Error('Synthetic phase tempo publication failure');
  };
  setFieldValue(phaseInput('exit'), '0.5');
  await settle(() => {
    phaseInput('exit').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(editor.failure).toBe('edit');
  expect(editor.hasPending()).toBe(true);
  expect(
    (editor.lane?.instances[0] as { phaseTempo?: { exit?: number } } | undefined)?.phaseTempo
  ).toEqual({ exit: 0.5 });
  expect(readCommittedPhaseTempo()).toBeUndefined();
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);

  holdFlush = null;
  await settle(() => editor.retry());
  expect(editor.failure).toBeNull();
  expect(editor.hasPending()).toBe(false);
  expect(readCommittedPhaseTempo()).toEqual({ exit: 0.5 });
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(3);

  // 5. Invalid phaseTempo patches are refused before poisoning the content buffer or history.
  for (const badTempo of [{ enter: 0.1 }, { hold: 5 }, { exit: Number.NaN }]) {
    await settle(() =>
      editor.change('first', { phaseTempo: badTempo } as Partial<ReviewAnnotationEffect>)
    );
    expect(editor.failure).toBe('invalid');
  }
  expect(advanced.pending).toBe(false);
  expect(readCommittedPhaseTempo()).toEqual({ exit: 0.5 });
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(3);
});

it('coalesces addText, duplicate, and remove bursts until idle with separate undo', async () => {
  const { commands, save } = setup(false, true, snapshot, true);
  session.setAutosaveEnabled(true);
  const context = commands!.capture();
  if (!context) throw new Error('Text insertion command unavailable');

  await act(async () => {
    expect(await editor.addText({ start: 0.5, end: 2.5 }, 'Burst title', context)).toBe(true);
  });
  const addedTextId = editor.lane?.textClips?.[0]?.id;
  if (!addedTextId) throw new Error('Added text clip is missing');
  await act(async () => vi.advanceTimersByTimeAsync(200));

  await settle(() => editor.duplicate('first'));
  const duplicatedId = editor.lane?.instances[1]?.id;
  if (!duplicatedId) throw new Error('Duplicated annotation is missing');
  await act(async () => vi.advanceTimersByTimeAsync(200));

  await settle(() => editor.remove(duplicatedId));

  expect(save).toHaveBeenCalledTimes(0);
  expect(session.getSnapshot().dirty).toBe(true);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(3);
  expect(editor.lane?.instances.map((item) => item.id)).toEqual(['first']);
  expect(editor.lane?.textClips?.map((clip) => clip.id)).toEqual([addedTextId]);

  await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1));
  expect(save).toHaveBeenCalledTimes(0);

  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(save).toHaveBeenCalledTimes(1);
  expect(session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  const published = parseVideoWorkspace(save.mock.lastCall?.[0].workspace);
  expect(published?.history).toHaveLength(3);
  expect(published?.cursor).toBe(3);

  session.setAutosaveEnabled(false);
  await act(async () => session.history('undo'));
  expect(editor.lane?.instances.map((item) => item.id)).toEqual(['first', duplicatedId]);
  expect(editor.lane?.textClips?.map((clip) => clip.id)).toEqual([addedTextId]);

  await act(async () => session.history('undo'));
  expect(editor.lane?.instances.map((item) => item.id)).toEqual(['first']);
  expect(editor.lane?.textClips?.map((clip) => clip.id)).toEqual([addedTextId]);

  await act(async () => session.history('undo'));
  expect(editor.lane?.instances.map((item) => item.id)).toEqual(['first']);
  expect(editor.lane?.textClips ?? []).toHaveLength(0);
  expect(save).toHaveBeenCalledTimes(1);
});

it('retains previewLane object identity across unrelated rerenders during an active field gesture', () => {
  const { render } = setup();
  act(() => {
    expect(editor.beginGesture('first', 'field')).toBe(true);
    editor.previewGesture({ phaseTempo: { enter: 1.5 } });
  });
  const activePreview = editor.previewLane;
  expect(activePreview).not.toBe(editor.lane);
  expect(
    (activePreview?.instances[0] as { phaseTempo?: { enter?: number } } | undefined)?.phaseTempo
  ).toEqual({ enter: 1.5 });
  act(() => render());
  expect(editor.previewLane).toBe(activePreview);
});

it('skips a duplicate previewGesture when committing a stepper click with the same previewed value', () => {
  setup();
  const mockEditor = {
    beginGesture: vi.fn(() => true),
    previewGesture: vi.fn(),
    commitGesture: vi.fn(async () => true),
    cancelGesture: vi.fn(),
  } as unknown as ReturnType<typeof useReviewAnnotationEffects>;

  act(() =>
    root.render(
      <AnnotationNumeric
        editor={mockEditor}
        id="first"
        label="Radius"
        value={10}
        min={0}
        max={100}
        step={1}
        stepperPlacement="sides"
        patch={(next) => ({ controls: { radius: next } })}
        disabled={false}
      />
    )
  );

  const increaseLabel = translate('shared.ui.numericIncrease').replace('{field}', 'Radius');
  const increase = host.querySelector<HTMLButtonElement>(`button[aria-label="${increaseLabel}"]`);
  expect(increase).not.toBeNull();
  const down = new MouseEvent('pointerdown', { bubbles: true, button: 0 });
  Object.defineProperty(down, 'pointerId', { value: 1 });
  act(() => {
    increase!.dispatchEvent(down);
  });
  expect(mockEditor.beginGesture).toHaveBeenCalledTimes(1);
  expect(mockEditor.previewGesture).toHaveBeenCalledTimes(1);
  expect(mockEditor.previewGesture).toHaveBeenLastCalledWith({ controls: { radius: 11 } });

  const up = new MouseEvent('pointerup', { bubbles: true, button: 0 });
  Object.defineProperty(up, 'pointerId', { value: 1 });
  act(() => {
    window.dispatchEvent(up);
  });
  expect(mockEditor.previewGesture).toHaveBeenCalledTimes(1);
  expect(mockEditor.commitGesture).toHaveBeenCalledTimes(1);
});

it('stages rectangle edits, cancels drags and clones independent curves without acquiring media', async () => {
  const { commands, acquire } = setup(false, true);
  const context = commands!.capture()!;
  await act(async () => {
    expect(await editor.addText({ start: 0.5, end: 3.5 }, null, context)).toBe(true);
  });
  const shape = editor.lane!.shapeClips![0]!;
  expect(shape).toMatchObject({ kind: 'rectangle', order: 1 });
  expect(acquire).not.toHaveBeenCalled();
  await settle(() =>
    editor.changeShape(shape.id, (item) => ({
      ...item,
      keys: { x: [{ at: 0, id: 'left', value: 0, transition: 'linear' }] },
    }))
  );
  await settle(() => editor.orderShape(shape.id, false));
  expect(editor.lane!.shapeClips![0]!.order).toBe(0);
  await settle(() => editor.orderShape(shape.id, true));
  expect(editor.lane!.shapeClips![0]!.order).toBe(1);
  act(() => {
    expect(editor.beginGesture(shape.id, 'field')).toBe(true);
    editor.previewGesture({ enabled: false });
  });
  expect(editor.previewLane!.shapeClips![0]!.enabled).toBe(false);
  act(() => editor.cancelGesture());
  expect(editor.previewLane!.shapeClips![0]!.enabled).toBe(true);
  await settle(() => editor.duplicate(shape.id));
  const copy = editor.lane!.shapeClips![1]!;
  expect(copy.keys!.x![0]!.id).not.toBe('left');
  await settle(() => editor.remove(copy.id));
  expect(editor.lane!.shapeClips).toMatchObject([{ id: shape.id, keys: { x: [{ id: 'left' }] } }]);
});

it('releases a refused rectangle range before a decimal move and a phase-preserving trim', async () => {
  const { commands } = setup(false, true);
  await act(async () => {
    expect(await editor.addText({ start: 0, end: 1.6 }, null, commands!.capture()!)).toBe(true);
  });
  const id = editor.lane!.shapeClips![0]!.id;
  const final = { at: 1.6, id: 'last', value: 0, transition: 'linear' as const };
  await settle(() => editor.changeShape(id, (item) => ({ ...item, keys: { opacity: [final] } })));
  const drag = async (start: number, end: number) => {
    act(() => {
      expect(editor.beginGesture(id)).toBe(true);
      editor.previewGesture({ start, end });
    });
    let accepted = false;
    await act(async () => {
      accepted = await editor.commitGesture();
    });
    return accepted;
  };
  expect(await drag(0, 0)).toBe(false);
  expect(editor.lane!.shapeClips![0]).toMatchObject({
    id,
    start: 0,
    end: 1.6,
    keys: { opacity: [final] },
  });
  expect(editor.gestureId).toBeNull();
  await act(async () => editor.flush());
  expect(await drag(3, 4.6)).toBe(true);
  await act(async () => editor.flush());
  expect(editor.lane!.shapeClips![0]).toMatchObject({
    id,
    start: 3,
    end: 4.6,
    keys: { opacity: [{ ...final, at: 4.6 - 3 }] },
  });
  expect(await drag(3, 4.59)).toBe(true);
  await act(async () => editor.flush());
  expect(editor.lane!.shapeClips![0]!.keys?.opacity).toEqual([{ ...final, at: 4.59 - 3 }]);
});

it('commits both rectangle pieces together and selects the right side', async () => {
  const { commands, select } = setup(false, true);
  await act(async () => {
    expect(await editor.addText({ start: 0, end: 1.6 }, null, commands!.capture()!)).toBe(true);
  });
  const id = editor.lane!.shapeClips![0]!.id;
  const cursor = session.getSnapshot().snapshot.workspace.cursor;
  await settle(() => editor.splitShape(id, 0.8));
  expect(editor.lane?.shapeClips).toMatchObject([
    { id, start: 0, end: 0.8 },
    { start: 0.8, end: 1.6 },
  ]);
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(cursor + 1);
  expect(select).toHaveBeenLastCalledWith(
    {
      kind: 'annotation-effect',
      id: editor.lane!.shapeClips![1]!.id,
    },
    undefined,
    { kind: 'preserve' }
  );
});

it('copies a group at the playhead with one history entry and refuses partial copies', async () => {
  const { commands, select } = setup(false, true);
  await act(async () => {
    await editor.addText({ start: 0, end: 1.6 }, null, commands!.capture()!);
  });
  await act(async () => {
    await editor.addText({ start: 0.2, end: 1.5 }, 'Label', commands!.capture()!);
  });
  const shape = editor.lane!.shapeClips![0]!;
  const title = editor.lane!.textClips![0]!;
  await settle(() =>
    editor.changeText(title.id, (clip) => ({
      ...clip,
      parent: { id: shape.id, pose: { x: 0.5, y: 0.5, width: 0.5, height: 0.5, rotation: 0 } },
    }))
  );
  const cursor = session.getSnapshot().snapshot.workspace.cursor;
  await settle(() => editor.copyGroup(shape.id, 3));
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(cursor);
  expect(editor.failure).toBe('groupRange');
  expect(warning()?.textContent).toBe(translate('gallery.videoReview.shapeGroupRange'));
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await settle(() => editor.copyGroup(shape.id, 2));
  expect(editor.failure).toBeNull();
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(cursor + 1);
  const copy = editor.lane!.shapeClips![1]!;
  expect(editor.lane!.textClips![1]).toMatchObject({
    text: 'Label',
    start: 2.2,
    end: 3.5,
    parent: { id: copy.id },
  });
  expect(select).toHaveBeenLastCalledWith({ kind: 'annotation-effect', id: copy.id }, undefined, {
    kind: 'preserve',
  });

  const held = Promise.withResolvers<void>();
  holdFlush = () => held.promise;
  await act(async () => editor.copyGroup(shape.id, 0.5));
  await act(async () => session.history('undo'));
  holdFlush = null;
  await act(async () => {
    held.resolve();
    await Promise.resolve();
  });
  expect(editor.lane!.shapeClips).toHaveLength(1);
  expect(editor.failure).toBe('stale');
});

it('selects a privacy area within the zoomed recording and refuses an unavailable or global target', async () => {
  const { commands, select } = setup(false, true);
  const { createReviewAnnotationGeometry } = await import('./annotation-effects-geometry');
  const geometry = createReviewAnnotationGeometry({
    source: { width: 640, height: 360 },
    output: { width: 640, height: 360 },
    background: { enabled: false },
    camera: { scale: 2, centerX: 0.4, centerY: 0.3 },
  });
  const range = { start: 0.5, end: 3 };
  const insert = (target?: Parameters<typeof editor.addText>[5]) =>
    editor.addText(range, null, commands!.capture()!, undefined, 'cover', target);
  act(() => editor.setGeometry(geometry));
  await act(async () => {
    expect(await insert(null)).toBe(false);
  });
  expect(warning()?.textContent).toBe(translate('gallery.videoReview.privacyNoVideo'));
  expect(editor.lane?.shapeClips ?? []).toHaveLength(0);
  await act(async () => {
    expect(await insert()).toBe(true);
  });
  const shape = editor.lane!.shapeClips![0]!;
  expect(shape).toMatchObject({
    ...range,
    kind: 'rectangle',
    privacy: { mode: 'cover', blurRadius: 12 },
  });
  expect(shape.x + shape.width / 2).toBeCloseTo(0.4, 8);
  expect(shape.y + shape.height / 2).toBeCloseTo(0.3, 8);
  expect(shape.width).toBeCloseTo(0.25, 8);
  expect(shape.height).toBeCloseTo(0.05, 8);
  expect(select).toHaveBeenLastCalledWith(
    { kind: 'annotation-effect', id: shape.id },
    expect.anything(),
    {
      kind: 'default',
    }
  );
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await act(async () => {
    await editor.updateCanvas({ enabled: true });
    editor.selectCanvas(true);
  });
  expect(editor.canvasActive).toBe(true);
  await act(async () => {
    expect(await insert()).toBe(false);
  });
  expect(editor.lane!.shapeClips).toEqual([shape]);
});

it.each(['line', 'arrow'] as const)(
  'adds and commits a %s connector shape with default stroke width',
  async (kind) => {
    const { commands, select } = setup(false, true);
    const context = commands!.capture();
    if (!context) throw new Error('Shape insertion command unavailable');
    let accepted = false;
    await act(async () => {
      accepted = await editor.addText({ start: 0.5, end: 2.5 }, null, context, undefined, kind);
    });
    expect(accepted).toBe(true);
    expect(editor.failure).toBeNull();
    const shape = editor.lane?.shapeClips?.[0];
    if (!shape) throw new Error('Added connector shape is missing');
    expect(shape).toMatchObject({
      kind,
      strokeWidth: connectorWidth.initial,
      start: 0.5,
      end: 2.5,
      order: 1,
    });
    expect(session.getSnapshot().document.advancedContent.annotationEffects?.shapeClips).toEqual([
      shape,
    ]);
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    expect(select).toHaveBeenLastCalledWith({ kind: 'annotation-effect', id: shape.id }, context, {
      kind: 'preserve',
    });
  }
);

it('moves linked labels atomically with a dragged shape and rejects a partial move', async () => {
  const { commands } = setup(false, true);
  await act(async () => {
    await editor.addText({ start: 0, end: 1 }, null, commands!.capture()!);
  });
  await act(async () => {
    await editor.addText({ start: 0.25, end: 1.5 }, 'Label', commands!.capture()!);
  });
  const shape = editor.lane!.shapeClips![0]!;
  const title = editor.lane!.textClips![0]!;
  await settle(() =>
    editor.changeText(title.id, (clip) => ({
      ...clip,
      parent: { id: shape.id, pose: { x: 0.5, y: 0.5, width: 0.5, height: 0.5, rotation: 0 } },
    }))
  );
  const cursor = session.getSnapshot().snapshot.workspace.cursor;
  const move = async (start: number, expected: boolean) => {
    act(() => {
      expect(editor.beginGesture(shape.id)).toBe(true);
      editor.previewGesture({ start, end: start + 1 });
    });
    await act(async () => {
      expect(await editor.commitGesture()).toBe(expected);
    });
    await act(async () => editor.flush());
  };
  await move(3, false);
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(cursor);
  expect(editor.lane!.textClips![0]!.start).toBe(0.25);
  await move(2, true);
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(cursor + 1);
  expect(editor.lane!.shapeClips![0]).toMatchObject({ start: 2, end: 3 });
  expect(editor.lane!.textClips![0]).toMatchObject({ start: 2.25, end: 3.5 });
});

it('submits one pose for sixty paused samples, leaves the editor idle and rejects a stale commit', async () => {
  const { commands, renders } = setup(false, true);
  await act(async () => {
    await editor.addText({ start: 0, end: 3 }, null, commands!.capture()!);
  });
  const initial = editor.lane!;
  const shape = initial.shapeClips![0]!;
  const sample = (x: number) => ({ ...initial, shapeClips: [{ ...shape, x }] });
  const receiver = vi.fn(() => true);
  const unsubscribe = editor.movement.graphics!.subscribe(receiver);
  const count = renders.mock.calls.length;
  const cursor = session.getSnapshot().snapshot.workspace.cursor;
  const done = vi.fn();
  const refused = vi.fn();
  const final = sample(0.36);
  act(() => {
    for (let i = 1; i < 60; i++) editor.previewBatch(initial, sample(0.3 + i / 1000));
    editor.previewBatch(initial, final);
  });
  expect(receiver).toHaveBeenCalledTimes(60);
  expect(renders.mock.calls).toHaveLength(count);
  expect(editor.previewLane).toBe(initial);
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(cursor);
  await settle(() => editor.applyBatch(initial, final, done));
  expect(done).toHaveBeenCalledOnce();
  expect(receiver).toHaveBeenLastCalledWith(null);
  expect(editor.lane!.shapeClips![0]!.x).toBeCloseTo(0.36);
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(cursor + 1);
  await settle(() => editor.applyBatch(initial, sample(0.8), done, undefined, refused));
  expect(refused).toHaveBeenCalledOnce();
  expect(done).toHaveBeenCalledOnce();
  expect(editor.lane!.shapeClips![0]!.x).toBeCloseTo(0.36);
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(cursor + 1);
  unsubscribe();
});

it('binds an Alt copy once, then forwards its new coordinates without a React update per input', async () => {
  const { commands, renders } = setup(false, true);
  await act(async () => {
    await editor.addText({ start: 0, end: 3 }, null, commands!.capture()!);
  });
  const initial = editor.lane!;
  const shape = initial.shapeClips![0]!;
  const copy = { ...shape, id: 'copy', order: shape.order + 1 };
  const proposal = (x: number) => ({ ...initial, shapeClips: [shape, { ...copy, x }] });
  const unsubscribe = editor.movement.graphics!.subscribe(
    (change) => change !== null && change.before.shapeClips?.[1]?.id === copy.id
  );
  const first = proposal(0.22);
  act(() => editor.previewBatch(initial, first));
  expect(editor.previewLane).toBe(first);
  const count = renders.mock.calls.length;
  act(() => {
    editor.previewBatch(initial, proposal(0.25));
    editor.previewBatch(initial, proposal(0.3));
  });
  expect(renders.mock.calls).toHaveLength(count);
  act(() => editor.previewBatch());
  expect(editor.previewLane).toBe(initial);
  expect(editor.lane!.shapeClips).toHaveLength(1);
  unsubscribe();
});

it('keeps the common plane when a single effect receives an incompatible attachment change', async () => {
  setup(true);
  const lane = editor.lane!;
  const second = { ...lane.instances[0]!, id: 'second', order: 1 };
  const group = {
    id: 'pair',
    name: 'Labels',
    x: 0.4,
    y: 0.4,
    width: 0.4,
    height: 0.2,
    scale: 1,
    rotation: 0,
    members: ['first', second.id],
  };
  await settle(() =>
    editor.applyBatch(
      lane,
      { ...lane, instances: [...lane.instances, second], graphicGroups: [group] },
      vi.fn()
    )
  );
  expect(editor.lane!.graphicGroups).toEqual([group]);
  const before = session.getSnapshot().snapshot.workspace.cursor;
  const { createReviewAnnotationGeometry } = await import('./annotation-effects-geometry');
  act(() =>
    editor.setGeometry(
      createReviewAnnotationGeometry({
        source: { width: 640, height: 360 },
        output: { width: 1280, height: 720 },
        camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
        background: { enabled: false },
      })
    )
  );
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-placement"]')!.click()
  );
  const field = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('gallery.videoReview.annotationAttachment')}"]`
  )!;
  expect(field.disabled).toBe(true);
  await settle(() => editor.change('first', { attachment: 'viewport' }));
  expect(editor.failure).toBe('invalid');
  expect(editor.lane!.instances[0]!.attachment).toBe('content');
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(before);
  await settle(() => editor.change('first', { controls: { title: 'Edited' } }));
  expect(editor.lane!.instances[0]!.controls['title']).toBe('Edited');
  expect(editor.lane!.graphicGroups).toEqual([group]);
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(before + 1);
});

it('publishes the whole individual draft without writing history or keeping cancelled handles', async () => {
  const { commands } = setup(false, true);
  await act(async () => {
    await editor.addText({ start: 0, end: 3 }, null, commands!.capture()!);
    await editor.addText({ start: 0, end: 3 }, 'R7', commands!.capture()!);
  });
  const title = editor.lane!.textClips![0]!;
  const shape = editor.lane!.shapeClips![0]!;
  const cursor = () => session.getSnapshot().snapshot.workspace.cursor;
  const initial = cursor();
  act(() => {
    expect(editor.beginGesture(title.id)).toBe(true);
  });
  expect(editor.graphicGesture).toBeUndefined();
  for (const rotation of [0.2, 0.6, -0.3]) {
    const patch = { transform: { ...title.transform, rotation }, fontSize: title.fontSize * 2 };
    act(() => editor.previewGesture(patch));
    expect(editor.graphicGesture?.before).toBe(editor.lane);
    expect(editor.graphicGesture?.after).toBe(editor.previewLane);
    expect(editor.graphicGesture?.after.textClips?.[0]).toMatchObject(patch);
    expect(editor.lane?.textClips?.[0]?.transform.rotation).toBe(0);
    expect(cursor()).toBe(initial);
  }
  act(() => editor.cancelGesture());
  expect(editor.graphicGesture).toBeUndefined();
  act(() => {
    expect(editor.beginGesture(instance.id, 'field')).toBe(true);
    editor.previewGesture({ controls: { title: 'Preview' } });
  });
  expect(editor.graphicGesture?.after.instances[0]?.controls['title']).toBe('Preview');
  act(() => editor.cancelGesture());
  act(() => {
    expect(editor.beginGesture(shape.id)).toBe(true);
    editor.previewGesture({ ...shape, rotation: 45, width: 0.25 });
  });
  expect(editor.graphicGesture?.after.shapeClips?.[0]).toMatchObject({ rotation: 45, width: 0.25 });
  expect(cursor()).toBe(initial);
  await settle(() => editor.commitGesture());
  expect(editor.graphicGesture).toBeUndefined();
  expect(editor.lane!.shapeClips![0]).toMatchObject({ rotation: 45, width: 0.25 });
  expect(cursor()).toBe(initial + 1);
});

it('drops an unadmitted text handle after release so the next pointer can start', async () => {
  const { commands } = setup(false, true);
  await act(async () => {
    await editor.addText({ start: 0, end: 3 }, 'Held', commands!.capture()!);
  });
  const title = editor.lane!.textClips![0]!;
  const cursor = session.getSnapshot().snapshot.workspace.cursor;
  act(() => {
    expect(editor.beginGesture(title.id)).toBe(true);
    editor.previewGesture({ transform: { ...title.transform, rotation: 0.5 } });
  });
  blocked = true;
  await act(async () => {
    expect(await editor.commitGesture()).toBe(false);
  });
  expect(editor.graphicGesture).toBeUndefined();
  expect(editor.gestureId).toBeNull();
  expect(editor.previewLane?.textClips?.[0]).toEqual(title);
  expect(session.getSnapshot().snapshot.workspace.cursor).toBe(cursor);
  blocked = false;
  act(() => {
    expect(editor.beginGesture(title.id)).toBe(true);
    editor.cancelGesture();
  });
});

it('interrupts a held fragment before navigation flush without committing a late release', async () => {
  const { createReviewAnnotationGeometry } = await import('./annotation-effects-geometry');
  const { LiveRegionArea } = await import('./live-region-area');
  const { liveLayout } = await import('./live-region-edit');
  const { commands } = setup(false, true);
  const size = { width: 640, height: 360 };
  const geometry = createReviewAnnotationGeometry({
    source: size,
    output: size,
    background: { enabled: false },
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  })!;
  await act(async () => {
    await editor.addText({ start: 0, end: 3 }, null, commands!.capture()!, liveLayout(size));
  });
  const clip = editor.lane!.shapeClips![0]!;
  const cursor = () => session.getSnapshot().snapshot.workspace.cursor;
  const before = cursor();
  const view = document.createElement('div');
  const stage = createRoot(view);
  const pointer = (node: Element, type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 90 });
    Object.defineProperty(event, 'pointerId', { value: 7 });
    act(() => node.dispatchEvent(event));
  };
  try {
    const binding = {
      editor,
      time: 1,
      selectedId: clip.id,
      segments: [],
      liveView: { source: false },
      busy: false,
    };
    act(() => stage.render(<LiveRegionArea binding={binding} geometry={geometry} size={size} />));
    const plane = view.querySelector('[data-ui="gallery.videoReview.focusArea"]')!;
    const release = vi.fn();
    Object.assign(plane, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: release,
      getBoundingClientRect: () => new DOMRect(0, 0, size.width, size.height),
    });
    pointer(view.querySelector('[data-focus-frame]')!, 'pointerdown', 100);
    pointer(plane, 'pointermove', 132);
    expect(editor.previewLane?.shapeClips?.[0]?.x).toBeCloseTo(clip.x + 0.05, 6);
    // Home, End and Play go through beforeAction, which flushes pending annotations.
    await act(async () => editor.flush());
    expect(release).toHaveBeenCalledWith(7);
    expect(editor.hasPending()).toBe(false);
    pointer(plane, 'pointerup', 164);
    expect(editor.previewLane?.shapeClips?.[0]).toEqual(clip);
    expect(cursor()).toBe(before);
    await act(async () => {
      expect(editor.beginGesture(instance.id, 'field')).toBe(true);
      editor.previewGesture({ controls: { title: 'Inspector' } });
      await editor.flush();
    });
    expect(cursor()).toBe(before + 1);
    expect(editor.lane?.instances[0]?.controls['title']).toBe('Inspector');
  } finally {
    act(() => stage.unmount());
  }
});
