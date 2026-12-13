import { resolveVideoCompositionCursor } from '../composition/timeline/frame/cursor';
import { evaluateCursorMotion } from './cursor-motion';
import { authoredCursorFocusPath, updateCursorFocusKey } from './cursor-focus-path/authoring';
import { resolveProjectCursorFocusPath } from './cursor-focus-path/projection';
import { resolveProjectCursorFocus } from './cursor-focus-path/projection';
import { expect, it } from 'vitest';
import { createVideoProjectFromRecording } from './factories/creation';
import { applyVideoProjectMutationPatch } from './mutation';
import { parseHydratableVideoProject, isExportReadyVideoProject } from './validation/root';
import {
  createSourceInteractionActionLookup,
  parseVideoProjectSourceInteractionDocuments,
  duplicateProjectSourceInteractionDocuments,
  projectSourceInteractionActions,
  resolveProjectSourceInteractionDocument,
  sourceInteractionActionVisualAnchor,
  type VideoProjectSourceInteractionDocument,
} from './source-interaction-documents';

function fixture() {
  const seed = createVideoProjectFromRecording({
    recordingId: 'recording',
    filename: 'Source.webm',
    width: 640,
    height: 360,
    duration: 8,
    mimeType: 'video/webm',
    size: 100,
    hasAudio: true,
  });
  const video = seed.clips.find((clip) => clip.type === 'VIDEO')!;
  const document: VideoProjectSourceInteractionDocument = {
    id: 'source-input',
    binding: { assetId: video.assetId, sourceInstanceId: video.sourceInstanceId! },
    cursorMotions: [
      {
        id: 'cursor',
        start: 1,
        end: 7,
        enabled: true,
        shape: 'pointer',
        size: 44,
        color: '#eeeeee',
        outline: '#222222',
        shadow: true,
        easing: 'smooth',
        points: [
          { id: 'a', at: 0, x: 0.2, y: 0.3 },
          { id: 'b', at: 1, x: 0.8, y: 0.7 },
        ],
      },
    ],
    timeline: {
      presses: [
        {
          id: 'key',
          family: 'keyboard',
          start: 2,
          end: 3,
          label: 'Cmd+K',
          keys: ['Cmd', 'K'],
          button: 0,
          x: 0.5,
          y: 0.5,
        },
      ],
      overrides: [],
    },
    cursorEnabled: true,
    keyboardEnabled: true,
    mouseEnabled: false,
  };
  return { seed, video, document };
}

