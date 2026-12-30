// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createElement, act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import { groupGraphics } from '../../features/video/review/annotation-effects/graphic-groups';
import {
  createReviewPrivacy,
  createReviewRectangle,
  editRectangleKeys,
  reviewShapeAt,
} from '../../features/video/review/annotation-effects/shape';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { translate } from '../../platform/i18n';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { ReviewSequenceContext } from './use-sequence';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import * as fields from '../../ui/compact-inspector-controls';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { visibleReviewGraphics } from '../../features/video/review/advanced/effective';
import { reviewTitlePlacement, type ReviewAnnotationGeometry } from './annotation-effects-geometry';
import { GraphicTransfer, transferGraphic } from './graphic-transfer';

const size = { width: 1000, height: 600 };
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
const canvas: ReviewAnnotationGeometry = {
  viewport: size,
  content: size,
  contentToViewport: [...identity],
  viewportToContent: [...identity],
  clip: { rect: { ...size, x: 0, y: 0 }, radius: 0, projection: [...identity] },
};
const layer: ReviewAnnotationGeometry = {
  ...canvas,
  layer: {
    stage: size,
    matrix: [0.5, 0, 250, 0, 0.5, 150, 0, 0, 1],
    inverse: [2, 0, -500, 0, 2, -300, 0, 0, 1],
  },
};
const title = createReviewAnnotationTextClip('title', 'Title', 1, 4, 1);
const lane = { enabled: true, instances: [], textClips: [title] };

it('keeps the title in output pixels when moving between a scaled panel and the canvas', () => {
  const global = transferGraphic(lane, title.id, null, layer, canvas, 2)!;
  const moved = global.textClips![0]!;
  expect(moved).toMatchObject({ start: 1, end: 4, graphicTrack: null, binding: 'timeline' });
  expect(moved.transform.x).toBeCloseTo(0.325);
  expect(moved.transform.y).toBeCloseTo(0.44);
  expect(moved.fontSize).toBeCloseTo(title.fontSize / 2);
  const local = transferGraphic(global, title.id, 'screen', canvas, layer, 2)!.textClips![0]!;
  expect(local.graphicTrack).toBe('screen');
  expect(local.transform.x).toBeCloseTo(title.transform.x);
  expect(local.transform.y).toBeCloseTo(title.transform.y);
  expect(local.fontSize).toBeCloseTo(title.fontSize);
});

function privacyGroup() {
  const shape = { ...createReviewPrivacy(1, 4, 0, 'cover'), x: 0.3, width: 0.4 };
  const caption = { ...title, attachment: 'content' as const };
  const grouped = groupGraphics(
    { ...lane, shapeClips: [shape], textClips: [caption] },
    {
      id: 'group',
      name: 'Group',
      members: [title.id, shape.id],
      x: 0.5,
      y: 0.5,
      width: 0.8,
      height: 0.5,
      scale: 1,
      rotation: 0,
    }
  )!;
  return { grouped, shape };
}

it('preserves source attachment on a local transfer and refuses canvas or shear', () => {
  const { grouped, shape } = privacyGroup();
  const before = structuredClone(grouped);
  const local = { ...lane, textClips: [], shapeClips: [shape] };
  expect(transferGraphic(local, shape.id, null, layer, canvas, 2)).toBeUndefined();
  expect(transferGraphic(grouped, title.id, null, layer, canvas, 2)).toBeUndefined();
  const skew: ReviewAnnotationGeometry = {
    ...layer,
    layer: { ...layer.layer!, matrix: [1, 0.5, 0, 0, 1, 0, 0, 0, 1] },
  };
  expect(transferGraphic(local, shape.id, 'screen', skew, canvas, 2)).toBeUndefined();
  const zoomed: ReviewAnnotationGeometry = {
    ...canvas,
    contentToViewport: [2, 0, -500, 0, 2, -300, 0, 0, 1],
    viewportToContent: [0.5, 0, 250, 0, 0.5, 150, 0, 0, 1],
  };
  const moved = transferGraphic(grouped, title.id, 'screen', canvas, zoomed, 2)!;
  const region = moved.shapeClips![0]!;
  expect(region).toMatchObject({
    privacy: shape.privacy,
    graphicTrack: 'screen',
    binding: 'recording',
  });
  expect(region.x).toBeCloseTo(0.4, 10);
  expect(region.width).toBeCloseTo(0.2, 10);
  expect(moved.textClips![0]!.attachment).toBe('content');
  expect(moved.textClips![0]!.transform.x).toBeCloseTo(title.transform.x / 2 + 0.25, 10);
  expect(moved.graphicGroups![0]).toMatchObject({ x: 0.5, y: 0.5, width: 0.4, height: 0.25 });
  expect(grouped).toEqual(before);
});

