import { expect, it, vi } from 'vitest';
import { createReviewInteractionEditor, type ReviewPendingKeyPress } from './interaction-editor';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type { ReviewDocument, ReviewSelection } from '../../features/video/review/types';

type Input = Parameters<typeof createReviewInteractionEditor>[0];
function fixture() {
  const advanced = createQuickEditAdvancedState();
  let document: ReviewDocument = {
    annotations: [],
    edits: [],
    canvasComments: [],
    advancedContent: reviewAdvancedContentBaseline(advanced),
  };
  let pending: ReviewPendingKeyPress | null = null;
  let selection: ReviewSelection = { kind: 'none' };
  const input: Input = {
    commands: createReviewCommandFixture(
      () => ({
        duration: input.sourceDuration ?? input.duration,
        time: input.time,
        resultTime: input.time,
        document,
        advanced,
        selection,
      }),
      { beforeAction: (action) => input.beforeAction(action) }
    ),
    advanced,
    duration: 10,
    time: 9.9,
    setMode: vi.fn(),
    setActiveSelection: vi.fn((next) => {
      selection = next;
    }),
    get pendingKeyPress() {
      return pending;
    },
    readPendingKeyPress: () => pending,
    setPendingKeyPress: vi.fn((next) => {
      pending = next;
    }),
    discardPendingKeyPress: vi.fn(() => {
      pending = null;
      selection = { kind: 'none' };
    }),
    seek: vi.fn(),
    beforeAction: (action) => {
      action();
    },
    canStart: () => true,
    setInteractionTimeline: vi.fn((update) => {
      advanced.interactionTimeline = update(
        advanced.interactionTimeline ?? { presses: [], overrides: [] }
      );
    }),
    setKeyAnimations: vi.fn((update) => {
      advanced.keyAnimations = update(advanced.keyAnimations ?? []);
    }),
    setClickAnimations: vi.fn((update) => {
      advanced.clickAnimations = update(advanced.clickAnimations ?? []);
    }),
  };
  return {
    input,
    advanced,
    setEdits: (edits: ReviewDocument['edits']) => {
      document = { ...document, edits };
    },
    getPending: () => pending,
    getSelection: () => selection,
    setSelection: (next: ReviewSelection) => {
      selection = next;
    },
    editor: createReviewInteractionEditor(input),
  };
}
const captured: ReviewTelemetryMarker = {
  ref: { kind: 'action', id: 'captured' },
  eventType: 'CLICK',
  target: 'Target',
  start: 2,
  end: 3,
  mouseButton: 2,
  focusPoint: { x: 0.2, y: 0.8 },
};

it('refuses blocked, invalid and cancelled commands without staging content', () => {
  const { input, editor } = fixture();
  for (const [start, end] of [
    [-1, 2],
    [1, 11],
    [3, 2],
    [NaN, 3],
  ])
    editor.update(captured, start!, end!);
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  input.canStart = () => false;
  editor.add('mouse');
  editor.changePress('missing', { button: 1 });
  editor.update(captured, 2, 3);
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  input.canStart = () => true;
  input.beforeAction = () => {};
  editor.add('keyboard');
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  input.beforeAction = (action) => {
    action();
  };
  input.duration = 0.01;
  editor.add('keyboard');
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
});

it('retains captured presentation when retimed and protects captured facts from deletion', () => {
  const { input, advanced, editor } = fixture();
  editor.update(captured, 4, 5);
  expect(advanced.interactionTimeline?.overrides).toEqual([
    expect.objectContaining({
      ref: captured.ref,
      start: 4,
      end: 5,
      enabled: true,
      source: expect.objectContaining({ id: 'captured', x: 0.2, y: 0.8, button: 2 }),
    }),
  ]);
  editor.update({ ...captured, start: 4, end: 5 }, 6, 7);
  expect(advanced.interactionTimeline?.overrides).toHaveLength(1);
  expect(advanced.interactionTimeline?.overrides[0]).toMatchObject({
    start: 6,
    sourceRange: { start: 2, end: 3 },
  });
  vi.mocked(input.setInteractionTimeline).mockClear();
  editor.remove(captured);
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  expect(captured.start).toBe(2);
});

