import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createReviewAdvancedContentOperation } from '../../features/video/review/document';
import { createReviewCaptionSettings } from '../../features/video/review/text-document';
import { groupGraphics } from '../../features/video/review/annotation-effects/graphic-groups';
import {
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import { sequenceBackupWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { editingTools } from '@sniptale/runtime-contracts/video/editing';
import { expect, it, vi } from 'vitest';
import * as tracking from '../../workflows/video-review/track-region';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import { createGalleryAgentSession } from './agent-session';
import { planGraphicTransform } from './agent-scene';
import type { OutputContext } from './agent-output';

function open() {
  const { session } = createTextTakeBatchFixture();
  session.getSnapshot().snapshot.workspace.advanced.ui.mode = 'advanced';
  const context = {
    resource: { session, file: new File(['video'], 'review.webm') },
    exporter: { index: { boundaries: [0, 40], audioCodec: 'opus' } },
  } as unknown as OutputContext;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  return { ...agent, session, inspect: () => agent.execute({ type: 'project.inspect' }) };
}

function groupedShapes() {
  const box = { width: 0.1, height: 0.1, y: 0.45 };
  const animated = editRectangleKeys({ ...createReviewRectangle(0, 1, 0), ...box }, [
    { property: 'x', at: 0, value: 0.35 },
    { property: 'x', at: 1, value: 0.45 },
  ]);
  const later = { ...createReviewRectangle(1, 2, 1), ...box, x: 0.55 };
  return groupGraphics(
    { enabled: true, instances: [], shapeClips: [animated, later] },
    {
      id: 'group/one',
      name: 'Group',
      members: [later.id, animated.id],
      x: 0.5,
      y: 0.5,
      width: 0.4,
      height: 0.4,
      scale: 1,
      rotation: 0,
    }
  )!;
}

it('transforms a saved group across time slices in one undo step and preserves the curves', async () => {
  const agent = open();
  const { session } = agent;
  const lane = groupedShapes();
  const content = { ...session.getSnapshot().document.advancedContent, annotationEffects: lane };
  try {
    await session.applyEditorChange({ kind: 'content', content }, () => true);
    const state = session.getSnapshot();
    const { version } = await agent.inspect();
    const apply = (dryRun: boolean) =>
      agent.execute({
        type: 'graphics.transform',
        version,
        requestId: crypto.randomUUID(),
        groupId: 'annotationEffects/graphicGroups/@group~1one',
        at: 0,
        x: 0.55,
        y: 0.55,
        rotation: 90,
        scale: 1.5,
        dryRun,
      });
    expect(await apply(true)).toMatchObject({ version, applied: false });
    expect(session.getSnapshot().document).toBe(state.document);
    const result = await apply(false);
    expect(result).toMatchObject({ applied: true });
    const contract = editingTools.find((tool) => tool.name === 'graphics.transform')!;
    expect(contract.output.parse(result)).toEqual(result);
    const edited = session.getSnapshot().document.advancedContent.annotationEffects!;
    expect(edited.graphicGroups![0]).toMatchObject({
      x: expect.closeTo(0.55, 10),
      y: expect.closeTo(0.55, 10),
      width: expect.closeTo(0.6, 10),
      height: expect.closeTo(0.6, 10),
      rotation: 90,
      scale: 1.5,
    });
    expect(edited.shapeClips![0]!.keys).toEqual(lane.shapeClips![0]!.keys);
    // At a quarter turn, the horizontal offsets become vertical distances in plane pixels.
    for (const [at, offset] of [
      [0, -0.1],
      [1, 0.1],
    ] as const) {
      expect(await agent.execute({ type: 'project.inspect', at })).toMatchObject({
        scene: {
          layers: [
            {
              box: {
                x: expect.closeTo(0.475, 10),
                y: expect.closeTo(0.475 + (offset * 1.5 * 640) / 360, 10),
                width: expect.closeTo(0.15, 10),
                rotation: expect.closeTo(Math.PI / 2, 10),
              },
            },
          ],
        },
      });
    }
    await session.history('undo');
    expect(session.getSnapshot().document).toEqual(state.document);
    await session.history('redo');
    expect(session.getSnapshot().document.advancedContent.annotationEffects).toEqual(edited);
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('refuses missing, ambiguous, inactive, invalid or locked group changes without history', async () => {
  const agent = open();
  const { session } = agent;
  const content = {
    ...session.getSnapshot().document.advancedContent,
    annotationEffects: groupedShapes(),
  };
  const edit = { groupId: 'group/one', at: 0, x: 0.6 };
  try {
    await session.applyEditorChange({ kind: 'content', content }, () => true);
    const state = session.getSnapshot();
    const plan = (patch: Partial<Parameters<typeof planGraphicTransform>[1]>) =>
      planGraphicTransform(state, { ...edit, ...patch });
    expect(() => plan({ groupId: 'missing' })).toThrow('missing-item');
    expect(() => plan({ at: 2 })).toThrow('inactive-group');
    expect(() => plan({ at: 40 })).toThrow('invalid-time');
    expect(() => plan({ scale: 0 })).toThrow('invalid-transform');
    expect(() => plan({ rotation: 361 })).toThrow('invalid-transform');
    expect(() => plan({ x: 0.5 })).toThrow('no-change');
    const ambiguous = structuredClone(state.document);
    const lane = ambiguous.advancedContent.annotationEffects!;
    const groupId = 'annotationEffects/graphicGroups/@group~1one';
    const copies = [createReviewRectangle(0, 1, 2), createReviewRectangle(0, 1, 3)];
    lane.shapeClips!.push(...copies);
    lane.graphicGroups!.push({
      ...lane.graphicGroups![0]!,
      id: groupId,
      members: copies.map((clip) => clip.id),
    });
    expect(() =>
      planGraphicTransform({ ...state, document: ambiguous }, { ...edit, groupId })
    ).toThrow('ambiguous-object');
    const canvas = structuredClone(state.document);
    const pinned = canvas.advancedContent.annotationEffects!;
    for (const clip of pinned.shapeClips!) clip.graphicTrack = null;
    pinned.canvasGraphics = { enabled: true, visible: true, locked: true };
    expect(() => planGraphicTransform({ ...state, document: canvas }, edit)).toThrow(
      'track-locked'
    );
    expect(session.getSnapshot().document).toBe(state.document);
    await session.setTrackControl('annotationEffects', { locked: true });
    const locked = session.getSnapshot();
    expect(() => planGraphicTransform(locked, edit)).toThrow('track-locked');
    expect(session.getSnapshot().document).toBe(locked.document);
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('keeps the selected video bindings and respects the owning video lock', async () => {
  const workspace = structuredClone(sequenceBackupWorkspace(1));
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const content = {
    ...session.getSnapshot().document.advancedContent,
    annotationEffects: groupedShapes(),
  };
  const edit = { groupId: 'group/one', at: 0.5, x: 0.6 };
  try {
    await session.applyEditorChange(
      { kind: 'content', content, videoTrackId: 'other' },
      () => true
    );
    const state = session.getSnapshot();
    const operation = planGraphicTransform(state, edit);
    await session.applyCommand(state.document, () => true, {
      kind: 'commit',
      operation,
      consumeDraft: false,
    });
    expect(session.getSnapshot().document.sequence).toEqual(state.document.sequence);
    await session.commitSequence({ kind: 'lock', trackId: 'other', locked: true });
    expect(() => planGraphicTransform(session.getSnapshot(), { ...edit, x: 0.7 })).toThrow(
      'track-locked'
    );
  } finally {
    await session.dispose();
  }
});

it('inspects one result instant across a cut without returning inactive clips or changing history', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const point = (at: number) => agent.execute({ type: 'project.inspect', at });
  const { version } = await agent.inspect();
  await agent.execute({
    type: 'edit.batch',
    version,
    requestId: crypto.randomUUID(),
    timeline: [{ kind: 'cut', start: 1, end: 2 }],
    operations: [
      { type: 'title.create', timeDomain: 'result', start: 0, end: 1, text: 'Before' },
      { type: 'title.create', timeDomain: 'result', start: 1, end: 2, text: 'After' },
    ],
  });
  const before = await agent.inspect();
  const result = await point(1);
  const contract = editingTools.find((tool) => tool.name === 'project.inspect')!;
  expect(contract.output.parse(result)).toEqual(result);
  expect(result).toMatchObject({
    version: before.version,
    resultDuration: 39,
    scene: {
      at: 1,
      sourceTime: 2,
      camera: { scale: 1 },
      layers: [{ kind: 'title', text: 'After', space: 'viewport' }],
    },
  });
  expect(result).not.toHaveProperty('edits');
  expect(result).not.toHaveProperty('titles');
  expect(await point(0)).toMatchObject({ scene: { sourceTime: 0, layers: [{ text: 'Before' }] } });
  expect(await point(2)).toMatchObject({ scene: { layers: [] } });
  await expect(point(39)).rejects.toThrow('invalid-time');
  expect(await agent.inspect()).toEqual(before);
  agent.close();
});

it('samples the effective camera and omits disabled focus at the same time', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const point = () => agent.execute({ type: 'project.inspect', at: 2 });
  const focus = await agent.execute({
    type: 'focus.create',
    version: (await agent.inspect()).version,
    requestId: crypto.randomUUID(),
    start: 1,
    end: 3,
    timeDomain: 'source',
    centerX: 0.5,
    centerY: 0.5,
    scale: 2,
  });
  const enabled = await agent.execute({
    type: 'tracks.switch',
    version: focus.version,
    requestId: crypto.randomUUID(),
    enabled: { zoom: true },
  });
  const scene = await point();
  expect(scene).toMatchObject({
    scene: {
      camera: { scale: 2 },
      visibleSource: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
      focus: [{ family: 'zoom' }],
    },
  });
  await agent.execute({
    type: 'tracks.switch',
    version: enabled.version,
    requestId: crypto.randomUUID(),
    enabled: { zoom: false },
  });
  expect(await point()).toMatchObject({ scene: { camera: { scale: 1 }, focus: [] } });
  agent.close();
});

it('compares proposed title boxes at the same result times without modifying the project', async () => {
  const agent = open();
  const before = await agent.inspect();
  const proposal = (x: number, inspectAt = [0.5, 2], dryRun = true) =>
    agent.execute({
      type: 'edit.batch',
      version: before.version,
      requestId: crypto.randomUUID(),
      dryRun,
      inspectAt,
      operations: [0.1, x].map((left, i) => ({
        type: 'title.create',
        timeDomain: 'result',
        start: 0,
        end: 2,
        text: 'Title ' + i,
        box: { x: left, y: 0.2, width: 0.3, height: 0.2 },
      })),
    });
  const result = await proposal(0.2);
  expect(result).toMatchObject({
    applied: false,
    checks: [
      { at: 0.5, warnings: [{ code: 'title-overlap' }] },
      { at: 2, layers: [], warnings: [] },
    ],
  });
  const contract = editingTools.find((tool) => tool.name === 'edit.batch')!;
  expect(contract.output.parse(result)).toEqual(result);
  expect(await proposal(0.6)).toMatchObject({
    checks: [
      { at: 0.5, warnings: [] },
      { at: 2, warnings: [] },
    ],
  });
  await expect(proposal(0.6, [41])).rejects.toThrow('invalid-time');
  await expect(proposal(0.6, [1], false)).rejects.toThrow('dry-run-required');
  expect(await agent.inspect()).toEqual(before);
  agent.close();
});

it('omits hidden and blank captions alongside visible captions', async () => {
  const agent = open();
  const content = agent.session.getSnapshot().document.advancedContent;
  content.captions = { ...createReviewCaptionSettings(), enabled: true };
  const second = content.text!.fragments[1]!;
  second.showInVideo = false;
  const point = (at: number) => agent.execute({ type: 'project.inspect', at });
  expect(await point(0)).toMatchObject({ scene: { captions: [{ id: 'text-0' }] } });
  expect(await point(3)).toMatchObject({ scene: { captions: [] } });
  second.showInVideo = true;
  second.text = '  ';
  expect(await point(3)).toMatchObject({ scene: { captions: [] } });
  agent.close();
});

it('inspects privacy on the selected video and never guesses a track in a montage', async () => {
  const workspace = sequenceBackupWorkspace(1);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const agent = createGalleryAgentSession(session, () => true);
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    const batch = { type: 'edit.batch', version };
    const shape = { type: 'shape.create', timeDomain: 'result', start: 0.25, end: 1.5 };
    const cover = { ...shape, privacy: { mode: 'cover' } };
    expect(
      await agent.execute({
        ...batch,
        requestId: crypto.randomUUID(),
        dryRun: true,
        operations: [cover],
      })
    ).toMatchObject({
      version,
      applied: false,
      issues: [{ code: 'choose-track', path: ['graphicTrack'] }],
    });
    const created = await agent.execute({
      ...batch,
      requestId: crypto.randomUUID(),
      operations: [
        { ...cover, graphicTrack: 'other' },
        { ...shape, graphicTrack: 'other', privacy: { mode: 'blur', blurRadius: 28 } },
      ],
    });
    const at = async (time: number) => {
      const result = await agent.execute({ type: 'project.inspect', at: time });
      editingTools.find((tool) => tool.name === 'project.inspect')!.output.parse(result);
      return result;
    };
    expect(await at(0)).toMatchObject({ scene: { layers: [] } });
    const expected = {
      kind: 'rectangle',
      graphicTrack: 'other',
      space: 'content',
      viewportBox: expect.objectContaining({ width: expect.any(Number) }),
    };
    expect(await at(0.25)).toMatchObject({
      version: created.version,
      scene: {
        layers: [
          { ...expected, privacy: { mode: 'blur', blurRadius: 28 } },
          { ...expected, privacy: { mode: 'cover', blurRadius: 12 }, fill: '#17191fff' },
        ],
      },
    });
    expect(await at(1.5)).toMatchObject({ scene: { layers: [] } });
    const tracks = session.getSnapshot().document.sequence!.tracks;
    expect(tracks[0]!.clips[0]!.bindings).toBeUndefined();
    expect(tracks[1]!.clips[0]!.bindings).toHaveLength(2);
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('reports interpolated rectangle values in layer order and clears them at the exclusive end', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const result = await agent.execute({
    type: 'edit.batch',
    version: (await agent.inspect()).version,
    requestId: crypto.randomUUID(),
    operations: [
      {
        type: 'shape.create',
        ref: 'back',
        timeDomain: 'result',
        start: 1,
        end: 3,
        fullFrame: true,
        values: { fill: '#000000ff' },
        keys: [
          { property: 'opacity', at: 0, value: 0 },
          { property: 'opacity', at: 2, value: 1 },
        ],
      },
      { type: 'title.create', timeDomain: 'result', start: 1, end: 3, text: 'Test' },
    ],
  });
  expect(editingTools.find((t) => t.name === 'edit.batch')!.output.parse(result)).toEqual(result);
  const point = await agent.execute({ type: 'project.inspect', at: 2 });
  expect(editingTools.find((t) => t.name === 'project.inspect')!.output.parse(point)).toEqual(
    point
  );
  expect(point).toMatchObject({
    scene: {
      layers: [
        { kind: 'rectangle', opacity: 0.5, fill: '#000000ff', box: { width: 1, height: 1 } },
        { kind: 'title' },
      ],
    },
  });
  expect(await agent.execute({ type: 'project.inspect', at: 3 })).toMatchObject({
    scene: { layers: [] },
  });
  agent.close();
});

it('checks shape timing after a proposed cut and reports both clock and curve errors without writing', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const before = await agent.inspect();
  const request = { type: 'edit.batch', version: before.version, dryRun: true, inspectAt: [1.5] };
  const cut = { kind: 'cut', start: 1, end: 2 };
  const shape = { type: 'shape.create', start: 1, end: 2, timeDomain: 'result', ref: 'back' };
  const badRate = { kind: 'speed', start: 3, end: 5, rate: 3, audio: 'mute' };
  const preview = await agent.execute({
    ...request,
    requestId: crypto.randomUUID(),
    timeline: [cut, badRate],
    operations: [{ ...shape, keys: [{ at: 2, property: 'x', value: 1 }] }],
  });
  expect(preview).toMatchObject({
    applied: false,
    issues: [
      { section: 'timeline', index: 1, code: 'unsupported-rate', path: ['rate'] },
      { section: 'operations', index: 0, code: 'invalid-shape' },
    ],
  });
  await expect(
    agent.execute({
      type: 'edit.batch',
      version: before.version,
      requestId: crypto.randomUUID(),
      timeline: [cut, badRate],
      operations: [shape],
    })
  ).rejects.toThrow('timeline:1:unsupported-rate');
  const fixed = await agent.execute({
    ...request,
    requestId: crypto.randomUUID(),
    timeline: [cut],
    operations: [shape],
  });
  expect(fixed).toMatchObject({
    applied: false,
    checks: [{ at: 1.5, sourceTime: 2.5, layers: [{ space: 'viewport' }] }],
  });
  expect(await agent.inspect()).toEqual(before);
  agent.close();
});

it('returns the sampled paint through the strict MCP point schema', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const { version } = await agent.inspect();
  await agent.execute({
    type: 'edit.batch',
    version,
    requestId: crypto.randomUUID(),
    operations: [
      {
        type: 'background.style',
        mode: 'solid',
        color: '#101010',
        keys: [
          { at: 0, property: 'solidColor', value: '#000000' },
          { at: 2, property: 'solidColor', value: '#ffffff' },
        ],
      },
    ],
  });
  const result = await agent.execute({ type: 'project.inspect', at: 1 });
  expect(
    editingTools.find((tool) => tool.name === 'project.inspect')!.output.parse(result)
  ).toMatchObject({ scene: { background: { solidColor: '#808080ff' } } });
});

it('keeps the sampled source available under a full frame graphic', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  const source = { x: 0.2, y: 0.4, width: 0.3, height: 0.1 };
  try {
    await agent.execute({
      type: 'edit.batch',
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      operations: [
        { type: 'shape.create', ref: 'live', source, timeDomain: 'result', start: 1, end: 5 },
        {
          type: 'shape.create',
          ref: 'cover',
          fullFrame: true,
          timeDomain: 'result',
          start: 3,
          end: 4,
        },
      ],
    });
    const switchTracks = async (zoom: boolean, annotationEffects: boolean) =>
      agent.execute({
        type: 'tracks.switch',
        version: (await agent.inspect()).version,
        requestId: crypto.randomUUID(),
        enabled: { zoom, annotationEffects },
      });
    await switchTracks(true, true);
    const contract = editingTools.find((tool) => tool.name === 'project.inspect')!;
    const at = async (time: number) =>
      contract.output.parse(await agent.execute({ type: 'project.inspect', at: time }));
    expect(await at(2)).toMatchObject({ scene: { layers: [{ source, shadow: 0.3 }] } });
    expect(await at(3)).toMatchObject({
      scene: { layers: [{ source }, { kind: 'rectangle' }] },
    });
    expect(await at(3)).not.toHaveProperty('scene.layers.0.unavailable');
    expect(await at(4)).not.toHaveProperty('scene.layers.0.unavailable');
    await switchTracks(false, true);
    expect(await at(3)).toMatchObject({
      scene: { layers: [{ source }, { kind: 'rectangle' }] },
    });
    await switchTracks(true, false);
    expect(await at(3)).toMatchObject({ scene: { layers: [] } });
    await switchTracks(false, false);
    expect(await at(3)).toMatchObject({ scene: { layers: [] } });
  } finally {
    agent.close();
  }
});

it('resolves a live ref in a dry run and refuses a late write after session close', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  await agent.execute({
    type: 'tracks.switch',
    version: (await agent.inspect()).version,
    requestId: crypto.randomUUID(),
    enabled: { zoom: false, annotationEffects: true },
  });
  const before = await agent.inspect();
  const request = {
    type: 'edit.batch',
    dryRun: true,
    version: before.version,
    requestId: crypto.randomUUID(),
    operations: [
      {
        type: 'shape.create',
        timeDomain: 'result',
        ref: 'row',
        start: 1,
        end: 8,
        source: { x: 0.055, y: 0.396, width: 0.585, height: 0.115 },
      },
    ],
    follow: { id: '$row', at: 1 },
  } as const;
  const spy = vi
    .spyOn(tracking, 'trackRegion')
    .mockImplementation(async ({ content, id, signal, source, original }) => {
      const snapshot = agent.session.getSnapshot();
      expect(source).toEqual(snapshot.snapshot.workspace.source);
      expect(original).toBe(snapshot.document.advancedContent);
      const clip = content.annotationEffects!.shapeClips![0]!;
      expect(id).toBe(clip.id);
      if (spy.mock.calls.length === 3) {
        agent.close();
        signal.throwIfAborted();
      }
      return {
        clip,
        content: { ...content, annotationEffects: content.annotationEffects! },
        report: { keys: 0, through: 1, manualAt: 1 },
      };
    });
  try {
    const result = await agent.execute({ ...request, operations: [...request.operations] });
    expect(editingTools.find((t) => t.name === 'edit.batch')!.output.parse(result)).toMatchObject({
      applied: false,
      follow: { manualAt: 1 },
    });
    expect(await agent.inspect()).toEqual(before);
    expect(
      await agent.execute({ ...request, operations: [...request.operations], dryRun: false })
    ).toMatchObject({
      applied: false,
      results: [],
      version: before.version,
      follow: { keys: 0, manualAt: 1 },
    });
    expect(await agent.inspect()).toEqual(before);
    await expect(
      agent.execute({ ...request, operations: [...request.operations], dryRun: false })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(
      agent.session.getSnapshot().document.advancedContent.annotationEffects?.shapeClips
    ).toBeUndefined();
  } finally {
    spy.mockRestore();
    agent.close();
  }
});

it('moves between targets without a camera reset and undoes both as one edit', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  try {
    const before = await agent.execute({
      type: 'tracks.switch',
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      enabled: { zoom: true },
    });
    const target = {
      type: 'focus.create' as const,
      timeDomain: 'result' as const,
      scale: 1.5,
      centerX: 0.4,
      centerY: 0.5,
      start: 1,
      end: 3,
    };
    const request = {
      type: 'edit.batch' as const,
      version: before.version,
      requestId: crypto.randomUUID(),
      operations: [
        { type: 'spatial.create' as const, timeDomain: 'result' as const, start: 1, end: 6 },
        { ...target, ref: 'first' },
        { ...target, start: 4, end: 6, centerX: 0.6, connect: { from: '$first' } },
      ],
    };
    const result = await agent.execute(request);
    expect(await agent.execute({ type: 'project.inspect', at: 2 })).toMatchObject({
      scene: {
        focus: expect.arrayContaining([
          expect.objectContaining({ family: '3d' }),
          expect.objectContaining({ family: 'zoom' }),
        ]),
      },
    });
    for (const at of [3.5, 3.98, 3.02, 3, 4]) {
      const output = await agent.execute({ type: 'project.inspect', at });
      expect(output).toMatchObject({
        scene: {
          camera: {
            scale: expect.closeTo(1.5, 6),
            ...(at === 3.5 ? { centerX: expect.closeTo(0.5, 6) } : {}),
          },
        },
      });
    }
    await expect(agent.execute({ ...request, requestId: crypto.randomUUID() })).rejects.toThrow(
      'stale'
    );
    await agent.execute({
      type: 'history.undo',
      version: result.version,
      requestId: crypto.randomUUID(),
    });
    expect(await agent.inspect()).toMatchObject({ focus: [] });
  } finally {
    agent.close();
  }
});

it('checks a short lifted region and reports its actual visibility without committing the proposal', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  try {
    await agent.execute({
      type: 'tracks.switch',
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      enabled: { annotationEffects: false, zoom: true },
    });
    let before = await agent.inspect();
    const source = { x: 0.1, y: 0.3, width: 0.4, height: 0.2 };
    const live = { type: 'shape.create', timeDomain: 'result', start: 5, end: 6, source };
    const cover = { type: 'shape.create', timeDomain: 'result', start: 5, end: 6, fullFrame: true };
    const crop = {
      type: 'track.patch',
      changes: [
        {
          action: 'set',
          path: ['canvas'],
          value: { width: 640, height: 360, crop: { x: 0.2, y: 0, width: 0.8, height: 1 } },
        },
      ],
    };
    const check = async (operations: unknown[], inspectAt?: number[]) => {
      const result = await agent.execute({
        type: 'edit.batch',
        version: before.version,
        requestId: crypto.randomUUID(),
        dryRun: true,
        operations,
        ...(inspectAt ? { inspectAt } : {}),
      });
      const contract = editingTools.find((tool) => tool.name === 'edit.batch')!;
      expect(contract.output.parse(result)).toEqual(result);
      return result;
    };
    expect(await check([live])).toMatchObject({
      checks: [{ at: 5.5, layers: [], warnings: [{ code: 'hidden' }] }],
    });
    expect(await agent.inspect()).toEqual(before);
    await agent.execute({
      type: 'tracks.switch',
      version: before.version,
      requestId: crypto.randomUUID(),
      enabled: { zoom: true, annotationEffects: true },
    });
    before = await agent.inspect();
    expect(await check([live, cover])).toMatchObject({
      applied: false,
      checks: [{ at: 5.5, warnings: [] }],
    });
    expect(await check([crop, live], [6, 5.5])).toMatchObject({
      checks: [
        { at: 6, warnings: [] },
        { at: 5.5, warnings: [{ code: 'outside-crop' }] },
      ],
    });
    expect(await check([live])).toMatchObject({ checks: [{ at: 5.5, warnings: [] }] });
    expect(await check([{ ...cover, values: { opacity: 0 } }])).toMatchObject({
      checks: [{ at: 5.5, warnings: [{ code: 'transparent' }] }],
    });
    expect(await agent.inspect()).toEqual(before);
  } finally {
    agent.close();
  }
});

it('reserves the bounded automatic checks for a late change on the edited clock', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  try {
    const { version } = await agent.inspect();
    const shape = { type: 'shape.create', timeDomain: 'result', fullFrame: true };
    await agent.execute({
      version,
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      operations: Array.from({ length: 10 }, (_, start) => ({ ...shape, start, end: start + 1 })),
    });
    const before = await agent.inspect();
    const draft = await agent.execute({
      version: before.version,
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      dryRun: true,
      timeline: [{ kind: 'cut', start: 20, end: 22 }],
      operations: [{ ...shape, start: 30, end: 31, values: { fill: '#11223300' } }],
    });
    const result = editingTools.find((tool) => tool.name === 'edit.batch')!.output.parse(draft);
    expect(result.checks).toHaveLength(8);
    expect(result.checks?.[0]).toMatchObject({
      at: 30.5,
      sourceTime: 32.5,
      warnings: [{ code: 'transparent' }],
    });
    expect(await agent.inspect()).toEqual(before);
  } finally {
    agent.close();
  }
});

it('checks a hidden live clip changed through track.patch by index or address', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  try {
    const source = { x: 0.1, y: 0.3, width: 0.4, height: 0.2 };
    await agent.execute({
      version: (await agent.inspect()).version,
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      operations: [1, 5].map((start) => ({
        type: 'shape.create',
        timeDomain: 'result',
        start,
        end: start + 1,
        source,
      })),
    });
    await agent.execute({
      type: 'tracks.switch',
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      enabled: { annotationEffects: false, zoom: true },
    });
    const before = await agent.inspect();
    const id =
      agent.session.getSnapshot().document.advancedContent.annotationEffects!.shapeClips![1]!.id;
    for (const key of [1, '@' + id]) {
      const result = await agent.execute({
        version: before.version,
        type: 'edit.batch',
        requestId: crypto.randomUUID(),
        dryRun: true,
        ...(typeof key === 'string' ? { inspectAt: [5.5] } : {}),
        operations: [
          {
            type: 'track.patch',
            changes: [
              {
                action: 'set',
                path: ['annotationEffects', 'shapeClips', key, 'shadow'],
                value: 0.5,
              },
            ],
          },
        ],
      });
      expect(result).toMatchObject({
        results: [{ count: 1 }],
        checks: [{ at: 5.5, layers: [], warnings: [{ code: 'hidden', ids: [id] }] }],
      });
    }
    expect(await agent.inspect()).toEqual(before);
  } finally {
    agent.close();
  }
});

