// @vitest-environment jsdom
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewBackgroundInspector } from './background-inspector';
import type {
  QuickEditBackgroundSettings,
  QuickEditBackgroundLayout,
} from '../../features/video/review/advanced/types';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('../gradient-preset-resources/use-gradient-preset-catalog', async () => ({
  useGradientPresetCatalog: () => ({
    presets: [
      {
        id: 'preset-1',
        name: 'Dusk',
        gradient: {
          type: 'linear',
          angle: 90,
          stops: [
            { id: 'a', color: '#111318ff', position: 0, midpoint: 0.5 },
            { id: 'b', color: '#2b2f3aff', position: 1, midpoint: 0.5 },
          ],
          interpolation: 'srgb',
          repeat: { enabled: false, span: 1 },
        },
        enabled: true,
        favorite: true,
        order: 1,
      },
    ],
  }),
}));

vi.mock('../background-resources/catalog', () => ({
  useBackgroundCatalog: () => ({ presets: [], status: 'ready' }),
}));
vi.mock('../../workflows/background-images/intake', () => ({
  BACKGROUND_IMAGE_ACCEPT: 'image/png,image/svg+xml',
  prepareBackgroundImage: async (file: File) => file,
}));
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const layout: QuickEditBackgroundLayout = { padding: 24, cornerRadius: 12 };

it('keeps one effects column only while the background is active', async () => {
  const change = vi.fn();
  const render = (background: QuickEditBackgroundSettings) =>
    act(() => root.render(<ReviewBackgroundInspector background={background} onChange={change} />));
  render({ enabled: false });
  const panel = host.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')!;
  expect(panel.children).toHaveLength(1);

  render({ enabled: true, type: 'solid', color: '#000000ff', layout });
  expect(panel.children).toHaveLength(2);
  const [fill, effects] = [...panel.children];
  const type = fill!.querySelector<HTMLDetailsElement>('details')!;
  const shadow = effects!.querySelector<HTMLDetailsElement>('details')!;
  expect(type.open).toBe(true);
  expect(shadow.open).toBe(true);
  expect(shadow.textContent).toContain('gallery.videoReview.backgroundShadow');
  expect(effects!.querySelectorAll('details')).toHaveLength(2);
  expect(effects!.textContent).toContain('editor.scene.backgroundMotion');
  const toggle = type.querySelector('summary')!;
  await act(async () => toggle.click());
  expect(type.open).toBe(false);
  expect(shadow.open).toBe(true);
  await act(async () => toggle.click());
  await act(async () =>
    fill!.querySelector<HTMLButtonElement>('[title="gallery.videoReview.backgroundImage"]')!.click()
  );
  expect(panel.children).toHaveLength(1);
  expect(fill!.querySelector('input[type="file"]')).not.toBeNull();
  expect(change).not.toHaveBeenCalled();
});

it('offers animation and paint keys without window geometry in the composition inspector', async () => {
  const change = vi.fn();
  await act(async () =>
    root.render(
      <ReviewBackgroundInspector
        composition
        time={2}
        background={{ enabled: true, type: 'image', assetId: 'image', imageFit: 'cover', layout }}
        onChange={change}
      />
    )
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[title="editor.scene.backgroundMotionGlow"]')!.click()
  );
  expect(change).toHaveBeenCalledWith({ motion: { mode: 'glow', speed: 50, intensity: 50 } });
  expect(host.querySelector('[aria-label="gallery.videoReview.backgroundPadding"]')).toBeNull();
  expect(host.querySelector('[aria-label="gallery.videoReview.backgroundShadow"]')).toBeNull();
  expect(host.querySelector('[aria-label="gallery.videoReview.backgroundZoom"]')).toBeNull();
  await act(async () =>
    root.render(
      <ReviewBackgroundInspector
        composition
        time={2}
        background={{ enabled: true, type: 'solid', color: '#000000ff', layout }}
        onChange={change}
      />
    )
  );
  expect(host.querySelector('[data-ui="scene.backgroundKeys"]')).not.toBeNull();
});

