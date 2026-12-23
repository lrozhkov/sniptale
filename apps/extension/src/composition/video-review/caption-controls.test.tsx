// @vitest-environment jsdom
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewCaptionSceneControls } from './caption-controls';
import { ReviewTextPhrase } from './speech-phrase';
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
  const size = host.querySelector<HTMLInputElement>(
    '[data-ui="shared.ui.compact-inspector.numeric-dial"] input[type="range"]'
  );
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
  expect(host.querySelectorAll('[role="radiogroup"]')).toHaveLength(2);
  const shown = () => stateChoice('gallery.videoReview.textFragmentShown');
  const inherit = () => stateChoice('gallery.videoReview.captionInherit');
  expect(stateChoiceOption(shown(), 'on').getAttribute('aria-checked')).toBe('true');
  expect(stateChoiceOption(inherit(), 'on').getAttribute('aria-checked')).toBe('true');
  act(() => stateChoiceOption(inherit(), 'off').click());
  expect(stateChoiceOption(inherit(), 'off').getAttribute('aria-checked')).toBe('true');
  let fragment = JSON.parse(host.querySelector('output')!.textContent!) as ReviewTextFragment;
  expect(fragment.style?.position).toBe('top');
  const size = host.querySelector('fieldset [data-ui="shared.ui.compact-inspector.numeric-dial"]')!;
  expect(size.querySelector<HTMLInputElement>('input[type="range"]')?.value).toBe('4');
  const sizeInput = size.querySelector<HTMLInputElement>(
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
  act(() => stateChoiceOption(inherit(), 'on').click());
  expect(stateChoiceOption(inherit(), 'on').getAttribute('aria-checked')).toBe('true');
  fragment = JSON.parse(host.querySelector('output')!.textContent!) as ReviewTextFragment;
  expect(fragment.style).toBeUndefined();
  act(() => stateChoiceOption(shown(), 'off').click());
  expect(stateChoiceOption(shown(), 'off').getAttribute('aria-checked')).toBe('true');
  fragment = JSON.parse(host.querySelector('output')!.textContent!) as ReviewTextFragment;
  expect(fragment.showInVideo).toBe(false);
  expect(host.querySelectorAll('details')).toHaveLength(groups - 1);
  expect(fragment.revision).toBe(0);
  expect(fragment.timingRevision).toBe(0);
  expect(reviewVoiceTextStatus(fragment, snapshot)).toBe('current');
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

it('uses Text then Appearance without interval or nested style disclosure', async () => {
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
  await act(async () =>
    root.render(
      <ReviewTextPhrase
        fragment={phrase}
        inspector
        expanded
        busy={false}
        limit={10}
        onJump={vi.fn()}
        editor={editor}
      />
    )
  );
  const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  expect(tabs.map((tab) => tab.getAttribute('aria-label') ?? tab.textContent)).toEqual([
    translate('videoEditor.effectsLibrary.objectText'),
    translate('videoEditor.effectsLibrary.objectAppearance'),
  ]);
  expect(host.querySelector('textarea')).not.toBeNull();
  expect(
    host.querySelector(`[aria-label="${translate('gallery.videoReview.speechJump')}"]`)
  ).toBeNull();
  act(() => tabs[1]!.click());
  expect(host.querySelector('details')).toBeNull();
  expect(host.querySelectorAll('[role="radiogroup"]')).toHaveLength(2);
  expect(
    stateChoiceOption(stateChoice('gallery.videoReview.textFragmentShown'), 'on').getAttribute(
      'aria-checked'
    )
  ).toBe('true');
  const inherit = stateChoice('gallery.videoReview.captionInherit');
  expect(stateChoiceOption(inherit, 'on').getAttribute('aria-checked')).toBe('true');
  act(() => stateChoiceOption(inherit, 'off').click());
  expect(change).toHaveBeenCalledWith(phrase.id, { style: createReviewCaptionSettings().style });
});
