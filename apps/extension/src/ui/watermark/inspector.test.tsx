// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WatermarkInspector, type WatermarkInspectorProps } from './inspector';
import { useWatermarkTextDraft } from './controls';
import { InspectorLayout } from '../compact-inspector-controls/layout';
import type { FontEntry } from '../../workflows/fonts/catalog';
import * as library from '../../workflows/fonts/catalog';
import * as preparation from '../../workflows/fonts/prepare';
import {
  createQuickEditWatermark,
  parseQuickEditWatermark,
} from '../../features/video/project/scene/watermark';

const io = vi.hoisted(() => ({ picker: vi.fn() }));
vi.mock('../../workflows/fonts/catalog', async (original) => {
  const actual = await original<typeof import('../../workflows/fonts/catalog')>();
  return {
    ...actual,
    catalog: async () => ({ entries: actual.bundledFonts, stars: [] }),
    selectFont: async (font: Exclude<FontEntry, { source: 'system' }>) => ({
      id: font.id,
      info: font,
    }),
    saveMode: async () => undefined,
  };
});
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

it.each([
  ['face-marck', 'normal'],
  ['face-literata', 'bold'],
] as const)(
  'commits %s with its supported watermark emphasis in one edit',
  async (font, weight) => {
    props.settings!.text.weight = 'bold';
    props.settings!.text.italic = true;
    await render();
    const toggle = host.querySelector<HTMLButtonElement>('[data-ui="font-toggle"]')!;
    await act(async () => toggle.click());
    const option = document.querySelector<HTMLButtonElement>(`[data-font-id="${font}"]`)!;
    if (weight === 'normal') expect(option.title).toContain('400');
    await act(async () => option.click());
    expect(props.onChange).toHaveBeenCalledExactlyOnceWith({
      ...props.settings,
      text: { ...props.settings!.text, font, weight, italic: false },
    });
    await act(async () => toggle.click());
  }
);

it('previews the applied watermark weight for a limited variable font', async () => {
  const face: FontEntry = {
    source: 'file',
    id: `face-file-${'c'.repeat(64)}`,
    family: 'Variable',
    fullName: 'Variable Regular',
    style: 'Regular',
    minWeight: 400,
    maxWeight: 500,
    italic: false,
    format: 'woff2',
    notice: '',
    license: '',
    incarnation: 'first',
    embedding: false,
  };
  vi.spyOn(library, 'catalog').mockResolvedValueOnce({ entries: [face], stars: [] });
  vi.spyOn(preparation, 'fontSource').mockResolvedValueOnce({
    metadata: face,
    sources: [{ bytes: new ArrayBuffer(4), unicodeRange: 'U+0-10FFFF' }],
  });
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  Object.defineProperty(document, 'fonts', { configurable: true, value: new Set() });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText: () => ({ width: 20 }),
  } as unknown as CanvasRenderingContext2D);
  try {
    props.settings!.text.font = 'serif';
    props.settings!.text.weight = 'bold';
    await render();
    const toggle = host.querySelector<HTMLButtonElement>('[data-ui="font-toggle"]')!;
    await act(async () => toggle.click());
    const option = document.querySelector<HTMLButtonElement>(`[data-font-id="${face.id}"]`)!;
    const sampleWeight = option.querySelector<HTMLElement>('.font-sample')!.style.fontWeight;
    const hint = option.title;
    await act(async () => option.click());
    await act(async () => toggle.click());
    expect(props.onChange).toHaveBeenCalledExactlyOnceWith({
      ...props.settings,
      text: { ...props.settings!.text, font: face.id, weight: 'normal' },
    });
    expect({ sampleWeight, hint }).toEqual({
      sampleWeight: '400',
      hint: 'Variable · fonts.weight 400',
    });
  } finally {
    Reflect.deleteProperty(document, 'fonts');
    vi.restoreAllMocks();
  }
});

function fontAccessory() {
  return host
    .querySelector('.sniptale-font-field')!
    .closest('.sniptale-parameter-row')!
    .querySelector('[data-parameter-label-accessory]');
}

