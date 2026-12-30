// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { InspectorDisclosurePreferences } from '../inspector-disclosures/state';
import { createInspectorDisclosureStore } from '../persistence/inspector-disclosures/store';
import { ReviewSpatialInspector } from './spatial-inspector';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import {
  DEFAULT_CAMERA_DEPTH as DEFAULT_QUICK_EDIT_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE as DEFAULT_QUICK_EDIT_PERSPECTIVE,
} from '../../features/video/project/motion/spatial';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
const hosts: HTMLElement[] = [];
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  hosts.splice(0).forEach((host) => host.remove());
  vi.unstubAllGlobals();
});

function openNumber(host: HTMLElement, name: string) {
  const label = `gallery.videoReview.${name}`;
  const input = () => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  if (input().type === 'range') {
    act(() => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  }
  const field = input();
  act(() => field.focus());
  return field;
}

it.each(['tilt', 'rotation', 'focus'] as const)(
  'shows only the selected %s fields without Apply or document mutation',
  (tool) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    hosts.push(host);
    const root = createRoot(host);
    roots.push(root);
    const onChange = vi.fn();
    const region = createQuickEditZoomRegion({ id: 'zoom', at: 0 });
    act(() =>
      root.render(<ReviewSpatialInspector tool={tool} region={region} onChange={onChange} />)
    );
    expect(host.querySelector('[aria-label="gallery.videoReview.spatialEnabled"]')).toBeNull();
    expect(!!host.querySelector('input[aria-label="gallery.videoReview.perspectiveX"]')).toBe(
      tool === 'tilt'
    );
    expect(!!host.querySelector('input[aria-label="gallery.videoReview.perspectiveZ"]')).toBe(
      tool === 'rotation' || tool === 'tilt'
    );
    expect(!!host.querySelector('input[aria-label="gallery.videoReview.depthStrength"]')).toBe(
      tool === 'focus'
    );
    const ranges = [...host.querySelectorAll('input[type="range"]')].map((field) =>
      field.getAttribute('aria-label')
    );
    expect(ranges).toEqual(
      tool === 'focus'
        ? [
            'gallery.videoReview.depthStrength range',
            'gallery.videoReview.depthSoftness range',
            'gallery.videoReview.depthX range',
            'gallery.videoReview.depthY range',
            'gallery.videoReview.depthWidth range',
          ]
        : tool === 'tilt'
          ? [
              'gallery.videoReview.perspectiveX range',
              'gallery.videoReview.perspectiveY range',
              'gallery.videoReview.perspectiveZ range',
              'gallery.videoReview.perspectiveStrength range',
            ]
          : ['gallery.videoReview.perspectiveZ range']
    );
    expect(onChange).not.toHaveBeenCalled();
  }
);

it.each(['pointerup', 'pointercancel', 'Escape'])(
  'shows a dial draft and handles %s without leaking intermediate edits',
  async (finish) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    hosts.push(host);
    const root = createRoot(host);
    roots.push(root);
    const onChange = vi.fn(),
      onPreview = vi.fn();
    const region = {
      ...createQuickEditZoomRegion({ id: 'gesture', at: 0 }),
      perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 20 },
    };
    act(() =>
      root.render(
        <ReviewSpatialInspector
          tool="tilt"
          region={region}
          onChange={onChange}
          onPreview={onPreview}
        />
      )
    );
    const field = host.querySelector<HTMLInputElement>(
      'input[aria-label="gallery.videoReview.perspectiveY"]'
    )!;
    const range = host.querySelector<HTMLInputElement>(
      'input[type="range"][aria-label="gallery.videoReview.perspectiveY range"]'
    )!;
    act(() => range.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        range,
        '20.1'
      );
      range.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(field.value).toBe('20.1');
    expect(
      field.closest('[data-ui="shared.ui.compact-inspector.numeric-row"]')?.textContent
    ).toContain('°');
    expect(onChange).not.toHaveBeenCalled();
    expect(onPreview).toHaveBeenLastCalledWith({
      perspective: { ...region.perspective, rotateY: 20.1 },
    });
    act(() => {
      if (finish === 'Escape') {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      }
      window.dispatchEvent(new MouseEvent(finish === 'pointercancel' ? finish : 'pointerup'));
    });
    expect(onPreview).toHaveBeenLastCalledWith(null);
    if (finish === 'pointerup') {
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith({
        perspective: { ...region.perspective, rotateY: 20.1 },
      });
    } else {
      expect(onChange).not.toHaveBeenCalled();
      expect(field.value).toContain('20');
    }
  }
);

