// @vitest-environment jsdom
import { translate } from '../../platform/i18n';
import en from '../../platform/i18n/catalogs/en.json';
import ru from '../../platform/i18n/catalogs/ru.json';
import { prepareTranslations } from '../../platform/i18n/locale/state';
import type { AppLocale } from '@sniptale/platform/i18n/config';
import { useGlTransitionCatalog } from '../gl-transition-presets/catalog';
import {
  createGlCatalogFixture,
  createImportedGlCatalogFixture,
} from '../gl-transition-presets/catalog.test-support';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { act, useState } from 'react';
import { Clapperboard, Info } from 'lucide-react';
import { ReviewInspectorPresentation, ReviewInspectorSections } from './inspector-sections';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (language: AppLocale) => Promise.resolve(catalogFixtureMessages(language)),
}));

beforeAll(async () => {
  await prepareTranslations('gallery', 'ru');
});

function catalogFixtureMessages(language: AppLocale): Record<string, string> {
  const messages: Record<string, string> = {};
  function visit(value: unknown, prefix: string) {
    if (typeof value === 'string') {
      messages[prefix] = value;
      return;
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid authored catalog fixture');
    }
    for (const [key, child] of Object.entries(value)) {
      visit(child, prefix ? `${prefix}.${key}` : key);
    }
  }
  visit({ en, ru }[language], '');
  return messages;
}

import {
  ReviewPresentationInspector,
  type ReviewPresentationInspectorProps,
} from './presentation-inspector';
import {
  createNeutralPresentationSettings,
  parseQuickEditPresentationSettings,
  presentationEdgeControl,
} from '../../features/video/review/advanced/presentation';

const preview = vi.hoisted(() => ({ audio: true }));
vi.mock('./presentation-media-preview', async () => {
  const { useEffect } = await import('react');
  return {
    ReviewPresentationMediaPreview: ({ onAudio }: { onAudio(value: boolean): void }) => {
      useEffect(() => onAudio(preview.audio), [onAudio]);
      return <div data-testid="media-preview" />;
    },
  };
});