it('keeps canvas visibility independent of the nested graphics master', () => {
  const global = transferGraphic(lane, title.id, null, layer, canvas, 2)!;
  const both = {
    ...global,
    textClips: [...global.textClips!, { ...title, id: 'local', order: 2 }],
  };
  expect(visibleReviewGraphics(both, false)?.textClips).toEqual(global.textClips);
  const hidden = { ...both, canvasGraphics: { ...both.canvasGraphics!, visible: false } };
  expect(visibleReviewGraphics(hidden, true)?.textClips?.map((item) => item.id)).toEqual(['local']);
});

it('moves a parent shape with its title and preserves unrelated shapes', () => {
  const shape = createReviewRectangle(1, 4, 2);
  const other = createReviewRectangle(1, 4, 3);
  const child = { ...title, parent: shapeParent(shape.id, shape) };
  const group = { ...lane, textClips: [child], shapeClips: [shape, other] };
  const moved = transferGraphic(group, child.id, null, layer, canvas, 2)!;
  expect(moved.shapeClips![0]).toMatchObject({ graphicTrack: null, width: shape.width / 2 });
  expect(moved.shapeClips![1]).toBe(other);
  expect(moved.textClips![0]!.parent!.pose.width).toBeCloseTo(shape.width / 2);
  expect(child.parent.pose.width).toBe(shape.width);
});

function groupInPanel() {
  const parent = editRectangleKeys({ ...createReviewRectangle(1, 4, 2), rotation: 37 }, [
    { property: 'x', at: 0, value: 0.2, transition: 'ease-in-out' },
    { property: 'x', at: 2, value: 0.6 },
    { property: 'y', at: 0, value: 0.15, transition: 'hold' },
    { property: 'y', at: 1.5, value: 0.4 },
  ]);
  const hidden = { ...createReviewRectangle(3, 5, 3), radius: 12, x: 0.3 };
  const child = { ...title, parent: shapeParent(parent.id, reviewShapeAt(parent, 1)!) };
  const grouped = groupGraphics(
    { ...lane, shapeClips: [parent, hidden], textClips: [child] },
    {
      id: 'group',
      name: 'Group',
      members: [hidden.id, parent.id, child.id],
      x: 0.6,
      y: 0.4,
      width: 0.8,
      height: 0.5,
      scale: 1,
      rotation: 0,
    }
  )!;
  return { grouped, parent, child, hidden };
}

it('transfers the whole group through a panel and back including its inactive primary', () => {
  const { grouped, parent, child, hidden } = groupInPanel();
  const global = transferGraphic(grouped, hidden.id, null, layer, canvas, 2)!;
  expect(global.graphicGroups![0]).toMatchObject({
    x: 0.55,
    y: 0.45,
    width: 0.4,
    height: 0.25,
    rotation: 0,
    scale: 1,
  });
  expect(global.shapeClips![1]).toMatchObject({ start: 3, end: 5, radius: 6, graphicTrack: null });
  expect(global.textClips![0]!.parent!.pose.rotation).toBeCloseTo(37, 10);
  const local = transferGraphic(global, child.id, 'screen', canvas, layer, 2)!;
  expect(local.graphicGroups![0]).toMatchObject({ id: 'group', width: 0.8, height: 0.5 });
  expect(local.shapeClips![0]!.keys).toEqual(parent.keys);
  expect(local.shapeClips![1]!.x).toBeCloseTo(hidden.x, 10);
  for (const time of [1, 1.25, 2, 2.5, 3.75]) {
    const original = reviewTitlePlacement(child, grouped.shapeClips, time, [], size)!;
    const moved = reviewTitlePlacement(global.textClips![0]!, global.shapeClips, time, [], size)!;
    const back = reviewTitlePlacement(local.textClips![0]!, local.shapeClips, time, [], size)!;
    expect(moved.transform.x).toBeCloseTo(original.transform.x / 2 + 0.25, 10);
    expect(moved.transform.y).toBeCloseTo(original.transform.y / 2 + 0.25, 10);
    expect(moved.fontSize).toBeCloseTo(original.fontSize / 2, 10);
    expect(back.transform.x).toBeCloseTo(original.transform.x, 10);
    expect(back.transform.y).toBeCloseTo(original.transform.y, 10);
    expect(back.fontSize).toBeCloseTo(original.fontSize, 10);
  }
});

