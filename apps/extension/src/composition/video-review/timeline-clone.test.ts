import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { expect, it } from 'vitest';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import {
  createGlTransitionSelection,
  GL_TRANSITIONS,
} from '../../features/video/project/transition/gl-catalog';
import { loadQuickEditAdvancedContentState } from '../../features/video/review/advanced/validation';
import {
  captureTimelineObjects,
  cloneReviewTimelineSelection,
  pasteTimelineObjects,
} from './timeline-clone';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditSourceStyle } from '../../features/video/review/advanced/source-style';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewWebcam } from '../../features/video/review/timeline-placement';
import { anchorReviewWebcam } from '../../features/video/review/webcam-anchors';
import type { ReviewSelection } from '../../features/video/review/types';

it('copies a covered camera point and interval to free authored time under the same Cut', () => {
  const content = createQuickEditAdvancedContent();
  const size = { width: 160, height: 90 };
  const camera = createQuickEditWebcam('project-asset:camera', size, size);
  content.webcam = anchorReviewWebcam(
    {
      ...camera,
      timeDomain: 'result',
      positions: [
        {
          id: 'point',
          time: 3,
          placement: camera.placement,
          transition: { type: 'none', duration: 0 },
        },
      ],
      hiddenRanges: [{ id: 'hidden', start: 2.5, end: 3.5 }],
    },
    buildReviewTimeMap(12, [])
  )!;
  const ids = ['point-copy', 'hidden-copy'];
  const clone = cloneReviewTimelineSelection({
    content,
    edits: [{ id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 }],
    selections: [
      { kind: 'webcam-position', id: 'point' },
      { kind: 'webcam-hidden', id: 'hidden' },
    ],
    duration: 12,
    id: () => ids.shift()!,
  });
  const restored = projectReviewWebcam(clone?.content.webcam, buildReviewTimeMap(12, []))!;
  expect(restored.positions.map(({ id, time }) => [id, time])).toEqual([
    ['point', 3],
    ['point-copy', 3.001],
  ]);
  expect(restored.hiddenRanges).toEqual([
    { id: 'hidden', start: 2.5, end: 3.5 },
    { id: 'hidden-copy', start: 3.5, end: 4.5 },
  ]);
  expect(content.webcam.positions).toHaveLength(1);
  expect(restored.assetId).toBe(camera.assetId);
});