it('selects independent background motion and commits its bounded intensity', async () => {
  const change = vi.fn();
  const background: QuickEditBackgroundSettings = {
    enabled: true,
    type: 'image',
    assetId: 'image',
    imageFit: 'cover',
    layout,
  };
  await act(async () =>
    root.render(<ReviewBackgroundInspector background={background} onChange={change} />)
  );
  const option = host.querySelector<HTMLButtonElement>(
    '[title="editor.scene.backgroundMotionGlow"]'
  )!;
  expect(option).not.toBeNull();
  await act(async () => option.click());
  expect(change).toHaveBeenLastCalledWith({ motion: { mode: 'glow', speed: 50, intensity: 50 } });
  await act(async () =>
    root.render(
      <ReviewBackgroundInspector
        background={{ ...background, motion: { mode: 'glow', speed: 50, intensity: 50 } }}
        onChange={change}
      />
    )
  );
  const intensity = host.querySelector<HTMLInputElement>(
    '[aria-label="editor.scene.backgroundMotionIntensity"]'
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      intensity,
      '75'
    );
    intensity.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => intensity.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(change).toHaveBeenLastCalledWith({ motion: { mode: 'glow', speed: 50, intensity: 75 } });
});

it('uses exact shadow text and keeps its draft separate until confirmation', async () => {
  const change = vi.fn();
  await act(async () =>
    root.render(
      <ReviewBackgroundInspector
        background={{ enabled: true, type: 'solid', color: '#000000ff', layout }}
        onChange={change}
      />
    )
  );
  const field = host.querySelector<HTMLInputElement>(
    'input[type="text"][aria-label="gallery.videoReview.backgroundShadow"]'
  )!;
  expect(field.closest('[data-stepper-placement="sides"]')).toBeNull();
  expect(field.closest('[data-ui="shared.ui.compact-inspector.numeric-dial"]')).not.toBeNull();
  expect(
    host.querySelector(
      'input[type="range"][aria-label="gallery.videoReview.backgroundShadow range"]'
    )
  ).not.toBeNull();
  act(() => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '50');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(field.value).toBe('50');
  expect(change).not.toHaveBeenCalled();
  act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(change).toHaveBeenCalledExactlyOnceWith({
    layout: { ...layout, shadow: { intensity: 50, color: '#475569ff' } },
  });
});