it('copies authored mouse appearance, edits its position and disables only the selected authored press', () => {
  const { input, advanced, editor } = fixture();
  const added = vi.fn();
  editor.add('mouse', { kind: 'range', start: 9.9, end: 12 }, captured, added);
  expect(added).toHaveBeenCalledOnce();
  const first = advanced.interactionTimeline!.presses[0]!;
  expect(first).toMatchObject({ start: 9.9, end: 10, button: 2, x: 0.2, y: 0.8 });
  const next = createReviewInteractionEditor(input);
  next.changePress(first.id, { button: 1, x: 0.4 });
  expect(advanced.interactionTimeline!.presses[0]).toMatchObject({ button: 1, x: 0.4 });
  next.copy({ ...captured, ref: { kind: 'action', id: first.id } });
  expect(advanced.interactionTimeline!.presses).toHaveLength(2);
  expect(new Set(advanced.interactionTimeline!.presses.map((p) => p.id)).size).toBe(2);
  next.remove({ ...captured, ref: { kind: 'action', id: first.id } });
  expect(advanced.interactionTimeline!.overrides).toContainEqual(
    expect.objectContaining({
      ref: { kind: 'action', id: first.id },
      enabled: false,
    })
  );
  expect(input.setActiveSelection).toHaveBeenLastCalledWith({ kind: 'none' });
});

it('stages the key and animation only on assignment and copies the assigned keys', () => {
  const { input, advanced, getPending, getSelection, editor } = fixture();
  const added = vi.fn();
  editor.startKeyboardDraft(undefined, added);
  expect(added).toHaveBeenCalledOnce();
  const firstDraft = getPending();
  expect(firstDraft).not.toBeNull();
  expect(firstDraft).toMatchObject({ start: 9.9, end: 10 });
  expect(getSelection()).toEqual({
    kind: 'telemetry',
    ref: { kind: 'action', id: firstDraft!.id },
  });
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  expect(input.setKeyAnimations).not.toHaveBeenCalled();
  expect(advanced.interactionTimeline).toBeUndefined();

  // Repeated add replaces the unassigned draft cleanly without writing history.
  input.time = 4;
  editor.startKeyboardDraft(undefined, added);
  const secondDraft = getPending()!;
  expect(secondDraft.id).not.toBe(firstDraft!.id);
  expect(secondDraft).toMatchObject({ start: 4, end: 4.2 });
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  expect(input.setKeyAnimations).not.toHaveBeenCalled();

  // First valid key commits both the authored press and its enabled key animation.
  const handoff = vi.fn(() => expect(getPending()?.id).toBe(secondDraft.id));
  editor.commitKeyboardDraft(secondDraft.id, 'Cmd+K', ['Cmd', 'K'], handoff);
  expect(handoff).toHaveBeenCalledOnce();
  expect(getPending()).toBeNull();
  expect(input.setInteractionTimeline).toHaveBeenCalledOnce();
  expect(input.setKeyAnimations).toHaveBeenCalledOnce();
  expect(advanced.interactionTimeline?.presses).toEqual([
    expect.objectContaining({
      id: secondDraft.id,
      family: 'keyboard',
      timeDomain: 'result',
      start: 4,
      end: 4.2,
      label: 'Cmd+K',
      keys: ['Cmd', 'K'],
    }),
  ]);
  expect(advanced.keyAnimations).toEqual([
    expect.objectContaining({ id: secondDraft.id, enabled: true }),
  ]);

  // Copying an assigned keyboard press creates an immediately committed copy preserving keys.
  const committed = createReviewInteractionEditor(input);
  committed.copy({
    timeDomain: 'result',
    ref: { kind: 'action', id: secondDraft.id },
    eventType: 'KEY',
    start: 4,
    end: 4.2,
    target: 'Cmd+K',
  });
  expect(getPending()).toBeNull();
  expect(advanced.interactionTimeline?.presses).toHaveLength(2);
  expect(advanced.interactionTimeline?.presses[1]).toMatchObject({
    family: 'keyboard',
    label: 'Cmd+K',
    keys: ['Cmd', 'K'],
  });
});