it('clones a mixed group without mutating originals or duplicating immutable assets', () => {
  const content = createQuickEditAdvancedContent();
  content.zoom.regions = [createQuickEditZoomRegion({ id: 'zoom', at: 1, duration: 2 })];
  content.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'annotation',
        snapshotId: 'snapshot',
        enabled: true,
        start: 1,
        end: 3,
        attachment: 'content',
        transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
        controls: {},
        order: 0,
      },
    ],
  };
  content.text = {
    version: 1,
    fragments: [
      {
        id: 'text',
        start: 1,
        end: 3,
        text: 'Hello',
        originalText: 'Hello',
        revision: 0,
        timingRevision: 0,
        timeDomain: 'source',
        showInVideo: true,
        alignment: 'manual',
      },
    ],
  };
  for (const lane of ['music', 'voiceover'] as const)
    content.audio[lane] = [
      createQuickEditAudioClip({
        id: lane,
        assetId: 'asset:' + lane,
        timelineStart: 1,
        duration: 2,
        endMax: 20,
      }),
    ];
  content.audio.original.ranges = [{ id: 'original', start: 1, end: 3, volume: 0.5 }];
  content.webcam = createQuickEditWebcam(
    'project-asset:webcam',
    { width: 640, height: 480 },
    { width: 1920, height: 1080 }
  );
  content.webcam.positions = [
    {
      id: 'position',
      time: 1,
      placement: content.webcam.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  content.webcam.hiddenRanges = [{ id: 'hidden', start: 1, end: 3 }];
  content.cursorFocusPath = {
    version: 1,
    smoothing: 0.5,
    sensitivity: 0.5,
    mode: 'follow',
    gapPolicy: 'hold',
    segments: [
      {
        id: 'segment',
        binding: { kind: 'project' },
        start: 0,
        end: 20,
        keys: [
          { id: 'cursor', time: 1, x: 0.5, y: 0.5, anchor: 'manual', interpolation: 'smooth' },
        ],
      },
    ],
  };
  const selections: ReviewSelection[] = [
    { kind: 'zoom', id: 'zoom' },
    { kind: 'annotation-effect', id: 'annotation' },
    { kind: 'text', id: 'text' },
    { kind: 'audio', lane: 'music', id: 'music' },
    { kind: 'audio', lane: 'voiceover', id: 'voiceover' },
    { kind: 'original-audio', id: 'original' },
    { kind: 'webcam-position', id: 'position' },
    { kind: 'webcam-hidden', id: 'hidden' },
    { kind: 'cursor-focus', id: 'cursor', time: 1 },
  ];
  for (const [key, value] of Object.entries(content))
    expect(
      loadQuickEditAdvancedContentState({ ...createQuickEditAdvancedContent(), [key]: value }),
      'fixture ' + key
    ).not.toBeNull();
  expect(loadQuickEditAdvancedContentState(content), 'fixture').not.toBeNull();
  for (const selection of selections)
    expect(
      cloneReviewTimelineSelection({ content, edits: [], selections: [selection], duration: 20 }),
      selection.kind
    ).not.toBeNull();
  const original = structuredClone(content);
  let counter = 0;
  const result = cloneReviewTimelineSelection({
    content,
    edits: [],
    selections,
    duration: 20,
    id: () => `copy-${++counter}`,
  });
  expect(result).not.toBeNull();
  expect(content).toEqual(original);
  expect(result!.content.zoom.regions).toHaveLength(2);
  expect(result!.content.zoom.regions.find((item) => item.id !== 'zoom')?.overlapPolicy).toBe(
    'suppress'
  );
  expect(result!.content.annotationEffects!.instances[1]?.snapshotId).toBe('snapshot');
  expect(result!.content.audio.music[1]?.assetId).toBe('asset:music');
  expect(result!.content.text!.fragments).toHaveLength(2);
  expect(result!.content.webcam!.positions).toHaveLength(2);
  expect(result!.content.webcam!.hiddenRanges[1]).toMatchObject({ start: 3, end: 5 });
  expect(result!.content.audio.original.ranges![1]).toMatchObject({
    start: 3,
    end: 5,
    volume: 0.5,
  });
  expect(result!.content.cursorFocusPath!.segments[0]!.keys).toHaveLength(2);
});
it('plans disjoint source edits and rejects insufficient space before changing content', () => {
  const content = createQuickEditAdvancedContent();
  const edit = {
    id: 'speed',
    kind: 'speed' as const,
    start: 1,
    end: 3,
    requestedStart: 1,
    requestedEnd: 3,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const result = cloneReviewTimelineSelection({
    content,
    edits: [edit],
    selections: [{ kind: 'edit', id: 'speed' }],
    duration: 10,
    id: () => 'copy',
  });
  expect(result?.edits).toEqual([
    { ...edit, id: 'copy', start: 3, end: 5, requestedStart: 3, requestedEnd: 5 },
  ]);
  expect(
    cloneReviewTimelineSelection({
      content,
      edits: [edit],
      selections: [{ kind: 'edit', id: 'speed' }],
      duration: 3,
    })
  ).toBeNull();
  expect(content).toEqual(createQuickEditAdvancedContent());
});
it('does not fabricate captured cursor events or copy a transition without its endpoints', () => {
  const content = createQuickEditAdvancedContent();
  for (const item of [
    { kind: 'telemetry', ref: { kind: 'action', id: 'captured' } },
    { kind: 'cursor-focus', id: 'captured', time: 1 },
    { kind: 'zoom-link', id: 'missing' },
  ] as ReviewSelection[])
    expect(
      cloneReviewTimelineSelection({ content, edits: [], selections: [item], duration: 20 })
    ).toBeNull();
});

it('copies cursor intervals as an atomic group with fresh point identities and refuses insufficient space', () => {
  const content = createQuickEditAdvancedContent();
  content.cursorMotions = ['a', 'b'].map((id, index) => ({
    id,
    start: index,
    end: index + 1,
    enabled: true,
    shape: 'pointer',
    size: 48,
    color: '#123456',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth',
    points: [
      { id: `${id}:start`, at: 0, x: 0.2, y: 0.3 },
      { id: `${id}:end`, at: 1, x: 0.8, y: 0.7 },
    ],
  }));
  const before = structuredClone(content);
  const selections: ReviewSelection[] = content.cursorMotions.map((motion) => ({
    kind: 'cursor-motion',
    id: motion.id,
  }));
  let counter = 0;
  const plan = cloneReviewTimelineSelection({
    content,
    edits: [],
    selections,
    duration: 4,
    id: () => `copy${++counter}`,
  });
  expect(plan).not.toBeNull();
  const copies = plan!.content.cursorMotions!.slice(2);
  expect(copies.map((motion) => [motion.start, motion.end])).toEqual([
    [2, 3],
    [3, 4],
  ]);
  for (const [index, motion] of copies.entries()) {
    const original = content.cursorMotions[index]!;
    expect(motion.id).not.toBe(original.id);
    expect(motion.points.map(({ id: _id, ...point }) => point)).toEqual(
      original.points.map(({ id: _id, ...point }) => point)
    );
    expect(
      motion.points.every((point) => !original.points.some((old) => old.id === point.id))
    ).toBe(true);
    expect(motion).toMatchObject({
      shape: original.shape,
      color: original.color,
      easing: original.easing,
    });
  }
  expect(loadQuickEditAdvancedContentState(plan!.content)).not.toBeNull();
  expect(cloneReviewTimelineSelection({ content, edits: [], selections, duration: 2 })).toBeNull();
  expect(content).toEqual(before);
});

it('does not create a second insertion when a freeze is included in copy selection', () => {
  const edits = [
    {
      id: 'hold',
      kind: 'freeze' as const,
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
  ];
  expect(
    cloneReviewTimelineSelection({
      content: createQuickEditAdvancedContent(),
      edits,
      selections: [{ kind: 'edit', id: 'hold' }],
      duration: 10,
    })
  ).toBeNull();
  expect(edits).toHaveLength(1);
});

it('clones source styles preserving inheritance, custom Off, and enter/exit transitions', () => {
  const glSelection = createGlTransitionSelection(GL_TRANSITIONS[0]!.name)!;
  const blurFilters = {
    version: 1 as const,
    filters: [createSourceImageFilter('blur', 'blur-1')],
  };
  const allInherit = createQuickEditSourceStyle({
    id: 'style-inherit',
    placement: { start: 0, end: 2, visualAnchor: anchorReviewVisualSource({ start: 0, end: 2 }) },
    inherit: { background: true, windowHeader: true, sourceFilters: true },
    enter: { type: 'dissolve', duration: 0.4 },
    exit: { type: 'fade-black', duration: 0.6, color: '#112233ff' },
  })!;
  const partialCustom = createQuickEditSourceStyle({
    id: 'style-partial',
    placement: { start: 3, end: 5, visualAnchor: anchorReviewVisualSource({ start: 3, end: 5 }) },
    inherit: { background: true },
    appearance: { sourceFilters: blurFilters },
    enter: { type: 'gl', duration: 0.5, selection: glSelection, easing: 'EASE_IN_OUT' },
  })!;
  const content = createQuickEditAdvancedContent();
  content.sourceStyles = [allInherit, partialCustom];
  const before = structuredClone(content);
  let counter = 0;
  const plan = cloneReviewTimelineSelection({
    content,
    edits: [],
    selections: [
      { kind: 'source-style', id: 'style-inherit' },
      { kind: 'source-style', id: 'style-partial' },
    ],
    duration: 12,
    id: () => `style-copy-${++counter}`,
  });
  expect(plan).not.toBeNull();
  expect(content).toEqual(before);
  const styles = plan!.content.sourceStyles!;
  expect(styles).toHaveLength(4);
  const inheritCopy = styles.find((item) => item.id === 'style-copy-1')!;
  const partialCopy = styles.find((item) => item.id === 'style-copy-2')!;
  expect(inheritCopy.inherit).toEqual({
    background: true,
    windowHeader: true,
    sourceFilters: true,
  });
  expect(inheritCopy.background).toBeUndefined();
  expect(inheritCopy.windowHeader).toBeUndefined();
  expect(inheritCopy.sourceFilters).toBeUndefined();
  expect(inheritCopy.enter).toEqual(allInherit.enter);
  expect(inheritCopy.exit).toEqual(allInherit.exit);
  expect(inheritCopy.enter).not.toBe(allInherit.enter);

  expect(partialCopy.inherit).toEqual({ background: true });
  expect(partialCopy.background).toBeUndefined();
  expect(partialCopy.windowHeader).toBeUndefined();
  expect(partialCopy.sourceFilters).toEqual(blurFilters);
  expect(partialCopy.enter).toEqual(partialCustom.enter);
  expect(partialCopy.exit).toBeUndefined();
  expect(loadQuickEditAdvancedContentState(plan!.content)).not.toBeNull();

  expect(
    cloneReviewTimelineSelection({
      content,
      edits: [],
      selections: [{ kind: 'source-style', id: 'style-inherit' }],
      duration: 5,
    })
  ).toBeNull();
  expect(content).toEqual(before);
});

it('redirects an internal camera link only to its copied target and assigns fresh key IDs', () => {
  const content = createQuickEditAdvancedContent();
  const first = createQuickEditZoomRegion({ id: 'a', at: 1, duration: 1 });
  first.keys = [{ id: 'inner', family: 'zoom', at: 0.5, transform: first.transform }];
  first.linkTo = 'b';
  first.linkEasing = 'linear';
  const last = createQuickEditZoomRegion({ id: 'b', at: 3, duration: 1 });
  content.zoom.regions = [first, last];
  const ids = ['a-copy', 'b-copy', 'key-copy'];
  const copy = cloneReviewTimelineSelection({
    content,
    edits: [],
    duration: 8,
    id: () => ids.shift()!,
    selections: [
      { kind: 'zoom', id: 'a' },
      { kind: 'zoom', id: 'b' },
    ],
  });
  expect(copy?.content.zoom.regions.find((r) => r.id === 'a-copy')).toMatchObject({
    linkTo: 'b-copy',
    linkEasing: 'linear',
    keys: [{ id: 'key-copy' }],
  });
  expect(first.linkTo).toBe('b');
  expect(first.keys[0]!.id).toBe('inner');
});

import {
  createReviewPrivacy,
  createReviewRectangle,
  editRectangleKeys,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { shapeParent } from '../../features/video/project/motion/shape-parent';

it('duplicates and pastes complete groups with independent keys, parent and mask links in paint order', () => {
  const shape = editRectangleKeys(createReviewRectangle(1, 4, 0), [
    { property: 'x', at: 0, value: 0.1 },
    { property: 'x', at: 3, value: 0.6 },
  ]);
  shape.outer = { x: 0.1, y: 0, scale: 1.2, rotation: 20, aspect: 16 / 9 };
  const arrow = switchReviewShape(createReviewRectangle(2, 3, 1), 'arrow');
  arrow.headSize = 10;
  const label = {
    ...createReviewAnnotationTextClip('title', 'Caption', 1.5, 3.5, 2),
    motionRotation: Math.PI / 9,
    parent: shapeParent(shape.id, shape),
    layerStyle: { mask: { sourceId: shape.id, inverted: false, feather: 1 } },
  };
  const group = {
    id: 'group',
    name: 'Group',
    members: [shape.id, label.id, arrow.id],
    x: 0.4,
    y: 0.5,
    width: 0.6,
    height: 0.25,
    rotation: 20,
    scale: 1.2,
  };
  const content = createQuickEditAdvancedContent();
  content.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [shape, arrow],
    textClips: [label],
    graphicGroups: [group],
  };
  const before = structuredClone(content);
  const doc = { advancedContent: content, edits: [], annotations: [], canvasComments: [] };
  const selections = [label.id, arrow.id, shape.id].map((id) => ({
    kind: 'annotation-effect' as const,
    id,
  }));
  const duplicate = cloneReviewTimelineSelection({ content, edits: [], selections, duration: 20 })!;
  const snapshot = captureTimelineObjects(doc, selections, 20);
  const pasted = pasteTimelineObjects(snapshot, doc, 20, 6);
  expect(pasted.selected).toHaveLength(3);
  const identities = new Set([group.id, ...group.members]);
  for (const result of [duplicate, pasted]) {
    const lane = result.content.annotationEffects!;
    const body = lane.shapeClips![2]!;
    const pointer = lane.shapeClips![3]!;
    const title = lane.textClips![1]!;
    const copied = lane.graphicGroups![1]!;
    expect(copied).toEqual({ ...group, id: copied.id, members: [body.id, title.id, pointer.id] });
    for (const id of [copied.id, ...copied.members]) {
      expect(identities.has(id)).toBe(false);
      identities.add(id);
    }
    expect(body.outer).toEqual(shape.outer);
    expect(body.keys!.x![0]!.id).not.toBe(shape.keys!.x![0]!.id);
    expect([body.order, pointer.order, title.order]).toEqual([3, 4, 5]);
    expect(pointer.headSize).toBe(10);
    expect(title.parent?.id).toBe(body.id);
    expect(title.layerStyle?.mask?.sourceId).toBe(body.id);
    expect(title.motionRotation).toBe(label.motionRotation);
    expect(title.start - body.start).toBe(0.5);
    expect(pointer.start - body.start).toBe(1);
  }
  const [child, , parent] = selections;
  for (const member of [child!, parent!]) {
    const partial = captureTimelineObjects(doc, [member], 20);
    const single = pasteTimelineObjects(partial, doc, 20, 5).content.annotationEffects!;
    expect(single.graphicGroups).toEqual([group]);
    expect(single.shapeClips).toHaveLength(3);
    expect(single.textClips).toHaveLength(2);
    expect(single.shapeClips!.at(-1)!.outer).toEqual(shape.outer);
    const title = single.textClips!.at(-1)!;
    expect(title.parent!.id).toBe(single.shapeClips!.at(-1)!.id);
    expect(title.layerStyle!.mask!.sourceId).toBe(title.parent!.id);
  }
  expect(content).toEqual(before);
});

it('captures related graphics once, preserves offsets and remaps their parent after deletion', () => {
  const shape = createReviewRectangle(1, 4, 0);
  const label = {
    ...createReviewAnnotationTextClip('title', 'Scene', 1.5, 3, 1),
    parent: shapeParent(shape.id, shape),
  };
  const content = createQuickEditAdvancedContent();
  content.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [shape],
    textClips: [label],
  };
  const doc = { advancedContent: content, edits: [], annotations: [], canvasComments: [] };
  const selection = { kind: 'annotation-effect' as const, id: label.id };
  expect(() => captureTimelineObjects(doc, [selection], 20)).toThrow('missing-parent');
  const data = captureTimelineObjects(doc, [{ ...selection, id: shape.id }, selection], 20);
  delete content.annotationEffects;
  const result = pasteTimelineObjects(data, doc, 20, 12).content.annotationEffects!;
  expect(result.shapeClips![0]!.start).toBe(12);
  expect(result.textClips).toHaveLength(1);
  expect(result.textClips![0]).toMatchObject({
    start: 12.5,
    parent: { id: result.shapeClips![0]!.id },
  });
  expect(result.shapeClips![0]!.id).not.toBe(shape.id);
  expect(() => pasteTimelineObjects(data, doc, 20, 19)).toThrow('invalid-placement');
});
it('keeps pasted zoom and audio on their relative clock in one content change', () => {
  const content = createQuickEditAdvancedContent();
  content.zoom.regions = [createQuickEditZoomRegion({ id: 'zoom', at: 1, duration: 2 })];
  content.audio.music = [
    {
      ...createQuickEditAudioClip({
        id: 'music',
        assetId: 'project-asset:music',
        timelineStart: 2,
        duration: 1,
        endMax: 20,
      }),
      binding: 'timeline',
      timeDomain: 'result',
    },
  ];
  const doc = { advancedContent: content, edits: [], annotations: [], canvasComments: [] };
  const data = captureTimelineObjects(
    doc,
    [
      { kind: 'zoom', id: 'zoom' },
      { kind: 'audio', id: 'music', lane: 'music' },
    ],
    20
  );
  const result = pasteTimelineObjects(data, doc, 20, 8);
  expect(result.selected).toHaveLength(2);
  expect(result.content.audio.music[1]).toMatchObject({
    assetId: 'project-asset:music',
    timelineStart: 9,
  });
  expect(result.content.zoom.regions[1]!.start).toBe(8);
  expect(() => pasteTimelineObjects(data, doc, 20, 1)).toThrow('occupied-clip');
});

it('clones cuts with transitions, transition edits, shapes, text clips, take mutes, and linked zoom', () => {
  const content = createQuickEditAdvancedContent();
  const shape = createReviewRectangle(1, 3, 0);
  const label = createReviewAnnotationTextClip('title', 'Caption', 1, 3, 1);
  content.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [shape],
    textClips: [label],
  };
  content.audio.voiceover = [
    createQuickEditAudioClip({
      id: 'vo-1',
      assetId: 'project-asset:vo',
      timelineStart: 1,
      duration: 2,
      endMax: 20,
    }),
  ];
  content.audio.voiceoverSegments = buildReviewTimeMap(20, []);
  content.audio.original.mutes = [{ id: 'mute-1', kind: 'take', clipId: 'vo-1' }];
  const zoomA = createQuickEditZoomRegion({ id: 'z-a', at: 1, duration: 1 });
  zoomA.linkTo = 'z-b';
  zoomA.linkEasing = 'linear';
  const zoomB = createQuickEditZoomRegion({ id: 'z-b', at: 3, duration: 1 });
  content.zoom.regions = [zoomA, zoomB];

  const cutWithTransition = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 1,
    end: 3,
    requestedStart: 1,
    requestedEnd: 3,
    transition: { type: 'dissolve' as const, before: 0.2, after: 0.2 },
  };
  const transitionEdit = {
    id: 'tr-1',
    kind: 'transition' as const,
    start: 6,
    end: 8,
    requestedStart: 6,
    requestedEnd: 8,
    split: 7,
    effect: { type: 'dissolve' as const },
  };

  let counter = 0;
  const result = cloneReviewTimelineSelection({
    content,
    edits: [cutWithTransition, transitionEdit],
    duration: 20,
    id: () => `c-${++counter}`,
    selections: [
      { kind: 'edit', id: 'cut-1' },
      { kind: 'edit', id: 'tr-1' },
      { kind: 'annotation-effect', id: shape.id },
      { kind: 'annotation-effect', id: label.id },
      { kind: 'audio', lane: 'voiceover', id: 'vo-1' },
      { kind: 'zoom', id: 'z-a' },
      { kind: 'zoom', id: 'z-b' },
      { kind: 'zoom-link', id: 'z-a' },
    ],
  });

  expect(result).not.toBeNull();
  const copiedCut = result!.edits.find((e) => e.kind === 'cut');
  expect(copiedCut).toMatchObject({
    start: 3,
    end: 5,
    transition: { type: 'dissolve', before: 0.2, after: 0.2 },
  });
  expect(copiedCut?.kind === 'cut' ? copiedCut.transition : undefined).not.toBe(
    cutWithTransition.transition
  );
  expect(result!.edits.find((e) => e.kind === 'transition')).toMatchObject({
    start: 8,
    end: 10,
    split: 9,
    effect: { type: 'dissolve' },
  });
  expect(result!.content.annotationEffects!.shapeClips).toHaveLength(2);
  expect(result!.content.annotationEffects!.textClips).toHaveLength(2);
  expect(result!.content.audio.voiceover).toHaveLength(2);
  const copiedVoId = result!.content.audio.voiceover[1]!.id;
  expect(result!.content.audio.original.mutes).toHaveLength(2);
  expect(result!.content.audio.original.mutes![1]).toMatchObject({
    kind: 'take',
    clipId: copiedVoId,
  });

  // Annotation selections are not cloneable.
  expect(
    cloneReviewTimelineSelection({
      content,
      edits: [],
      duration: 20,
      selections: [{ kind: 'annotation', id: 'note-1' }],
    })
  ).toBeNull();
});

