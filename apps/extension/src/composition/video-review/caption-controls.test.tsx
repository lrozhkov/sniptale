// @vitest-environment jsdom
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewCaptionSceneControls, ReviewFragmentCaptionControls } from './caption-controls';
import { planReviewCaptions } from '../../features/video/review/caption-plan';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { ReviewTextPhrase } from './speech-phrase';
import { ReviewInspectorPresentation } from './inspector-sections';
import {
  createReviewCaptionSettings,
  editReviewTextFragment,
  reviewVoiceTextStatus,
} from '../../features/video/review/text-document';
import type { ReviewTextFragment } from '../../features/video/review/text-types';
import { useReviewText } from './use-review-text';
import { translate } from '../../platform/i18n';

let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const phrase: ReviewTextFragment = {
  id: 'phrase',
  text: 'Speak',
  originalText: 'Speak',
  start: 0,
  end: 2,
  timeDomain: 'result',
  alignment: 'manual',
  revision: 0,
  timingRevision: 0,
  showInVideo: true,
};
function stateChoiceName(group: Element): string {
  const labelledBy = group.getAttribute('aria-labelledby');
  if (labelledBy) {
    return labelledBy
      .split(/\s+/)
      .map((id) => group.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim();
  }
  return group.getAttribute('aria-label')?.trim() ?? '';
}
function stateChoice(key: Parameters<typeof translate>[0]): HTMLElement {
  const label = translate(key);
  const group = [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')].find(
    (node) => stateChoiceName(node) === label
  );
  expect(group).toBeDefined();
  return group!;
}
function stateChoiceOption(group: HTMLElement, state: 'off' | 'on'): HTMLButtonElement {
  const label = translate(
    state === 'on' ? 'shared.ui.stateChoice.on' : 'shared.ui.stateChoice.off'
  );
  const radio = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
    (node) => node.getAttribute('aria-label') === label
  );
  expect(radio).toBeDefined();
  return radio!;
}
function phraseButton(key: Parameters<typeof translate>[0]) {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${translate(key)}"]`);
  expect(button).not.toBeNull();
  return button!;
}
function captionRange(key: Parameters<typeof translate>[0]) {
  const input = host.querySelector(`fieldset input[type="text"][aria-label="${translate(key)}"]`);
  const range = input
    ?.closest('[data-ui="shared.ui.compact-inspector.numeric-dial"]')
    ?.querySelector<HTMLInputElement>('input[type="range"]');
  expect(range).toBeTruthy();
  return range!;
}
function Scene() {
  const [settings, setSettings] = useState(createReviewCaptionSettings());
  return (
    <>
      <output>{JSON.stringify(settings)}</output>
      <ReviewCaptionSceneControls settings={settings} onChange={setSettings} />
    </>
  );
}
it('starts globally disabled and preserves the configured appearance across disable/enable', async () => {
  await act(async () => root.render(<Scene />));
  const enabled = stateChoice('gallery.videoReview.captionsEnabled');
  const off = stateChoiceOption(enabled, 'off');
  const on = stateChoiceOption(enabled, 'on');
  expect(off.getAttribute('aria-checked')).toBe('true');
  expect(on.getAttribute('aria-checked')).toBe('false');
  expect(host.querySelector('fieldset')).toBeNull();
  act(() => on.click());
  expect(on.getAttribute('aria-checked')).toBe('true');
  expect(off.getAttribute('aria-checked')).toBe('false');
  expect(host.querySelector('fieldset')).not.toBeNull();
  const size = captionRange('gallery.videoReview.captionSize');
  expect(size?.min).toBe('1.5');
  expect(size?.max).toBe('15');
  const top = host.querySelectorAll<HTMLButtonElement>('fieldset button[aria-pressed]')[1]!;
  act(() => top.click());
  expect(JSON.parse(host.querySelector('output')!.textContent!).style.position).toBe('top');
  act(() => off.click());
  expect(off.getAttribute('aria-checked')).toBe('true');
  expect(host.querySelector('fieldset')).toBeNull();
  act(() => on.click());
  expect(on.getAttribute('aria-checked')).toBe('true');
  expect(JSON.parse(host.querySelector('output')!.textContent!).style.position).toBe('top');
});
it('excludes the entire caption track and restores only visible phrases with their own styles', async () => {
  const { style } = createReviewCaptionSettings();
  const local = { ...style, position: 'top' as const };
  const fragments = [
    phrase,
    { ...phrase, id: 'local', style: local },
    { ...phrase, id: 'hidden', showInVideo: false, style: local },
  ];
  const saved = structuredClone(fragments);
  let settings = { enabled: true, style };
  const render = () =>
    act(async () =>
      root.render(
        <ReviewCaptionSceneControls
          settings={settings}
          onChange={(next) => {
            settings = next;
          }}
        />
      )
    );
  const cues = () =>
    planReviewCaptions({
      settings,
      document: { version: 1, fragments },
      segments: buildReviewTimeMap(3, []),
      output: { width: 640, height: 360 },
      measure: () => 60,
    }).cues.map((cue) => [cue.fragmentId, cue.style]);
  await render();
  const expected = [
    [phrase.id, style],
    ['local', local],
  ];
  expect(cues()).toEqual(expected);
  act(() => stateChoiceOption(stateChoice('gallery.videoReview.captionsEnabled'), 'off').click());
  await render();
  expect(cues()).toEqual([]);
  expect(fragments).toEqual(saved);
  act(() => stateChoiceOption(stateChoice('gallery.videoReview.captionsEnabled'), 'on').click());
  expect(cues()).toEqual(expected);
  expect(fragments).toEqual(saved);
});
it('previews the caption edge distance, cancels and preserves the committed margin on a side change', async () => {
  await act(async () => root.render(<Scene />));
  act(() => stateChoiceOption(stateChoice('gallery.videoReview.captionsEnabled'), 'on').click());
  const range = captionRange('gallery.videoReview.captionMarginBottom');
  expect([range.min, range.max, range.value]).toEqual(['0', '50', '5']);
  const sample = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.captionPreview"] span')!;
  const style = () => JSON.parse(host.querySelector('output')!.textContent!).style;
  const key = (type: string, key: string) =>
    act(() => range.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true })));
  expect(sample().style.bottom).toBe('5%');
  key('keydown', 'End');
  expect(sample().style.bottom).toBe('50%');
  expect(style()).not.toHaveProperty('margin');
  key('keydown', 'Escape');
  key('keyup', 'End');
  expect(sample().style.bottom).toBe('5%');
  expect(style()).not.toHaveProperty('margin');
  key('keydown', 'Home');
  key('keyup', 'Home');
  expect(style().margin).toBe(0);
  act(() => phraseButton('gallery.videoReview.captionTop').click());
  expect(captionRange('gallery.videoReview.captionMarginTop').value).toBe('0');
  expect(sample().style.top).toBe('0%');
  expect(sample().style.bottom).toBe('');
  expect(style()).toEqual({ ...createReviewCaptionSettings().style, position: 'top', margin: 0 });
});