it('keeps the edited gradient across color previews until Escape cancels the draft', async () => {
  const change = vi.fn();
  const preview = vi.fn();
  const render = () =>
    act(async () =>
      root.render(
        <ReviewBackgroundInspector
          composition
          background={{ enabled: true, type: 'solid', color: '#000000ff', layout }}
          onChange={change}
          onPreview={preview}
        />
      )
    );
  await render();
  act(() =>
    host.querySelector<HTMLButtonElement>('[data-ui="shared.ui.paint-selector.trigger"]')!.click()
  );
  const mode = (kind: 'solid' | 'gradient') =>
    document.querySelector<HTMLButtonElement>(
      `button[aria-label="highlighter.paintPicker.${kind}"]`
    )!;
  const direction = () => document.querySelector('[data-gradient-handle="direction"]')!;
  act(() => mode('gradient').click());
  const initial = direction().getAttribute('aria-valuenow');
  act(() =>
    direction().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  const edited = direction().getAttribute('aria-valuenow');
  expect(edited).not.toBe(initial);
  act(() => mode('solid').click());
  await render();
  act(() => mode('gradient').click());
  expect(direction().getAttribute('aria-valuenow')).toBe(edited);
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(preview).toHaveBeenLastCalledWith(null);
  expect(change).not.toHaveBeenCalled();
});

it('switches the background kind and commits layout values', async () => {
  const change = vi.fn((_patch: { enabled?: boolean; type?: string }) => undefined);
  const render = (background: QuickEditBackgroundSettings) => {
    act(() => {
      root.render(<ReviewBackgroundInspector background={background} onChange={change} />);
    });
  };
  render({ enabled: false });
  const group = host.querySelector('[aria-label="gallery.videoReview.background"]')!;
  const buttons = [...group.querySelectorAll('button')];
  await act(async () => buttons[1]!.click());
  expect(change).toHaveBeenLastCalledWith({ enabled: true, type: 'solid', color: '#000000ff' });
  render({
    enabled: true,
    type: 'solid',
    color: '#000000ff',
    layout,
  });
  const padding = host.querySelector<HTMLInputElement>(
    '[aria-label="gallery.videoReview.backgroundPadding"]'
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(padding, '60');
    padding.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => padding.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(change).toHaveBeenLastCalledWith({
    layout: { padding: 60, cornerRadius: 12 },
  });
  render({
    enabled: true,
    type: 'solid',
    color: '#000000ff',
    layout: { padding: 60, cornerRadius: 12 },
  });

  const corner = host.querySelector<HTMLInputElement>(
    '[aria-label="gallery.videoReview.backgroundCornerRadius"]'
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(corner, '24');
    corner.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => corner.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(change).toHaveBeenLastCalledWith({
    layout: { padding: 60, cornerRadius: 24 },
  });
  // None disables the whole canvas background.
  await act(async () => buttons[0]!.click());
  expect(change).toHaveBeenLastCalledWith({ enabled: false });
});

it('offers custom image backgrounds', () => {
  act(() =>
    root.render(<ReviewBackgroundInspector background={{ enabled: false }} onChange={vi.fn()} />)
  );
  expect(host.querySelector('[title="gallery.videoReview.backgroundImage"]')).not.toBeNull();
});

it('opens the image picker and forwards only a selected file', async () => {
  const onImportImage = vi.fn();
  act(() =>
    root.render(
      <ReviewBackgroundInspector
        background={{ enabled: false }}
        onChange={vi.fn()}
        onImportImage={onImportImage}
      />
    )
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[title="gallery.videoReview.backgroundImage"]')!.click()
  );
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const open = vi.spyOn(input, 'click').mockImplementation(() => undefined);
  await act(async () =>
    Array.from(host.querySelectorAll('button'))
      .find((button) => button.textContent?.includes('settings.editor.backgrounds.upload'))!
      .click()
  );
  expect(open).toHaveBeenCalledOnce();
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(onImportImage).not.toHaveBeenCalled();
  const file = new File(['image'], 'background.png', { type: 'image/png' });
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(onImportImage).toHaveBeenCalledWith(file, undefined);
});

it('uses exact steppers for padding and radius and previews shadow on the scale', async () => {
  const change = vi.fn();
  const preview = vi.fn();
  act(() =>
    root.render(
      <ReviewBackgroundInspector
        background={{ enabled: true, type: 'solid', color: '#000000ff', layout }}
        onChange={change}
        onPreview={preview}
      />
    )
  );
  const shadow = host.querySelector<HTMLInputElement>(
    'input[type="range"][aria-label="gallery.videoReview.backgroundShadow range"]'
  )!;
  expect(shadow.closest('[data-stepper-placement="sides"]')).toBeNull();
  const padding = host.querySelector<HTMLInputElement>(
    'input[type="text"][aria-label="gallery.videoReview.backgroundPadding"]'
  )!;
  const cornerRadius = host.querySelector<HTMLInputElement>(
    'input[type="text"][aria-label="gallery.videoReview.backgroundCornerRadius"]'
  )!;
  await act(async () => {
    padding
      .closest('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')!
      .querySelector<HTMLButtonElement>('button[aria-label="shared.ui.numericIncrease"]')!
      .click();
  });
  expect(change).toHaveBeenLastCalledWith({ layout: { ...layout, padding: layout.padding + 1 } });
  await act(async () => {
    cornerRadius
      .closest('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')!
      .querySelector<HTMLButtonElement>('button[aria-label="shared.ui.numericIncrease"]')!
      .click();
  });
  expect(change).toHaveBeenLastCalledWith({
    layout: { ...layout, cornerRadius: layout.cornerRadius + 1 },
  });
  change.mockClear();
  act(() => shadow.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(shadow, '40');
    shadow.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(preview).toHaveBeenLastCalledWith({
    layout: { ...layout, shadow: { intensity: 40, color: '#475569ff' } },
  });
  expect(change).not.toHaveBeenCalled();
  act(() => shadow.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })));
  expect(change).toHaveBeenCalledExactlyOnceWith({
    layout: { ...layout, shadow: { intensity: 40, color: '#475569ff' } },
  });
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(padding, '512');
    padding.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => padding.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(change).toHaveBeenLastCalledWith({ layout: { padding: 512, cornerRadius: 12 } });
});

it('shows the legacy policy honestly and allows an explicit new zoom target', async () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <ReviewBackgroundInspector
        background={{ enabled: true, type: 'solid', color: '#000000ff', layout }}
        onChange={change}
      />
    )
  );
  const select = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.backgroundZoom"]'
  )!;
  expect(select.textContent).toContain('gallery.videoReview.backgroundZoomLegacyFixed');
  await act(async () => select.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === 'gallery.videoReview.backgroundZoomContent'
  )!;
  await act(async () => option.click());
  expect(change).toHaveBeenLastCalledWith({ zoomBehavior: 'content' });
  act(() =>
    root.render(<ReviewBackgroundInspector background={{ enabled: false }} onChange={change} />)
  );
  expect(host.querySelector('[aria-label="gallery.videoReview.backgroundZoom"]')).not.toBeNull();
});