it('prioritizes both audible parts of an edited recording after an interior cut', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  try {
    const { version } = await agent.inspect();
    await agent.execute({
      version,
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      operations: Array.from({ length: 8 }, (_, i) => ({
        type: 'shape.create',
        timeDomain: 'result',
        start: i / 3,
        end: (i + 1) / 3,
      })),
    });
    const content = agent.session.getSnapshot().document.advancedContent;
    const after = structuredClone(content);
    after.audio.voiceoverSegments = buildReviewTimeMap(40, []);
    after.audio.voiceover = [
      {
        id: 'voice',
        assetId: 'project-asset:asset',
        timelineStart: 3,
        sourceOffset: 2,
        duration: 4,
        volume: 0.1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
        sourceAnchor: [{ start: 3, end: 7, offset: 0, duration: 4 }],
      },
    ];
    const operation = createReviewAdvancedContentOperation({
      id: crypto.randomUUID(),
      at: Date.now(),
      before: content,
      after,
    });
    if (!operation) throw new Error('Missing recording operation');
    await agent.session.applyCommand(agent.session.getSnapshot().document, () => true, {
      kind: 'commit',
      consumeDraft: false,
      operation,
    });
    await agent.execute({
      type: 'tracks.switch',
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      enabled: { voiceover: true, audio: true },
    });
    const before = await agent.inspect();
    const draft = await agent.execute({
      version: before.version,
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      dryRun: true,
      timeline: [{ kind: 'cut', start: 4, end: 5 }],
      operations: [
        {
          type: 'track.patch',
          changes: [{ action: 'set', path: ['audio', 'voiceover', '@voice', 'volume'], value: 1 }],
        },
      ],
    });
    const result = editingTools.find((tool) => tool.name === 'edit.batch')!.output.parse(draft);
    expect(result.checks?.slice(0, 2).map((check) => check.at)).toEqual([3.5, 5]);
    expect(await agent.inspect()).toEqual(before);
  } finally {
    agent.close();
  }
});