it('auto-captures child labels, remaps masks, and pastes effects, mutes, text words, and zoom links', () => {
  const shape = createReviewRectangle(1, 3, 0);
  const childLabel = {
    ...createReviewAnnotationTextClip('title', 'Child', 1.5, 2.5, 1),
    parent: shapeParent(shape.id, shape),
  };
  const effectInstance = {
    id: 'fx-1',
    snapshotId: 'snap-1',
    enabled: true,
    start: 1,
    end: 3,
    attachment: 'content' as const,
    transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
    controls: {},
    order: 2,
    layerStyle: { mask: { sourceId: shape.id, inverted: false, feather: 4 } },
  };
  const zoomA = createQuickEditZoomRegion({ id: 'z-a', at: 1, duration: 1 });
  zoomA.keys = [{ id: 'k-1', family: 'zoom', at: 0.5, transform: zoomA.transform }];
  zoomA.linkTo = 'z-b';
  zoomA.linkEasing = 'linear';
  const zoomB = createQuickEditZoomRegion({ id: 'z-b', at: 3, duration: 1 });

  const content = createQuickEditAdvancedContent();
  content.annotationEffects = {
    enabled: true,
    instances: [effectInstance],
    shapeClips: [shape],
    textClips: [childLabel],
  };
  content.zoom.regions = [zoomA, zoomB];
  content.audio.voiceover = [
    createQuickEditAudioClip({
      id: 'vo-1',
      assetId: 'project-asset:vo',
      timelineStart: 1,
      duration: 2,
      endMax: 20,
    }),
  ];
  content.audio.voiceoverSegments = buildReviewTimeMap(20, []);
  content.audio.original.mutes = [{ id: 'mute-1', kind: 'take', clipId: 'vo-1' }];
  content.text = {
    version: 1,
    fragments: [
      {
        id: 'txt-1',
        start: 1,
        end: 3,
        text: 'Hello world',
        originalText: 'Hello world',
        revision: 0,
        timingRevision: 0,
        timeDomain: 'source',
        showInVideo: true,
        alignment: 'word',
        words: [
          { text: 'Hello', start: 1, end: 2 },
          { text: 'world', start: 2, end: 3 },
        ],
      },
    ],
  };

  const doc = { advancedContent: content, edits: [], annotations: [], canvasComments: [] };

  // Masked effect without its mask source fails atomically with missing-parent.
  expect(() =>
    captureTimelineObjects(doc, [{ kind: 'annotation-effect', id: effectInstance.id }], 20)
  ).toThrow('missing-parent');

  // Unsupported selections and empty selection fail cleanly.
  expect(() => captureTimelineObjects(doc, [], 20)).toThrow('unsupported-selection');
  expect(() => captureTimelineObjects(doc, [{ kind: 'none' }], 20)).toThrow(
    'unsupported-selection'
  );
  expect(() => captureTimelineObjects(doc, [{ kind: 'annotation', id: 'a1' }], 20)).toThrow(
    'unsupported-selection'
  );
  expect(() =>
    captureTimelineObjects(doc, [{ kind: 'audio', lane: 'voiceover', id: 'missing-vo' }], 20)
  ).toThrow('unsupported-selection');

  // Selecting only shape automatically includes its parented childLabel.
  const captured = captureTimelineObjects(
    doc,
    [
      { kind: 'annotation-effect', id: shape.id },
      { kind: 'annotation-effect', id: effectInstance.id },
      { kind: 'audio', lane: 'voiceover', id: 'vo-1' },
      { kind: 'text', id: 'txt-1' },
      { kind: 'zoom', id: 'z-a' },
      { kind: 'zoom', id: 'z-b' },
      { kind: 'zoom-link', id: 'z-a' },
    ],
    20
  );

  const pasted = pasteTimelineObjects(captured, doc, 20, 10);
  const pastedShapes = pasted.content.annotationEffects!.shapeClips!;
  const pastedLabels = pasted.content.annotationEffects!.textClips!;
  const pastedEffects = pasted.content.annotationEffects!.instances;
  expect(pastedShapes).toHaveLength(2);
  expect(pastedLabels).toHaveLength(2);
  expect(pastedEffects).toHaveLength(2);
  const newShapeId = pastedShapes[1]!.id;
  expect(pastedLabels[1]!.parent?.id).toBe(newShapeId);
  expect(pastedEffects[1]!.layerStyle?.mask?.sourceId).toBe(newShapeId);

  // Voiceover take mute is duplicated for the pasted clip.
  const newVoId = pasted.content.audio.voiceover[1]!.id;
  expect(pasted.content.audio.original.mutes).toHaveLength(2);
  expect(pasted.content.audio.original.mutes![1]).toMatchObject({
    kind: 'take',
    clipId: newVoId,
  });

  // Text fragment and its words are shifted to the pasted result interval.
  expect(pasted.content.text!.fragments).toHaveLength(2);
  expect(pasted.content.text!.fragments[1]).toMatchObject({
    start: 10,
    end: 12,
    timeDomain: 'result',
    words: [
      { text: 'Hello', start: 10, end: 11 },
      { text: 'world', start: 11, end: 12 },
    ],
  });

  // Linked zoom regions remap linkTo and generate fresh key IDs.
  const pastedZooms = pasted.content.zoom.regions.filter((r) => r.id !== 'z-a' && r.id !== 'z-b');
  expect(pastedZooms).toHaveLength(2);
  const [pastedA, pastedB] = pastedZooms;
  expect(pastedA!.linkTo).toBe(pastedB!.id);
  expect(pastedA!.keys![0]!.id).not.toBe('k-1');

  // Out-of-bounds paste for text/audio fails with invalid-placement.
  expect(() => pasteTimelineObjects(captured, doc, 20, 19)).toThrow('invalid-placement');
});