it('admits detached bounded source documents and preserves authoring through versioned mutation/reopen', () => {
  const { seed, document } = fixture();
  const parsed = parseVideoProjectSourceInteractionDocuments([document]);
  expect(parsed).toEqual([document]);
  document.cursorMotions[0]!.points[0]!.x = 0.4;
  expect(parsed?.[0]?.cursorMotions[0]?.points[0]?.x).toBe(0.2);
  const project = applyVideoProjectMutationPatch(seed, { sourceInteractionDocuments: [document] });
  expect(project.version).toBe(54);
  expect(
    parseHydratableVideoProject(JSON.parse(JSON.stringify(project)))?.sourceInteractionDocuments
  ).toEqual([document]);
  expect(parseHydratableVideoProject({ ...project, version: 53 })).toBeNull();
  expect(parseHydratableVideoProject(seed)).not.toBeNull();
});
it('rejects malformed, duplicate, foreign and ambiguous source references before export', () => {
  const { seed, document, video } = fixture();
  expect(
    parseVideoProjectSourceInteractionDocuments([{ ...document, unexpected: true }])
  ).toBeNull();
  expect(
    parseVideoProjectSourceInteractionDocuments([{ ...document, cursorEnabled: 'true' }])
  ).toBeNull();
  expect(parseVideoProjectSourceInteractionDocuments([document, document])).toBeNull();
  expect(
    parseVideoProjectSourceInteractionDocuments([
      { ...document, cursorMotions: [{ ...document.cursorMotions[0], size: 999 }] },
    ])
  ).toBeNull();
  expect(
    parseVideoProjectSourceInteractionDocuments([
      {
        ...document,
        timeline: {
          presses: [],
          overrides: [{ ref: { kind: 'foreign', id: 'bad' }, start: 0, end: 1, enabled: true }],
        },
      },
    ])
  ).toBeNull();
  expect(
    isExportReadyVideoProject({
      ...seed,
      version: 54,
      sourceInteractionDocuments: [
        { ...document, binding: { ...document.binding, assetId: 'foreign' } },
      ],
    })
  ).toBe(false);
  const other = { ...seed.assets[0]!, id: 'another' };
  expect(
    isExportReadyVideoProject({
      ...seed,
      version: 54,
      assets: [...seed.assets, other],
      clips: seed.clips.map((clip) =>
        clip.id === video.id ? { ...clip, assetId: other.id } : clip
      ),
      sourceInteractionDocuments: [document],
    })
  ).toBe(false);
});
it('uses the exact active clip source clock across speed, relocation, held frames and hidden tracks', () => {
  const { seed, video, document } = fixture();
  const clip = {
    ...video,
    startTime: 10,
    duration: 2,
    sourceStart: 2,
    sourceDuration: 4,
    playbackRate: 2,
    playbackWindow: { offset: 0, holdAt: 0.5 },
  };
  const project = { ...seed, clips: [clip], sourceInteractionDocuments: [document] };
  expect(resolveProjectSourceInteractionDocument(project, 10.25)?.sourceTime).toBe(2.5);
  expect(resolveProjectSourceInteractionDocument(project, 11)?.sourceTime).toBe(3);
  expect(resolveProjectSourceInteractionDocument(project, 12)).toBeNull();
  expect(resolveProjectSourceInteractionDocument(project, 10.25, 'foreign')).toBeNull();
  expect(
    resolveProjectSourceInteractionDocument(
      { ...project, tracks: seed.tracks.map((track) => ({ ...track, visible: false })) },
      10.25
    )
  ).toBeNull();
  expect(resolveProjectSourceInteractionDocument({ ...project, clips: [] }, 10.25)).toBeNull();
});

it('uses the same authored curve for Native cursor pixels and camera focus without rewriting source facts', () => {
  const { seed, document, video } = fixture();
  const project = applyVideoProjectMutationPatch(seed, { sourceInteractionDocuments: [document] });
  const before = structuredClone(project);
  const expected = evaluateCursorMotion(document.cursorMotions, 3)!;
  const cursor = resolveVideoCompositionCursor(project, 3, [], video.id);
  expect(cursor).toMatchObject({
    artwork: { shape: 'pointer', color: '#eeeeee', outline: '#222222', shadow: true },
    scale: 44 / 256,
  });
  expect(cursor?.x).toBeCloseTo(expected.x * seed.width, 8);
  expect(cursor?.y).toBeCloseTo(expected.y * seed.height, 8);
  const focus = resolveProjectCursorFocus(project, 3, undefined, video.id);
  expect(focus?.x).toBeCloseTo(expected.x * seed.width, 8);
  expect(focus?.y).toBeCloseTo(expected.y * seed.height, 8);
  expect(resolveVideoCompositionCursor(project, 7, [], video.id)).toBeNull();
  expect(
    resolveVideoCompositionCursor(
      { ...project, sourceInteractionDocuments: [{ ...document, cursorEnabled: false }] },
      3,
      [],
      video.id
    )
  ).toBeNull();
  expect(project).toEqual(before);
});

it('preserves subsequent Native focus edits over transferred source cursor motion', () => {
  const { seed, document } = fixture();
  const project = applyVideoProjectMutationPatch(seed, { sourceInteractionDocuments: [document] });
  const path = resolveProjectCursorFocusPath(project);
  const key = path.segments.flatMap((segment) => segment.keys)[0]!;
  const edited = applyVideoProjectMutationPatch(project, {
    cursorFocusPath: authoredCursorFocusPath(
      updateCursorFocusKey(path, key.id, { x: 0.7, y: 0.8 })
    ),
  });
  expect(
    resolveProjectCursorFocusPath(edited)
      .segments.flatMap((segment) => segment.keys)
      .find((item) => item.id === key.id)
  ).toMatchObject({ x: 0.7, y: 0.8 });
  expect(edited.sourceInteractionDocuments).toEqual(project.sourceInteractionDocuments);
  expect(resolveProjectCursorFocusPath(project)).toEqual(path);
});