it('restores a saved image when choosing Image without asking for another import', async () => {
  const change = vi.fn();
  const onImportImage = vi.fn();
  act(() =>
    root.render(
      <ReviewBackgroundInspector
        background={{
          enabled: false,
          rememberedImage: { assetId: 'project-asset:custom', imageFit: 'contain' },
        }}
        onChange={change}
        onImportImage={onImportImage}
      />
    )
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[title="gallery.videoReview.backgroundImage"]')!.click()
  );
  expect(change).toHaveBeenCalledExactlyOnceWith({ enabled: true, type: 'image' });
  expect(onImportImage).not.toHaveBeenCalled();
  expect(host.querySelector('input[type="file"]')).not.toBeNull();
});

it('offers blur for images and commits the complete layout using the standard numeric field', async () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <ReviewBackgroundInspector
        background={{
          enabled: true,
          type: 'image',
          assetId: 'test',
          imageFit: 'cover',
          layout: { padding: 40, cornerRadius: 12 },
        }}
        onChange={change}
      />
    )
  );
  const field = host.querySelector<HTMLInputElement>(
    'input[aria-label="editor.scene.backgroundBlurAmount"]'
  )!;
  expect(field.value).toBe('0');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '12');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  expect(change).toHaveBeenLastCalledWith({ layout: { padding: 40, cornerRadius: 12, blur: 12 } });
  act(() =>
    root.render(
      <ReviewBackgroundInspector
        background={{
          enabled: true,
          type: 'solid',
          color: '#000000ff',
          layout: { padding: 40, cornerRadius: 12, blur: 12 },
        }}
        onChange={change}
      />
    )
  );
  expect(host.querySelector('input[aria-label="editor.scene.backgroundBlurAmount"]')).toBeNull();
});

it('changes zoom target without requiring a background or a non-perspective frame', async () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <ReviewBackgroundInspector
        background={{ enabled: false, zoomBehavior: 'window' }}
        onChange={change}
      />
    )
  );
  const group = host.querySelector('[aria-label="gallery.videoReview.backgroundZoom"]')!;
  const target = group.querySelector<HTMLButtonElement>(
    '[title="gallery.videoReview.backgroundZoomContent"]'
  )!;
  expect(target.disabled).toBe(false);
  await act(async () => target.click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ zoomBehavior: 'content' });
});