const locale = vi.hoisted(() => ({ value: 'en' as 'en' | 'ru' }));
vi.mock('../../platform/i18n', async (original) => {
  const actual = await original<typeof import('../../platform/i18n')>();
  return {
    ...actual,
    useAppLocale: () => locale.value,
    translate: (key: Parameters<typeof actual.translate>[0]) => actual.translate(key, locale.value),
  };
});
let root: Root;
let host: HTMLDivElement;
let props: ReviewPresentationInspectorProps;
beforeEach(() => {
  locale.value = 'en';
  preview.audio = true;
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
    output: { width: 1920, height: 1080 },
    settings: createNeutralPresentationSettings(),
    slotModes: { intro: 'none', outro: 'none' },
    onChange: vi.fn(),
    onPreview: vi.fn(),
    onMode: vi.fn(),
    onChoose: vi.fn(),
    onJoinPreview: vi.fn(),
    onReset: vi.fn(),
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () => root.render(<ReviewPresentationInspector {...props} />));
}
function section(name = 'Beginning') {
  return host.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;
}
function button(label: string, parent: ParentNode = host) {
  return [...parent.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.getAttribute('aria-label') === label || node.textContent === label
  )!;
}
function field(label: string, parent: ParentNode = host) {
  return parent.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
}
async function type(label: string, value: string) {
  const node = field(label);
  act(() => node.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return node;
}
function accept(node: HTMLInputElement) {
  act(() => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    node.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
}
function retained(mode: 'image' | 'video' = 'image') {
  props.settings.intro = {
    mode,
    image: {
      assetId: 'image',
      width: 100,
      height: 100,
      duration: 3,
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
    video: {
      assetId: 'video',
      source: { duration: 2, width: 100, height: 100, size: 100, mimeType: 'video/webm' },
      trim: { start: 0.123, end: 1.987 },
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
      audio: { muted: false, gain: 1 },
    },
  };
  props.slotModes.intro = mode;
  props.settings.introTransition = { type: 'dissolve', before: 0.2, after: 0.2 };
}

it('selects one media mode before requesting either acquisition source', async () => {
  await render();
  act(() => button('Media', section()).click());
  props.settings = vi.mocked(props.onChange).mock.calls.at(-1)![0];
  expect(props.settings.introControl?.mode).toBe('media');
  await render();
  expect(button('Preview transition to video', section())).toBeUndefined();
  act(() => {
    button('From computer', section()).click();
    button('From Library', section()).click();
  });
  expect(props.onChoose).toHaveBeenNthCalledWith(1, 'intro', 'media', 'computer');
  expect(props.onChoose).toHaveBeenNthCalledWith(2, 'intro', 'media', 'library');
  expect(parseQuickEditPresentationSettings(props.settings)).not.toBeNull();
});
it('commits valid image duration once on Enter plus blur and retains remembered video', async () => {
  retained();
  await render();
  const node = await type('Duration', '4.2');
  expect(props.onChange).not.toHaveBeenCalled();
  accept(node);
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      intro: { ...props.settings.intro, image: { ...props.settings.intro.image, duration: 4.2 } },
    })
  );
});
it('cancels numeric drafts without a later blur commit', async () => {
  retained();
  await render();
  const node = await type('Duration', '9');
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  act(() => node.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(props.onChange).not.toHaveBeenCalled();
  expect(props.onPreview).toHaveBeenLastCalledWith(null);
});
it.each([
  ['.01', 0.1],
  ['61', 60],
])('keeps exact image duration in the valid range for %s', async (typed, duration) => {
  retained();
  await render();
  accept(await type('Duration', String(typed)));
  expect(props.onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      intro: expect.objectContaining({ image: expect.objectContaining({ duration }) }),
    })
  );
});
it('shows video trim milliseconds without rounding and commits full precision', async () => {
  retained('video');
  await render();
  expect(field('Trim start').value).toBe('0.123');
  expect(field('Trim end').value).toBe('1.987');
  accept(await type('Trim start', '.234'));
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      intro: expect.objectContaining({
        video: expect.objectContaining({ trim: { start: 0.234, end: 1.987 } }),
      }),
    })
  );
});
it('preserves an existing submillisecond trim and rejects collapsed proposals', async () => {
  retained('video');
  props.settings.intro.video!.source.duration = 0.0008;
  props.settings.intro.video!.trim = { start: 0.0001, end: 0.0007 };
  await render();
  expect(field('Trim start').value).toBe('0.0001');
  expect(field('Trim end').value).toBe('0.0007');
  accept(await type('Trim end', '.0001'));
  expect(props.onChange).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Trim end must be after trim start.');
  accept(await type('Trim end', '.0006'));
  expect(props.onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      intro: expect.objectContaining({
        video: expect.objectContaining({ trim: { start: 0.0001, end: 0.0006 } }),
      }),
    })
  );
});
it('preserves both variants when requesting None and changes only cover framing', async () => {
  retained();
  await render();
  act(() => button('No effect', section()).click());
  const disabled = vi.mocked(props.onChange).mock.calls.at(-1)![0];
  expect(disabled.introControl?.mode).toBe('none');
  expect(disabled.intro).toEqual(props.settings.intro);
  act(() => button('Fill', section()).click());
  expect(props.onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      intro: expect.objectContaining({
        image: expect.objectContaining({ fit: 'cover' }),
        video: props.settings.intro.video,
      }),
    })
  );
  props.settings.intro.image!.fit = 'cover';
  await render();
  accept(await type('Framing X', '25'));
  expect(props.onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      intro: expect.objectContaining({
        image: expect.objectContaining({ crop: { panX: 0.25, panY: 0 } }),
      }),
    })
  );
});
it('controls video sound, gain, and join preview independently', async () => {
  retained('video');
  await render();
  accept(await type('Volume', '150'));
  expect(props.onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      intro: expect.objectContaining({
        video: expect.objectContaining({ audio: { muted: false, gain: 1.5 } }),
      }),
    })
  );
  const soundRow = [
    ...section().querySelectorAll<HTMLElement>(
      '[data-ui="shared.ui.compact-inspector.state-choice"]'
    ),
  ].find((node) => node.textContent?.includes('Bookend audio'))!;
  const [soundOff, soundOn] = soundRow.querySelectorAll<HTMLButtonElement>('[role="radio"]');
  expect(soundOn?.getAttribute('aria-checked')).toBe('true');
  act(() => soundOff!.click());
  expect(props.onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      intro: expect.objectContaining({
        video: expect.objectContaining({ audio: { muted: true, gain: 1 } }),
      }),
    })
  );
  act(() => button('Preview transition to video', section()).click());
  expect(props.onJoinPreview).toHaveBeenCalledWith('intro', 'join');
});
it('exposes pending state and errors while disabling actions', async () => {
  retained();
  props.pending = true;
  props.error = 'Replace the missing image';
  await render();
  const fieldset = host.querySelector('fieldset')!;
  expect(fieldset.disabled).toBe(true);
  expect(fieldset.getAttribute('aria-busy')).toBe('true');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(props.error);
  act(() => {
    button('From computer', section()).click();
    button('Reset beginning').click();
  });
  expect(props.onChoose).not.toHaveBeenCalled();
  expect(props.onReset).not.toHaveBeenCalled();
});
it.each([
  ['en', 'Fade in', 'Beginning', 'No effect', 'Reset beginning'],
  ['ru', 'Появление', 'Начало ролика', 'Без эффекта', 'Сбросить начало'],
] as const)(
  'renders real %s messages and reset action',
  async (language, fade, intro, none, reset) => {
    locale.value = language;
    retained();
    await render();
    expect(host.textContent).toContain(fade);
    expect(section(intro)).not.toBeNull();
    expect(button(none, section(intro))).toBeDefined();
    expect(
      button(reset)
        .closest('.sniptale-parameter-row')
        ?.contains(button(none, section(intro)))
    ).toBe(true);
    act(() => button(reset).click());
    expect(vi.mocked(props.onChange).mock.calls.at(-1)![0].introControl?.mode).toBe('none');
    expect(host.textContent).not.toContain('gallery.videoReview.');
  }
);