it('discards pending drafts cleanly and refuses stale or invalid admissions without writing', () => {
  const { input, advanced, setEdits, getPending, getSelection, editor } = fixture();
  input.time = 2;
  editor.startKeyboardDraft();
  const draft = getPending()!;
  expect(draft).not.toBeNull();
  editor.discardKeyboardDraft(draft.id);
  expect(getPending()).toBeNull();
  expect(getSelection()).toEqual({ kind: 'none' });
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  expect(input.setKeyAnimations).not.toHaveBeenCalled();

  // Refused selection publication rolls back the pending draft.
  vi.mocked(input.setActiveSelection).mockReturnValueOnce(false);
  const added = vi.fn();
  editor.startKeyboardDraft(undefined, added);
  expect(getPending()).toBeNull();
  expect(added).not.toHaveBeenCalled();

  // Stale temporal edits between start and commit refuse and discard the draft.
  editor.startKeyboardDraft();
  const staleDraft = getPending()!;
  setEdits([
    {
      id: 'cut-1',
      kind: 'cut',
      start: 0,
      end: 1,
      requestedStart: 0,
      requestedEnd: 1,
    },
  ]);
  editor.commitKeyboardDraft(staleDraft.id, 'K', ['K']);
  expect(getPending()).toBeNull();
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  expect(input.setKeyAnimations).not.toHaveBeenCalled();
  expect(advanced.interactionTimeline).toBeUndefined();

  // Empty label/keys or over-limit presses never stage partial writes.
  setEdits([]);
  editor.startKeyboardDraft();
  const invalidDraft = getPending()!;
  editor.commitKeyboardDraft(invalidDraft.id, '   ', []);
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  advanced.interactionTimeline = {
    presses: Array.from({ length: 10000 }, (_, i) => ({
      timeDomain: 'result' as const,
      id: `p-${i}`,
      family: 'keyboard' as const,
      start: 0,
      end: 0.2,
      label: 'A',
      button: 0 as const,
      x: 0.5,
      y: 0.5,
    })),
    overrides: [],
  };
  editor.commitKeyboardDraft(invalidDraft.id, 'K', ['K']);
  expect(getPending()).toBeNull();
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  expect(input.setKeyAnimations).not.toHaveBeenCalled();
});

it('does not commit an assigned key after its draft is canceled during admission', () => {
  const { input, getPending, editor } = fixture();
  editor.startKeyboardDraft();
  const draft = getPending()!;
  const renderedEditor = createReviewInteractionEditor({ ...input, pendingKeyPress: draft });
  let continueAdmission: (() => void) | undefined;
  input.beforeAction = (action) => {
    continueAdmission = action;
  };
  const handoff = vi.fn();
  renderedEditor.commitKeyboardDraft(draft.id, 'K', ['K'], handoff);
  expect(continueAdmission).toBeTypeOf('function');
  expect(handoff).not.toHaveBeenCalled();
  editor.discardKeyboardDraft(draft.id);
  expect(getPending()).toBeNull();
  continueAdmission!();
  expect(handoff).not.toHaveBeenCalled();
  expect(input.setInteractionTimeline).not.toHaveBeenCalled();
  expect(input.setKeyAnimations).not.toHaveBeenCalled();
});

it('removes a cut-covered or tail anchored press even when its authored end exceeds shortened result duration', () => {
  const { input, advanced } = fixture();
  input.duration = 7;
  input.sourceDuration = 12;
  advanced.interactionTimeline = {
    presses: [
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 2.4, end: 2.6, offset: 0, rate: 1 }],
        id: 'k-inside',
        family: 'keyboard',
        start: 2.4,
        end: 2.6,
        label: 'K',
        keys: ['K'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 8.2, end: 9.0, offset: 0, rate: 1 }],
        id: 'm-tail',
        family: 'mouse',
        start: 8.2,
        end: 9.0,
        label: 'Click',
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  };
  const rendered = createReviewInteractionEditor(input);
  rendered.remove({
    timeDomain: 'result',
    ref: { kind: 'action', id: 'm-tail' },
    eventType: 'CLICK',
    start: 8.2,
    end: 9.0,
    target: 'Click',
  });
  expect(advanced.interactionTimeline.overrides).toContainEqual(
    expect.objectContaining({
      ref: { kind: 'action', id: 'm-tail' },
      enabled: false,
    })
  );
  rendered.remove({
    timeDomain: 'result',
    ref: { kind: 'action', id: 'k-inside' },
    eventType: 'KEY',
    start: 2.4,
    end: 2.6,
    target: 'K',
  });
  expect(advanced.interactionTimeline.overrides).toContainEqual(
    expect.objectContaining({
      ref: { kind: 'action', id: 'k-inside' },
      enabled: false,
    })
  );
});