it('places scaling before the labeled background type selector', () => {
  act(() =>
    root.render(
      <ReviewBackgroundInspector
        background={{ enabled: false, zoomBehavior: 'window' }}
        onChange={vi.fn()}
      />
    )
  );
  const zoom = host.querySelector('[aria-label="gallery.videoReview.backgroundZoom"]')!;
  const type = host.querySelector('[aria-label="gallery.videoReview.background"]')!;
  expect(zoom.compareDocumentPosition(type) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(host.textContent).toContain('gallery.videoReview.backgroundType');
});

it('adapts background motion choices while retaining speed and intensity', async () => {
  const resize = mockChoiceWidth();
  const change = vi.fn();
  let motion = { mode: 'drift' as 'drift' | 'glow' | 'none', speed: 37, intensity: 82 };
  const render = () =>
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewBackgroundInspector
            background={{
              enabled: true,
              type: 'image',
              assetId: 'image',
              imageFit: 'contain',
              layout,
              motion,
            }}
            onChange={change}
          />
        </InspectorLayout>
      )
    );
  const group = () =>
    host.querySelector('[role="group"][aria-label="editor.scene.backgroundMotion"]');
  render();
  const kind = host.querySelector('[aria-label="gallery.videoReview.background"]');
  expect(
    kind?.closest('.sniptale-parameter-row')?.querySelector('.sniptale-parameter-name')?.textContent
  ).toBe('gallery.videoReview.backgroundType');
  expect(group()?.querySelectorAll('button')).toHaveLength(4);
  act(() =>
    group()!
      .querySelector<HTMLButtonElement>('[title="editor.scene.backgroundMotionGlow"]')!
      .click()
  );
  expect(change).toHaveBeenCalledExactlyOnceWith({ motion: { ...motion, mode: 'glow' } });
  motion = { ...motion, mode: 'glow' };
  render();
  resize(100);
  expect(group()).toBeNull();
  expect(change).toHaveBeenCalledTimes(1);
  const trigger = host.querySelector<HTMLButtonElement>(
    'button[aria-label="editor.scene.backgroundMotion"]'
  )!;
  expect(trigger.textContent).toContain('editor.scene.backgroundMotionGlow');
  await act(async () => trigger.click());
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')]
      .find((option) => option.textContent?.includes('editor.scene.backgroundMotionNone'))!
      .click()
  );
  expect(change).toHaveBeenLastCalledWith({ motion: { ...motion, mode: 'none' } });
  motion = { ...motion, mode: 'none' };
  render();
  act(() =>
    (document.activeElement instanceof window.HTMLElement ? document.activeElement : null)?.blur()
  );
  resize(2000);
  expect(
    group()!
      .querySelector('[title="editor.scene.backgroundMotionNone"]')
      ?.getAttribute('aria-pressed')
  ).toBe('true');
  expect(host.querySelector('input[aria-label="editor.scene.backgroundMotionSpeed"]')).toBeNull();
  act(() =>
    group()!
      .querySelector<HTMLButtonElement>('[title="editor.scene.backgroundMotionDrift"]')!
      .click()
  );
  expect(change).toHaveBeenLastCalledWith({ motion: { mode: 'drift', speed: 37, intensity: 82 } });
  expect(change).toHaveBeenCalledTimes(3);
});

it('collapses background motion by default for solid fills and opens it for gradient fills', async () => {
  const change = vi.fn();
  const findMotionDetails = () =>
    [
      ...host.querySelectorAll<HTMLDetailsElement>(
        'details[data-ui="gallery.videoReview.disclosure"]'
      ),
    ].find((details) =>
      details.querySelector('summary')?.textContent?.includes('editor.scene.backgroundMotion')
    );

  await act(async () =>
    root.render(
      <ReviewBackgroundInspector
        background={{ enabled: true, type: 'solid', color: '#000000ff', layout }}
        onChange={change}
      />
    )
  );
  const solidDetails = findMotionDetails()!;
  expect(solidDetails).not.toBeUndefined();
  expect(solidDetails.open).toBe(false);
  await act(async () => {
    solidDetails.open = true;
    solidDetails.dispatchEvent(new Event('toggle'));
  });
  expect(solidDetails.open).toBe(true);
  expect(solidDetails.textContent).toContain('editor.scene.backgroundMotionSolidHint');

  await act(async () =>
    root.render(
      <ReviewBackgroundInspector
        background={{
          enabled: true,
          type: 'gradient',
          gradient: {
            type: 'linear',
            angle: 90,
            stops: [
              { id: 'a', color: '#111318ff', position: 0, midpoint: 0.5 },
              { id: 'b', color: '#2b2f3aff', position: 1, midpoint: 0.5 },
            ],
            interpolation: 'srgb',
            repeat: { enabled: false, span: 1 },
          },
          layout,
          motion: { mode: 'drift', speed: 40, intensity: 60 },
        }}
        onChange={change}
      />
    )
  );
  const gradientDetails = findMotionDetails()!;
  expect(gradientDetails).not.toBeUndefined();
  expect(gradientDetails.open).toBe(true);
  expect(
    gradientDetails.querySelector('[aria-label="editor.scene.backgroundMotion"]')
  ).not.toBeNull();
  expect(
    gradientDetails.querySelector('input[aria-label="editor.scene.backgroundMotionSpeed"]')
  ).not.toBeNull();
  expect(
    gradientDetails.querySelector('input[aria-label="editor.scene.backgroundMotionIntensity"]')
  ).not.toBeNull();
});

function mockChoiceWidth() {
  let width = 2000;
  const callbacks = new Set<() => void>();
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.spyOn(window.HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (text: string) => ({ width: text.length * 6 }),
  } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {
        callbacks.add(callback);
      }
      observe() {}
      disconnect() {
        callbacks.delete(this.callback);
      }
    }
  );
  return (next: number) => {
    width = next;
    act(() => callbacks.forEach((callback) => callback()));
    act(() => {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(0));
    });
  };
}
