// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createElement, act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { ReviewSequenceContext } from './use-sequence';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import * as fields from '../../ui/compact-inspector-controls';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { visibleReviewGraphics } from '../../features/video/review/advanced/effective';
import type { ReviewAnnotationGeometry } from './annotation-effects-geometry';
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
    const global = await render(transfer.mock.calls[0]![1], 2);
    expect(global.value).toBe('0');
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
