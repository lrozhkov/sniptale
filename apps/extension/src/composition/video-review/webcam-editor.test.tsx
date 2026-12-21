// @vitest-environment jsdom
import { act, useState } from 'react';
import {
  createReviewCommandFixture,
  committedEditorFixtureProjection,
} from './editor-fixture.test-support';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import {
  createQuickEditWebcam,
  type QuickEditWebcam,
} from '../../features/video/review/advanced/webcam';
import type { ReviewOperation, ReviewSelection } from '../../features/video/review/types';
import {
  buildReviewCameraTimeMap,
  buildReviewTimeMap,
  createReviewDisplayMap,
} from '../../features/video/review/timeline';
import { CANONICAL_REVIEW_EDIT_FLAGS } from '../../features/video/review/document';
import { projectReviewWebcam } from '../../features/video/review/timeline-placement';
import { parseVideoWorkspace } from '../persistence/review-workspaces/parser';
import { parseReviewOperation } from '../../features/video/review/validation';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { attachReviewWebcam } from '../../workflows/video-review/webcam-source';
import { useReviewAdvanced } from './use-advanced';
import { useReviewWebcamEditor } from './webcam-editor';
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { ReviewWebcamPositionMarker } from './webcam-position-marker';
import { createTrackProjection } from './track-projection';

const gestureGuideSpy = vi.hoisted(() =>
  vi.fn<
    (
      gesture: object | null,
      time: number | null,
      draft?: (advanced: QuickEditAdvancedState) => QuickEditAdvancedState
    ) => void
  >()
);
vi.mock('./timeline-resize-guide', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./timeline-resize-guide')>();
  return {
    ...actual,
    useReviewGestureGuide: (
      gesture: object | null,
      time: number | null,
      draft?: (advanced: QuickEditAdvancedState) => QuickEditAdvancedState
    ) => {
      gestureGuideSpy(gesture, time, draft);
      return (
        actual.useReviewGestureGuide as (
          g: object | null,
          t: number | null,
          d?: (advanced: QuickEditAdvancedState) => QuickEditAdvancedState
        ) => void
      )(gesture, time, draft);
    },
  };
});
const io = vi.hoisted(() => ({
  find: vi.fn(),
  attach: vi.fn(),
  published: vi.fn(),
  recover: vi.fn(),
}));
vi.mock('../../workflows/video-review/webcam-source', () => ({
  findReviewWebcam: io.find,
  attachReviewWebcam: io.attach,
  recoverReviewWebcam: io.recover,
}));
const source = { duration: 12, width: 160, height: 90, mimeType: 'video/webm', size: 100 };
let root: Root | null;
let editor: ReturnType<typeof useReviewWebcamEditor>;
let allowed: boolean;