it('clones and pastes a zoom without dropping the ramp left on an unselected privacy mask', () => {
  const motion = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  );
  const visualAnchor = [{ start: 2, end: 3, offset: 0, rate: 4, ramp: motion.store(2, 3) }];
  const mask = { ...createReviewPrivacy(2, 2.4, 1, 'cover'), visualAnchor };
  const content = createQuickEditAdvancedContent();
  content.annotationEffects = { enabled: true, instances: [], shapeClips: [mask] };
  content.zoom.regions = [createQuickEditZoomRegion({ id: 'zoom', at: 1, duration: 1 })];
  const selections: ReviewSelection[] = [{ kind: 'zoom', id: 'zoom' }];
  const document = { advancedContent: content, annotations: [], edits: [], canvasComments: [] };
  const clone = cloneReviewTimelineSelection({ content, edits: [], selections, duration: 12 });
  expect(clone?.content.annotationEffects?.shapeClips?.[0]?.visualAnchor).toEqual(visualAnchor);
  const captured = captureTimelineObjects(document, selections, 12);
  const paste = pasteTimelineObjects(captured, document, 12, 6);
  expect(paste.content.annotationEffects?.shapeClips?.[0]?.visualAnchor).toEqual(visualAnchor);
  expect(paste.content.zoom.regions).toHaveLength(2);
});