it('replaces a library watermark with a quick typeface only on explicit selection', async () => {
  props.settings!.text.font = 'face-oswald';
  await render();
  const name = fontAccessory()?.querySelector('[title]');
  expect(name?.textContent).toBe('Oswald');
  expect(name?.getAttribute('title')).toBe('Oswald');
  const mono = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.watermarkFontMono"]'
  )!;
  expect(mono.getAttribute('aria-pressed')).toBe('false');
  expect(props.onChange).not.toHaveBeenCalled();
  act(() => mono.click());
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith({
    ...props.settings,
    text: { ...props.settings!.text, font: 'mono' },
  });
});

it('matches only Golos Text to the existing sans watermark preset', async () => {
  props.settings!.text.font = 'face-golos';
  await render();
  const selected = () => host.querySelector('.sniptale-font-field [aria-pressed="true"]');
  expect(selected()?.getAttribute('aria-label')).toBe('gallery.videoReview.watermarkFontSans');
  expect(fontAccessory()).toBeNull();
  props.settings!.text.font = 'face-jetbrains';
  await render();
  expect(selected()).toBeNull();
  expect(fontAccessory()?.textContent).toBe('JetBrains Mono');
  props.settings!.text.font = 'face-literata';
  await render();
  expect(selected()).toBeNull();
  expect(fontAccessory()?.textContent).toBe('Literata');
  expect(props.onChange).not.toHaveBeenCalled();
});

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