it('bounds and validates retained Native presentation edits independently of captured facts', () => {
  const { document } = fixture();
  for (const actionOverrides of [
    null,
    [{ id: 'key', presentation: { enabled: 'yes' } }],
    [{ id: 'key', presentation: { point: { x: 2, y: 0 } } }],
    [{ id: 'key', presentation: { unknown: true } }],
    [
      { id: 'key', presentation: { enabled: false } },
      { id: 'key', presentation: { enabled: true } },
    ],
  ])
    expect(
      parseVideoProjectSourceInteractionDocuments([{ ...document, actionOverrides }])
    ).toBeNull();
  const actionOverrides = [{ id: 'key', presentation: { enabled: false } }];
  expect(
    parseVideoProjectSourceInteractionDocuments([{ ...document, actionOverrides }])?.[0]
      ?.actionOverrides
  ).toEqual(actionOverrides);
});

it('requires bounded Native56 interaction origins for result authoring and preserves legacy source documents', () => {
  const { seed, video, document } = fixture();
  document.cursorMotions[0]!.timeDomain = 'result';
  const clip = { ...video, sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 } };
  const project = applyVideoProjectMutationPatch(seed, {
    clips: [clip],
    sourceInteractionDocuments: [document],
  });
  expect(project.version).toBe(56);
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(project)))).not.toBeNull();
  expect(parseHydratableVideoProject({ ...project, version: 55 })).toBeNull();
  expect(parseHydratableVideoProject({ ...project, clips: [video] })).toBeNull();
  for (const clock of [
    null,
    { time: 0, sourceTime: 0, rate: 0 },
    { time: 86401, sourceTime: 0, rate: 1 },
    { time: 0, sourceTime: -1, rate: 1 },
    { time: 0, sourceTime: 0, rate: 1, extra: true },
  ]) {
    expect(
      parseHydratableVideoProject({
        ...project,
        clips: [{ ...clip, sourceInteractionTiming: clock }],
      })
    ).toBeNull();
  }
  expect(
    parseHydratableVideoProject({
      ...project,
      version: 54,
      clips: [],
      sourceInteractionDocuments: [document],
    })
  ).toBeNull();
});

it('copies bound interaction identities independently and refuses a copy beyond aggregate budgets', () => {
  const { document } = fixture();
  const snapshot = structuredClone(document);
  let serial = 0;
  const copies = duplicateProjectSourceInteractionDocuments(
    [document],
    new Map([[document.binding.sourceInstanceId, 'copied-source']]),
    () => `copy-${++serial}`
  )!;
  expect(copies.documents).toHaveLength(2);
  const copy = copies.documents[1]!;
  expect(copy.binding.sourceInstanceId).toBe('copied-source');
  expect(copy.cursorMotions[0]!.id).not.toBe(document.cursorMotions[0]!.id);
  expect(copy.cursorMotions[0]!.points[0]!.id).not.toBe(document.cursorMotions[0]!.points[0]!.id);
  copy.cursorMotions[0]!.points[0]!.x = 0.9;
  expect(document).toEqual(snapshot);
  const full = Array.from({ length: 128 }, (_, index) => ({
    ...document,
    id: `doc-${index}`,
    binding: { ...document.binding, sourceInstanceId: `instance-${index}` },
  }));
  expect(
    duplicateProjectSourceInteractionDocuments(
      full,
      new Map([['instance-0', 'copied-source']]),
      () => `copy-${++serial}`
    )
  ).toBeNull();
  expect(document).toEqual(snapshot);
});