it.each(['tilt', 'rotation', 'focus'] as const)(
  'enables %s with a changed number, but not an unchanged Enter',
  async (tool) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    hosts.push(host);
    const root = createRoot(host);
    roots.push(root);
    const onChange = vi.fn();
    const region = createQuickEditZoomRegion({ id: 'disabled', at: 0 });
    act(() =>
      root.render(<ReviewSpatialInspector tool={tool} region={region} onChange={onChange} />)
    );
    const name =
      tool === 'focus' ? 'depthStrength' : tool === 'tilt' ? 'perspectiveX' : 'perspectiveZ';
    let input = openNumber(host, name);
    const enter = () =>
      act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    enter();
    expect(onChange).not.toHaveBeenCalled();
    input = openNumber(host, name);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '35');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    enter();
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0]![0];
    expect(tool === 'focus' ? patch.depthOfField.enabled : patch.perspective.enabled).toBe(true);
    expect(document.activeElement).not.toBe(input);
  }
);

it('edits focus area and strength through the existing unit fields', async () => {
  const { DEFAULT_CAMERA_DEPTH: DEFAULT_QUICK_EDIT_DEPTH } =
    await import('../../features/video/project/motion/spatial');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  const onChange = vi.fn(),
    onPreview = vi.fn();
  const region = {
    ...createQuickEditZoomRegion({ id: 'depth', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true },
    depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true },
  };
  act(() =>
    root.render(
      <ReviewSpatialInspector
        tool="focus"
        region={region}
        onChange={onChange}
        onPreview={onPreview}
      />
    )
  );
  for (const [name, key] of [
    ['depthX', 'x'],
    ['depthY', 'y'],
    ['depthWidth', 'width'],
    ['depthSoftness', 'softness'],
    ['depthStrength', 'strength'],
  ] as const) {
    const commits = onChange.mock.calls.length;
    const field = openNumber(host, name);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '60');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledTimes(commits);
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(onChange).toHaveBeenLastCalledWith({
      depthOfField: { ...region.depthOfField, [key]: 0.6 },
    });
  }
});

it.each([
  ['perspectiveY', 'perspectiveX', 'perspective', 'rotateY', 35],
  ['depthWidth', 'depthSoftness', 'depthOfField', 'width', 0.35],
] as const)(
  'accepts %s once on Enter, clears its preview and leaves numeric editing',
  async (label, nextLabel, group, key, expected) => {
    const { DEFAULT_CAMERA_DEPTH: DEFAULT_QUICK_EDIT_DEPTH } =
      await import('../../features/video/project/motion/spatial');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    hosts.push(host);
    const root = createRoot(host);
    roots.push(root);
    const onChange = vi.fn();
    const onPreview = vi.fn();
    const region = {
      ...createQuickEditZoomRegion({ id: 'precise', at: 0 }),
      perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true },
      depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true },
    };
    act(() =>
      root.render(
        <ReviewSpatialInspector
          tool={group === 'perspective' ? 'tilt' : 'focus'}
          region={region}
          onChange={onChange}
          onPreview={onPreview}
        />
      )
    );
    const field = host.querySelector<HTMLInputElement>(
      `input[aria-label="gallery.videoReview.${label}"]`
    )!;
    const next = host.querySelector<HTMLInputElement>(
      `input[aria-label="gallery.videoReview.${nextLabel}"]`
    )!;
    act(() => field.focus());
    expect(document.activeElement).toBe(field);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '35');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onChange).not.toHaveBeenCalled();
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      [group]: { ...region[group], [key]: expected },
    });
    expect(onPreview).toHaveBeenLastCalledWith(null);
    expect(document.activeElement).not.toBe(field);
    expect(document.activeElement).not.toBe(next);
    expect(host.contains(document.activeElement)).toBe(false);
    act(() => field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(onChange).toHaveBeenCalledTimes(1);
  }
);

