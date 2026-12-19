// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { resolvePreviewStageViewportMetrics } from './viewport';
import { createEmptyVideoProject } from '../../project/factories/creation';

it('centers a contained preview within the measured stage', () => {
  const project = createEmptyVideoProject('Viewport', 800, 600);
  const stage = document.createElement('div');
  Object.defineProperty(stage, 'getBoundingClientRect', {
    value: () => ({ width: 1280, height: 560, left: 25, top: 30 }),
  });
  const interaction = resolvePreviewStageViewportMetrics(stage, project);
  expect(interaction.bounds).toEqual({ width: 1280, height: 560, left: 25, top: 30 });
  expect(interaction.viewport).toEqual({
    offsetX: (1280 - 800 * (560 / 600)) / 2,
    offsetY: 0,
    width: 800 * (560 / 600),
    height: 560,
    scale: 560 / 600,
  });
});
