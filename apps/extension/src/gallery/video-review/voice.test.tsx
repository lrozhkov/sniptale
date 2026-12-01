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
vi.mock('../../composition/persistence/settings', () => ({
  loadSettings: async () => ({ voiceInput: { enabled: true } }),
  subscribeToVoiceInputPreferencesChanges: () => () => undefined,
}));
vi.mock('../../composition/voice-input/session', () => ({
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
vi.mock('../../composition/voice-input/trusted-events', () => ({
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

it('clears the review draft, stops dictation, and rejects a final transcript after Clear', async () => {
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
    act(() => host.querySelector<HTMLButtonElement>('.sniptale-field-clear')!.click());
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    act(() => emit(2, 'late final'));
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    expect(harness.cancel).toHaveBeenCalledTimes(2);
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
    act(() => saveControl.focus());
    expect(document.activeElement).toBe(saveControl);
    expect(accessory.getAttribute('data-persistent')).toBe('true');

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
  const render = (annotation = draft, busy = false) =>
    act(async () =>
      root.render(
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
      )
    );
  const key = (init: KeyboardEventInit) =>
    act(() =>
      host
        .querySelector('textarea')!
        .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
    );
  harness.errorCode = 'runtime';
  try {
    await render();
    const field = host.querySelector('textarea')!;
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe(draft.text);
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
    key({ key: 'Enter', ctrlKey: true });
    expect(onSave).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();

    harness.errorCode = null;
    await render({ ...draft, text: '' });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    key({ key: 'Enter', ctrlKey: true });
    expect(onSave).not.toHaveBeenCalled();

    await render();
    key({ key: 'Escape', shiftKey: true });
    key({ key: 'Escape', isComposing: true });
    key({ key: 'Escape', repeat: true });
    key({ key: 'Process' });
    expect(onDiscard).not.toHaveBeenCalled();
    key({ key: 'Enter' });
    key({ key: 'Enter', metaKey: true, shiftKey: true });
    expect(onSave).not.toHaveBeenCalled();
    key({ key: 'Enter', metaKey: true });
    key({ key: 'Escape' });
    expect(onSave).toHaveBeenCalledOnce();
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