it('omits row-level key diamonds and opens precise depth on reveal token', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  const region = {
    ...createQuickEditZoomRegion({ id: 'spatial-reveal', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateX: 10, rotateY: 22 },
    depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true, x: 0.25, strength: 0.5 },
  };
  act(() => root.render(<ReviewSpatialInspector tool="tilt" region={region} onChange={vi.fn()} />));
  expect(host.querySelector('[data-pose-changed]')).toBeNull();
  expect(host.querySelector('.review-camera-pose-field-mark')).toBeNull();

  act(() =>
    root.render(
      <ReviewSpatialInspector
        tool="focus"
        region={region}
        revealPreciseToken={0}
        onChange={vi.fn()}
      />
    )
  );
  expect(host.querySelector('[data-pose-changed]')).toBeNull();
  expect(host.querySelector('.review-camera-pose-field-mark')).toBeNull();
  const details = host.querySelector<HTMLDetailsElement>('details')!;
  expect(details.open).toBe(false);

  act(() =>
    root.render(
      <ReviewSpatialInspector
        tool="focus"
        region={region}
        revealPreciseToken={1}
        onChange={vi.fn()}
      />
    )
  );
  expect(details.open).toBe(true);
  expect(host.querySelector('input[aria-label="gallery.videoReview.depthX"]')).not.toBeNull();
  expect(host.querySelector('.review-camera-pose-field-mark')).toBeNull();
});

it('exposes contextual edit-in-frame controls, splits optics, and gates focus picker to area mode', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  const onChange = vi.fn();
  const onTool = vi.fn();
  const region = {
    ...createQuickEditZoomRegion({ id: 'spatial-sections', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateX: 10, rotateY: 22 },
    depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: false, x: 0.25, strength: 0.5 },
  };
  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="orientation"
        tool="tilt"
        onTool={onTool}
        region={region}
        onChange={onChange}
      />
    )
  );
  expect(host.querySelector('input[aria-label="gallery.videoReview.perspectiveX"]')).not.toBeNull();
  expect(host.querySelector('input[aria-label="gallery.videoReview.perspectiveY"]')).not.toBeNull();
  expect(host.querySelector('input[aria-label="gallery.videoReview.perspectiveZ"]')).not.toBeNull();
  expect(
    host.querySelector('input[aria-label="gallery.videoReview.perspectiveStrength"]')
  ).toBeNull();
  act(() =>
    host
      .querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.spatialToolRotation"]'
      )!
      .click()
  );
  expect(onTool).toHaveBeenCalledWith('rotation');
  expect(onChange).not.toHaveBeenCalled();

  act(() =>
    root.render(
      <ReviewSpatialInspector section="optics" tool="tilt" region={region} onChange={onChange} />
    )
  );
  expect(
    host.querySelector('input[aria-label="gallery.videoReview.perspectiveStrength"]')
  ).not.toBeNull();

  // Off mode: hides depth fields and focus-in-frame button.
  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="focus"
        tool="tilt"
        onTool={onTool}
        region={region}
        onChange={onChange}
      />
    )
  );
  const mode = host.querySelector('[aria-label="gallery.videoReview.depthMode"]')!;
  const map = host.querySelector('[data-ui="focus.camera.focusMap"]')!;
  expect(mode.compareDocumentPosition(map)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(map.hasAttribute('data-area')).toBe(false);
  expect(host.querySelector('input[aria-label="gallery.videoReview.depthStrength"]')).toBeNull();
  expect(host.querySelector('[data-ui="focus.camera.focusGesture"]')).toBeNull();

  // Depth mode: shows depth fields but omits area focus-in-frame picker.
  const depthRegion = {
    ...region,
    depthOfField: { ...region.depthOfField, enabled: true, mode: 'depth' as const },
  };
  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="focus"
        tool="tilt"
        onTool={onTool}
        region={depthRegion}
        onChange={onChange}
      />
    )
  );
  expect(
    host.querySelector('input[aria-label="gallery.videoReview.depthStrength"]')
  ).not.toBeNull();
  expect(host.querySelector('[data-ui="focus.camera.focusGesture"]')).toBeNull();

  // Area mode: shows contextual focus-in-frame picker and toggles focus tool.
  const areaRegion = {
    ...region,
    depthOfField: { ...region.depthOfField, enabled: true, mode: 'area' as const },
  };
  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="focus"
        tool="tilt"
        onTool={onTool}
        region={areaRegion}
        onChange={onChange}
      />
    )
  );
  expect(host.querySelector('[data-ui="focus.camera.focusMap"][data-area]')).not.toBeNull();
  const pickFocusBtn = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.cameraPickFocusInFrame"]'
  )!;
  expect(pickFocusBtn).not.toBeNull();
  expect(pickFocusBtn.getAttribute('aria-pressed')).toBe('false');
  act(() => pickFocusBtn.click());
  expect(onTool).toHaveBeenLastCalledWith('focus');
  expect(onChange).not.toHaveBeenCalled();

  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="focus"
        tool="focus"
        onTool={onTool}
        region={areaRegion}
        revealPreciseToken={1}
        onChange={onChange}
      />
    )
  );
  expect(
    host.querySelector('input[aria-label="gallery.videoReview.depthStrength"]')
  ).not.toBeNull();
  expect(host.querySelector<HTMLDetailsElement>('details')?.open).toBe(true);
  expect(host.querySelector('input[aria-label="gallery.videoReview.depthX"]')).not.toBeNull();
  act(() =>
    host
      .querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.cameraPickFocusInFrame"]'
      )!
      .click()
  );
  expect(onTool).toHaveBeenLastCalledWith('tilt');
});

