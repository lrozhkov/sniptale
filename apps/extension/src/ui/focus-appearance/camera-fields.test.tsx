// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translate } from '../../platform/i18n';
import { CameraFields, CameraPresetField, computeCameraPoseDiff } from './camera-fields';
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

it('supports optional Gallery pose header, top preview placement, and hidden preset', async () => {
  const onPreset = vi.fn();
  const poseKeyClick = vi.fn();
  act(() =>
    root.render(
      <CameraFields
        value={{ ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, camera: defaultVirtualCamera() }}
        preview={undefined}
        keyed={false}
        previewPlacement="top"
        toolHeader={
          <button type="button" data-test-pose-key onClick={poseKeyClick}>
            Pose key
          </button>
        }
        previewSurface={<div data-test-preview>Preview</div>}
        onChange={vi.fn()}
        onPreview={vi.fn()}
      >
        <div data-test-orientation>Orientation</div>
      </CameraFields>
    )
  );
  expect(host.querySelector('button[aria-haspopup="listbox"]')).toBeNull();
  const preview = host.querySelector('[data-test-preview]')!;
  const header = host.querySelector('[data-test-pose-key]')!;
  const orientation = host.querySelector('[data-test-orientation]')!;
  const targetX = host.querySelector(
    `input[aria-label="${translate('gallery.videoReview.camera_targetX')}"]`
  )!;
  const positionSummary = [...host.querySelectorAll('summary')].find((node) =>
    node.textContent?.includes(translate('gallery.videoReview.cameraPosition'))
  )!;
  expect(preview.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    header.compareDocumentPosition(orientation) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(
    orientation.compareDocumentPosition(targetX) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(
    targetX.compareDocumentPosition(positionSummary) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  act(() => host.querySelector<HTMLButtonElement>('[data-test-pose-key]')!.click());
  expect(poseKeyClick).toHaveBeenCalledOnce();

  act(() => root.render(<CameraPresetField disabled onPreset={onPreset} />));
  const presetTrigger = host.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
  expect(presetTrigger.disabled).toBe(true);
});

it('highlights per-field pose diff at display precision and reveals collapsed changed fields on chip click', () => {
  const onChange = vi.fn();
  const onRevealField = vi.fn();
  const firstPose: CameraPerspective = {
    ...DEFAULT_CAMERA_PERSPECTIVE,
    enabled: true,
    rotateX: 12,
    rotateY: 0.01,
    camera: { ...defaultVirtualCamera(), fov: 39 },
  };
  const firstDiff = computeCameraPoseDiff({ perspective: firstPose }, null, true);
  expect(firstDiff.isFirstKey).toBe(true);
  expect(firstDiff.changed.rotateX).toBe(true);
  expect(firstDiff.changed.rotateY).toBe(false);
  expect(firstDiff.changed.fov).toBe(true);
  expect(firstDiff.changed.targetX).toBe(false);
  expect(firstDiff.summary.map((item) => item.id)).toEqual(['rotateX', 'fov']);

  const secondPose: CameraPerspective = {
    ...firstPose,
    camera: { ...firstPose.camera!, targetX: 0.65, fov: 32 },
  };
  const secondDiff = computeCameraPoseDiff(
    { perspective: secondPose },
    { perspective: firstPose },
    false
  );
  expect(secondDiff.isFirstKey).toBe(false);
  expect(secondDiff.changed.targetX).toBe(true);
  expect(secondDiff.changed.targetY).toBe(false);
  expect(secondDiff.changed.rotateX).toBe(false);
  expect(secondDiff.changed.fov).toBe(true);

  act(() =>
    root.render(
      <CameraFields
        value={secondPose}
        preview={undefined}
        keyed
        previewPlacement="top"
        poseDiff={secondDiff}
        onRevealField={onRevealField}
        onChange={onChange}
        onPreview={vi.fn()}
      />
    )
  );
  const targetXRow = host.querySelector('[data-camera-field="targetX"][data-pose-changed="true"]')!;
  const targetYRow = host.querySelector(
    '[data-camera-field="targetY"][data-pose-changed="false"]'
  )!;
  expect(targetXRow).not.toBeNull();
  expect(targetYRow).not.toBeNull();
  for (const row of [targetXRow, targetYRow]) {
    const input = row.querySelector('input')!;
    const mark = row.querySelector('.review-camera-pose-field-mark')!;
    expect(input.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mark.tagName).toBe('SPAN');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.querySelector('button')).toBeNull();
  }
  expect(
    host.querySelector(`input[aria-label="${translate('gallery.videoReview.camera_fov')}"]`)
  ).toBeNull();

  const fovChip = host.querySelector<HTMLButtonElement>(
    '[data-ui="focus.camera.changedField"][data-camera-field="fov"]'
  )!;
  expect(fovChip).not.toBeNull();
  act(() => fovChip.click());
  expect(onRevealField).toHaveBeenCalledWith('fov');
  const fovInput = host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.camera_fov')}"]`
  )!;
  expect(fovInput).not.toBeNull();
  expect(document.activeElement).toBe(fovInput);
  expect(onChange).not.toHaveBeenCalled();
});

it('can suppress row marks and pose summary while still revealing collapsed fields on request', () => {
  const pose: CameraPerspective = {
    ...DEFAULT_CAMERA_PERSPECTIVE,
    enabled: true,
    camera: { ...defaultVirtualCamera(), fov: 32 },
  };
  const diff = computeCameraPoseDiff({ perspective: pose }, null, true);
  const render = (revealRequest: { field: 'fov'; seq: number } | null) =>
    act(() =>
      root.render(
        <CameraFields
          value={pose}
          preview={undefined}
          keyed
          previewPlacement="top"
          poseDiff={diff}
          showRowMarks={false}
          showPoseSummary={false}
          revealRequest={revealRequest}
          onChange={vi.fn()}
          onPreview={vi.fn()}
        />
      )
    );
  render(null);
  expect(host.querySelector('.review-camera-pose-field-mark')).toBeNull();
  expect(host.querySelector('[data-ui="focus.camera.poseSummary"]')).toBeNull();
  expect(
    host.querySelector(`input[aria-label="${translate('gallery.videoReview.camera_fov')}"]`)
  ).toBeNull();

  render({ field: 'fov', seq: 1 });
  const fovInput = host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.camera_fov')}"]`
  )!;
  expect(fovInput).not.toBeNull();
  expect(document.activeElement).toBe(fovInput);
});