it(
  'copies an anchored result-domain press at its post-Cut effective placement, handles split ' +
    'windows, clamps tail, and skips cut-covered presses',
  () => {
    const { input, advanced, setEdits } = fixture();
    input.sourceDuration = 15;
    input.duration = 12;
    input.time = 0;
    setEdits([
      {
        id: 'cut-1',
        kind: 'cut',
        start: 1,
        end: 4,
        requestedStart: 1,
        requestedEnd: 4,
      },
    ]);
    advanced.interactionTimeline = {
      presses: [
        {
          timeDomain: 'result',
          visualAnchor: [{ start: 7, end: 7.2, offset: 0, rate: 1 }],
          id: 'p-after',
          family: 'keyboard',
          start: 7,
          end: 7.2,
          label: 'Cmd+S',
          keys: ['Cmd', 'S'],
          button: 0,
          x: 0.5,
          y: 0.5,
        },
        {
          timeDomain: 'result',
          visualAnchor: [{ start: 0.5, end: 5, offset: 0, rate: 1 }],
          id: 'p-split',
          family: 'mouse',
          start: 0.5,
          end: 5,
          label: 'Click',
          button: 0,
          x: 0.4,
          y: 0.6,
        },
        {
          timeDomain: 'result',
          visualAnchor: [{ start: 14.9, end: 15, offset: 0, rate: 1 }],
          id: 'p-tail',
          family: 'mouse',
          start: 14.9,
          end: 15,
          label: 'Click',
          button: 0,
          x: 0.5,
          y: 0.5,
        },
        {
          timeDomain: 'result',
          visualAnchor: [{ start: 2, end: 2.2, offset: 0, rate: 1 }],
          id: 'p-inside',
          family: 'keyboard',
          start: 2,
          end: 2.2,
          label: 'K',
          keys: ['K'],
          button: 0,
          x: 0.5,
          y: 0.5,
        },
      ],
      overrides: [],
    };

    const rendered = createReviewInteractionEditor(input);
    rendered.copy({
      timeDomain: 'result',
      ref: { kind: 'action', id: 'p-after' },
      eventType: 'KEY',
      start: 7,
      end: 7.2,
      target: 'Cmd+S',
    });
    expect(advanced.interactionTimeline.presses).toHaveLength(5);
    const afterCopy = advanced.interactionTimeline.presses[4]!;
    expect(afterCopy.timeDomain).toBe('result');
    expect(afterCopy.visualAnchor).toBeUndefined();
    expect(afterCopy.start).toBeCloseTo(4.2, 6);
    expect(afterCopy.end).toBeCloseTo(4.4, 6);
    expect(afterCopy.keys).toEqual(['Cmd', 'S']);

    // Split window across Cut [1, 4]: retained slices [0.5, 1] + [1, 2] -> end 2.0, duration 1.5.
    rendered.copy({
      timeDomain: 'result',
      ref: { kind: 'action', id: 'p-split' },
      eventType: 'CLICK',
      start: 0.5,
      end: 5,
      target: 'Click',
    });
    expect(advanced.interactionTimeline.presses).toHaveLength(6);
    const splitCopy = advanced.interactionTimeline.presses[5]!;
    expect(splitCopy.start).toBeCloseTo(2, 6);
    expect(splitCopy.end).toBeCloseTo(3.5, 6);

    // Tail press [14.9, 15] renders at [11.9, 12]; copy clamps cleanly to [11.95, 12].
    rendered.copy({
      timeDomain: 'result',
      ref: { kind: 'action', id: 'p-tail' },
      eventType: 'CLICK',
      start: 14.9,
      end: 15,
      target: 'Click',
    });
    expect(advanced.interactionTimeline.presses).toHaveLength(7);
    const tailCopy = advanced.interactionTimeline.presses[6]!;
    expect(tailCopy.start).toBeCloseTo(11.95, 6);
    expect(tailCopy.end).toBeCloseTo(12, 6);

    // Fully cut-covered press [2, 2.2] has no retained placement -> copy does not stage.
    rendered.copy({
      timeDomain: 'result',
      ref: { kind: 'action', id: 'p-inside' },
      eventType: 'KEY',
      start: 2,
      end: 2.2,
      target: 'K',
    });
    expect(advanced.interactionTimeline.presses).toHaveLength(7);

    // Disabled override does not stage a copy; enabled override with anchor projects its own anchor.
    advanced.interactionTimeline.overrides = [
      {
        ref: { kind: 'action', id: 'p-after' },
        timeDomain: 'result',
        start: 7,
        end: 7.2,
        enabled: false,
        visualAnchor: [{ start: 7, end: 7.2, offset: 0, rate: 1 }],
      },
    ];
    rendered.copy({
      timeDomain: 'result',
      ref: { kind: 'action', id: 'p-after' },
      eventType: 'KEY',
      start: 7,
      end: 7.2,
      target: 'Cmd+S',
    });
    expect(advanced.interactionTimeline.presses).toHaveLength(7);

    advanced.interactionTimeline.overrides = [
      {
        ref: { kind: 'action', id: 'p-after' },
        timeDomain: 'result',
        start: 8,
        end: 8.2,
        enabled: true,
        visualAnchor: [{ start: 8, end: 8.2, offset: 0, rate: 1 }],
      },
    ];
    rendered.copy({
      timeDomain: 'result',
      ref: { kind: 'action', id: 'p-after' },
      eventType: 'KEY',
      start: 8,
      end: 8.2,
      target: 'Cmd+S',
    });
    expect(advanced.interactionTimeline.presses).toHaveLength(8);
    expect(advanced.interactionTimeline.presses[7]!.start).toBeCloseTo(5.2, 6);
    expect(advanced.interactionTimeline.presses[7]!.end).toBeCloseTo(5.4, 6);
  }
);