it('reuses precise depth disclosure owner on initial reveal', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  const saved: Record<string, unknown> = {};
  const store = createInspectorDisclosureStore({
    get: async () => ({ ...saved }),
    set: async (values) => {
      Object.assign(saved, values);
    },
  });
  const key = JSON.stringify(['zoom', 'gallery.videoReview.depthOfField']);
  void store.set(key, false);
  const region = {
    ...createQuickEditZoomRegion({ id: 'depth-owner', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true },
    depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true, x: 0.3, strength: 0.5 },
  };
  const render = (token: number) =>
    act(() =>
      root.render(
        <InspectorDisclosurePreferences scope="zoom" store={store}>
          <ReviewSpatialInspector
            section="focus"
            tool="tilt"
            region={region}
            revealPreciseToken={token}
            onChange={vi.fn()}
          />
        </InspectorDisclosurePreferences>
      )
    );
  render(1);
  expect(host.querySelector<HTMLDetailsElement>('details')?.open).toBe(true);
  expect(store.read(key)).toBe(true);
  render(1);
  expect(host.querySelector<HTMLDetailsElement>('details')?.open).toBe(true);
});

it('opens Precise Position and focuses requested depth field on revealPrecise', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  const onChange = vi.fn();
  const onHandled = vi.fn();
  const region = {
    ...createQuickEditZoomRegion({ id: 'depth-focus', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true },
    depthOfField: {
      ...DEFAULT_QUICK_EDIT_DEPTH,
      enabled: true,
      x: 0.25,
      width: 0.35,
      strength: 0.5,
    },
  };
  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="focus"
        tool="tilt"
        region={region}
        revealPrecise={{ field: 'x', seq: 1 }}
        onRevealPreciseHandled={onHandled}
        onChange={onChange}
      />
    )
  );
  const details = host.querySelector<HTMLDetailsElement>('details')!;
  const depthX = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.depthX"]'
  )!;
  expect(details.open).toBe(true);
  expect(depthX).not.toBeNull();
  expect(document.activeElement).toBe(depthX);
  expect(onHandled).toHaveBeenCalledWith(1);
  expect(onChange).not.toHaveBeenCalled();

  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="focus"
        tool="tilt"
        region={region}
        revealPrecise={{ field: 'width', seq: 2 }}
        onRevealPreciseHandled={onHandled}
        onChange={onChange}
      />
    )
  );
  const depthWidth = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.depthWidth"]'
  )!;
  expect(depthWidth).not.toBeNull();
  expect(document.activeElement).toBe(depthWidth);
  expect(onHandled).toHaveBeenCalledWith(2);
  expect(onChange).not.toHaveBeenCalled();
});