it('previews larger caption sizes before release and restores the sample on Escape', async () => {
  const settings = { ...createReviewCaptionSettings(), enabled: true };
  settings.style.fontSize = 0.08;
  const change = vi.fn();
  await act(async () =>
    root.render(<ReviewCaptionSceneControls settings={settings} onChange={change} />)
  );
  const range = captionRange('gallery.videoReview.captionSize');
  const sample = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.captionPreview"] span'
  )!;
  const size = () => Number.parseFloat(sample.style.fontSize);
  const original = size();
  const key = (type: string, key: string) =>
    act(() => range.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true })));
  key('keydown', 'End');
  expect(size()).toBeGreaterThan(original);
  key('keydown', 'Escape');
  key('keyup', 'End');
  expect(size()).toBe(original);
  expect(change).not.toHaveBeenCalled();
  key('keydown', 'End');
  key('keyup', 'End');
  expect(change).toHaveBeenCalledExactlyOnceWith({
    ...settings,
    style: { ...settings.style, fontSize: 0.15 },
  });
});
it('changes only the quick caption typeface and updates the scene specimen', async () => {
  await act(async () => root.render(<Scene />));
  act(() => stateChoiceOption(stateChoice('gallery.videoReview.captionsEnabled'), 'on').click());
  const preset = (name: Parameters<typeof translate>[0]) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="${translate(name)}"]`)!;
  expect(
    preset('gallery.videoReview.annotationTextTypeface_golos').getAttribute('aria-pressed')
  ).toBe('true');
  await act(async () => preset('gallery.videoReview.annotationTextTypeface_literata').click());
  expect(JSON.parse(host.querySelector('output')!.textContent!).style).toEqual({
    ...createReviewCaptionSettings().style,
    font: 'face-literata',
  });
  const preview = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.captionPreview"] span'
  )!;
  expect(preview.style.fontFamily).toContain('Sniptale-face-literata');
});

it('disables scene captions only for a busy editor and restores editing', async () => {
  const change = vi.fn();
  const settings = { ...createReviewCaptionSettings(), enabled: true };
  await act(async () =>
    root.render(<ReviewCaptionSceneControls settings={settings} disabled onChange={change} />)
  );
  const enabled = stateChoice('gallery.videoReview.captionsEnabled');
  const off = stateChoiceOption(enabled, 'off');
  const on = stateChoiceOption(enabled, 'on');
  expect(on.getAttribute('aria-checked')).toBe('true');
  expect(off.disabled).toBe(true);
  expect(on.disabled).toBe(true);
  act(() => off.click());
  expect(change).not.toHaveBeenCalled();
  expect(host.querySelector<HTMLFieldSetElement>('fieldset')!.disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[data-ui="font-toggle"]')!.disabled).toBe(true);
  await act(async () =>
    root.render(
      <ReviewCaptionSceneControls settings={settings} disabled={false} onChange={change} />
    )
  );
  expect(off.disabled).toBe(false);
  expect(on.disabled).toBe(false);
  act(() => off.click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ ...settings, enabled: false });
});
it('shows inherited/local style compactly and never stales retained voice by appearance changes', async () => {
  const snapshot = { ...phrase, textId: phrase.id, kind: 'microphone' as const };
  const scene = { ...createReviewCaptionSettings(), enabled: true };
  scene.style.position = 'top';
  scene.style.margin = 0.125;
  function Phrase() {
    const [fragment, setFragment] = useState(phrase);
    return (
      <>
        <output>{JSON.stringify(fragment)}</output>
        <ReviewTextPhrase
          fragment={fragment}
          expanded
          busy={false}
          limit={10}
          onJump={vi.fn()}
          editor={{
            endTyping: vi.fn(),
            captions: scene,
            playhead: () => 0,
            split: vi.fn(),
            splitAtPlayhead: vi.fn(),
            merge: vi.fn(),
            remove: vi.fn(),
            change: (id, patch) => {
              const result = editReviewTextFragment(
                { version: 1, fragments: [fragment] },
                id,
                patch
              );
              if (result.ok) setFragment(result.document.fragments[0]!);
              return result.ok;
            },
          }}
        />
      </>
    );
  }
  await act(async () => root.render(<Phrase />));
  const group = host.querySelector<HTMLDetailsElement>('details')!;
  const groups = host.querySelectorAll('details').length;
  expect(group).not.toBeNull();
  expect(host.textContent).not.toContain(translate('gallery.videoReview.textFragmentShown'));
  expect(group.textContent).toContain(translate('gallery.videoReview.styleFamilyMode'));
  const inherit = () => phraseButton('gallery.videoReview.styleModeTrackDefault');
  const custom = () => phraseButton('gallery.videoReview.styleModeCustom');
  expect(inherit().getAttribute('aria-pressed')).toBe('true');
  expect(custom().title).toBe(translate('gallery.videoReview.styleModeCustomDescription'));
  act(() => custom().click());
  expect(custom().getAttribute('aria-pressed')).toBe('true');
  expect(inherit().title).toBe(translate('gallery.videoReview.styleModeTrackDefaultDescription'));
  let fragment = JSON.parse(host.querySelector('output')!.textContent!) as ReviewTextFragment;
  expect(fragment.style?.position).toBe('top');
  const margin = captionRange('gallery.videoReview.captionMarginTop');
  expect(margin.value).toBe('12.5');
  act(() => margin.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  act(() => margin.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', bubbles: true })));
  expect(JSON.parse(host.querySelector('output')!.textContent!).style.margin).toBe(0.5);
  expect(scene.style.margin).toBe(0.125);
  expect(captionRange('gallery.videoReview.captionSize').value).toBe('4');
  const sizeInput = host.querySelector<HTMLInputElement>(
    `input[type="text"][aria-label="${translate('gallery.videoReview.captionSize')}"]`
  )!;
  expect(sizeInput).not.toBeNull();
  act(() => {
    sizeInput.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(sizeInput, '8');
    sizeInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.activeElement).toBe(sizeInput);
  act(() => sizeInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  fragment = JSON.parse(host.querySelector('output')!.textContent!) as ReviewTextFragment;
  expect(fragment.style?.fontSize).toBe(0.08);
  expect(reviewVoiceTextStatus(fragment, snapshot)).toBe('current');
  act(() => custom().click());
  expect(JSON.parse(host.querySelector('output')!.textContent!).style.fontSize).toBe(0.08);
  act(() => phraseButton('gallery.videoReview.hideFromVideo').click());
  expect(host.querySelectorAll('details')).toHaveLength(groups - 1);
  expect(JSON.parse(host.querySelector('output')!.textContent!).showInVideo).toBe(false);
  act(() => phraseButton('gallery.videoReview.showInVideo').click());
  expect(JSON.parse(host.querySelector('output')!.textContent!).style.fontSize).toBe(0.08);
  act(() => inherit().click());
  expect(inherit().getAttribute('aria-pressed')).toBe('true');
  fragment = JSON.parse(host.querySelector('output')!.textContent!) as ReviewTextFragment;
  expect(fragment.style).toBeUndefined();
  expect(fragment.showInVideo).toBe(true);
  expect(fragment.revision).toBe(0);
  expect(fragment.timingRevision).toBe(0);
  expect(reviewVoiceTextStatus(fragment, snapshot)).toBe('current');
});

it('restores a hidden phrase from Appearance and blocks changes while busy', async () => {
  const settings = createReviewCaptionSettings();
  const fragment = { ...phrase, style: { ...settings.style, fontSize: 0.09 } };
  const change = vi.fn();
  const render = (showInVideo: boolean, disabled: boolean) =>
    act(async () =>
      root.render(
        <ReviewFragmentCaptionControls
          presentation="inline"
          fragment={{ ...fragment, showInVideo }}
          settings={settings}
          disabled={disabled}
          onChange={change}
        />
      )
    );
  const restore = () =>
    stateChoiceOption(stateChoice('gallery.videoReview.textFragmentShown'), 'on');
  await render(false, true);
  expect(restore().disabled).toBe(true);
  act(() => restore().click());
  expect(change).not.toHaveBeenCalled();
  await render(false, false);
  act(() => restore().click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ showInVideo: true });
  await render(true, true);
  expect(host.querySelector('[role="radiogroup"]')).toBeNull();
  expect(phraseButton('gallery.videoReview.styleModeTrackDefault').disabled).toBe(true);
  expect(phraseButton('gallery.videoReview.styleModeCustom').getAttribute('aria-pressed')).toBe(
    'true'
  );
  expect(host.querySelector('fieldset')!.disabled).toBe(true);
});

it('guards caption navigation and preserves ordinary timeline navigation', async () => {
  let allow = true;
  let controller!: ReturnType<typeof useReviewText>;
  const select = vi.fn(),
    seek = vi.fn(),
    pause = vi.fn(),
    setText = vi.fn();
  function Hook() {
    controller = useReviewText({
      commands: createReviewCommandFixture(() => ({ duration: 10, time: 0 }), {
        pause,
        beforeAction: (action) => {
          if (allow) action();
        },
      }),
      document: { version: 1, fragments: [phrase] },
      sourceDuration: 10,
      edits: [],
      sourceTime: 0,
      select,
      seek,
      pause,
      setText,
      beforeAction: (action) => {
        if (allow) action();
      },
    });
    return null;
  }
  await act(async () => root.render(<Hook />));
  act(() => controller.jump(phrase));
  expect(select).not.toHaveBeenCalled();
  expect(seek).toHaveBeenCalledExactlyOnceWith(0, false);
  act(() => controller.jump(phrase, true));
  expect(select).toHaveBeenCalledExactlyOnceWith(
    { kind: 'text', id: phrase.id },
    expect.objectContaining({
      position: expect.objectContaining({
        resultTime: 0,
        source: expect.objectContaining({ sourceTime: 0 }),
      }),
    })
  );
  allow = false;
  select.mockClear();
  seek.mockClear();
  pause.mockClear();
  act(() => controller.jump(phrase, true));
  expect(select).not.toHaveBeenCalled();
  expect(seek).not.toHaveBeenCalled();
  expect(pause).not.toHaveBeenCalled();
  expect(setText).not.toHaveBeenCalled();
});

it('keeps phrase selection across Text, Appearance and list view without nested controls', async () => {
  const change = vi.fn(() => true);
  const editor = {
    endTyping: vi.fn(),
    captions: createReviewCaptionSettings(),
    playhead: () => 0,
    split: vi.fn(),
    splitAtPlayhead: vi.fn(),
    merge: vi.fn(),
    remove: vi.fn(),
    change,
  };
  const render = (value: 'sections' | 'all', error: 'invalid' | null = null) =>
    act(async () =>
      root.render(
        <ReviewInspectorPresentation section="selected" selectionScope="text" value={value}>
          <ReviewTextPhrase
            fragment={phrase}
            inspector
            expanded
            busy={false}
            limit={10}
            onJump={vi.fn()}
            editor={{ ...editor, error }}
          />
        </ReviewInspectorPresentation>
      )
    );
  await render('sections');
  const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  expect(tabs.map((tab) => tab.getAttribute('aria-label') ?? tab.textContent)).toEqual([
    translate('videoEditor.effectsLibrary.objectText'),
    translate('videoEditor.effectsLibrary.objectAppearance'),
  ]);
  expect(host.querySelector('textarea')).not.toBeNull();
  expect(
    host.querySelector(`[aria-label="${translate('gallery.videoReview.speechJump')}"]`)
  ).toBeNull();
  const field = host.querySelector('textarea')!;
  act(() => {
    field.focus();
    field.setSelectionRange(1, 3);
    field.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
  });
  act(() => tabs[1]!.click());
  expect(host.querySelector('details')).toBeNull();
  expect(host.querySelector('[role="radiogroup"]')).toBeNull();
  expect(host.textContent).toContain(translate('gallery.videoReview.styleFamilyMode'));
  const inherit = phraseButton('gallery.videoReview.styleModeTrackDefault');
  expect(inherit.getAttribute('aria-pressed')).toBe('true');
  act(() => inherit.click());
  expect(change).not.toHaveBeenCalled();
  act(() => phraseButton('gallery.videoReview.styleModeCustom').click());
  expect(change).toHaveBeenCalledWith(phrase.id, { style: createReviewCaptionSettings().style });
  await render('all', 'invalid');
  expect(host.querySelectorAll('details')).toHaveLength(2);
  expect(host.querySelector('textarea')?.selectionStart).toBe(1);
  expect(host.querySelector('textarea')?.selectionEnd).toBe(3);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    translate('gallery.videoReview.textFragmentInvalid')
  );
  await render('sections', 'invalid');
  expect(host.querySelector('[role="tabpanel"]')?.getAttribute('data-section')).toBe('appearance');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  act(() => host.querySelector<HTMLButtonElement>('[role="tab"]')!.click());
  expect(host.querySelector('textarea')?.selectionStart).toBe(1);
  expect(host.querySelector('textarea')?.selectionEnd).toBe(3);
  await render('sections');
  expect(host.querySelector('[role="alert"]')).toBeNull();
});
