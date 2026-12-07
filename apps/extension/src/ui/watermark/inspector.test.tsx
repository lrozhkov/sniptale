// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WatermarkInspector, type WatermarkInspectorProps } from './inspector';
import {
  createQuickEditWatermark,
  parseQuickEditWatermark,
} from '../../features/video/project/scene/watermark';

const io = vi.hoisted(() => ({ picker: vi.fn() }));
vi.mock('../../platform/i18n', () => ({
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));
vi.mock('../../composition/background-resources/picker', () => ({
  BackgroundImagePicker: (props: unknown) => {
    io.picker(props);
    return null;
  },
}));
vi.mock('../../workflows/background-images/static-logo', () => ({
  prepareStaticLogo: vi.fn(),
  StaticLogoError: class extends Error {},
}));
let root: Root;
let host: HTMLDivElement;
let props: WatermarkInspectorProps;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  props = {
    Disclosure: ({ label, children }) => (
      <details open>
        <summary>{label}</summary>
        {children}
      </details>
    ),
    settings: { ...createQuickEditWatermark('Saved text'), mode: 'text' },
    output: { width: 1920, height: 1080 },
    onChange: vi.fn(async () => true),
    onPreview: vi.fn(),
    onImage: vi.fn(async () => undefined),
    pending: false,
    error: null,
    onError: vi.fn(),
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () => root.render(<WatermarkInspector {...props} />));
}
async function type(value: string) {
  const node = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return node;
}

it('previews text locally and commits Enter plus blur exactly once', async () => {
  await render();
  const node = await type('Draft\nАвтор');
  expect(props.onChange).not.toHaveBeenCalled();
  expect(props.onPreview).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: expect.objectContaining({ value: 'Draft\nАвтор' }) })
  );
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  act(() => node.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(props.onChange).toHaveBeenCalledTimes(1);
});

it('cancels the text draft on Escape without a blur commit and ignores IME Enter', async () => {
  await render();
  const node = await type('Discard me');
  act(() =>
    node.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
    )
  );
  expect(props.onChange).not.toHaveBeenCalled();
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  act(() => node.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(props.onChange).not.toHaveBeenCalled();
  expect(node.value).toBe('Saved text');
  expect(props.onPreview).toHaveBeenLastCalledWith(null);
});

it('keeps over-limit text visible with validation and never silently truncates or commits it', async () => {
  await render();
  const text = '🙂'.repeat(201);
  const node = await type(text);
  act(() => node.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(node.value).toBe(text);
  expect(props.onChange).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('watermarkTextInvalid');
});

it('hides irrelevant placement controls for tiled mode and resets active defaults as one authored change', async () => {
  props.settings = { ...props.settings!, layout: 'tiled' };
  await render();
  expect(host.querySelector('[data-ui="watermark.anchors"]')).toBeNull();
  expect(host.textContent).toContain('watermarkSpacing');
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.watermarkReset"]')!
      .click()
  );
  expect(props.onChange).toHaveBeenCalledTimes(1);
  expect(props.onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      mode: 'text',
      layout: 'single',
      text: expect.objectContaining({ value: 'gallery.videoReview.watermarkSeed' }),
    })
  );
});

it('uses the bounded static acquisition policy, retains the thumbnail and exposes retry errors', async () => {
  props.settings = {
    ...props.settings!,
    mode: 'image',
    image: { assetId: 'project-asset:logo', width: 10, height: 10, size: 0.2, opacity: 1 },
  };
  props.imagePreviewUrl = 'blob:owned-preview';
  props.error = 'Retry upload';
  props.onRetry = vi.fn(async () => undefined);
  await render();
  expect(io.picker).toHaveBeenLastCalledWith(
    expect.objectContaining({ showPresets: false, prepareImage: expect.any(Function) })
  );
  expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:owned-preview');
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.watermarkRetry"]')!
      .click()
  );
  expect(props.onRetry).toHaveBeenCalledTimes(1);
  expect(props.onImage).not.toHaveBeenCalled();
});

it.each([
  { edge: 1440, typed: '1', pixels: 2 },
  { edge: 101, typed: '26', pixels: 25 },
  { edge: 2, typed: '1', pixels: 0.5 },
])(
  'commits a valid whole-pixel size at the $edge pixel output boundary',
  async ({ edge, typed, pixels }) => {
    props.output = { width: edge * 2, height: edge };
    await render();
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="gallery.videoReview.watermarkSize"]'
    )!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, typed);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const saved = vi.mocked(props.onChange).mock.lastCall?.[0];
    expect(saved?.text.size).toBe(pixels / edge);
    expect(parseQuickEditWatermark(saved)).not.toBeNull();
  }
);