function startNumberStep(label: string) {
  const stepper = host.querySelector<HTMLButtonElement>(`button[aria-label="${label} increase"]`)!;
  act(() => stepper.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
}

function endNumberStep() {
  act(() => window.dispatchEvent(new MouseEvent('pointerup')));
}

function cancelNumberStep() {
  act(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
  );
  endNumberStep();
}

it('uses exact duration and previews a side step before one commit', async () => {
  retained();
  await render();
  expect(field('Duration')?.closest('[data-stepper-placement="sides"]')).not.toBeNull();
  expect(field('Duration range')).toBeNull();
  startNumberStep('Duration');
  expect(props.onPreview).toHaveBeenLastCalledWith(
    expect.objectContaining({
      intro: expect.objectContaining({ image: expect.objectContaining({ duration: 3.1 }) }),
    })
  );
  expect(props.onChange).not.toHaveBeenCalled();
  endNumberStep();
  expect(props.onChange).toHaveBeenCalledOnce();
  expect(props.onPreview).toHaveBeenLastCalledWith(null);
});
it('cancels a held duration step before releasing it', async () => {
  retained();
  await render();
  startNumberStep('Duration');
  expect(props.onPreview).toHaveBeenCalled();
  cancelNumberStep();
  expect(props.onChange).not.toHaveBeenCalled();
  expect(props.onPreview).toHaveBeenLastCalledWith(null);
});
it('rejects collapsed trim previews and cancels the validation feedback', async () => {
  retained('video');
  props.settings.intro.video!.trim = { start: 0, end: 0.001 };
  await render();
  startNumberStep('Trim start');
  expect(props.onPreview).toHaveBeenLastCalledWith(null);
  expect(host.textContent).toContain('Trim end must be after trim start.');
  cancelNumberStep();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(props.onChange).not.toHaveBeenCalled();
});
it('keeps fade settings independent and retains them when media is selected', async () => {
  await render();
  act(() => button('Fade in', section()).click());
  props.settings = vi.mocked(props.onChange).mock.calls.at(-1)![0];
  await render();
  const fadeAudioRow = [
    ...section().querySelectorAll<HTMLElement>(
      '[data-ui="shared.ui.compact-inspector.state-choice"]'
    ),
  ].find((node) => node.textContent?.includes('Fade audio'))!;
  const [fadeAudioOff, fadeAudioOn] =
    fadeAudioRow.querySelectorAll<HTMLButtonElement>('[role="radio"]');
  expect(fadeAudioOff?.getAttribute('aria-checked')).toBe('true');
  act(() => fadeAudioOn!.click());
  const changed = vi.mocked(props.onChange).mock.calls.at(-1)![0];
  expect(changed.introControl?.plain.audioFade).toBe(true);
  expect(changed.outroControl).toBeUndefined();
  props.settings = changed;
  await render();
  act(() => button('Media', section()).click());
  const next = vi.mocked(props.onChange).mock.calls.at(-1)![0];
  expect(next.introControl?.plain.audioFade).toBe(true);
  expect(next.introControl?.media.enabled).toBe(false);
});

it('does not offer an unwired join preview even when a remembered asset is active', async () => {
  retained();
  props.onJoinPreview = undefined;
  await render();
  expect(button('Preview transition to video', section()).disabled).toBe(true);
});

it('hides sound controls when the admitted video has no audio track', async () => {
  preview.audio = false;
  retained('video');
  await render();
  expect(field('Volume')).toBeNull();
  expect(section().textContent).not.toContain('Bookend audio');
  expect(field('Trim start')).not.toBeNull();
});

it('persists duration after the parent echoes each preview and survives inspector remount', async () => {
  retained();
  function Controlled() {
    const [draft, setDraft] = useState<ReviewPresentationInspectorProps['settings'] | null>(null);
    return (
      <ReviewPresentationInspector
        {...props}
        settings={draft ?? props.settings}
        onPreview={setDraft}
        onChange={(settings) => {
          props.onChange(settings);
          props.settings = settings;
        }}
      />
    );
  }
  await act(async () => root.render(<Controlled />));
  startNumberStep('Duration');
  expect(field('Duration').value).toBe('3.1');
  expect(props.settings.intro.image!.duration).toBe(3);
  endNumberStep();
  expect(props.onChange).toHaveBeenCalledOnce();
  expect(props.settings.intro.image!.duration).toBe(3.1);
  await act(async () => root.render(null));
  await render();
  expect(field('Duration').value).toBe('3.1');
});

it('configures and removes a join independently of the opposite edge and media', async () => {
  retained();
  props.settings.outroTransition = { type: 'dissolve', before: 0.1, after: 0.3 };
  await render();
  async function choose(option: string) {
    const trigger = section().querySelector<HTMLButtonElement>(
      'button[aria-label="Transition to video"]'
    )!;
    await act(async () => {
      trigger.click();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    const node = [...document.querySelectorAll<HTMLButtonElement>('[role=option]')].find(
      (item) => item.textContent === option
    )!;
    await act(async () => node.click());
  }
  await choose('Dissolve');
  expect(props.onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      introTransition: { type: 'dissolve', before: 0.2, after: 0.2 },
      outroTransition: props.settings.outroTransition,
      intro: props.settings.intro,
    })
  );
  props.settings.introTransition = { type: 'dissolve', before: 0.2, after: 0.2 };
  await render();
  const field = await type('Before join', '0.5');
  accept(field);
  expect(props.onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      introTransition: { type: 'dissolve', before: 0.5, after: 0.2 },
    })
  );
  await choose('Fade through color');
  expect(props.onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      introTransition: { type: 'fade-black', before: 0.2, after: 0.2 },
    })
  );
  props.settings.introTransition.type = 'fade-black';
  await render();
  expect(section().textContent).toContain('Transition color');
  await choose('None');
  const last = vi.mocked(props.onChange).mock.calls.at(-1)![0];
  expect(last).not.toHaveProperty('introTransition');
  expect(last.outroTransition).toEqual(props.settings.outroTransition);
  expect(last.intro).toEqual(props.settings.intro);
});