it('keeps Native result focus edits out of overlapping legacy source segments', () => {
  const { seed, video, document } = fixture();
  const legacy = document.cursorMotions[0]!;
  document.cursorMotions = [
    {
      ...structuredClone(legacy),
      id: 'result-motion',
      timeDomain: 'result',
      start: 2,
      end: 4,
      points: [
        { id: 'result-a', at: 0, x: 0.4, y: 0.4 },
        { id: 'result-b', at: 1, x: 0.6, y: 0.6 },
      ],
    },
    legacy,
  ];
  const clip = {
    ...video,
    startTime: 10,
    sourceStart: 2,
    sourceDuration: 6,
    duration: 6,
    sourceInteractionTiming: { time: 2, sourceTime: 2, rate: 1 },
  };
  const project = applyVideoProjectMutationPatch(seed, {
    clips: [clip],
    sourceInteractionDocuments: [document],
  });
  const expected = resolveProjectCursorFocus(project, 12.5, undefined, clip.id)!;
  const path = updateCursorFocusKey(resolveProjectCursorFocusPath(project), 'result-b', {
    x: 0.95,
    y: 0.95,
  });
  const edited = { ...project, cursorFocusPath: authoredCursorFocusPath(path) };
  const actual = resolveProjectCursorFocus(edited, 12.5, undefined, clip.id)!;
  expect(actual.x).toBeCloseTo(expected.x, 8);
  expect(actual.y).toBeCloseTo(expected.y, 8);
});

it('requires the result clock when an override retains a detached result press', () => {
  const { seed, video, document } = fixture();
  document.cursorMotions = [];
  const press = { ...document.timeline.presses[0]!, timeDomain: 'result' as const };
  document.timeline = {
    presses: [],
    overrides: [
      { ref: { kind: 'action', id: press.id }, start: 2, end: 3, enabled: true, source: press },
    ],
  };
  const project = applyVideoProjectMutationPatch(seed, {
    clips: [{ ...video, sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 } }],
    sourceInteractionDocuments: [document],
  });
  expect(parseHydratableVideoProject({ ...project, version: 55, clips: [] })).toBeNull();
  expect(parseHydratableVideoProject({ ...project, clips: [video] })).toBeNull();
});

it('admits cursor point easing only on the extended Native schema', () => {
  const { document } = fixture();
  for (const easing of ['linear', 'smooth', 'hold'] as const) {
    const withPointEasing = {
      ...document,
      cursorMotions: [
        {
          ...document.cursorMotions[0]!,
          points: [
            { ...document.cursorMotions[0]!.points[0]!, easing },
            document.cursorMotions[0]!.points[1]!,
          ],
        },
      ],
    };
    expect(parseVideoProjectSourceInteractionDocuments([withPointEasing])).toBeNull();
    expect(
      parseVideoProjectSourceInteractionDocuments([withPointEasing], {
        allowCursorAppearance: true,
      })
    ).toEqual([withPointEasing]);
  }
  expect(parseVideoProjectSourceInteractionDocuments([document])).toEqual([document]);
});

it('refuses Gallery v45 visualAnchor on Montage v54-v56 admission while keeping legacy shapes', () => {
  const { seed, video, document } = fixture();
  const clip = { ...video, sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 } };
  const pressWithAnchor = {
    ...document.timeline.presses[0]!,
    timeDomain: 'result' as const,
    visualAnchor: [{ start: 2, end: 3, offset: 0, rate: 1 }],
  };
  const overrideWithAnchor = {
    ref: { kind: 'action' as const, id: 'click-1' },
    timeDomain: 'result' as const,
    start: 2,
    end: 3,
    enabled: true,
    visualAnchor: [{ start: 2, end: 3, offset: 0, rate: 1 }],
  };
  for (const timeline of [
    { presses: [pressWithAnchor], overrides: [] },
    { presses: [], overrides: [overrideWithAnchor] },
  ]) {
    const anchoredDoc = { ...document, timeline };
    expect(parseVideoProjectSourceInteractionDocuments([anchoredDoc])).toBeNull();
    expect(
      parseHydratableVideoProject({
        ...seed,
        version: 56,
        clips: [clip],
        sourceInteractionDocuments: [anchoredDoc],
      })
    ).toBeNull();
    expect(
      parseHydratableVideoProject({
        ...seed,
        version: 54,
        clips: [video],
        sourceInteractionDocuments: [anchoredDoc],
      })
    ).toBeNull();
  }
  // Existing valid v56 result-clock timeline without visualAnchor remains admitted.
  const validResultDoc = {
    ...document,
    timeline: {
      presses: [{ ...document.timeline.presses[0]!, timeDomain: 'result' as const }],
      overrides: [],
    },
  };
  expect(
    parseHydratableVideoProject({
      ...seed,
      version: 56,
      clips: [clip],
      sourceInteractionDocuments: [validResultDoc],
    })
  ).not.toBeNull();
});