it('previews numeric text size without committing until acceptance', async () => {
  await render();
  const input = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.watermarkSize"]'
  )!;
  act(() => input.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '48');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(props.onChange).not.toHaveBeenCalled();
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ text: expect.objectContaining({ size: 48 / 1080 }) })
  );
});

it('clears custom coordinates when choosing any of the nine anchors', async () => {
  props.settings = {
    ...props.settings!,
    placement: { anchor: 'center', margin: 0.02, position: { x: 0.7, y: 0.3 } },
  };
  await render();
  const buttons = host.querySelectorAll<HTMLButtonElement>('[data-ui="watermark.anchors"] button');
  expect(buttons).toHaveLength(9);
  act(() => buttons[0]!.click());
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ placement: { anchor: 'top-left', margin: 0.02 } })
  );
});

it('keeps canvas preview separate from authored text until Enter and blur commit once', async () => {
  function ControlledInspector() {
    const [preview, setPreview] = useState<WatermarkInspectorProps['settings']>(undefined);
    return (
      <>
        <output>{preview?.text.value}</output>
        <WatermarkInspector
          {...props}
          onPreview={(settings) => {
            props.onPreview(settings);
            setPreview(settings ?? undefined);
          }}
        />
      </>
    );
  }
  await act(async () => root.render(<ControlledInspector />));
  const node = await type('Canvas draft');
  expect(host.querySelector('output')?.textContent).toBe('Canvas draft');
  expect(props.settings?.text.value).toBe('Saved text');
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  act(() => node.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      text: expect.objectContaining({ value: 'Canvas draft' }),
    })
  );
});

it('previews logo opacity and accepts one normalized opacity without changing its asset', async () => {
  const image = { assetId: 'project-asset:logo', width: 200, height: 100, size: 0.2, opacity: 1 };
  props.settings = { ...props.settings!, mode: 'image', image };
  await render();
  const slider = host.querySelector<HTMLInputElement>(
    'input[type="range"][aria-label="gallery.videoReview.watermarkOpacity"]'
  )!;
  act(() => {
    slider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '50');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(props.onPreview).toHaveBeenLastCalledWith(
    expect.objectContaining({ image: { ...image, opacity: 0.5 } })
  );
  expect(props.onChange).not.toHaveBeenCalled();
  act(() => slider.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true })));
  expect(props.onPreview).toHaveBeenLastCalledWith(null);

  const edit = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.watermarkOpacity"]'
  )!;
  act(() => edit.click());
  const input = host.querySelector<HTMLInputElement>(
    'input[role="spinbutton"][aria-label="gallery.videoReview.watermarkOpacity"]'
  )!;
  expect(document.activeElement).toBe(input);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '35');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(props.onChange).not.toHaveBeenCalled();
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      image: { ...image, opacity: 0.35 },
    })
  );
});

it('keeps image acquisition cancellation and admission errors with the picker owner', async () => {
  props.settings = { ...props.settings!, mode: 'image' };
  await render();
  const picker = io.picker.mock.lastCall![0] as {
    onSelect(value: { file: File; originMediaId: string }, signal: AbortSignal): Promise<void>;
    onError(error: unknown): void;
  };
  const file = new File(['logo'], 'logo.png', { type: 'image/png' });
  const controller = new AbortController();
  await act(async () =>
    picker.onSelect({ file, originMediaId: 'library:logo' }, controller.signal)
  );
  expect(props.onImage).toHaveBeenCalledExactlyOnceWith(file, 'library:logo', controller.signal);
  expect(props.onError).toHaveBeenCalledWith(null);
  act(() => picker.onError(new Error('Untrusted source details')));
  expect(props.onError).toHaveBeenLastCalledWith('gallery.videoReview.watermarkImageFailed');
});

it('retains failed text for an explicit same-draft retry and deduplicates pending Enter plus blur', async () => {
  let settle!: (saved: boolean) => void;
  const save = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        settle = resolve;
      })
  );
  props.onChange = save;
  await render();
  const node = await type('Retry this draft');
  act(() => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    node.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => settle(false));
  // Reload keeps the same authored text when the durable commit failed before writing.
  props.settings = { ...props.settings!, text: { ...props.settings!.text } };
  await render();
  expect(node.value).toBe('Retry this draft');
  act(() => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    node.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith(
    expect.objectContaining({
      text: expect.objectContaining({ value: 'Retry this draft' }),
    })
  );
  await act(async () => settle(true));
  act(() => node.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(save).toHaveBeenCalledTimes(2);
});