it('changes the selected presentation GL transition without preset file actions', async () => {
  retained();
  const initial = {
    type: 'gl' as const,
    selection: createGlTransitionSelection('Fade')!,
    easing: 'EASE_IN_OUT' as const,
    before: 0.3,
    after: 0.7,
  };
  props.settings.introTransition = initial;
  props.settings.outroTransition = { type: 'dissolve', before: 0.1, after: 0.2 };
  const before = structuredClone(props.settings);
  await render();
  expect(host.querySelector('[data-ui="composition.gl-preset-actions"]')).toBeNull();
  expect(host.querySelector('[data-gl-preset-owner]')).toBeNull();
  expect(host.querySelector('input[type="file"]')).toBeNull();
  expect(button('Import preset')).toBeUndefined();
  expect(button('Download preset')).toBeUndefined();
  const trigger = section().querySelector<HTMLButtonElement>(
    'button[aria-label="Transition to video"]'
  )!;
  await act(async () => {
    trigger.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (node) => node.textContent === translate('videoEditor.glTransitions.names.CrossZoom')
  );
  expect(option).toBeDefined();
  await act(async () => option!.click());
  const selection = createGlTransitionSelection('CrossZoom')!;
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith({
    ...before,
    introTransition: { ...initial, selection },
  });
  expect(props.settings).toEqual(before);
  expect(props.onPreview).not.toHaveBeenCalled();
});

vi.mock('../gl-transition-presets/catalog', async () => {
  const { createGlCatalogFixture } = await import('../gl-transition-presets/catalog.test-support');
  return { useGlTransitionCatalog: vi.fn(createGlCatalogFixture) };
});

it('applies a saved catalogue selection to only the chosen Gallery bookend', async () => {
  const { catalog, selection } = createImportedGlCatalogFixture();
  vi.mocked(useGlTransitionCatalog).mockReturnValue(catalog);
  try {
    retained();
    props.settings.introTransition = { type: 'dissolve', before: 0.3, after: 0.7 };
    props.settings.outroTransition = { type: 'dissolve', before: 0.1, after: 0.2 };
    await render();
    const trigger = section().querySelector<HTMLButtonElement>(
      'button[aria-label="Transition to video"]'
    )!;
    await act(async () => {
      trigger.click();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    const option = [...document.querySelectorAll<HTMLButtonElement>('[role=option]')].find(
      (node) => node.textContent === 'Saved zoom'
    );
    expect(option).toBeDefined();
    await act(async () => option!.click());
    expect(props.onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        introTransition: { type: 'gl', selection, easing: 'LINEAR', before: 0.3, after: 0.7 },
        outroTransition: props.settings.outroTransition,
      })
    );
  } finally {
    vi.mocked(useGlTransitionCatalog).mockImplementation(createGlCatalogFixture);
  }
});

const segmentedSelector =
  '[data-ui="gallery.videoReview.inspectorSectionNavigation"][data-variant="segmented"]';
function slotTab(name: string) {
  return host.querySelector<HTMLButtonElement>(
    `${segmentedSelector} [role="tab"][aria-label="${name}"]`
  )!;
}
function expectNoWrites() {
  expect(props.onChange).not.toHaveBeenCalled();
  expect(props.onMode).not.toHaveBeenCalled();
  expect(props.onChoose).not.toHaveBeenCalled();
  expect(props.onReset).not.toHaveBeenCalled();
  expect(props.onPreview).not.toHaveBeenCalled();
}
function expectActiveSlot(active: string, inactive: string) {
  expect(slotTab(active).getAttribute('aria-selected')).toBe('true');
  expect(slotTab(inactive).getAttribute('aria-selected')).toBe('false');
  const panels = host.querySelectorAll('[role="tabpanel"]');
  expect(panels).toHaveLength(1);
  expect(panels[0]!.id).toBe(slotTab(active).getAttribute('aria-controls'));
  expect(panels[0]!.getAttribute('aria-labelledby')).toBe(slotTab(active).id);
  expect(host.querySelector(`section[aria-label="${active}"]`)).not.toBeNull();
  expect(host.querySelector(`section[aria-label="${inactive}"]`)).toBeNull();
}
function pressTabKey(key: string) {
  const target = document.activeElement as HTMLElement;
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}
/** Real focus lets the browser-equivalent focus transfer drive the field blur gesture. */
function focusAndType(label: string, value: string) {
  const node = field(label);
  act(() => node.focus());
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return node;
}
function ControlledSettings() {
  const [settings, setSettings] = useState(props.settings);
  return (
    <ReviewPresentationInspector
      {...props}
      settings={settings}
      onChange={(next) => {
        props.onChange(next);
        setSettings(next);
      }}
    />
  );
}

it.each([
  ['en', 'Beginning', 'Ending', 'Beginning and ending'],
  ['ru', 'Начало ролика', 'Конец ролика', 'Начало и завершение'],
] as const)(
  'switches %s Beginning and Ending with one stock segmented control and one mounted panel',
  async (language, intro, outro, group) => {
    locale.value = language;
    await render();
    const navigation = host.querySelectorAll(segmentedSelector);
    expect(navigation).toHaveLength(1);
    const tablist = navigation[0]!.querySelector('[role="tablist"]')!;
    expect(tablist.getAttribute('aria-label')).toBe(group);
    expect(
      [...tablist.querySelectorAll('[role="tab"]')].map((tab) => tab.getAttribute('aria-label'))
    ).toEqual([intro, outro]);
    expect(host.querySelector('.review-inspector-columns')).toBeNull();
    expect(
      host.querySelector('section[aria-label] > [data-ui="gallery.videoReview.disclosure"]')
    ).toBeNull();
    expect(host.querySelector('[role="tabpanel"]')?.className).toContain(
      'review-inspector-section-body'
    );
    expectActiveSlot(intro, outro);
    expect(slotTab(intro).tabIndex).toBe(0);
    expect(slotTab(outro).tabIndex).toBe(-1);
    act(() => slotTab(outro).click());
    expectActiveSlot(outro, intro);
    expect(slotTab(outro).tabIndex).toBe(0);
    expect(host.textContent).not.toContain('gallery.videoReview.');
    expectNoWrites();
  }
);

it('retains the selected edge and library target across project views and tabs', async () => {
  props.settings.outroControl = {
    ...presentationEdgeControl(props.settings, 'outro'),
    mode: 'media',
  };
  const sections = [
    {
      id: 'presentation',
      label: 'Beginning and ending',
      icon: Clapperboard,
      content: <ReviewPresentationInspector {...props} />,
    },
    { id: 'information', label: 'Information', icon: Info, content: <div /> },
  ];
  const show = (value: 'sections' | 'all') =>
    root.render(
      <ReviewInspectorPresentation value={value} section="project">
        <ReviewInspectorSections sections={sections} />
      </ReviewInspectorPresentation>
    );
  await act(async () => show('sections'));
  await act(async () => slotTab('Ending').click());
  await act(async () => show('all'));
  expect(slotTab('Ending').getAttribute('aria-selected')).toBe('true');
  await act(async () => show('sections'));
  expect(slotTab('Ending').getAttribute('aria-selected')).toBe('true');
  await act(async () => button('Information').click());
  expect(section('Ending')).toBeNull();
  await act(async () => button('Beginning and ending').click());
  expectNoWrites();
  act(() => button('From Library', section('Ending')).click());
  expect(props.onChoose).toHaveBeenCalledExactlyOnceWith('outro', 'media', 'library');
});

it('moves keyboard selection and focus across tabs without authored writes', async () => {
  await render();
  act(() => slotTab('Beginning').focus());
  pressTabKey('ArrowRight');
  expectActiveSlot('Ending', 'Beginning');
  expect(document.activeElement).toBe(slotTab('Ending'));
  pressTabKey('ArrowLeft');
  expectActiveSlot('Beginning', 'Ending');
  expect(document.activeElement).toBe(slotTab('Beginning'));
  pressTabKey('End');
  expectActiveSlot('Ending', 'Beginning');
  expect(document.activeElement).toBe(slotTab('Ending'));
  pressTabKey('Home');
  expectActiveSlot('Beginning', 'Ending');
  expect(document.activeElement).toBe(slotTab('Beginning'));
  pressTabKey('ArrowLeft');
  expectActiveSlot('Ending', 'Beginning');
  expectNoWrites();
});

it('keeps Beginning and Ending edits independent across repeated switches', async () => {
  await act(async () => root.render(<ControlledSettings />));
  act(() => button('Fade in', section('Beginning')).click());
  accept(await type('Duration', '0.7'));
  act(() => slotTab('Ending').click());
  expect(button('No effect', section('Ending')).getAttribute('aria-pressed')).toBe('true');
  act(() => button('Fade out', section('Ending')).click());
  accept(await type('Duration', '1.3'));
  expect(props.onChange).toHaveBeenCalledTimes(4);
  act(() => slotTab('Beginning').click());
  expect(field('Duration', section('Beginning')).value).toBe('0.7');
  act(() => slotTab('Ending').click());
  expect(field('Duration', section('Ending')).value).toBe('1.3');
  expect(props.onChange).toHaveBeenCalledTimes(4);
  const last = vi.mocked(props.onChange).mock.calls.at(-1)![0];
  expect(last.introControl).toMatchObject({ mode: 'fade', plain: { duration: 0.7 } });
  expect(last.outroControl).toMatchObject({ mode: 'fade', plain: { duration: 1.3 } });
  expect(props.onMode).not.toHaveBeenCalled();
  expect(props.onReset).not.toHaveBeenCalled();
});

it('commits a dirty field once when pointer focus moves to the opposite tab', async () => {
  retained();
  const before = structuredClone(props.settings);
  await act(async () => root.render(<ControlledSettings />));
  focusAndType('Duration', '4.5');
  expect(props.onChange).not.toHaveBeenCalled();
  // Pointer down focuses the tab, which blurs the field before the click selects it.
  act(() => slotTab('Ending').focus());
  act(() => slotTab('Ending').click());
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      intro: { ...before.intro, image: { ...before.intro.image, duration: 4.5 } },
    })
  );
  const committed = vi.mocked(props.onChange).mock.calls[0]![0];
  expect(committed.outro).toEqual(before.outro);
  expect(committed.outroControl).toEqual(before.outroControl);
  expect(committed.outroTransition).toEqual(before.outroTransition);
  expectActiveSlot('Ending', 'Beginning');
  act(() => slotTab('Beginning').click());
  expect(field('Duration').value).toBe('4.5');
  expect(props.onChange).toHaveBeenCalledOnce();
});

