import { expect, it, vi } from 'vitest';
import { renderTextStyleFields } from './text-style';
import { createEmptyVideoProject } from '../../../../../features/video/project/factories/creation';
import { createTextClip } from '../../../../../features/video/project/factories/overlay-clip';

it('sends the accepted project and playhead to title placement without a playback subscription', () => {
  const project = createEmptyVideoProject('Titles');
  const clip = createTextClip('labels', project.width, project.height, 0);
  const scene = { project, time: 1.75 };
  const fields = renderTextStyleFields(clip, true, vi.fn(), undefined, undefined, scene);
  expect(fields?.props.children[0].props).toMatchObject({ clip, scene, disabled: true });
});
