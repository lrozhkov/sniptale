// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translate } from '../../platform/i18n';
import { CameraFields } from './camera-fields';
import {
  DEFAULT_CAMERA_PERSPECTIVE,
  type CameraPerspective,
} from '../../features/video/project/motion/spatial';
import { defaultVirtualCamera } from '../../features/video/project/motion/virtual-camera';

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('exposes aim and zoom immediately and opens precise controls without editing a keyed pose', () => {
  const onChange = vi.fn();
  const render = (value?: CameraPerspective, keyed = false) =>
    act(() =>
      root.render(
        <CameraFields
          value={value}
          preview={undefined}
          keyed={keyed}
          onPreset={vi.fn()}
          onChange={onChange}
          onPreview={vi.fn()}
        />
      )
    );
  const click = (key: Parameters<typeof translate>[0]) =>
    act(() =>
      host.querySelectorAll<HTMLElement>('summary').forEach((button) => {
        if (button.textContent?.includes(translate(key))) button.click();
      })
    );
  render({ ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: 15 }, true);
  expect(host.textContent).toContain(translate('gallery.videoReview.camera_targetX'));
  expect(host.textContent).toContain(translate('gallery.videoReview.camera_distance'));
  expect(host.textContent).not.toContain(translate('gallery.videoReview.camera_x'));
  click('gallery.videoReview.cameraPosition');
  expect(host.textContent).toContain(translate('gallery.videoReview.camera_x'));
  expect(host.textContent).toContain(translate('gallery.videoReview.camera_fov'));
  click('gallery.videoReview.cameraFocus');
  expect(host.textContent).toContain(translate('gallery.videoReview.camera_blur'));
  expect(onChange).not.toHaveBeenCalled();
});

it('offers a camera move only before keyframes exist', async () => {
  const onPreset = vi.fn();
  const render = (keyed: boolean) =>
    act(() =>
      root.render(
        <CameraFields
          value={{ ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, camera: defaultVirtualCamera() }}
          preview={undefined}
          keyed={keyed}
          onPreset={onPreset}
          onChange={vi.fn()}
          onPreview={vi.fn()}
        />
      )
    );
  render(false);
  const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]');
  act(() => trigger()!.click());
  const choices = document.body.querySelectorAll<HTMLButtonElement>('[role="option"]');
  expect(choices).toHaveLength(3);
  await act(async () => {
    choices[1]!.click();
    await Promise.resolve();
  });
  expect(onPreset).toHaveBeenCalledWith('shift');
  render(true);
  expect(trigger()).toBeNull();
});