it('commits a dirty field once before keyboard tab arrows switch the panel', async () => {
  retained();
  await act(async () => root.render(<ControlledSettings />));
  focusAndType('Duration', '5.5');
  // Shift+Tab reaches the roving active tab first; arrows then move only within the tablist.
  act(() => slotTab('Beginning').focus());
  expect(props.onChange).toHaveBeenCalledOnce();
  pressTabKey('ArrowRight');
  expectActiveSlot('Ending', 'Beginning');
  expect(document.activeElement).toBe(slotTab('Ending'));
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      intro: expect.objectContaining({ image: expect.objectContaining({ duration: 5.5 }) }),
    })
  );
});

it('commits a still-focused field before an activation that does not move focus', async () => {
  retained();
  await act(async () => root.render(<ControlledSettings />));
  const node = focusAndType('Duration', '6.5');
  expect(document.activeElement).toBe(node);
  act(() => slotTab('Ending').click());
  expect(props.onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      intro: expect.objectContaining({ image: expect.objectContaining({ duration: 6.5 }) }),
    })
  );
  expectActiveSlot('Ending', 'Beginning');
  expect(host.querySelector('[role="tabpanel"]')!.contains(document.activeElement)).toBe(false);
});

it('finishes a held duration step on release before the opposite tab is selected', async () => {
  retained();
  await render();
  startNumberStep('Duration');
  expect(props.onChange).not.toHaveBeenCalled();
  endNumberStep();
  act(() => slotTab('Ending').click());
  expect(props.onChange).toHaveBeenCalledOnce();
  expect(props.onPreview).toHaveBeenLastCalledWith(null);
  const previews = vi.mocked(props.onPreview).mock.calls.length;
  act(() => slotTab('Beginning').click());
  expect(props.onChange).toHaveBeenCalledOnce();
  expect(props.onPreview).toHaveBeenCalledTimes(previews);
});