function setup(
  webcam?: QuickEditWebcam,
  trackVisible?: boolean,
  automatic = false,
  pending = false,
  mount = true,
  priorCamera = false,
  aggregateId = 'recording:main',
  sourceMediaId?: string,
  initialOperations: ReviewOperation[] = [],
  sequence = false
) {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = automatic ? 'advanced' : 'basic';
  advanced.ui.modeSelectionPending = pending;
  if (trackVisible !== undefined) advanced.ui.tracks.webcam = trackVisible;
  if (webcam) advanced.webcam = webcam;
  const history: ReviewOperation[] = priorCamera
    ? [
        {
          id: 'prior-camera',
          at: 1,
          target: 'advancedContent',
          before: advanced,
          after: { ...advanced, webcam: createQuickEditWebcam('saved', source, source) },
        },
      ]
    : [...initialOperations];
  let cursor = initialOperations.length;
  let revision = history.length + 1;
  const events: string[] = [];
  let commitGate = Promise.resolve();
  let loseAcknowledgement = false;
  const snapshot = (): VideoWorkspaceSnapshot => ({
    workspace: {
      aggregateId,
      ...(sourceMediaId ? { sourceMediaId, generation: 'first-camera-project' } : {}),
      sourceAssetId: 'main',
      formatVersion: sequence ? 5 : 1,
      ...(sequence && {
        project: {
          name: 'Group',
          lifecycle: { storageClass: 'library', updatedAt: 1, savedAt: 1 },
        },
        baseline: {
          sequence: sequenceFixture(),
          annotations: [],
          edits: [],
          canvasComments: [],
          advancedContent: reviewAdvancedContentBaseline(advanced),
        },
      }),
      source,
      revision,
      cursor,
      advanced,
      history: [...history],
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  const commit = vi.fn(async (args: { operation: unknown }) => {
    events.push('commit');
    await commitGate;
    const operation = parseReviewOperation(args.operation, 12);
    if (!operation) throw new Error('Invalid operation');
    history.splice(cursor, history.length - cursor, operation);
    cursor += 1;
    revision++;
    return snapshot();
  });
  const saveAdvanced = vi.fn(async () => {
    revision++;
    return snapshot();
  });
  const session = createVideoReviewSession(
    snapshot(),
    {
      commitVideoWorkspace: commit,
      commitVideoWorkspaceWithProjection: async (args) =>
        committedEditorFixtureProjection(await commit(args)),
      saveVideoWorkspaceSnapshot: async (args) => {
        const workspace = parseVideoWorkspace(args.workspace);
        if (!workspace) throw new Error('Invalid workspace');
        Object.assign(advanced, workspace.advanced);
        expect(args.expectedRevision).toBe(revision);
        history.splice(0, history.length, ...workspace.history);
        cursor = workspace.cursor;
        revision++;
        if (loseAcknowledgement) {
          loseAcknowledgement = false;
          throw new Error('Acknowledgement lost');
        }
        return snapshot();
      },
      saveVideoWorkspaceDraft: async () => snapshot(),
      readVideoWorkspace: async () => (sourceMediaId && revision === 1 ? null : snapshot()),
      moveVideoWorkspaceHistory: async ({ direction }) => {
        cursor += direction === 'undo' ? -1 : 1;
        revision++;
        return snapshot();
      },
      saveVideoWorkspaceAdvanced: saveAdvanced,
    },
    sourceMediaId ? { mediaId: sourceMediaId, createdAt: 1, generation: null } : undefined
  );
  function Harness({ activeSession = session }: { activeSession?: typeof session }) {
    const advanced = useReviewAdvanced(activeSession);
    const edits = activeSession.getSnapshot().document.edits;
    const [selection, select] = useState<ReviewSelection>({ kind: 'annotation', id: 'note' });
    const [time, seek] = useState(3);
    const segments = buildReviewTimeMap(source.duration, edits);
    const underCut = segments.find(
      (segment) => segment.kind === 'cut' && time >= segment.sourceStart && time < segment.sourceEnd
    );
    const resultTime = underCut?.resultStart ?? time;
    editor = useReviewWebcamEditor({
      commands: createReviewCommandFixture(() => ({
        duration: 12,
        time,
        resultTime,
        session: activeSession,
        document: activeSession.getSnapshot().document,
        advanced: advanced.readCurrent(),
        selection,
      })),
      session: activeSession,
      advanced: {
        ...advanced,
        flush: async () => {
          events.push('flush');
          await advanced.flush();
        },
      },
      sourceDuration: 12,
      scene: source,
      time: advanced.advanced.webcam?.timeDomain === 'result' ? resultTime : time,
      sourceTime: time,
      ...(edits.length
        ? {
            segments,
            display: createReviewDisplayMap(source.duration, edits),
          }
        : {}),
      selection,
      select,
      seek,
      pause: () => {},
      allowed: () => allowed,
    });
    return null;
  }
  if (mount) act(() => root!.render(<Harness />));
  return {
    session,
    saveAdvanced,
    commit,
    get history() {
      return session.getSnapshot().snapshot.workspace.history;
    },
    durableHistory: () => history,
    events,
    render: (activeSession = session) => root!.render(<Harness activeSession={activeSession} />),
    advanced,
    loseNextAck: () => {
      loseAcknowledgement = true;
    },
    gate: (value: Promise<void>) => {
      commitGate = value;
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetAllMocks();
  allowed = true;
  root = createRoot(document.createElement('div'));
  io.find.mockResolvedValue({ id: 'recording:camera', filename: 'camera.webm' });
  io.attach.mockImplementation(async (args: Parameters<typeof attachReviewWebcam>[0]) => {
    args.assertCurrentTarget();
    await args.attach('project-asset:camera', source);
    io.published();
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  vi.unstubAllGlobals();
});

it('flushes content and awaits the first attachment commit while blocking duplicate imports', async () => {
  const fixture = setup();
  await act(async () => {});
  let release!: () => void;
  fixture.gate(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  let pending!: Promise<void>;
  await act(async () => {
    pending = editor.toggle();
  });
  expect(editor.pending).toBe(true);
  expect(fixture.events).toEqual(['flush', 'commit']);
  expect(io.published).not.toHaveBeenCalled();
  await act(async () => {
    await editor.toggle();
  });
  expect(io.attach).toHaveBeenCalledOnce();
  await act(async () => {
    release();
    await pending;
  });
  expect(io.published).toHaveBeenCalledOnce();
  expect(editor.camera?.assetId).toBe('project-asset:camera');
  expect(editor.selection).toEqual({ kind: 'webcam' });
  expect(editor.pending).toBe(false);
});

it('preserves the project and exposes retry after a rejected attachment', async () => {
  const fixture = setup();
  fixture.commit.mockRejectedValueOnce(new Error('Save failed'));
  await act(async () => {});
  await act(async () => {
    await editor.toggle();
  });
  expect(editor.failed).toBe(true);
  expect(editor.pending).toBe(false);
  expect(editor.camera).toBeUndefined();
  expect(fixture.history).toHaveLength(0);
  expect(io.published).not.toHaveBeenCalled();
  await act(async () => {
    editor.retry();
  });
  expect(editor.camera?.enabled).toBe(true);
});

it('edits the persisted camera without rediscovery and respects the export or Basic lock', async () => {
  setup(createQuickEditWebcam('project-asset:saved', source, source));
  await act(async () => {});
  expect(io.find).not.toHaveBeenCalled();
  act(() => editor.addPosition());
  expect(editor.selectedPosition?.time).toBe(3);
  act(() => editor.place({ x: 0, y: 0, width: 0.5, height: 0.5 }));
  expect(editor.selectedPosition?.placement.width).toBe(0.5);
  act(() => editor.hide({ start: 5, end: 7 }));
  expect(editor.hidden).toMatchObject({ start: 5, end: 7 });
  expect(editor.canHide({ start: 6, end: 8 })).toBe(false);
  expect(editor.canHide({ start: 7, end: 8 })).toBe(true);
  const before = structuredClone(editor.camera);
  const selection = editor.selection;
  allowed = false;
  await act(async () => {
    editor.remove();
    editor.patch({ offsetSeconds: 2 });
    await editor.toggle();
  });
  expect(editor.camera).toEqual(before);
  expect(editor.selection).toEqual(selection);
  allowed = true;
  await act(async () => {
    await editor.toggle();
  });
  expect(editor.camera?.enabled).toBe(false);
  await act(async () => {
    await editor.toggle();
  });
  expect(editor.camera).toEqual(before);
  expect(io.attach).not.toHaveBeenCalled();
});

it('aborts an in-flight acquisition when the editor unmounts', async () => {
  setup();
  await act(async () => {});
  let signal: AbortSignal | undefined;
  io.attach.mockImplementation((args: Parameters<typeof attachReviewWebcam>[0]) => {
    signal = args.signal;
    return new Promise((_resolve, reject) =>
      args.signal.addEventListener('abort', () => reject(args.signal.reason))
    );
  });
  let pending!: Promise<void>;
  await act(async () => {
    pending = editor.toggle();
  });
  await act(async () => {
    root!.unmount();
    root = null;
    await pending;
  });
  expect(signal?.aborted).toBe(true);
  expect(io.published).not.toHaveBeenCalled();
});

it('does not reattach a discarded group camera through the legacy discovery path in v5', async () => {
  const fixture = setup(
    undefined,
    undefined,
    true,
    false,
    true,
    false,
    'recording:main',
    undefined,
    [],
    true
  );
  await act(async () => {});
  expect(io.find).not.toHaveBeenCalled();
  expect(io.attach).not.toHaveBeenCalled();
  expect(fixture.commit).not.toHaveBeenCalled();
});

it('durably attaches automatic camera bytes before user edits with autosave disabled', async () => {
  const fixture = setup(undefined, undefined, true);
  act(() => fixture.session.setAutosaveEnabled(false));
  await act(async () => {});
  expect(fixture.commit).toHaveBeenCalledOnce();
  expect(fixture.history).toHaveLength(1);
  expect(fixture.session.getSnapshot().dirty).toBe(false);
});

it('retries resources after automatic committed publication failure without another attachment', async () => {
  const fixture = setup(undefined, undefined, true);
  io.attach.mockImplementation(async (args: Parameters<typeof attachReviewWebcam>[0]) => {
    await args.attach('project-asset:camera', source);
    throw new Error('Publication failed');
  });
  await act(async () => {});
  expect(editor.failed).toBe(true);
  expect(editor.camera?.assetId).toBe('project-asset:camera');
  const attempt = editor.resourceAttempt;
  await act(async () => {
    await editor.retry();
  });
  expect(io.recover).toHaveBeenCalledWith('project-asset:camera', expect.any(AbortSignal));
  expect(editor.resourceAttempt).toBe(attempt + 1);
  expect(editor.failed).toBe(false);
  expect(io.attach).toHaveBeenCalledOnce();
  expect(fixture.commit).toHaveBeenCalledOnce();
});

it('admits one explicit recovery, exposes failure and retries without changing history', async () => {
  const fixture = setup(createQuickEditWebcam('project-asset:saved', source, source));
  await act(async () => {});
  expect(io.recover).not.toHaveBeenCalled();
  let reject!: (error: Error) => void;
  io.recover.mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      })
  );
  let pending: Promise<void> | undefined;
  await act(async () => {
    pending = editor.retry();
  });
  expect(editor.pending).toBe(true);
  await act(async () => {
    await editor.retry();
  });
  expect(io.recover).toHaveBeenCalledOnce();
  await act(async () => {
    reject(new Error('Still unavailable'));
    await pending;
  });
  expect(editor.failed).toBe(true);
  expect(editor.resourceAttempt).toBe(0);
  await act(async () => {
    await editor.retry();
  });
  expect(editor.failed).toBe(false);
  expect(editor.resourceAttempt).toBe(1);
  expect(fixture.commit).not.toHaveBeenCalled();
  expect(io.attach).not.toHaveBeenCalled();
});

it('keeps crop local to the selected point and moves that point through the history writer', async () => {
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  camera.positions = [
    {
      id: 'p',
      time: 2,
      placement: camera.placement,
      transition: { type: 'shrink', duration: 0.5 },
    },
  ];
  const fixture = setup(camera);
  await act(async () => editor.navigate('p'));
  await act(async () => editor.setCrop({ zoom: 2, panX: 0.3, panY: -0.2 }));
  expect(editor.camera!.appearance.zoom).toBe(1);
  expect(editor.selectedPosition!.crop).toEqual({ zoom: 2, panX: 0.3, panY: -0.2 });
  await act(async () => editor.movePosition('p', 4));
  expect(editor.selectedPosition).toMatchObject({
    time: 4,
    crop: { zoom: 2 },
    transition: { type: 'shrink' },
  });
  await act(async () =>
    vi.waitFor(
      () =>
        expect(
          fixture.session.getSnapshot().document.advancedContent.webcam?.positions[0]
        ).toMatchObject({ time: 4 }),
      { timeout: 2500 }
    )
  );
  allowed = false;
  await act(async () => editor.movePosition('p', 6));
  expect(editor.selectedPosition!.time).toBe(4);
});

it.each([
  ['position', false],
  ['hidden', false],
  ['position', true],
  ['hidden', true],
] as const)(
  'authors a camera %s at the actual cursor within Cut with legacy items %s',
  async (kind, populated) => {
    const initial = createQuickEditWebcam('project-asset:camera', source, source);
    const camera: QuickEditWebcam = {
      ...initial,
      timeDomain: 'result',
      positions: populated
        ? [
            {
              id: 'retained',
              time: 6,
              placement: initial.placement,
              transition: { type: 'none', duration: 0 },
            },
          ]
        : [],
    };
    const { session } = setup(
      camera,
      undefined,
      false,
      false,
      true,
      false,
      'recording:main',
      undefined,
      [
        {
          id: 'cut-camera',
          at: 1,
          target: 'edit',
          before: null,
          after: { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
          ...(populated
            ? {}
            : {
                preserveVisualAnchors: true as const,
                preserveWebcamAnchors: true as const,
              }),
        },
      ]
    );
    if (kind === 'position') {
      await act(async () => editor.addPosition());
      expect(editor.selectedPosition).toMatchObject({ time: 3, pointAnchor: { sourceTime: 3 } });
    } else {
      expect(editor.hideRange).toMatchObject({ start: 3, end: 5 });
      await act(async () => editor.addHidden());
      expect(editor.hidden).toMatchObject({ start: 3, end: 5 });
      await act(async () => session.flushAutosave(['content']));
      expect(session.getSnapshot().document.advancedContent.webcam?.hiddenRanges[0]).toHaveProperty(
        'visualAnchor'
      );
    }
    if (populated) {
      await act(async () => session.flushAutosave(['content']));
      expect(
        session
          .getSnapshot()
          .document.advancedContent.webcam?.positions.find((point) => point.id === 'retained')
      ).toMatchObject({ pointAnchor: { sourceTime: 6 } });
    }
  }
);

it('keeps original camera items when editing appearance after Freeze and Cut', async () => {
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  camera.positions = [
    {
      id: 'covered',
      time: 3,
      placement: camera.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  camera.hiddenRanges = [{ id: 'hidden', start: 3.5, end: 4.5 }];
  const operations: ReviewOperation[] = [
    {
      id: 'add-freeze',
      at: 1,
      target: 'edit',
      before: null,
      after: {
        id: 'hold',
        kind: 'freeze',
        start: 6,
        end: 6,
        requestedStart: 6,
        requestedEnd: 6,
        duration: 1,
        frameTime: 5.99,
        frameDuration: 0.04,
      },
    },
    {
      id: 'cut-camera',
      at: 2,
      target: 'edit',
      before: null,
      after: { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
      preserveVisualAnchors: true,
      preserveWebcamAnchors: true,
    },
  ];
  const { session } = setup(
    camera,
    undefined,
    false,
    false,
    true,
    false,
    'recording:main',
    undefined,
    operations
  );
  await act(async () => editor.patch({ mirrored: true }));
  await act(async () => session.flushAutosave(['content']));
  const persisted = session.getSnapshot().document.advancedContent.webcam;
  expect(persisted?.mirrored).toBe(true);
  expect(persisted?.positions).toMatchObject([{ id: 'covered', pointAnchor: { sourceTime: 3 } }]);
  expect(persisted?.hiddenRanges).toMatchObject([{ id: 'hidden', start: 3.5, end: 4.5 }]);
});

it('edits a covered camera point by identity without publishing its playback projection', async () => {
  const initial = createQuickEditWebcam('project-asset:camera', source, source);
  const camera: QuickEditWebcam = {
    ...initial,
    timeDomain: 'result',
    positions: [3, 4].map((time) => ({
      id: `point-${time}`,
      time,
      placement: initial.placement,
      transition: { type: 'ease-in-out', duration: 0.5 },
    })),
    hiddenRanges: [{ id: 'covered', start: 2.5, end: 3.5 }],
  };
  const cut: ReviewOperation = {
    id: 'cut-camera',
    at: 1,
    target: 'edit',
    before: null,
    after: { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
    preserveVisualAnchors: true,
    preserveWebcamAnchors: true,
  };
  const { session } = setup(
    camera,
    undefined,
    false,
    false,
    true,
    false,
    'recording:main',
    undefined,
    [cut]
  );
  const before = session.getSnapshot().document.advancedContent.webcam!;
  expect(before.positions).toHaveLength(2);
  await act(async () => editor.navigate('point-3'));
  expect(editor.selectedPosition?.id).toBe('point-3');
  await act(async () => editor.setCrop({ zoom: 2, panX: 0.3, panY: -0.2 }));
  await act(async () => editor.patch({ mirrored: true }));
  await act(async () =>
    vi.waitFor(
      () =>
        expect(session.getSnapshot().document.advancedContent.webcam).toEqual({
          ...before,
          mirrored: true,
          positions: [
            { ...before.positions[0], crop: { zoom: 2, panX: 0.3, panY: -0.2 } },
            before.positions[1],
          ],
        }),
      { timeout: 2500 }
    )
  );
  await act(async () => editor.movePosition('point-3', 3.5));
  expect(editor.selectedPosition?.time).toBe(3.5);
  await act(async () =>
    editor.setPositionTransition('point-3', { type: 'shrink', duration: 0.25 })
  );
  await act(async () => {
    await session.flushAutosave(['content']);
  });
  const moved = session.getSnapshot().document.advancedContent.webcam!;
  expect(moved.positions[0]).toMatchObject({
    pointAnchor: { sourceTime: 3.5 },
    transition: { type: 'shrink', duration: 0.25 },
    transitionAnchor: [{ start: 3.5, end: 3.75, offset: 0, rate: 1 }],
    transitionPhaseDuration: 0.25,
  });
  expect(moved.positions[1]).toEqual(before.positions[1]);
  expect(moved.hiddenRanges).toEqual(before.hiddenRanges);
  expect(
    projectReviewWebcam(moved, buildReviewTimeMap(source.duration, []))?.positions[0]?.time
  ).toBe(3.5);
  await act(async () => editor.resizeHidden('covered', { start: 2.6, end: 3.55 }));
  await act(async () => editor.hide({ start: 4.1, end: 4.4 }));
  await act(async () => editor.addPosition());
  await act(async () => session.flushAutosave(['content']));
  const updated = session.getSnapshot().document.advancedContent.webcam!;
  const restored = projectReviewWebcam(updated, buildReviewTimeMap(source.duration, []))!;
  expect(restored.hiddenRanges).toMatchObject([
    { id: 'covered', start: 2.6, end: 3.55 },
    { start: 4.1, end: 4.4 },
  ]);
  expect(restored.positions.map(({ time }) => time)).toEqual([3, 3.5, 4]);
  expect(restored.positions.find(({ id }) => id === 'point-3')?.transition.duration).toBe(0.25);
});

it('saves camera edits at the displayed time when the main video freezes on another clock', async () => {
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  camera.positions = [
    { id: 'key', time: 7, placement: camera.placement, transition: { type: 'none', duration: 0 } },
  ];
  camera.hiddenRanges = [{ id: 'hide', start: 6, end: 6.5 }];
  const edit = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
    shiftCamera: false,
  };
  const { session } = setup(camera, true, true, false, true, false, 'recording:main', undefined, [
    {
      id: 'freeze',
      at: 1,
      target: 'edit',
      before: null,
      after: edit,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ]);
  expect(editor.authoredPositions?.[0]?.time).toBe(7);
  expect(editor.authoredHiddenRanges?.[0]).toMatchObject({ start: 6, end: 6.5 });
  await act(async () => editor.movePosition('key', 7.5));
  await act(async () => editor.setPositionTransition('key', { type: 'shrink', duration: 0.25 }));
  await act(async () => editor.resizeHidden('hide', { start: 5.25, end: 5.75 }));
  await act(async () => session.flushAutosave(['content']));

  const saved = session.getSnapshot().document.advancedContent.webcam!;
  expect(saved.positions[0]).toMatchObject({
    pointAnchor: { sourceTime: 7.5 },
    transitionAnchor: [{ start: 7.5, end: 7.75, offset: 0, rate: 1 }],
  });
  expect(saved.hiddenRanges[0]).toMatchObject({
    visualAnchor: [{ start: 5.25, end: 5.75, offset: 0, rate: 1 }],
  });
  const projected = projectReviewWebcam(saved, buildReviewCameraTimeMap(12, [edit]))!;
  expect(projected.positions[0]?.time).toBe(7.5);
  expect(projected.hiddenRanges[0]).toMatchObject({ start: 5.25, end: 5.75 });
});

it('reveals a new attachment even when an earlier camera lane preference was hidden', async () => {
  const { session } = setup(undefined, false);
  await act(async () => {});
  await act(async () => editor.toggle());
  expect(editor.camera?.enabled).toBe(true);
  expect(session.getSnapshot().document.advancedContent.webcam?.assetId).toBe(
    'project-asset:camera'
  );
  expect(io.attach).toHaveBeenCalledOnce();
  expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.webcam).toBe(true);
});

it.each([null, undefined])(
  'preserves an authored docked destination when adding a position (%s)',
  async (split) => {
    const camera = createQuickEditWebcam('project-asset:camera', source, source);
    camera.split = 'left';
    camera.positions = [
      {
        id: 'docked',
        time: 2,
        placement: camera.placement,
        ...(split === null ? { split } : {}),
        transition: { type: 'ease-in-out', duration: 0.5 },
      },
    ];
    setup(camera);
    await act(async () => {});
    act(() => editor.addPosition());
    expect(editor.selectedPosition).toMatchObject({ time: 3, split: null });
    expect(editor.camera?.split).toBe('left');
    expect(editor.camera?.positions[0]).toEqual(camera.positions[0]);
  }
);

it('discovers the grouped source and waits for explicit camera attachment in unpublished Advanced', async () => {
  const aggregateId = 'recording:quick-project:pending';
  const sourceMediaId = 'recording:main';
  const fixture = setup(undefined, undefined, true, false, true, false, aggregateId, sourceMediaId);
  await act(async () => {});
  expect(io.find).toHaveBeenCalledWith(aggregateId, expect.any(AbortSignal), sourceMediaId);
  expect(io.attach).not.toHaveBeenCalled();
  expect(fixture.history).toEqual([]);

  await act(async () => editor.toggle());
  expect(io.attach).toHaveBeenCalledWith(
    expect.objectContaining({ aggregateId, sourceMediaId, mediaId: 'recording:camera' })
  );
  expect(fixture.history).toHaveLength(1);
  expect(editor.camera?.assetId).toBe('project-asset:camera');
});

it('retries the accepted first camera after a lost acknowledgement without acquiring it twice', async () => {
  const fixture = setup(
    undefined,
    undefined,
    true,
    false,
    true,
    false,
    'recording:quick-project:pending',
    'recording:main'
  );
  fixture.loseNextAck();
  await act(async () => {});
  await act(async () => editor.toggle());
  expect(editor.failed).toBe(true);
  expect(editor.camera).toBeUndefined();
  expect(fixture.durableHistory()).toHaveLength(1);

  await act(async () => editor.retry());
  expect(editor.failed).toBe(false);
  expect(editor.selection).toEqual({ kind: 'webcam' });
  expect(editor.camera?.assetId).toBe('project-asset:camera');
  expect(io.attach).toHaveBeenCalledOnce();
  expect(io.recover).toHaveBeenCalledExactlyOnceWith(
    'project-asset:camera',
    expect.any(AbortSignal)
  );
  expect(fixture.history).toHaveLength(1);
});

it('automatically admits a linked webcam in Advanced without changing object selection', async () => {
  const fixture = setup(undefined, undefined, true);
  await act(async () => {});
  expect(editor.camera?.enabled).toBe(true);
  expect(io.attach).toHaveBeenCalledOnce();
  expect(fixture.commit).toHaveBeenCalledOnce();
  expect(editor.selection).toEqual({ kind: 'annotation', id: 'note' });
});

it('shares automatic and manual admission and preserves Undo after the first attachment', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  io.attach.mockImplementation(async (args: Parameters<typeof attachReviewWebcam>[0]) => {
    await gate;
    args.assertCurrentTarget();
    await args.attach('project-asset:camera', source);
  });
  const fixture = setup(undefined, undefined, true);
  await act(async () => {});
  expect(editor.pending).toBe(true);
  await act(async () => editor.toggle());
  expect(io.attach).toHaveBeenCalledOnce();
  await act(async () => release());
  expect(editor.camera?.enabled).toBe(true);
  await act(async () => fixture.session.history('undo'));
  expect(editor.camera).toBeUndefined();
  act(() => fixture.render());
  await act(async () => {});
  expect(io.attach).toHaveBeenCalledOnce();
});

it('does not repeat a failed automatic admission until explicit Retry', async () => {
  io.attach.mockRejectedValueOnce(new Error('save'));
  const fixture = setup(undefined, undefined, true);
  await act(async () => {});
  expect(editor.failed).toBe(true);
  act(() => fixture.render());
  await act(async () => {});
  expect(io.attach).toHaveBeenCalledOnce();
  await act(async () => editor.retry());
  expect(editor.camera?.enabled).toBe(true);
  expect(fixture.history).toHaveLength(1);
  expect(io.attach).toHaveBeenCalledTimes(2);
});

it.each(['basic', 'pending', 'hidden', 'disabled', 'locked'])(
  'preserves the %s camera choice during automatic discovery',
  async (choice) => {
    if (choice === 'locked') allowed = false;
    const camera =
      choice === 'disabled'
        ? { ...createQuickEditWebcam('project-asset:saved', source, source), enabled: false }
        : undefined;
    setup(
      camera,
      choice === 'hidden' ? false : undefined,
      choice !== 'basic',
      choice === 'pending'
    );
    await act(async () => {});
    expect(io.attach).not.toHaveBeenCalled();
    expect(editor.camera).toEqual(camera);
  }
);

it.each(['recording:main', 'recording:replacement'])(
  'rejects a delayed old session attachment when opening %s',
  async (aggregateId) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const signals: AbortSignal[] = [];
    io.attach.mockImplementation(async (args: Parameters<typeof attachReviewWebcam>[0]) => {
      signals.push(args.signal);
      await gate;
      args.assertCurrentTarget();
      await args.attach('project-asset:camera', source);
    });
    const old = setup(undefined, undefined, true);
    await act(async () => {});
    const replacement = setup(undefined, undefined, true, false, false, false, aggregateId);
    act(() => old.render(replacement.session));
    await act(async () => {});
    expect(signals[0]?.aborted).toBe(true);
    await act(async () => release());
    expect(old.commit).not.toHaveBeenCalled();
    expect(replacement.commit).toHaveBeenCalledOnce();
  }
);

it('preserves an undone camera choice when reopening its authored history', async () => {
  const fixture = setup(undefined, undefined, true, false, true, true);
  await act(async () => {});
  expect(editor.camera).toBeUndefined();
  expect(io.attach).not.toHaveBeenCalled();
  expect(fixture.commit).not.toHaveBeenCalled();
});

it('ignores discovery that completes after the target session changed', async () => {
  let release!: (candidate: { id: string; filename: string }) => void;
  io.find.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      })
  );
  const old = setup(undefined, undefined, true);
  const replacement = setup(undefined, undefined, true, false, false);
  await act(async () => old.render(replacement.session));
  expect(replacement.commit).toHaveBeenCalledOnce();
  await act(async () => release({ id: 'old-camera', filename: 'old.webm' }));
  expect(old.commit).not.toHaveBeenCalled();
  expect(io.attach).toHaveBeenCalledOnce();
});

it('frames the selected smooth split destination crop instead of the preceding dock', async () => {
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  camera.positions = [
    {
      id: 'panel',
      time: 2,
      placement: camera.placement,
      split: 'left',
      crop: { zoom: 2, panX: 0.3, panY: -0.2 },
      transition: { type: 'ease-in-out', duration: 1 },
    },
  ];
  setup(camera);
  await act(async () => editor.navigate('panel'));
  expect(editor.split).toBe('left');
  expect(editor.crop).toEqual(camera.positions[0]!.crop);
  expect(editor.cropPlacement).toEqual({ x: 0, y: 0, width: 0.49, height: 1 });
  expect(editor.camera!.placement).toEqual(camera.placement);
});

it('uses the circle destination for dock crop and retains the authored 4:3 rectangle', async () => {
  const camera = createQuickEditWebcam('project-asset:camera', { width: 640, height: 480 }, source);
  camera.appearance.shape = 'circle';
  const authored = structuredClone(camera.placement);
  setup(camera);
  await act(async () => {});
  expect(editor.cropPlacement!.width * source.width).toBeCloseTo(
    editor.cropPlacement!.height * source.height,
    8
  );
  expect(editor.camera!.placement).toEqual(authored);
});

it('resizes only the current hidden ID with valid source bounds and preserves camera clocks', async () => {
  const camera = createQuickEditWebcam('project-asset:saved', source, source);
  camera.hiddenRanges = [
    { id: 'a', start: 1, end: 2 },
    { id: 'b', start: 4, end: 6 },
  ];
  const fixture = setup(camera);
  await act(async () => {});
  expect(fixture.session.getSnapshot().document.advancedContent.webcam?.hiddenRanges).toEqual(
    camera.hiddenRanges
  );
  const original = structuredClone(editor.camera!);
  expect(editor.canResizeHidden('b', { start: 3, end: 7 })).toBe(true);
  act(() => editor.resizeHidden('b', { start: 3, end: 7 }));
  expect(editor.camera!.hiddenRanges).toEqual([
    original.hiddenRanges[0],
    { id: 'b', start: 3, end: 7 },
  ]);
  expect(editor.selection).toEqual({ kind: 'annotation', id: 'note' });
  expect({ ...editor.camera!, hiddenRanges: original.hiddenRanges }).toEqual(original);
  await act(async () => {
    await fixture.session.flushAutosave(['content']);
  });
  expect(fixture.history).toHaveLength(1);
  expect(fixture.history[0]).toMatchObject({ target: 'advancedContent' });
  const before = editor.camera;
  for (const range of [
    { start: -1, end: 5 },
    { start: 3, end: 13 },
    { start: 1.5, end: 5 },
    { start: 5, end: 5.0001 },
    { start: NaN, end: 6 },
  ]) {
    expect(editor.canResizeHidden('b', range)).toBe(false);
    act(() => editor.resizeHidden('b', range));
    expect(editor.camera).toEqual(before);
  }
  act(() => editor.select({ kind: 'webcam-hidden', id: 'b' }));
  const stale = editor.resizeHidden;
  act(() => editor.remove());
  act(() => stale('b', { start: 8, end: 9 }));
  expect(editor.camera!.hiddenRanges).toEqual([original.hiddenRanges[0]]);
  allowed = false;
  act(() => editor.resizeHidden('a', { start: 0, end: 2 }));
  expect(editor.camera!.hiddenRanges).toEqual([original.hiddenRanges[0]]);
  expect(editor.duration).toBe(12);
});

it('merges a stale hidden resize with current camera edits and retries after command refusal', async () => {
  const camera = createQuickEditWebcam('project-asset:saved', source, source);
  camera.hiddenRanges = [{ id: 'hidden', start: 2, end: 4 }];
  const fixture = setup(camera);
  await act(async () => {});
  const staleResize = editor.resizeHidden;
  act(() => editor.patch({ offsetSeconds: 1.25 }));
  act(() => staleResize('hidden', { start: 3, end: 5 }));
  expect(editor.camera).toEqual({
    ...camera,
    offsetSeconds: 1.25,
    hiddenRanges: [{ id: 'hidden', start: 3, end: 5 }],
  });
  allowed = false;
  act(() => staleResize('hidden', { start: 4, end: 6 }));
  expect(editor.camera!.hiddenRanges).toEqual([{ id: 'hidden', start: 3, end: 5 }]);
  allowed = true;
  act(() => staleResize('hidden', { start: 4, end: 6 }));
  expect(editor.camera).toEqual({
    ...camera,
    offsetSeconds: 1.25,
    hiddenRanges: [{ id: 'hidden', start: 4, end: 6 }],
  });
  await act(async () => fixture.session.flushAutosave(['content']));
  const persisted = fixture.session.getSnapshot();
  expect(persisted.snapshot.workspace.source).toEqual(source);
  expect(persisted.document.advancedContent.webcam).toEqual(editor.camera);
  expect(fixture.history).toHaveLength(1);
  expect(editor.duration).toBe(12);
});

it('saves ratio and screen pan per pose and retains both when switching out of a split', async () => {
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  camera.split = 'left';
  camera.screenBehavior = 'shift';
  camera.positions = [
    {
      id: 'target',
      time: 2,
      placement: camera.placement,
      split: 'top',
      screenBehavior: 'shift',
      transition: { type: 'none', duration: 0 },
    },
  ];
  const fixture = setup(camera);
  await act(async () => editor.setSplitRatio('1/4'));
  await act(async () => editor.setScreenPan('x', 0.4));
  await act(async () => editor.navigate('target'));
  await act(async () => editor.setSplitRatio('1/3'));
  await act(async () => editor.setScreenPan('y', -0.6));
  await act(async () => editor.setSplit(null));
  await act(async () => editor.setSplit('top'));
  expect(editor.cropPlacement?.height).toBeCloseTo(0.98 / 3);
  await act(async () =>
    vi.waitFor(
      () => {
        expect(fixture.session.getSnapshot().document.advancedContent.webcam).toMatchObject({
          splitFraming: { ratio: '1/4', screenPan: { x: 0.4, y: 0 } },
          placement: camera.placement,
          appearance: camera.appearance,
          positions: [
            {
              id: 'target',
              split: 'top',
              splitFraming: { ratio: '1/3', screenPan: { x: 0, y: -0.6 } },
              placement: camera.placement,
            },
          ],
        });
      },
      { timeout: 2500 }
    )
  );
});

it('preserves playhead on camera position and hidden-range creation while keeping navigate default', async () => {
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  camera.hiddenRanges = [{ id: 'occupied', start: 7, end: 9 }];
  const fixture = setup(camera, true, true, false, false);
  const select = vi.fn();
  const seek = vi.fn();
  const seekSource = vi.fn();
  const seekResult = vi.fn();
  let hook!: ReturnType<typeof useReviewWebcamEditor>;
  function Probe() {
    const advanced = useReviewAdvanced(fixture.session);
    hook = useReviewWebcamEditor({
      commands: createReviewCommandFixture(() => ({
        duration: 12,
        time: 3,
        resultTime: 3,
        session: fixture.session,
        document: fixture.session.getSnapshot().document,
        advanced: advanced.readCurrent(),
        selection: { kind: 'none' },
      })),
      session: fixture.session,
      advanced,
      sourceDuration: 12,
      scene: source,
      time: 3,
      sourceTime: 3,
      selection: { kind: 'none' },
      select,
      seek,
      seekSource,
      seekResult,
      pause: () => {},
      allowed: () => true,
    });
    return null;
  }
  act(() => root!.render(<Probe />));

  act(() => hook.addPosition());
  expect(seek).not.toHaveBeenCalled();
  expect(seekSource).not.toHaveBeenCalled();
  expect(seekResult).not.toHaveBeenCalled();
  expect(select).toHaveBeenLastCalledWith(
    { kind: 'webcam-position', id: expect.any(String) },
    expect.anything(),
    { kind: 'preserve' }
  );
  const createdPositionId = hook.camera!.positions[0]!.id;

  expect(hook.hideRange).toMatchObject({ start: 3, end: 5 });
  act(() => hook.addHidden());
  const createdHidden = hook.camera!.hiddenRanges.find((range) => range.id !== 'occupied');
  expect(createdHidden).toMatchObject({ start: 3, end: 5 });
  expect(seek).not.toHaveBeenCalled();
  expect(seekSource).not.toHaveBeenCalled();
  expect(seekResult).not.toHaveBeenCalled();
  expect(select).toHaveBeenLastCalledWith(
    { kind: 'webcam-hidden', id: createdHidden!.id },
    expect.anything(),
    { kind: 'preserve' }
  );

  // Explicit navigate command keeps default seek intent.
  select.mockClear();
  act(() => hook.navigate(createdPositionId));
  expect(select).toHaveBeenLastCalledWith(
    { kind: 'webcam-position', id: createdPositionId },
    expect.anything()
  );
});

it('publishes webcam marker drag display time and clears on pointer-up before deferred admission', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const localRoot = createRoot(host);
  const projection = createTrackProjection(10, [
    {
      id: 'speed',
      kind: 'speed',
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const initial = createQuickEditWebcam('project-asset:camera', source, source);
  const camera: QuickEditWebcam = {
    ...initial,
    timeDomain: 'result',
    positions: [
      {
        id: 'p1',
        time: 3,
        placement: initial.placement,
        transition: { type: 'none', duration: 0 },
      },
      {
        id: 'p2',
        time: 4.5,
        placement: initial.placement,
        transition: { type: 'none', duration: 0 },
      },
    ],
  };
  const onBoundaryTime = vi.fn();
  const select = vi.fn();
  const navigate = vi.fn();
  const movePosition = vi.fn();
  let pendingAdmit: (() => void) | undefined;
  const admit = (action: () => void) => {
    pendingAdmit = action;
  };
  let clockMs = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
  try {
    act(() =>
      localRoot.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={projection.display.duration}
          onBoundaryTime={onBoundaryTime}
        >
          <div data-test-webcam-lane="">
            <ReviewWebcamPositionMarker
              camera={camera}
              cameraDuration={projection.resultDuration}
              selected={false}
              commands={{ select, navigate, movePosition }}
              index={0}
              display={projection.display}
              admit={admit}
            />
          </div>
        </ReviewTimelineResizeGuide>
      )
    );
    const lane = host.querySelector<HTMLDivElement>('[data-test-webcam-lane]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
    const marker = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.webcamPosition"]'
    )!;
    let captured = false;
    Object.assign(marker, {
      setPointerCapture: () => {
        captured = true;
      },
      hasPointerCapture: () => captured,
      releasePointerCapture: () => {
        captured = false;
      },
    });
    const dispatchPointer = (type: string, x: number, pointerId: number, altKey = true) =>
      act(() => {
        const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, altKey });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        marker.dispatchEvent(event);
      });

    // Simple click does not emit preview time and still selects on admission.
    dispatchPointer('pointerdown', 400, 1);
    expect(onBoundaryTime).not.toHaveBeenCalled();
    dispatchPointer('pointerup', 400, 1);
    expect(onBoundaryTime).not.toHaveBeenCalled();
    act(() => pendingAdmit?.());
    expect(select).toHaveBeenCalledExactlyOnceWith({ kind: 'webcam-position', id: 'p1' });

    // Drag across 2x speed region emits display time 5 and clears immediately on pointer-up before admission.
    pendingAdmit = undefined;
    dispatchPointer('pointerdown', 400, 2);
    expect(onBoundaryTime).not.toHaveBeenCalled();
    clockMs += 120;
    dispatchPointer('pointermove', 500, 2);
    expect(onBoundaryTime.mock.calls).toEqual([[5, expect.any(Function)]]);
    expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe(
      'calc(50% - 0.5px)'
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.resizeDuration"]')).toBeNull();
    dispatchPointer('pointerup', 500, 2);
    expect(onBoundaryTime.mock.calls).toEqual([[5, expect.any(Function)], [null]]);
    expect(movePosition).not.toHaveBeenCalled();
    act(() => pendingAdmit?.());
    expect(movePosition).toHaveBeenCalledExactlyOnceWith('p1', expect.closeTo(3.5, 6));

    // Escape and lostpointercapture clear without committing.
    onBoundaryTime.mockClear();
    movePosition.mockClear();
    pendingAdmit = undefined;
    dispatchPointer('pointerdown', 400, 3);
    clockMs += 120;
    dispatchPointer('pointermove', 500, 3);
    expect(onBoundaryTime.mock.calls).toEqual([[5, expect.any(Function)]]);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(onBoundaryTime.mock.calls).toEqual([[5, expect.any(Function)], [null]]);
    act(() => pendingAdmit?.());
    expect(movePosition).not.toHaveBeenCalled();

    onBoundaryTime.mockClear();
    pendingAdmit = undefined;
    dispatchPointer('pointerdown', 400, 4);
    clockMs += 120;
    dispatchPointer('pointermove', 500, 4);
    dispatchPointer('lostpointercapture', 500, 4);
    expect(onBoundaryTime.mock.calls).toEqual([[5, expect.any(Function)], [null]]);
    act(() => pendingAdmit?.());
    expect(movePosition).not.toHaveBeenCalled();
  } finally {
    now.mockRestore();
    act(() => localRoot.unmount());
    host.remove();
  }
});

it('seeks to accepted result time after webcam position move and skips refused or cut moves', async () => {
  const initial = createQuickEditWebcam('project-asset:camera', source, source);
  const camera: QuickEditWebcam = {
    ...initial,
    timeDomain: 'result',
    positions: [
      {
        id: 'p1',
        time: 1,
        placement: initial.placement,
        transition: { type: 'none', duration: 0 },
      },
    ],
  };
  const operations: ReviewOperation[] = [
    {
      id: 'op-speed',
      at: 1,
      target: 'edit',
      before: null,
      after: {
        id: 'speed',
        kind: 'speed',
        start: 2,
        end: 6,
        requestedStart: 2,
        requestedEnd: 6,
        rate: 2,
        audio: 'speed',
      },
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-cut',
      at: 2,
      target: 'edit',
      before: null,
      after: { id: 'cut', kind: 'cut', start: 6, end: 8, requestedStart: 6, requestedEnd: 8 },
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-hold',
      at: 3,
      target: 'edit',
      before: null,
      after: {
        id: 'hold',
        kind: 'freeze',
        start: 8,
        end: 8,
        requestedStart: 8,
        requestedEnd: 8,
        duration: 2,
        frameTime: 8,
        frameDuration: 0.04,
      },
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];
  const fixture = setup(
    camera,
    true,
    true,
    false,
    false,
    false,
    'recording:main',
    undefined,
    operations
  );
  const seek = vi.fn();
  const seekResult = vi.fn();
  const select = vi.fn();
  let locked = false;
  let hook!: ReturnType<typeof useReviewWebcamEditor>;
  function Probe() {
    const advanced = useReviewAdvanced(fixture.session);
    const edits = fixture.session.getSnapshot().document.edits;
    const segments = buildReviewTimeMap(source.duration, edits);
    const display = createReviewDisplayMap(source.duration, edits);
    const advancedWithLock = {
      ...advanced,
      readCurrent: () => {
        const current = advanced.readCurrent();
        return locked
          ? { ...current, ui: { ...current.ui, lockedTracks: { webcam: true } } }
          : current;
      },
    };
    hook = useReviewWebcamEditor({
      commands: createReviewCommandFixture(() => ({
        duration: 12,
        time: 1,
        resultTime: 1,
        session: fixture.session,
        document: fixture.session.getSnapshot().document,
        advanced: advancedWithLock.readCurrent(),
        selection: { kind: 'none' },
      })),
      session: fixture.session,
      advanced: advancedWithLock,
      sourceDuration: 12,
      scene: source,
      time: 1,
      sourceTime: 1,
      segments,
      display,
      selection: { kind: 'none' },
      select,
      seek,
      seekResult,
      pause: () => {},
      allowed: () => allowed,
    });
    return null;
  }
  act(() => root!.render(<Probe />));

  // Accepted move into 2x speed region: display 4 -> result 3.
  act(() => hook.movePosition('p1', 4));
  expect(seekResult).toHaveBeenCalledExactlyOnceWith(expect.closeTo(3, 6));
  expect(seek).not.toHaveBeenCalled();

  // Accepted move into freeze (hold) segment: display 9 -> result 5.
  seekResult.mockClear();
  act(() => hook.movePosition('p1', 9));
  expect(seekResult).toHaveBeenCalledExactlyOnceWith(expect.closeTo(5, 6));

  // Refused: no-op, stale id, locked track, disallowed admission.
  seekResult.mockClear();
  act(() => {
    hook.movePosition('p1', 9);
    hook.movePosition('missing', 5);
  });
  locked = true;
  act(() => hook.movePosition('p1', 5));
  locked = false;
  allowed = false;
  act(() => hook.movePosition('p1', 5));
  allowed = true;
  expect(seekResult).not.toHaveBeenCalled();

  // Cut-covered anchored move saves without seeking into an unreachable cut.
  act(() => hook.movePosition('p1', 7));
  expect(seekResult).not.toHaveBeenCalled();
  await act(async () => fixture.session.flushAutosave(['content']));
  expect(fixture.session.getSnapshot().document.advancedContent.webcam?.positions[0]).toMatchObject(
    { pointAnchor: { sourceTime: 7 } }
  );
  expect(fixture.history).toHaveLength(operations.length + 1);
});

it('publishes a memoized webcam position drag draft without reissuing resources and clears on cancel', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const localRoot = createRoot(host);
  const camera: QuickEditWebcam = {
    ...createQuickEditWebcam(
      'project-asset:cam-1',
      { width: 160, height: 90 },
      { width: 160, height: 90 }
    ),
    positions: [
      {
        id: 'p1',
        time: 2,
        placement: { x: 0.72, y: 0.7, width: 0.24, height: 0.24 },
        transition: { type: 'none', duration: 0 },
      },
    ],
  };
  const authoredBase: QuickEditAdvancedState = {
    ...createQuickEditAdvancedState(),
    webcam: camera,
  };
  const projection = createTrackProjection(12, []);
  const movePosition = vi.fn();
  const renderMarker = () =>
    act(() =>
      localRoot.render(
        <div data-test-webcam-lane style={{ width: '1200px', height: '32px' }}>
          <ReviewWebcamPositionMarker
            camera={camera}
            cameraDuration={12}
            selected={false}
            commands={{ select: vi.fn(), navigate: vi.fn(), movePosition }}
            index={0}
            display={projection.display}
            admit={(action) => action()}
          />
        </div>
      )
    );
  let clockMs = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
  try {
    renderMarker();
    const lane = host.querySelector<HTMLDivElement>('[data-test-webcam-lane]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 32));
    const marker = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.webcamPosition"]'
    )!;
    let captured = false;
    Object.assign(marker, {
      setPointerCapture: () => {
        captured = true;
      },
      hasPointerCapture: () => captured,
      releasePointerCapture: () => {
        captured = false;
      },
    });
    const dispatchPointer = (type: string, x: number, pointerId: number) =>
      act(() => {
        const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, altKey: true });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        marker.dispatchEvent(event);
      });
    gestureGuideSpy.mockClear();

    // Drag p1 from 2s (x=200) to 4s (x=400) without writing or reissuing resources.
    dispatchPointer('pointerdown', 200, 1);
    clockMs += 120;
    dispatchPointer('pointermove', 400, 1);
    expect(movePosition).not.toHaveBeenCalled();
    const [gesture, displayTime, draft] = gestureGuideSpy.mock.calls.at(-1)!;
    expect(gesture).not.toBeNull();
    expect(displayTime).toBeCloseTo(4, 6);
    expect(draft).toEqual(expect.any(Function));
    const drafted = draft!(authoredBase);
    expect(drafted.webcam?.positions[0]?.time).toBeCloseTo(4, 6);
    expect(drafted.webcam?.assetId).toBe(camera.assetId);
    expect(drafted.webcam?.appearance).toEqual(camera.appearance);
    expect(authoredBase.webcam?.positions[0]?.time).toBe(2);
    expect(drafted.zoom).toBe(authoredBase.zoom);

    // Rerender with unchanged target keeps the memoized draft reference.
    renderMarker();
    expect(gestureGuideSpy.mock.calls.at(-1)?.[2]).toBe(draft);

    // Escape clears the active draft and leaves authored values intact.
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(gestureGuideSpy.mock.calls.at(-1)?.[2]).toBeUndefined();
    expect(movePosition).not.toHaveBeenCalled();
    expect(authoredBase.webcam?.positions[0]?.time).toBe(2);
  } finally {
    now.mockRestore();
    act(() => localRoot.unmount());
    host.remove();
  }
});

it(
  'releases capture on current.node before previewPosition(null) ' +
    'and keeps select/commit/cancel order on webcam position marker',
  () => {
    const host = document.createElement('div');
    document.body.append(host);
    const localRoot = createRoot(host);
    const camera: QuickEditWebcam = {
      ...createQuickEditWebcam('project-asset:cam-1', source, source),
      positions: [
        {
          id: 'p1',
          time: 2,
          placement: { x: 0.72, y: 0.7, width: 0.24, height: 0.24 },
          transition: { type: 'none', duration: 0 },
        },
      ],
    };
    const projection = createTrackProjection(12, []);
    const order: string[] = [];
    const select = vi.fn(() => {
      order.push('select');
    });
    const previewPosition = vi.fn((time: number | null) => {
      order.push(`preview:${time === null ? 'null' : time.toFixed(1)}`);
    });
    const movePosition = vi.fn((_id: string, time: number) => {
      order.push(`commit:${time.toFixed(1)}`);
      return time;
    });
    let pendingAdmit: (() => void) | undefined;
    const admit = (action: () => void) => {
      pendingAdmit = action;
    };
    const lanePointerUps = vi.fn();
    let clockMs = 0;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
    try {
      act(() =>
        localRoot.render(
          <div
            data-test-webcam-lane=""
            style={{ width: '1200px', height: '32px' }}
            onPointerUp={lanePointerUps}
          >
            <ReviewWebcamPositionMarker
              camera={camera}
              cameraDuration={12}
              selected={false}
              commands={{ select, navigate: vi.fn(), movePosition, previewPosition }}
              index={0}
              display={projection.display}
              admit={admit}
            />
          </div>
        )
      );
      const lane = host.querySelector<HTMLDivElement>('[data-test-webcam-lane]')!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 32));
      const marker = host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.webcamPosition"]'
      )!;
      let capturedId: number | null = null;
      Object.assign(marker, {
        setPointerCapture: (id: number) => {
          capturedId = id;
        },
        hasPointerCapture: (id: number) => {
          order.push(`has:${id}`);
          return capturedId === id;
        },
        releasePointerCapture: (id: number) => {
          order.push(`release:${id}`);
          capturedId = null;
        },
      });
      const dispatchPointer = (type: string, x: number, pointerId: number) =>
        act(() => {
          const event = new MouseEvent(type, {
            bubbles: true,
            button: 0,
            clientX: x,
            altKey: true,
          });
          Object.defineProperty(event, 'pointerId', { value: pointerId });
          marker.dispatchEvent(event);
        });

      // Drag commit order: mismatch stops propagation without releasing; match releases
      // before preview(null), then deferred commit.
      dispatchPointer('pointerdown', 200, 5);
      clockMs += 120;
      dispatchPointer('pointermove', 400, 5);
      order.length = 0;
      dispatchPointer('pointerup', 400, 99);
      expect(lanePointerUps).not.toHaveBeenCalled();
      expect(order).toEqual([]);
      expect(capturedId).toBe(5);

      dispatchPointer('pointerup', 400, 5);
      expect(lanePointerUps).not.toHaveBeenCalled();
      expect(order).toEqual(['has:5', 'release:5', 'preview:null']);
      act(() => pendingAdmit?.());
      expect(order).toEqual(['has:5', 'release:5', 'preview:null', 'commit:4.0']);

      // Click select order: release before preview(null), then deferred select.
      order.length = 0;
      pendingAdmit = undefined;
      dispatchPointer('pointerdown', 200, 6);
      dispatchPointer('pointerup', 200, 6);
      expect(order).toEqual(['has:6', 'release:6', 'preview:null']);
      act(() => pendingAdmit?.());
      expect(order).toEqual(['has:6', 'release:6', 'preview:null', 'select']);

      // Cancel order: release before preview(null), and deferred admission becomes a no-op.
      order.length = 0;
      pendingAdmit = undefined;
      dispatchPointer('pointerdown', 200, 7);
      clockMs += 120;
      dispatchPointer('pointermove', 350, 7);
      order.length = 0;
      dispatchPointer('pointercancel', 350, 7);
      expect(order).toEqual(['has:7', 'release:7', 'preview:null']);
      act(() => pendingAdmit?.());
      expect(order).toEqual(['has:7', 'release:7', 'preview:null']);
    } finally {
      now.mockRestore();
      act(() => localRoot.unmount());
      host.remove();
    }
  }
);