it('ignores a stale text acknowledgement after external settings replace the pending draft', async () => {
  let settle!: (saved: boolean) => void;
  const save = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        settle = resolve;
      })
  );
  props.onChange = save;
  await render();
  const node = await type('Old pending draft');
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  props.settings = {
    ...props.settings!,
    text: { ...props.settings!.text, value: 'Restored text' },
  };
  await render();
  expect(node.value).toBe('Restored text');
  await act(async () => settle(true));
  act(() => node.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(save).toHaveBeenCalledTimes(1);
  await type('Old pending draft');
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(save).toHaveBeenCalledTimes(2);
  await act(async () => settle(true));
});

it('commits held stepper changes when canvas previews are echoed into settings', async () => {
  function Controlled() {
    const [draft, setDraft] = useState<WatermarkInspectorProps['settings']>(undefined);
    return (
      <WatermarkInspector
        {...props}
        settings={draft ?? props.settings}
        onPreview={(value) => setDraft(value ?? undefined)}
        onChange={async (settings) => {
          const saved = await props.onChange(settings);
          props.settings = settings;
          return saved;
        }}
      />
    );
  }
  await act(async () => root.render(<Controlled />));
  const size = () =>
    host.querySelector<HTMLInputElement>('input[aria-label="gallery.videoReview.watermarkSize"]')!;
  const stepper = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.watermarkSize increase"]'
  )!;
  const before = Number(size().value);
  const after = before + 1;
  act(() => stepper.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(Number(size().value)).toBeCloseTo(after);
  expect(props.onChange).not.toHaveBeenCalled();
  await act(async () => window.dispatchEvent(new MouseEvent('pointerup')));
  expect(props.onChange).toHaveBeenCalledOnce();
  await act(async () => root.render(null));
  await render();
  expect(Number(size().value)).toBeCloseTo(after);
});

it('displays whole font pixels without writing rounded authoring on open or blur', async () => {
  props.settings!.text.size = 24.46 / 1080;
  await render();
  const input = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.watermarkSize"]'
  )!;
  expect(input.value).toBe('24');
  await act(async () => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(props.onChange).not.toHaveBeenCalled();
  expect(props.settings!.text.size).toBe(24.46 / 1080);
});

it('hides reset when watermark is off and exposes italic when text is selected', async () => {
  props.settings = { ...props.settings!, mode: 'none' };
  await render();
  expect(host.querySelector('[aria-label="gallery.videoReview.watermarkReset"]')).toBeNull();
  props.settings = { ...props.settings!, mode: 'text' };
  await render();
  expect(host.querySelector('[aria-label="gallery.videoReview.watermarkItalic"]')).not.toBeNull();
  const reset = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.watermarkReset"]'
  )!;
  expect(reset.getAttribute('title')).toBeNull();
});

it('uses nine SVG anchor controls with stable accessible names and pressed state', async () => {
  await render();
  const anchors = host.querySelector('[data-ui="watermark.anchors"]')!;
  expect(anchors.hasAttribute('data-inspector-choices')).toBe(true);
  const buttons = [...anchors.querySelectorAll('button')];
  expect(buttons).toHaveLength(9);
  expect(buttons.every((button) => button.querySelector('svg'))).toBe(true);
  expect(
    buttons.every((button) =>
      button.getAttribute('aria-label')?.startsWith('gallery.videoReview.watermarkAnchor_')
    )
  ).toBe(true);
  expect(anchors.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
  const first = buttons[0]!;
  await act(async () => first.click());
  expect(props.onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ placement: expect.objectContaining({ anchor: 'top-left' }) })
  );
});

it('delegates disclosure identity and children to the supplied workspace adapter', async () => {
  const Disclosure = vi.fn(() => null);
  props.Disclosure = Disclosure;
  await render();
  expect(Disclosure).toHaveBeenCalledWith(
    expect.objectContaining({
      preferenceId: 'watermark.text.advanced',
      children: expect.anything(),
    }),
    undefined
  );
  expect(Disclosure).toHaveBeenCalledWith(
    expect.objectContaining({ preferenceId: 'watermark.position', children: expect.anything() }),
    undefined
  );
});