it('unlocks transition settings only for the slot with admitted media across switches', async () => {
  retained();
  props.settings.outroTransition = { type: 'dissolve', before: 0.2, after: 0.2 };
  props.settings.outroControl = {
    ...presentationEdgeControl(props.settings, 'outro'),
    mode: 'media',
  };
  await render();
  const joinIntro = 'button[aria-label="Transition to video"]';
  const joinOutro = translate('gallery.videoReview.presentationJoinOutro');
  const previewOutro = translate('gallery.videoReview.presentationPreviewJoinOutro');
  expect(section('Beginning').querySelector(joinIntro)).not.toBeNull();
  expect(button('Preview transition to video', section('Beginning'))).toBeDefined();
  act(() => slotTab('Ending').click());
  expect(button('From computer', section('Ending'))).toBeDefined();
  expect(section('Ending').querySelector(`button[aria-label="${joinOutro}"]`)).toBeNull();
  expect(button(previewOutro, section('Ending'))).toBeUndefined();
  act(() => slotTab('Beginning').click());
  expect(section('Beginning').querySelector(joinIntro)).not.toBeNull();
  props.settings.outro = { mode: 'video', video: props.settings.intro.video! };
  props.slotModes.outro = 'video';
  await render();
  act(() => slotTab('Ending').click());
  expect(section('Ending').querySelector(`button[aria-label="${joinOutro}"]`)).not.toBeNull();
  act(() => button(previewOutro, section('Ending')).click());
  expect(props.onJoinPreview).toHaveBeenCalledExactlyOnceWith('outro', 'join');
  act(() => button('From Library', section('Ending')).click());
  expect(props.onChoose).toHaveBeenCalledExactlyOnceWith('outro', 'media', 'library');
  expect(props.onChange).not.toHaveBeenCalled();
});