it('admits composed v57 rate extremes [1/256, 256] and rejects out-of-range rates and raw reserved fields', () => {
  const { document } = fixture();
  for (const rate of [0.0625 / 16, 16 / 0.0625]) {
    const valid = {
      ...document,
      timeline: {
        presses: [
          {
            ...document.timeline.presses[0]!,
            timeDomain: 'result' as const,
            start: 0,
            end: 300,
            visualAnchor: [{ start: 0, end: 1, offset: 0, rate }],
          },
        ],
        overrides: [],
      },
    };
    expect(
      parseVideoProjectSourceInteractionDocuments([valid], { allowVisualAnchors: true })
    ).not.toBeNull();
  }
  for (const badSpan of [
    { start: 0, end: 1, offset: 0, rate: 256.01 },
    { start: 0, end: 1, offset: 0, rate: 0.003 },
    { start: 0, end: 1, offset: 0, rate: 1, sourceTime: 2.0 },
    { start: 0, end: 1, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
  ]) {
    const invalid = {
      ...document,
      timeline: {
        presses: [
          {
            ...document.timeline.presses[0]!,
            timeDomain: 'result' as const,
            start: 0,
            end: 500,
            visualAnchor: [badSpan],
          },
        ],
        overrides: [],
      },
    };
    expect(
      parseVideoProjectSourceInteractionDocuments([invalid], { allowVisualAnchors: true })
    ).toBeNull();
  }
});

it(
  'indexes effective clock and visualAnchor lookups by binding and event identity ' +
    'without repeated presses.find',
  () => {
    const { seed, video, document } = fixture();
    const presses = Array.from({ length: 16 }, (_, i) => ({
      id: `press-${i}`,
      family: 'keyboard' as const,
      timeDomain: 'result' as const,
      start: i,
      end: i + 0.5,
      visualAnchor: [{ start: i, end: i + 0.5, offset: 0, rate: 1 }],
      label: `K-${i}`,
      keys: ['K'],
      button: 0,
      x: 0.5,
      y: 0.5,
    }));
    let pressIndexReads = 0;
    const proxiedPresses = new Proxy(presses, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/u.test(prop)) pressIndexReads += 1;
        return Reflect.get(target, prop, receiver);
      },
    });
    const overrideAnchor = [{ start: 2, end: 2.5, offset: 0, rate: 1 }];
    const project = {
      ...seed,
      version: 57 as const,
      sourceInteractionDocuments: [
        {
          ...document,
          timeline: {
            presses: proxiedPresses,
            overrides: [
              {
                ref: { kind: 'action' as const, id: 'ov-1' },
                timeDomain: 'result' as const,
                start: 2,
                end: 2.5,
                enabled: true,
                visualAnchor: overrideAnchor,
              },
            ],
          },
        },
      ],
    };

    const lookup = createSourceInteractionActionLookup(project);
    for (const p of presses) {
      const event = {
        id: JSON.stringify(['authored-source-input', document.id, p.id]),
        kind: 'KEY' as const,
        label: p.label,
        point: null,
        data: {},
        anchor: {
          kind: 'recording-source' as const,
          recordingId: 'recording',
          sourceInstanceId: video.sourceInstanceId!,
          sourceEventId: p.id,
          sourceTime: p.start,
        },
      };
      expect(lookup.isResultAction(event)).toBe(true);
      expect(lookup.visualAnchor(event)).toEqual(p.visualAnchor);
    }
    expect(
      lookup.visualAnchor({
        id: 'ov-event',
        kind: 'KEY',
        label: 'Ov',
        point: null,
        data: {},
        anchor: {
          kind: 'source',
          assetId: video.assetId,
          sourceInstanceId: video.sourceInstanceId!,
          sourceEventId: 'ov-1',
          sourceTime: 2,
        },
      })
    ).toEqual(overrideAnchor);
    expect(
      lookup.isResultAction({
        id: 'proj',
        kind: 'KEY',
        label: 'P',
        point: null,
        data: {},
        anchor: { kind: 'project', time: 1 },
      })
    ).toBe(false);
    // Single pass over presses to index Map (16 reads), not 16 * 16 = 256+.
    expect(pressIndexReads).toBe(presses.length);
  }
);

