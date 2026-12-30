// @vitest-environment jsdom
import { act, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { VoiceInputServerEvent } from '@sniptale/runtime-contracts/voice-input';
import type { ReviewAnnotation } from '../../features/video/review/types';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
const harness = vi.hoisted(() => ({
  transcript: null as
    | null
    | ((event: Extract<VoiceInputServerEvent, { type: 'VOICE_INPUT_TRANSCRIPT' }>) => void),
  stop: vi.fn(),
  cancel: vi.fn(),
  pending: false,
  errorCode: null as 'runtime' | null,
  start: vi.fn(),
}));
vi.mock('../persistence/settings', () => ({
  loadSettings: async () => ({ voiceInput: { enabled: true } }),
  subscribeToVoiceInputPreferencesChanges: () => () => undefined,
}));
vi.mock('../voice-input/session', () => ({
  useVoiceInputSession: (args: { onTranscript: typeof harness.transcript }) => {
    harness.transcript = args.onTranscript;
    return {
      state: {
        active: false,
        pending: harness.pending,
        phase: 'idle',
        errorCode: harness.errorCode,
        audioLevel: 0,
      },
      actions: { start: harness.start, stop: harness.stop, cancel: harness.cancel },
    };
  },
}));
vi.mock('../voice-input/trusted-events', () => ({
  isTrustedMouseEvent: () => true,
  isTrustedPointerEvent: () => true,
}));
import { ReviewComposer } from './composer';
import { useReviewVoice } from './voice';
it('inserts only final fragments once, preserves consecutive events, and rejects late composer speech', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  let voice!: ReturnType<typeof useReviewVoice>;
  let text = '';
  function Harness({ id }: { id: string }) {
    const [value, setValue] = useState('');
    text = value;
    voice = useReviewVoice({
      annotation: { id, text: value, anchor: { kind: 'point', time: 0 } },
      textarea: useRef(null),
      onText: setValue,
    });
    return null;
  }
  const emit = (sequence: number, value: string, isFinal = true) =>
    harness.transcript?.({
      type: 'VOICE_INPUT_TRANSCRIPT',
      sessionId: 'session',
      sequence,
      text: value,
      isFinal,
      confidence: 1,
    });
  try {
    act(() => root.render(<Harness id="a" />));
    act(() => voice.start());
    act(() => {
      emit(0, 'interim', false);
      emit(1, 'One ');
      emit(1, 'duplicate');
      emit(2, 'two');
    });
    expect(text).toBe('One two');
    act(() => root.render(<Harness id="b" />));
    act(() => emit(3, 'late'));
    expect(text).toBe('One two');
    act(() => voice.stop());
    act(() => emit(4, 'after stop'));
    expect(text).toBe('One two');
    expect(harness.stop).toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('omits the clear button, stops dictation on manual clear, and rejects a late final transcript', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  harness.start.mockClear();
  harness.stop.mockClear();
  harness.cancel.mockClear();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const save = vi.fn();
  const discard = vi.fn();
  const leave = vi.fn();
  function Harness() {
    const [annotation, setAnnotation] = useState<ReviewAnnotation>({
      id: 'comment',
      text: 'Draft ',
      anchor: { kind: 'point', time: 0 },
    });
    return (
      <InspectorLayout>
        <ReviewComposer
          annotation={annotation}
          busy={false}
          onChange={setAnnotation}
          onSave={save}
          onDiscard={discard}
          onLeave={leave}
        />
      </InspectorLayout>
    );
  }
  const emit = (sequence: number, text: string) =>
    harness.transcript?.({
      type: 'VOICE_INPUT_TRANSCRIPT',
      sessionId: 'session',
      sequence,
      text,
      isFinal: true,
      confidence: 1,
    });
  try {
    await act(async () => root.render(<Harness />));
    const field = host.querySelector<HTMLTextAreaElement>('textarea')!;
    field.setSelectionRange(field.value.length, field.value.length);
    act(() =>
      host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.voice"]')!.click()
    );
    expect(harness.start).toHaveBeenCalledTimes(1);
    act(() => emit(0, 'one '));
    act(() => emit(1, 'two'));
    expect(field.value).toBe('Draft one two');
    expect(harness.stop).not.toHaveBeenCalled();
    expect(host.querySelector('.sniptale-field-clear')).toBeNull();
    const cancelsBeforeManualClear = harness.cancel.mock.calls.length;
    expect(cancelsBeforeManualClear).toBe(1);
    act(() => {
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    act(() => emit(2, 'late final'));
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    expect(harness.cancel).toHaveBeenCalledTimes(cancelsBeforeManualClear + 1);
    act(() =>
      host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.voice"]')!.click()
    );
    act(() => emit(3, 'New take'));
    expect(field.value).toBe('New take');
    expect(harness.start).toHaveBeenCalledTimes(2);
    expect(save).not.toHaveBeenCalled();
    expect(discard).not.toHaveBeenCalled();
    expect(leave).not.toHaveBeenCalled();
    const accessory = host.querySelector('.sniptale-textarea-accessory')!;
    expect(accessory.hasAttribute('data-persistent')).toBe(false);
    harness.pending = true;
    act(() => root.render(<Harness />));
    expect(accessory.getAttribute('data-persistent')).toBe('true');
    const saveControl = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.getAttribute('aria-label') === 'gallery.videoReview.save'
    )!;
    expect(saveControl.disabled).toBe(true);
    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(save).not.toHaveBeenCalled();
    harness.pending = false;
    act(() => root.render(<Harness />));
    expect(saveControl.disabled).toBe(false);
    act(() => saveControl.focus());
    expect(document.activeElement).toBe(saveControl);

    const cancels = harness.cancel.mock.calls.length;
    act(() => saveControl.click());
    expect(save).toHaveBeenCalledOnce();
    expect(discard).not.toHaveBeenCalled();
    expect(harness.cancel).toHaveBeenCalledTimes(cancels + 1);
    act(() => emit(4, 'late after save'));
    expect(field.value).toBe('New take');

    const cancelControl = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.discard"]'
    )!;
    act(() => cancelControl.click());
    expect(discard).toHaveBeenCalledOnce();
    expect(harness.cancel).toHaveBeenCalledTimes(cancels + 2);
  } finally {
    harness.pending = false;
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('preserves a pending review insertion after Stop and drops it on Cancel', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  harness.start.mockClear();
  harness.cancel.mockClear();
  let voice!: ReturnType<typeof useReviewVoice>;
  let text = '';
  const root = createRoot(document.createElement('div'));
  function Harness() {
    const [value, setValue] = useState('Draft ');
    text = value;
    voice = useReviewVoice({
      annotation: { id: 'a', text: value, anchor: { kind: 'point', time: 0 } },
      textarea: useRef(null),
      onText: setValue,
    });
    return null;
  }
  const emit = (sequence: number, text: string) =>
    harness.transcript?.({
      type: 'VOICE_INPUT_TRANSCRIPT',
      sessionId: 'session',
      confidence: null,
      isFinal: true,
      sequence,
      text,
    });
  try {
    act(() => root.render(<Harness />));
    act(() => voice.start());
    act(() => voice.stop());
    harness.pending = true;
    act(() => root.render(<Harness />));
    act(() => voice.start());
    act(() => emit(1, 'final'));
    expect(text).toBe('Draft final');
    expect(harness.start).toHaveBeenCalledOnce();
    act(() => voice.cancel());
    act(() => emit(2, 'late'));
    expect(text).toBe('Draft final');
  } finally {
    harness.pending = false;
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps a failed dictation draft editable and applies only deliberate shortcuts', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const draft: ReviewAnnotation = {
    id: 'note',
    text: 'Keep my note',
    anchor: { kind: 'range', start: 1, end: 2 },
    region: { x: 0.1, y: 0.1, width: 0.4, height: 0.4 },
  };
  const onSave = vi.fn();
  const onDiscard = vi.fn();
  const onChange = vi.fn();
  const onLeave = vi.fn();
  const parentKeyDown = vi.fn();
  const render = (annotation = draft, busy = false) =>
    act(async () =>
      root.render(
        <div onKeyDown={parentKeyDown}>
          <InspectorLayout>
            <ReviewComposer
              annotation={annotation}
              busy={busy}
              focusVersion={1}
              notice="Previous action refused"
              onSave={onSave}
              onDiscard={onDiscard}
              onChange={onChange}
              onLeave={onLeave}
            />
          </InspectorLayout>
        </div>
      )
    );
  const key = (init: KeyboardEventInit, target: HTMLElement = host.querySelector('textarea')!) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    act(() => target.dispatchEvent(event));
    return event;
  };
  harness.errorCode = 'runtime';
  try {
    await render();
    const field = host.querySelector('textarea')!;
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe(draft.text);
    expect(host.querySelector('.sniptale-field-clear')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.className).toContain(
      'text-[var(--sniptale-color-danger)]'
    );
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Previous action refused');
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.removeRegion"]')!
        .click()
    );
    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty('region');

    await render(draft, true);
    key({ key: 'Escape' });
    const busyEnter = key({ key: 'Enter' });
    key({ key: 'Enter', ctrlKey: true });
    expect(busyEnter.defaultPrevented).toBe(true);
    expect(onSave).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();

    harness.errorCode = null;
    await render({ ...draft, text: '   ' });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    const emptyEnter = key({ key: 'Enter' });
    key({ key: 'Enter', ctrlKey: true });
    expect(emptyEnter.defaultPrevented).toBe(true);
    expect(onSave).not.toHaveBeenCalled();

    await render();
    parentKeyDown.mockClear();
    key({ key: 'Escape', shiftKey: true });
    key({ key: 'Escape', isComposing: true });
    key({ key: 'Escape', repeat: true });
    key({ key: 'Process' });
    expect(onDiscard).not.toHaveBeenCalled();
    const shiftEnter = key({ key: 'Enter', shiftKey: true });
    expect(shiftEnter.defaultPrevented).toBe(false);
    const composingEnter = key({ key: 'Enter', isComposing: true });
    expect(composingEnter.defaultPrevented).toBe(false);
    const repeatEnter = key({ key: 'Enter', repeat: true });
    expect(repeatEnter.defaultPrevented).toBe(true);
    key({ key: 'Enter', altKey: true });
    key({ key: 'Enter', metaKey: true, shiftKey: true });
    const discardButton = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.discard"]'
    )!;
    const buttonEnter = key({ key: 'Enter' }, discardButton);
    expect(buttonEnter.defaultPrevented).toBe(false);
    expect(onSave).not.toHaveBeenCalled();

    parentKeyDown.mockClear();
    const enterSave = key({ key: 'Enter' });
    expect(enterSave.defaultPrevented).toBe(true);
    expect(parentKeyDown).not.toHaveBeenCalled();
    expect(onSave).toHaveBeenCalledTimes(1);

    key({ key: 'Enter', metaKey: true });
    expect(onSave).toHaveBeenCalledTimes(2);
    key({ key: 'Escape' });
    expect(onDiscard).toHaveBeenCalledOnce();

    const stage = document.createElement('button');
    stage.dataset['ui'] = 'gallery.videoReview.stage';
    const outside = document.createElement('button');
    host.append(stage, outside);
    act(() => field.focus());
    act(() => stage.focus());
    expect(onLeave).not.toHaveBeenCalled();
    act(() => field.focus());
    act(() => outside.focus());
    expect(onLeave).toHaveBeenCalledOnce();
  } finally {
    harness.errorCode = null;
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('renders inline composer header, deterministically auto-sized textarea, and footer tools', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const supports = vi.fn(() => true);
  vi.stubGlobal('CSS', { supports });
  const resize = {
    callback: null as ResizeObserverCallback | null,
    target: null as Element | null,
  };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize.callback = callback;
      }
      observe(target: Element) {
        resize.target = target;
      }
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  host.className = 'review-inspector-scroll';
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  const render = (annotation: ReviewAnnotation) =>
    act(async () =>
      root.render(
        <InspectorLayout>
          <ReviewComposer
            annotation={annotation}
            busy={false}
            onChange={onChange}
            onSave={vi.fn()}
            onDiscard={vi.fn()}
          />
        </InspectorLayout>
      )
    );
  try {
    await render({
      id: 'n-range',
      text: 'Line one\nLine two',
      anchor: { kind: 'range', start: 1.5, end: 4 },
    });
    expect(host.querySelector('.sniptale-parameter-row')).toBeNull();
    expect(
      host.querySelector('.review-note-header .review-note-timestamp-static')?.textContent
    ).toBe('1.5–4.0');
    const composer = host.querySelector<HTMLElement>('section.review-composer')!;
    const field = host.querySelector<HTMLTextAreaElement>('textarea.review-note-editor')!;
    expect(field).not.toBeNull();
    expect(resize.target).toBe(composer);
    expect(field.rows).toBe(1);
    expect(field.maxLength).toBe(100_000);
    expect(field.getAttribute('aria-label')).toBe('gallery.videoReview.commentText');
    const footer = host.querySelector('.review-composer-footer')!;
    expect(
      footer.querySelector('.review-composer-tools [data-ui="gallery.videoReview.voice"]')
    ).not.toBeNull();
    expect(footer.querySelector('.review-composer-tools .sniptale-field-clear')).toBeNull();
    expect(
      footer.querySelector('.review-composer-actions [aria-label="gallery.videoReview.discard"]')
    ).not.toBeNull();
    expect(
      footer.querySelector('.review-composer-actions [aria-label="gallery.videoReview.save"]')
    ).not.toBeNull();

    // One authoritative scrollHeight measurement applies across all browsers without CSS.supports branching.
    let measuredScrollHeight = 54;
    let measureCount = 0;
    const heightsAtMeasure: string[] = [];
    Object.defineProperty(field, 'scrollHeight', {
      configurable: true,
      get() {
        measureCount++;
        heightsAtMeasure.push(field.style.height);
        return measuredScrollHeight;
      },
    });
    field.style.minHeight = '18px';
    field.style.maxHeight = '224px';
    host.scrollTop = 120;

    await render({
      id: 'n-range',
      text: 'Line one\nLine two\nLine three',
      anchor: { kind: 'range', start: 1.5, end: 4 },
    });
    expect(supports).not.toHaveBeenCalled();
    expect(heightsAtMeasure[heightsAtMeasure.length - 1]).toBe('0px');
    expect(field.style.height).toBe('54px');
    expect(host.scrollTop).toBe(120);

    // Clamps to max-height when content exceeds the cap.
    measuredScrollHeight = 360;
    await render({
      id: 'n-range',
      text: 'Long\n'.repeat(20),
      anchor: { kind: 'range', start: 1.5, end: 4 },
    });
    expect(field.style.height).toBe('224px');

    // Width changes on the composer remeasure; height-only notifications do not loop.
    measuredScrollHeight = 72;
    const beforeWidthResize = measureCount;
    act(() => {
      resize.callback?.(
        [
          {
            contentBoxSize: [{ inlineSize: 220, blockSize: 166 }],
          } as unknown as ResizeObserverEntry,
        ],
        {} as ResizeObserver
      );
    });
    expect(measureCount).toBe(beforeWidthResize + 1);
    expect(field.style.height).toBe('72px');

    const beforeHeightOnly = measureCount;
    act(() => {
      resize.callback?.(
        [
          {
            contentBoxSize: [{ inlineSize: 220, blockSize: 200 }],
          } as unknown as ResizeObserverEntry,
        ],
        {} as ResizeObserver
      );
    });
    expect(measureCount).toBe(beforeHeightOnly);

    // Empty new notes respect min-height (36px).
    field.style.minHeight = '36px';
    measuredScrollHeight = 18;
    await render({
      id: 'n-general',
      text: '',
      anchor: { kind: 'project' },
    });
    expect(field.style.height).toBe('36px');
    expect(host.querySelector('.review-note-header .review-note-anchor-label')?.textContent).toBe(
      'gallery.videoReview.generalNote'
    );
    expect(host.querySelector('.review-composer-tools .sniptale-field-clear')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