it('keeps tabs and the active panel disabled while acquisition is pending', async () => {
  props.pending = true;
  await render();
  const fieldset = host.querySelector('fieldset')!;
  expect(fieldset.disabled).toBe(true);
  expect(fieldset.getAttribute('aria-busy')).toBe('true');
  expect(fieldset.contains(host.querySelector(segmentedSelector))).toBe(true);
  act(() => slotTab('Ending').click());
  expectActiveSlot('Beginning', 'Ending');
  expectNoWrites();
});

it('lays out media bookend cards in shared two-column grid and keeps local errors by the file buttons', async () => {
  retained();
  props.error = 'File unreadable';
  props.errorActions = <button type="button">Retry media</button>;
  await render();
  const activeSection = section('Beginning');
  const columns = activeSection.querySelector<HTMLElement>('.review-inspector-columns')!;
  expect(columns).not.toBeNull();
  const disclosures = [
    ...columns.querySelectorAll(':scope > div > [data-ui="gallery.videoReview.disclosure"]'),
  ];
  expect(disclosures).toHaveLength(3);
  expect(columns.contains(button('Reset beginning', activeSection))).toBe(false);
  const alert = activeSection.querySelector<HTMLElement>('[role="alert"]')!;
  expect(disclosures[0]!.contains(alert)).toBe(true);
  expect(disclosures[0]!.contains(button('From computer', activeSection))).toBe(true);
  expect(alert.textContent).toContain('File unreadable');
  expect(alert.textContent).toContain('Retry media');
  act(() => {
    button('From computer', activeSection).click();
    button('Preview transition to video', activeSection).click();
  });
  expect(props.onChoose).toHaveBeenCalledExactlyOnceWith('intro', 'media', 'computer');
  expect(props.onJoinPreview).toHaveBeenCalledExactlyOnceWith('intro', 'join');
});