it('retains invalid text only while the same project and accepted text own the settings', async () => {
  function Settings({ project, open }: { project: string; open: boolean }) {
    const textDraft = useWatermarkTextDraft(project, props.settings?.text.value);
    return open ? <WatermarkInspector {...props} textDraft={textDraft} /> : null;
  }
  const show = async (open: boolean, project = 'first') => {
    await act(async () => root.render(<Settings open={open} project={project} />));
    return host.querySelector('textarea');
  };
  const invalid = '🙂'.repeat(201);
  await show(true);
  const input = await type(invalid);
  act(() => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  await show(false);
  const restored = (await show(true))!;
  expect(restored.value).toBe(invalid);
  expect(restored.getAttribute('aria-invalid')).toBe('true');
  act(() => restored.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await show(false);
  expect((await show(true))?.value).toBe('Saved text');

  await type(invalid);
  await show(false);
  props.settings!.text.value = 'Updated elsewhere';
  await show(false);
  props.settings!.text.value = 'Saved text';
  expect((await show(true))?.value).toBe('Saved text');
  await type(invalid);
  await show(false);
  expect((await show(true, 'second'))?.value).toBe('Saved text');
  expect(vi.mocked(props.onPreview).mock.calls.every(([value]) => value === null)).toBe(true);

  await type(invalid);
  await type('Saved text');
  await show(false, 'second');
  expect((await show(true, 'second'))?.value).toBe('Saved text');
  expect(props.onChange).not.toHaveBeenCalled();
});

it('clears invalid text even when a successful reset keeps the accepted seed', async () => {
  const seed = 'gallery.videoReview.watermarkSeed';
  props.settings!.text.value = seed;
  function Settings({ open }: { open: boolean }) {
    const textDraft = useWatermarkTextDraft('first', props.settings?.text.value);
    return open ? <WatermarkInspector {...props} textDraft={textDraft} /> : null;
  }
  const show = (open: boolean) => act(async () => root.render(<Settings open={open} />));
  await show(true);
  await type('🙂'.repeat(201));
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  const reset = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.watermarkReset"]'
  )!;
  await act(async () => reset.click());
  expect(host.querySelector('textarea')?.value).toBe(seed);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await show(false);
  await show(true);
  expect(host.querySelector('textarea')?.value).toBe(seed);
  expect(props.onChange).toHaveBeenCalledOnce();
});

it('preserves invalid input on a refused reset and ignores a late reset after more typing', async () => {
  let finish!: (saved: boolean) => void;
  vi.mocked(props.onChange)
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(Error('busy'))
    .mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
  await render();
  const invalid = '🙂'.repeat(201);
  const input = await type(invalid);
  const reset = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.watermarkReset"]'
  )!;
  for (let attempt = 0; attempt < 2; attempt++) {
    await act(async () => reset.click());
    expect(input.value).toBe(invalid);
    expect(input.getAttribute('aria-invalid')).toBe('true');
  }
  act(() => reset.click());
  await type(invalid + '!');
  await type(invalid);
  await act(async () => finish(true));
  expect(input.value).toBe(invalid);
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(input.value).toBe('Saved text');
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
  expect(
    host.querySelector('[aria-label="gallery.videoReview.watermarkRetry"] svg[aria-hidden="true"]')
  ).toBeTruthy();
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
    'input[type="range"][aria-label="gallery.videoReview.watermarkOpacity range"]'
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

  const input = host.querySelector<HTMLInputElement>(
    'input[type="text"][aria-label="gallery.videoReview.watermarkOpacity"]'
  )!;
  act(() => input.focus());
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
  const stepper = size()
    .closest('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')!
    .querySelector<HTMLButtonElement>('button[aria-label="shared.ui.numericIncrease"]')!;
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

it('labels both icon groups in the same parameter column as the font', async () => {
  await act(async () =>
    root.render(
      <InspectorLayout>
        <WatermarkInspector {...props} />
      </InspectorLayout>
    )
  );
  for (const key of ['watermarkStyle', 'watermarkAlign']) {
    const label = `gallery.videoReview.${key}`;
    const group = host.querySelector(`[role="group"][aria-label="${label}"]`)!;
    const row = group.closest('.sniptale-parameter-row')!;
    expect(row.querySelector('.sniptale-parameter-name')?.textContent).toBe(label);
    expect(row.querySelector('.sniptale-parameter-value')?.contains(group)).toBe(true);
    expect(group.getAttribute('data-icon-only')).toBe('true');
    const buttons = [...group.querySelectorAll<HTMLButtonElement>('button[data-segment-face]')];
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      expect(button.title).toBe(button.getAttribute('aria-label'));
      expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
  }
});

it('combines styles independently from alignment and respects pending edits', async () => {
  const button = (key: string) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="gallery.videoReview.watermark${key}"]`)!;
  await render();
  for (const key of ['Bold', 'Italic', 'Strike', 'AlignRight', 'Bold']) {
    await act(async () => button(key).click());
    props.settings = vi.mocked(props.onChange).mock.lastCall![0];
    await render();
  }
  expect(props.onChange).toHaveBeenCalledTimes(5);
  expect(props.settings?.text).toMatchObject({
    weight: 'normal',
    italic: true,
    strike: true,
    align: 'right',
  });
  expect(button('Bold').getAttribute('aria-pressed')).toBe('false');
  expect(button('AlignCenter').getAttribute('aria-pressed')).toBe('false');
  for (const key of ['Italic', 'Strike', 'AlignRight']) {
    expect(button(key).getAttribute('aria-pressed')).toBe('true');
  }
  props.pending = true;
  await render();
  for (const key of ['Bold', 'AlignLeft']) {
    expect(button(key).matches(':disabled')).toBe(true);
    await act(async () => button(key).click());
  }
  expect(props.onChange).toHaveBeenCalledTimes(5);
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
  expect(reset.getAttribute('title')).toBe('gallery.videoReview.watermarkReset');
  expect(reset.textContent).toBe('');
  expect(reset.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  const mode = reset.closest('.sniptale-parameter-row')!;
  expect(mode.querySelector('.sniptale-parameter-name')?.textContent).toContain(
    'gallery.videoReview.watermarkType'
  );
  expect(mode.querySelector('[aria-label="gallery.videoReview.watermarkText"]')).not.toBeNull();
  const columns = mode.closest('.sniptale-watermark-columns')!.children;
  expect(columns[0]?.firstElementChild).toBe(mode);
  expect(columns[1]?.firstElementChild?.textContent).toContain(
    'gallery.videoReview.watermarkLayout'
  );
});

it('uses nine SVG anchor controls with stable accessible names and pressed state', async () => {
  await render();
  const anchors = host.querySelector('[data-ui="watermark.anchors"]')!;
  const workspace = anchors.closest('[data-inspector-layout="workspace"]');
  expect(workspace?.querySelector('textarea')).toBeTruthy();
  expect(anchors.hasAttribute('data-inspector-choices')).toBe(true);
  expect(anchors.classList.contains('ml-auto')).toBe(false);
  const buttons = [...anchors.querySelectorAll('button')];
  expect(buttons).toHaveLength(9);
  expect(buttons.every((button) => button.querySelector('svg'))).toBe(true);
  expect(
    buttons.every((button) =>
      button.getAttribute('aria-label')?.startsWith('gallery.videoReview.watermarkAnchor_')
    )
  ).toBe(true);
  expect(buttons.every((button) => button.title === button.getAttribute('aria-label'))).toBe(true);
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
