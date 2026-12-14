// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translate } from '../../platform/i18n';
import { CameraFields } from './camera-fields';
import type { CameraPerspective } from '../../features/video/project/motion/spatial';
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

it('switches the view before keying and keeps only the selected camera group visible', () => {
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
      host.querySelectorAll('button').forEach((button) => {
        if (button.textContent === translate(key)) button.click();
      })
    );
  render();
  click('gallery.videoReview.cameraVirtual');
  const camera = { enabled: true as const, camera: defaultVirtualCamera() };
  expect(onChange).toHaveBeenCalledWith(camera);
  render(camera, true);
  expect(host.textContent).not.toContain(translate('gallery.videoReview.cameraManual'));
  expect(host.textContent).toContain(translate('gallery.videoReview.camera_x'));
  click('gallery.videoReview.cameraAim');
  expect(host.textContent).toContain(translate('gallery.videoReview.camera_fov'));
  expect(host.textContent).not.toContain(translate('gallery.videoReview.camera_x'));
  click('gallery.videoReview.cameraFocus');
  expect(host.textContent).toContain(translate('gallery.videoReview.camera_blur'));
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('offers a camera move only before keyframes exist', async () => {
  const onPreset = vi.fn();
  const render = (keyed: boolean) =>
    act(() =>
      root.render(
        <CameraFields
          value={{ enabled: true, camera: defaultVirtualCamera() }}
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