it('keeps acquisition errors and retry available when the media group is closed', async () => {
  retained();
  const retry = vi.fn();
  props.error = 'File unreadable';
  props.errorActions = (
    <button type="button" onClick={retry}>
      Retry media
    </button>
  );
  await render();
  const media = button('From computer').closest('details')!;
  expect(media.querySelector('summary')!.textContent).toContain('Image');
  act(() => {
    media.querySelector('summary')!.click();
    media.dispatchEvent(new Event('toggle'));
  });
  expect(media.open).toBe(false);
  expect(section().querySelectorAll('[role="alert"]')).toHaveLength(1);
  const alert = section().querySelector('[role="alert"]')!;
  expect(alert.closest('details:not([open])')).toBeNull();
  expect(alert.textContent).toContain(props.error);
  act(() => button('Retry media', alert).click());
  expect(retry).toHaveBeenCalledOnce();
  expectNoWrites();
});

it('shows the media fade state on each edge and initially opens an enabled fade', async () => {
  retained('video');
  props.settings.outro = props.settings.intro;
  props.slotModes.outro = 'video';
  const outro = presentationEdgeControl(props.settings, 'outro');
  props.settings.outroControl = {
    ...outro,
    mode: 'media',
    media: { ...outro.media, enabled: true },
  };
  await render();
  const fade = () =>
    host.querySelector('[data-ui="shared.ui.presentation-fade-fields"]')!.closest('details')!;
  expect(fade().querySelector('summary')!.textContent).toBe('Fade in · Off');
  expect(fade().open).toBe(false);
  act(() => slotTab('Ending').click());
  expect(fade().querySelector('summary')!.textContent).toBe('Fade out · On');
  expect(fade().open).toBe(true);
  expectNoWrites();
});