it('checks the final return of a changed camera across a cut after earlier cameras', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  try {
    const { version } = await agent.execute({
      type: 'tracks.switch',
      version: (await agent.inspect()).version,
      requestId: crypto.randomUUID(),
      enabled: { zoom: true },
    });
    const created = await agent.execute({
      version,
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      operations: [1, 5, 10].map((start) => ({
        type: 'focus.create',
        timeDomain: 'result',
        start,
        end: start + (start === 10 ? 4 : 2),
        scale: 1.5,
        centerX: 0.4,
        centerY: 0.5,
      })),
    });
    const draft = await agent.execute({
      version: created.version,
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      dryRun: true,
      timeline: [{ kind: 'cut', start: 11, end: 12 }],
      operations: [
        {
          type: 'track.patch',
          changes: [
            { action: 'set', path: ['zoom', 'regions', 2, 'transform', 'scale'], value: 2 },
          ],
        },
      ],
    });
    const result = editingTools.find((tool) => tool.name === 'edit.batch')!.output.parse(draft);
    expect(result.checks?.slice(0, 4).map((check) => check.at)).toEqual([10.5, 11, 12, 13]);
  } finally {
    agent.close();
  }
});

it('warns when a spatial reveal exposes a full-frame edge but permits a deliberate surround', async () => {
  const agent = open();
  agent.session.setAutosaveEnabled(false);
  await agent.execute({
    type: 'tracks.switch',
    version: (await agent.inspect()).version,
    requestId: crypto.randomUUID(),
    enabled: { zoom: true },
  });
  const before = await agent.inspect();
  const check = async (targetX: number, surround = false) => {
    const response = await agent.execute({
      type: 'edit.batch',
      version: before.version,
      dryRun: true,
      requestId: crypto.randomUUID(),
      inspectAt: [0.8, 2, 3.2, 4.1],
      operations: [
        ...(surround
          ? [{ type: 'background.style', mode: 'solid', color: '#112233', padding: 30 }]
          : []),
        {
          type: 'spatial.create',
          start: 0,
          end: 4,
          timeDomain: 'result',
          preset: 'return',
          camera: { targetX, targetY: 0.45, fov: 38 },
        },
      ],
    });
    return editingTools
      .find((t) => t.name === 'edit.batch')!
      .output.parse(response)
      .checks?.map((c) => c.warnings.filter((w) => w.code.includes('edge')));
  };
  try {
    const risk = [{ code: 'uncovered-edge', ids: [expect.any(String)] }];
    expect(await check(0.33)).toEqual([risk, risk, [], []]);
    expect(await check(0.37)).toEqual([[], [], [], []]);
    expect(await check(0.33, true)).toEqual([[], [], [], []]);
    expect(await agent.inspect()).toEqual(before);
  } finally {
    agent.close();
    await agent.session.dispose();
  }
});

it('reports instantaneous speed and source time on the same ramp in the scene and video layer', async () => {
  const workspace = sequenceBackupWorkspace(2);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const agent = createGalleryAgentSession(session, () => true);
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    await agent.execute({
      type: 'montage.edit',
      version,
      requestId: crypto.randomUUID(),
      edit: {
        kind: 'speed',
        range: { start: 0, end: 4 },
        trackIds: ['other'],
        rate: 2,
        ramp: { mode: 'speed', inSeconds: 1, outSeconds: 0, curve: 'smooth' },
      },
    });
    const scene = await agent.execute({ type: 'project.inspect', at: 0.5 });
    const sample = { rate: 1.5, sourceTime: 0.59375 };
    expect(scene).toMatchObject({
      scene: { ...sample, videos: [{ trackId: 'other', ...sample }] },
    });
    const tool = editingTools.find((tool) => tool.name === 'project.inspect')!;
    expect(tool.output.parse(scene)).toEqual(scene);
  } finally {
    agent.close();
    await session.dispose();
  }
});
