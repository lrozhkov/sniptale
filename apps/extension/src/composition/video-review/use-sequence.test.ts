import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import {
  createSequencePlayhead,
  ReviewSequenceContext,
  useSequenceActionPreview,
  useSequenceVisualPreview,
} from './use-sequence';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';

import { it, expect, vi } from 'vitest';

it('plays through the file end, parks the accepted project position and clamps to a shorter edit', () => {
  let now = 500;
  const clock = createSequencePlayhead(() => now);
  clock.seek(5);
  clock.play();
  now += 2500;
  expect(clock.read('session', 10)).toMatchObject({ time: 7.5, ended: false, paused: false });
  clock.pause();
  now += 1250;
  expect(clock.read('session', 10)).toMatchObject({ time: 7.5, paused: true });
  expect(clock.read('session', 6)).toMatchObject({ time: 6, ended: true });
  clock.seek(0);
  clock.play();
  now += 50;
  expect(clock.read('session', 6).time).toBeCloseTo(0.05);
});

it('previews pending actions only on an available track without changing the saved execution', () => {
  const sequence = sequenceFixture();
  const state = createQuickEditAdvancedState();
  const content = reviewAdvancedContentBaseline(state);
  const media = { read: vi.fn() };
  const execution = {
    ...prepareSequenceExecution(sequence, { width: 1920, height: 1080 }, media),
    layerContext: { sequence, media, content, ui: state.ui, snapshots: [], eventsOnly: true },
  };
  function Probe({ id }: { id: string }) {
    const preview = useSequenceActionPreview([
      {
        videoTrackId: id,
        value: {
          ...content,
          interactionTimeline: { presses: [], overrides: [] },
          clickAnimations: [{ ...REVIEW_CLICK_DEFAULT, id: 'click' }],
          keyAnimations: [{ ...REVIEW_KEY_DEFAULT, id: 'key' }],
        },
      },

      { videoTrackId: id, value: { ...content, actionsEnabled: false } },
    ]);
    return preview === execution ? 'saved' : preview?.live ? 'live' : 'missing';
  }
  const render = (id: string) =>
    renderToStaticMarkup(
      createElement(
        ReviewSequenceContext.Provider,
        { value: execution },
        createElement(Probe, { id })
      )
    );
  expect(render('removed')).toBe('saved');
  expect(render('screen')).toBe('live');
  expect(execution.sequence).toBe(sequence);
});

it('projects a pending zoom onto its owner without editing the saved regions', () => {
  const sequence = sequenceFixture();
  const state = createQuickEditAdvancedState();
  const content = reviewAdvancedContentBaseline(state);
  const media = { read: vi.fn() };
  const execution = {
    ...prepareSequenceExecution(sequence, { width: 1920, height: 1080 }, media),
    layerContext: { sequence, media, content, ui: state.ui, eventsOnly: false },
  };
  const region = createQuickEditZoomRegion({ id: 'camera', at: 1, duration: 2 });
  function Probe() {
    const preview = useSequenceVisualPreview(
      { ...content.zoom, regions: [region] },
      undefined,
      new Map([[region.id, 'screen']]),
      execution
    );
    return preview?.live ? 'live' : 'saved';
  }
  expect(renderToStaticMarkup(createElement(Probe))).toBe('live');
  expect(content.zoom.regions).toHaveLength(0);
});