it('keeps the Gallery pose preview mounted alongside independent focus controls', () => {
  const onChange = vi.fn();
  const pose: CameraPerspective = {
    ...DEFAULT_CAMERA_PERSPECTIVE,
    enabled: true,
    rotateX: 12,
    rotateY: -8,
    camera: { ...defaultVirtualCamera(), fov: 35 },
  };
  const render = (revealRequest: { field: 'fov' | 'x'; seq: number } | null) =>
    act(() =>
      root.render(
        <CameraFields
          layout="gallery"
          value={pose}
          preview={undefined}
          keyed={false}
          previewSurface={<div data-test-preview>Preview</div>}
          orientationControls={<div data-test-orientation>Orientation</div>}
          opticsControls={<div data-test-optics>Optics</div>}
          depthControls={<div data-test-depth>Depth</div>}
          lensSummary="Off"
          cursor={<div data-test-cursor>Cursor</div>}
          motionControls={<div data-test-motion>Motion</div>}
          bindingControl={<div data-test-binding>Binding</div>}
          motionSummary="Manual"
          revealRequest={revealRequest}
          onChange={onChange}
          onPreview={vi.fn()}
        />
      )
    );
  render(null);
  expect(host.querySelector('[data-camera-group="pose"] details')?.hasAttribute('open')).toBe(true);
  expect(host.querySelector('[data-camera-group="lens"] details')?.hasAttribute('open')).toBe(true);
  expect(host.querySelector('[data-camera-group="focus"] details')?.hasAttribute('open')).toBe(
    true
  );
  expect(host.querySelector('[data-camera-group="eye"] details')?.hasAttribute('open')).toBe(true);
  expect(host.querySelector('[data-camera-group="motion"] details')?.hasAttribute('open')).toBe(
    true
  );
  expect(host.querySelector('[data-test-orientation]')).not.toBeNull();
  expect(host.querySelector('[data-camera-group="lens"] [data-test-optics]')).not.toBeNull();
  expect(host.querySelector('[data-camera-group="focus"] [data-test-depth]')).not.toBeNull();
  expect(host.querySelector('[data-test-motion]')).not.toBeNull();
  expect(host.querySelector('[data-test-binding]')).not.toBeNull();
  expect(host.querySelector('[data-camera-group="pose"] [data-test-preview]')).not.toBeNull();
  expect(host.querySelector('[data-camera-group="focus"] [data-test-preview]')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();

  act(() => host.querySelector<HTMLElement>('[data-camera-group="eye"] summary')!.click());
  expect(host.querySelector('[data-camera-group="eye"] details')?.hasAttribute('open')).toBe(false);
  expect(
    host.querySelector(`input[aria-label="${translate('gallery.videoReview.camera_x')}"]`)
  ).toBeNull();

  const preview = host.querySelector('[data-test-preview]')!;
  render({ field: 'x', seq: 1 });
  const xInput = host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.camera_x')}"]`
  )!;
  expect(host.querySelector('[data-camera-group="eye"] details')?.hasAttribute('open')).toBe(true);
  expect(xInput).not.toBeNull();
  expect(document.activeElement).toBe(xInput);
  expect(host.querySelector('[data-camera-group="lens"] [data-test-optics]')).not.toBeNull();
  expect(host.querySelector('[data-camera-group="pose"] [data-test-preview]')).toBe(preview);
  act(() => host.querySelector<HTMLElement>('[data-camera-group="pose"] summary')!.click());
  expect(host.querySelector('[data-camera-group="pose"] details')?.hasAttribute('open')).toBe(
    false
  );
  expect(host.querySelector('[data-camera-group="pose"] [data-test-preview]')).toBe(preview);
  expect(host.querySelector('[data-camera-group="focus"] [data-test-depth]')).not.toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

it('opens Focus for precise depth without stealing focus and focuses direct depth fields', () => {
  const pose: CameraPerspective = {
    ...DEFAULT_CAMERA_PERSPECTIVE,
    enabled: true,
    camera: defaultVirtualCamera(),
  };
  const depthXLabel = translate('gallery.videoReview.depthX');
  const depthStrengthLabel = translate('gallery.videoReview.depthStrength');
  const render = (
    revealRequest: { field: 'depthX' | 'depthStrength'; seq: number } | null,
    nestedOpen: boolean
  ) =>
    act(() =>
      root.render(
        <CameraFields
          layout="gallery"
          value={pose}
          preview={undefined}
          keyed
          revealRequest={revealRequest}
          depthControls={
            <>
              <input aria-label={depthStrengthLabel} value="50" readOnly />
              <details open={nestedOpen}>
                <summary>{translate('gallery.videoReview.precisePosition')}</summary>
                <input aria-label={depthXLabel} value="25" readOnly />
              </details>
            </>
          }
          onChange={vi.fn()}
          onPreview={vi.fn()}
        />
      )
    );
  render(null, false);
  expect(host.querySelector('[data-camera-group="focus"] details')?.hasAttribute('open')).toBe(
    true
  );
  act(() => host.querySelector<HTMLElement>('[data-camera-group="focus"] summary')!.click());
  expect(host.querySelector('[data-camera-group="focus"] details')?.hasAttribute('open')).toBe(
    false
  );
  expect(host.querySelector(`input[aria-label="${depthXLabel}"]`)).toBeNull();
  render({ field: 'depthX', seq: 1 }, true);
  const depthXInput = host.querySelector<HTMLInputElement>(`input[aria-label="${depthXLabel}"]`)!;
  expect(host.querySelector('[data-camera-group="focus"] details')?.hasAttribute('open')).toBe(
    true
  );
  expect(depthXInput).not.toBeNull();
  expect(document.activeElement).not.toBe(depthXInput);

  render({ field: 'depthStrength', seq: 2 }, true);
  const strengthInput = host.querySelector<HTMLInputElement>(
    `input[aria-label="${depthStrengthLabel}"]`
  )!;
  expect(strengthInput).not.toBeNull();
  expect(document.activeElement).toBe(strengthInput);
});

it(
  'focuses the first visible input or button with an exact aria-label in DOM order ' +
    'while skipping closed details',
  () => {
    const pose: CameraPerspective = {
      ...DEFAULT_CAMERA_PERSPECTIVE,
      enabled: true,
      camera: defaultVirtualCamera(),
    };
    const strengthLabel = translate('gallery.videoReview.depthStrength');
    const softnessLabel = translate('gallery.videoReview.depthSoftness');
    const outsideButton = document.createElement('button');
    outsideButton.type = 'button';
    outsideButton.textContent = 'Outside';
    document.body.append(outsideButton);
    try {
      const render = (
        revealRequest: { field: 'depthStrength' | 'depthSoftness'; seq: number } | null,
        nestedOpen: boolean
      ) =>
        act(() =>
          root.render(
            <CameraFields
              layout="gallery"
              value={pose}
              preview={undefined}
              keyed
              revealRequest={revealRequest}
              depthControls={
                <>
                  <div tabIndex={0} aria-label={strengthLabel} data-test-non-control />
                  <input aria-label={`${strengthLabel} extra`} value="10" readOnly />
                  <details open={nestedOpen}>
                    <summary>Nested strength</summary>
                    <input
                      aria-label={strengthLabel}
                      data-test-nested-strength
                      value="20"
                      readOnly
                    />
                  </details>
                  <button type="button" aria-label={strengthLabel} data-test-visible-button>
                    Toggle strength
                  </button>
                  <input aria-label={strengthLabel} data-test-later-input value="30" readOnly />
                  <details open={nestedOpen}>
                    <summary>Nested softness</summary>
                    <input
                      aria-label={softnessLabel}
                      data-test-nested-softness
                      value="40"
                      readOnly
                    />
                  </details>
                </>
              }
              onChange={vi.fn()}
              onPreview={vi.fn()}
            />
          )
        );

      render(null, false);
      act(() => outsideButton.focus());
      expect(document.activeElement).toBe(outsideButton);

      // Closed nested details, non-input/button div, and partial aria-label are skipped;
      // the first visible button/input in DOM order wins.
      render({ field: 'depthStrength', seq: 1 }, false);
      const visibleButton = host.querySelector<HTMLButtonElement>('[data-test-visible-button]')!;
      expect(document.activeElement).toBe(visibleButton);

      // When the only matching control is inside a closed details, focus stays on the current element.
      render({ field: 'depthSoftness', seq: 2 }, false);
      expect(document.activeElement).toBe(visibleButton);

      // Once the nested details opens, the matching input in DOM order becomes eligible and receives focus.
      render({ field: 'depthStrength', seq: 3 }, true);
      const nestedStrength = host.querySelector<HTMLInputElement>('[data-test-nested-strength]')!;
      expect(document.activeElement).toBe(nestedStrength);

      render({ field: 'depthSoftness', seq: 4 }, true);
      const nestedSoftness = host.querySelector<HTMLInputElement>('[data-test-nested-softness]')!;
      expect(document.activeElement).toBe(nestedSoftness);
    } finally {
      outsideButton.remove();
    }
  }
);

it('notifies onRevealHandled once for matching gallery section requests and ignores other sections', () => {
  const onRevealHandled = vi.fn();
  const pose: CameraPerspective = {
    ...DEFAULT_CAMERA_PERSPECTIVE,
    enabled: true,
    camera: defaultVirtualCamera(),
  };
  const render = (
    section: 'camera' | 'position',
    revealRequest: { field: 'rotateX' | 'targetX' | 'targetY' | 'depthX'; seq: number } | null
  ) =>
    act(() =>
      root.render(
        <CameraFields
          layout="gallery"
          section={section}
          value={pose}
          preview={undefined}
          keyed
          revealRequest={revealRequest}
          onRevealHandled={onRevealHandled}
          onChange={vi.fn()}
          onPreview={vi.fn()}
        />
      )
    );

  // A camera-section field request is ignored by the position section.
  render('position', { field: 'rotateX', seq: 1 });
  expect(onRevealHandled).not.toHaveBeenCalled();

  // A matching position-section request focuses the field and reports handled once.
  render('position', { field: 'targetX', seq: 2 });
  const targetX = host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.camera_targetX')}"]`
  )!;
  expect(document.activeElement).toBe(targetX);
  expect(onRevealHandled).toHaveBeenCalledExactlyOnceWith(2);

  // Clearing and sending a new request handles the next field cleanly.
  render('position', null);
  render('position', { field: 'targetY', seq: 3 });
  const targetY = host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.camera_targetY')}"]`
  )!;
  expect(document.activeElement).toBe(targetY);
  expect(onRevealHandled).toHaveBeenLastCalledWith(3);

  // Precise depth reveal in gallery camera section opens Focus and marks handled without stealing focus.
  render('camera', { field: 'depthX', seq: 4 });
  expect(host.querySelector('[data-camera-group="focus"] details')?.hasAttribute('open')).toBe(
    true
  );
  expect(onRevealHandled).toHaveBeenLastCalledWith(4);
});