it('passes preserve intent on add, keyboard draft, commit, and copy while keeping explicit select default', () => {
  const { input, advanced, getPending, editor } = fixture();
  input.time = 2;

  editor.add('mouse');
  const mouseId = advanced.interactionTimeline!.presses[0]!.id;
  expect(input.setActiveSelection).toHaveBeenLastCalledWith(
    { kind: 'telemetry', ref: { kind: 'action', id: mouseId } },
    expect.anything(),
    { kind: 'preserve' }
  );

  editor.startKeyboardDraft();
  const draft = getPending()!;
  expect(input.setActiveSelection).toHaveBeenLastCalledWith(
    { kind: 'telemetry', ref: { kind: 'action', id: draft.id } },
    expect.anything(),
    { kind: 'preserve' }
  );

  editor.commitKeyboardDraft(draft.id, 'Cmd+K', ['Cmd', 'K']);
  expect(input.setActiveSelection).toHaveBeenLastCalledWith(
    { kind: 'telemetry', ref: { kind: 'action', id: draft.id } },
    expect.anything(),
    { kind: 'preserve' }
  );

  const rendered = createReviewInteractionEditor(input);
  rendered.copy({
    timeDomain: 'result',
    ref: { kind: 'action', id: draft.id },
    eventType: 'KEY',
    start: draft.start,
    end: draft.end,
    target: 'Cmd+K',
  });
  const copyId = advanced.interactionTimeline!.presses.at(-1)!.id;
  expect(input.setActiveSelection).toHaveBeenLastCalledWith(
    { kind: 'telemetry', ref: { kind: 'action', id: copyId } },
    expect.anything(),
    { kind: 'preserve' }
  );

  // Explicit select keeps default intent.
  rendered.select(captured);
  expect(input.setActiveSelection).toHaveBeenLastCalledWith(
    { kind: 'telemetry', ref: captured.ref },
    expect.anything()
  );
});