it('preserves focus when precise position is unavailable and restores focus after closing and revealing again', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  const onChange = vi.fn();
  const onHandled = vi.fn();
  const disabledRegion = {
    ...createQuickEditZoomRegion({ id: 'depth-focus-timing', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true },
    depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: false, x: 0.25, y: 0.4, strength: 0.5 },
  };
  const enabledRegion = {
    ...disabledRegion,
    depthOfField: { ...disabledRegion.depthOfField, enabled: true },
  };

  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="focus"
        tool="tilt"
        region={disabledRegion}
        onRevealPreciseHandled={onHandled}
        onChange={onChange}
      />
    )
  );
  const modeButton = host.querySelector<HTMLButtonElement>('button')!;
  act(() => modeButton.focus());
  expect(document.activeElement).toBe(modeButton);

  // Unavailable precise position handles the request without stealing focus.
  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="focus"
        tool="tilt"
        region={disabledRegion}
        revealPrecise={{ field: 'x', seq: 1 }}
        onRevealPreciseHandled={onHandled}
        onChange={onChange}
      />
    )
  );
  expect(document.activeElement).toBe(modeButton);
  expect(onHandled).toHaveBeenCalledWith(1);

  // Focus tool mode opens closed Precise Position and focuses the requested field.
  act(() =>
    root.render(
      <ReviewSpatialInspector
        tool="focus"
        region={enabledRegion}
        revealPrecise={{ field: 'y', seq: 2 }}
        onRevealPreciseHandled={onHandled}
        onChange={onChange}
      />
    )
  );
  const details = host.querySelector<HTMLDetailsElement>('details')!;
  const depthY = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.depthY"]'
  )!;
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(depthY);
  expect(onHandled).toHaveBeenCalledWith(2);

  // Closing the disclosure and requesting another field re-opens it and moves focus.
  act(() => {
    details.open = false;
    details.dispatchEvent(new Event('toggle'));
  });
  expect(details.open).toBe(false);

  act(() =>
    root.render(
      <ReviewSpatialInspector
        tool="focus"
        region={enabledRegion}
        revealPrecise={{ field: 'x', seq: 3 }}
        onRevealPreciseHandled={onHandled}
        onChange={onChange}
      />
    )
  );
  const depthX = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.depthX"]'
  )!;
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(depthX);
  expect(onHandled).toHaveBeenCalledWith(3);
  expect(onChange).not.toHaveBeenCalled();
});

function setupFocusMap(map: HTMLDivElement) {
  vi.spyOn(map, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    width: 100,
    height: 100,
    right: 100,
    bottom: 100,
    toJSON: () => ({}),
  } as DOMRect);
  const captured = new Set<number>();
  map.setPointerCapture = vi.fn((id: number) => {
    captured.add(id);
  });
  map.hasPointerCapture = vi.fn((id: number) => captured.has(id));
  map.releasePointerCapture = vi.fn((id: number) => {
    captured.delete(id);
  });
  return { captured };
}

function dispatchPointer(
  target: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'lostpointercapture',
  init: { pointerId: number; clientX?: number; clientY?: number; button?: number }
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId });
  act(() => {
    target.dispatchEvent(event);
  });
}