it(
  'keeps disabled v57 overrides inert in indexed and direct visualAnchor lookups ' +
    'regardless of ref property order',
  () => {
    const { seed, video, document } = fixture();
    const disabledAnchor = [{ start: 2, end: 2.4, offset: 0, rate: 1 }];
    const activeAnchor = [{ start: 4, end: 4.4, offset: 0, rate: 1 }];
    const reversedRef = JSON.parse('{"id":"p-disabled","kind":"action"}') as {
      kind: 'action';
      id: string;
    };
    const project = {
      ...seed,
      version: 57 as const,
      clips: [{ ...video, sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 } }],
      sourceInteractionDocuments: [
        {
          ...document,
          mouseEnabled: true,
          timeline: {
            presses: [
              {
                id: 'p-disabled',
                family: 'keyboard' as const,
                timeDomain: 'result' as const,
                start: 2,
                end: 2.4,
                visualAnchor: disabledAnchor,
                label: 'K',
                keys: ['K'],
                button: 0 as const,
                x: 0.5,
                y: 0.5,
              },
              {
                id: 'p-active',
                family: 'mouse' as const,
                timeDomain: 'result' as const,
                start: 4,
                end: 4.4,
                visualAnchor: activeAnchor,
                label: 'Click',
                button: 0 as const,
                x: 0.5,
                y: 0.5,
              },
              {
                id: 'p-superseded',
                family: 'mouse' as const,
                timeDomain: 'result' as const,
                start: 5,
                end: 5.4,
                visualAnchor: [{ start: 5, end: 5.4, offset: 0, rate: 1 }],
                label: 'Click',
                button: 0 as const,
                x: 0.5,
                y: 0.5,
              },
            ],
            overrides: [
              {
                ref: reversedRef,
                timeDomain: 'result' as const,
                start: 2,
                end: 2.4,
                enabled: false,
                visualAnchor: disabledAnchor,
              },
              {
                ref: { kind: 'action' as const, id: 'p-superseded' },
                timeDomain: 'result' as const,
                start: 5.5,
                end: 5.9,
                enabled: true,
              },
            ],
          },
        },
      ],
    };

    const makeEvent = (id: string, sourceTime: number) => ({
      id: JSON.stringify(['authored-source-input', document.id, id]),
      kind: 'KEY' as const,
      label: id,
      point: null,
      data: {},
      anchor: {
        kind: 'recording-source' as const,
        recordingId: 'recording',
        sourceInstanceId: video.sourceInstanceId!,
        sourceEventId: id,
        sourceTime,
      },
    });

    const disabledEvent = makeEvent('p-disabled', 2);
    const activeEvent = makeEvent('p-active', 4);
    const supersededEvent = makeEvent('p-superseded', 5.5);

    const lookup = createSourceInteractionActionLookup(project);
    expect(lookup.visualAnchor(disabledEvent)).toBeUndefined();
    expect(sourceInteractionActionVisualAnchor(project, disabledEvent)).toBeUndefined();
    expect(lookup.isResultAction(disabledEvent)).toBe(true);
    expect(lookup.visualAnchor(activeEvent)).toEqual(activeAnchor);
    expect(sourceInteractionActionVisualAnchor(project, activeEvent)).toEqual(activeAnchor);
    expect(lookup.visualAnchor(supersededEvent)).toBeUndefined();

    const projected = projectSourceInteractionActions(project, []);
    expect(
      projected.map((item) => (item.anchor.kind === 'project' ? null : item.anchor.sourceEventId))
    ).toEqual(['p-active', 'p-superseded']);
  }
);