it('leaves the group intact if transferring would shear it, flatten a clock or split a mask', () => {
  const { grouped, parent } = groupInPanel();
  const before = structuredClone(grouped);
  const skew: ReviewAnnotationGeometry = {
    ...layer,
    layer: { ...layer.layer!, matrix: [1, 0.5, 0, 0, 1, 0, 0, 0, 1] },
  };
  expect(transferGraphic(grouped, parent.id, null, skew, canvas, 2)).toBeUndefined();
  const masked = {
    ...createReviewRectangle(1, 4, 4),
    layerStyle: { mask: { sourceId: parent.id, inverted: false, feather: 1 } },
  };
  for (const shapeClips of [
    [...grouped.shapeClips!, masked],
    [
      { ...parent, visualAnchor: [{ start: 1, end: 2.5, rate: 2, offset: 0 }] },
      grouped.shapeClips![1]!,
    ],
  ])
    expect(
      transferGraphic({ ...grouped, shapeClips }, parent.id, null, layer, canvas, 2)
    ).toBeUndefined();
  expect(grouped).toEqual(before);
});

it('maps source effects to the result viewport and rejects invalid geometry', () => {
  const effect = {
    id: 'fx',
    order: 0,
    snapshotId: 'snapshot',
    enabled: true,
    controls: {},
    start: 1,
    end: 4,
    attachment: 'content' as const,
    transform: { x: 0.3, y: 0.3, width: 0.4, height: 0.2, rotation: 0 },
  };
  const effects = { enabled: true, instances: [effect] };
  const moved = transferGraphic(effects, effect.id, null, layer, canvas, 2)!;
  expect(moved.instances[0]).toMatchObject({
    attachment: 'viewport',
    graphicTrack: null,
    timeDomain: 'result',
  });
  expect(moved.instances[0]!.transform.width).toBeCloseTo(0.2);
  const invalid: ReviewAnnotationGeometry = {
    ...canvas,
    contentToViewport: [1, 0, 0, 0, 1, 0, 0, 0, 0],
  };
  expect(transferGraphic(effects, effect.id, null, invalid, canvas, 2)).toBeUndefined();
});

it('offers only active destinations and focuses the video only after an accepted transfer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const field = vi.spyOn(fields, 'SelectField').mockReturnValue(createElement('span'));
  const sequence = sequenceFixture();
  const execution = prepareSequenceExecution(sequence, size, { read: vi.fn() });
  const select = vi.fn();
  const controls = { sequence, focus: { select } } as unknown as Controls;
  const transfer = vi.fn().mockResolvedValue(true);
  type Props = ComponentProps<typeof GraphicTransfer>;
  const render = async (value: Props['editor']['lane'], time: number, busy = false) => {
    const editor = {
      lane: value,
      geometry: { read: () => canvas, subscribe: () => () => undefined },
      transfer,
    } as unknown as Props['editor'];
    await act(async () =>
      root.render(
        createElement(
          ReviewSequenceContext.Provider,
          { value: execution },
          createElement(
            SequenceControlsContext.Provider,
            { value: controls },
            createElement(GraphicTransfer, { id: title.id, editor, time, busy })
          )
        )
      )
    );
    return field.mock.calls.at(-1)![0];
  };
  try {
    expect((await render(lane, 0)).disabled).toBe(true);
    expect((await render(lane, 4)).disabled).toBe(true);
    expect((await render(lane, 2, true)).disabled).toBe(true);
    expect((await render(groupInPanel().grouped, 4.5)).disabled).toBe(false);
    const privacy = await render(privacyGroup().grouped, 2);
    expect(privacy.options).toHaveLength(sequence.tracks.length);
    expect(privacy.value).toBe('0');
    const local = await render(lane, 2);
    expect(local.value).toBe('1');
    expect(local.options[0]?.disabled).toBe(false);
    await act(async () => local.onChange('0'));
    expect(transfer).toHaveBeenCalledWith(
      lane,
      expect.objectContaining({
        canvasGraphics: { enabled: true, visible: true, locked: false },
      }),
      true
    );
    expect(select).not.toHaveBeenCalled();
    const canvasLane = transfer.mock.calls[0]![1];
    const track = sequence.tracks[0]!;
    track.locked = true;
    const locked = await render(canvasLane, 2);
    expect(locked.options[1]).toMatchObject({
      disabled: true,
      description: translate('gallery.videoReview.trackEditBlocked'),
    });
    await act(async () => locked.onChange('1'));
    track.locked = false;
    track.visible = false;
    const hidden = await render(canvasLane, 2);
    expect(hidden.options[1]).toMatchObject({
      disabled: true,
      description: translate('gallery.videoReview.graphicWithoutVideo'),
    });
    await act(async () => hidden.onChange('1'));
    expect(transfer).toHaveBeenCalledOnce();
    track.visible = true;
    const global = await render(canvasLane, 2);
    expect(global.value).toBe('0');
    expect(global.options[1]?.description).toBeUndefined();
    transfer.mockResolvedValueOnce(false);
    await act(async () => global.onChange('1'));
    expect(select).not.toHaveBeenCalled();
    await act(async () => global.onChange('1'));
    expect(select).toHaveBeenCalledExactlyOnceWith('screen');
  } finally {
    await act(async () => root.unmount());
    field.mockRestore();
    vi.unstubAllGlobals();
  }
});