it('cancels CameraFocusMap drag on Escape, lostpointercapture, and unmount while ignoring secondary pointers', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  const onChange = vi.fn();
  const onPreview = vi.fn();
  const areaRegion = {
    ...createQuickEditZoomRegion({ id: 'focus-map', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true },
    depthOfField: {
      ...DEFAULT_QUICK_EDIT_DEPTH,
      enabled: true,
      mode: 'area' as const,
      x: 0.5,
      y: 0.5,
    },
  };
  act(() =>
    root.render(
      <ReviewSpatialInspector
        section="focus"
        tool="tilt"
        region={areaRegion}
        onChange={onChange}
        onPreview={onPreview}
      />
    )
  );
  const map = host.querySelector<HTMLDivElement>('[data-ui="focus.camera.focusMap"]')!;
  expect(map).not.toBeNull();
  const { captured } = setupFocusMap(map);

  // Escape cancels an active drag, clears preview, releases capture, and blocks commit on release.
  dispatchPointer(map, 'pointerdown', { pointerId: 1, clientX: 20, clientY: 30 });
  expect(onPreview).toHaveBeenLastCalledWith({
    depthOfField: { ...areaRegion.depthOfField, x: 0.2, y: 0.3 },
  });
  expect(captured.has(1)).toBe(true);
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
  });
  expect(onPreview).toHaveBeenLastCalledWith(null);
  expect(captured.has(1)).toBe(false);
  dispatchPointer(map, 'pointerup', { pointerId: 1, clientX: 20, clientY: 30 });
  expect(onChange).not.toHaveBeenCalled();

  // Secondary pointer cannot overwrite, cancel, or commit the active pointer gesture.
  onPreview.mockClear();
  dispatchPointer(map, 'pointerdown', { pointerId: 1, clientX: 25, clientY: 35 });
  expect(onPreview).toHaveBeenLastCalledWith({
    depthOfField: { ...areaRegion.depthOfField, x: 0.25, y: 0.35 },
  });
  dispatchPointer(map, 'pointerdown', { pointerId: 2, clientX: 80, clientY: 80 });
  dispatchPointer(map, 'pointermove', { pointerId: 2, clientX: 90, clientY: 90 });
  dispatchPointer(map, 'pointerup', { pointerId: 2, clientX: 90, clientY: 90 });
  dispatchPointer(map, 'pointercancel', { pointerId: 2 });
  expect(captured.has(2)).toBe(false);
  expect(onChange).not.toHaveBeenCalled();
  expect(onPreview).toHaveBeenLastCalledWith({
    depthOfField: { ...areaRegion.depthOfField, x: 0.25, y: 0.35 },
  });
  dispatchPointer(map, 'pointermove', { pointerId: 1, clientX: 40, clientY: 60 });
  dispatchPointer(map, 'pointerup', { pointerId: 1, clientX: 40, clientY: 60 });
  expect(onPreview).toHaveBeenLastCalledWith(null);
  expect(onChange).toHaveBeenCalledExactlyOnceWith({
    depthOfField: { ...areaRegion.depthOfField, x: 0.4, y: 0.6 },
  });

  // Lost pointer capture cancels the drag without committing.
  onChange.mockClear();
  onPreview.mockClear();
  dispatchPointer(map, 'pointerdown', { pointerId: 3, clientX: 10, clientY: 20 });
  expect(onPreview).toHaveBeenLastCalledWith({
    depthOfField: { ...areaRegion.depthOfField, x: 0.1, y: 0.2 },
  });
  dispatchPointer(map, 'lostpointercapture', { pointerId: 3 });
  expect(onPreview).toHaveBeenLastCalledWith(null);
  dispatchPointer(map, 'pointerup', { pointerId: 3, clientX: 10, clientY: 20 });
  expect(onChange).not.toHaveBeenCalled();

  // Unmounting during an active drag clears preview without committing.
  onChange.mockClear();
  onPreview.mockClear();
  dispatchPointer(map, 'pointerdown', { pointerId: 4, clientX: 70, clientY: 80 });
  expect(onPreview).toHaveBeenLastCalledWith({
    depthOfField: { ...areaRegion.depthOfField, x: 0.7, y: 0.8 },
  });
  act(() => root.unmount());
  expect(onPreview).toHaveBeenLastCalledWith(null);
  expect(onChange).not.toHaveBeenCalled();
});

it('blocks CameraFocusMap gestures inside a disabled fieldset', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  const onChange = vi.fn();
  const onPreview = vi.fn();
  const areaRegion = {
    ...createQuickEditZoomRegion({ id: 'focus-map-disabled', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true },
    depthOfField: {
      ...DEFAULT_QUICK_EDIT_DEPTH,
      enabled: true,
      mode: 'area' as const,
      x: 0.5,
      y: 0.5,
    },
  };
  act(() =>
    root.render(
      <fieldset disabled>
        <ReviewSpatialInspector
          section="focus"
          tool="tilt"
          region={areaRegion}
          onChange={onChange}
          onPreview={onPreview}
        />
      </fieldset>
    )
  );
  const map = host.querySelector<HTMLDivElement>('[data-ui="focus.camera.focusMap"]')!;
  setupFocusMap(map);
  dispatchPointer(map, 'pointerdown', { pointerId: 1, clientX: 20, clientY: 30 });
  dispatchPointer(map, 'pointermove', { pointerId: 1, clientX: 40, clientY: 60 });
  dispatchPointer(map, 'pointerup', { pointerId: 1, clientX: 40, clientY: 60 });
  expect(onPreview).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});
