// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import type { DirectVoiceLine } from '../../workflows/video-review/direct-voice';
import type { LoadedReview, RemoteTake } from './use-session';
import { AiVoiceoverPanel } from './ai-voiceover-panel';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('../../workflows/ai-settings/query', () => ({
  requestAIScenarioModelSelection: async () => ({
    scenario: 'gallery-speech',
    remembered: null,
    resolution: { status: 'initial', modelId: 'model', previousSelection: null, reason: null },
    globalSystemPrompt: '',
    providers: [
      {
        id: 'provider',
        name: 'Local',
        incarnation: 'first',
        destinationBinding: 'sha256:' + 'a'.repeat(64),
        connectionType: 'openai-compatible',
      },
    ],
    models: [
      {
        id: 'model',
        providerId: 'provider',
        modelCode: 'tts',
        displayName: 'Voice',
        audio: { speech: { voiceId: 'voice', responseFormat: 'mp3' } },
      },
    ],
  }),
  rememberAIScenarioModelSelection: async () => undefined,
}));
vi.mock('../../ui/video-text/speech/profile', () => ({ SpeechSynthesisProfileFields: () => null }));
type Remote = NonNullable<LoadedReview['session']['voice']>;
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
  vi.useRealTimers();
});
async function mount() {
  const calls: string[][] = [];
  const apply = vi.fn();
  const onApplied = vi.fn();
  const takes = new Map<string, RemoteTake>();
  const cancel = vi.fn();
  const discard = vi.fn(async () => undefined);
  const remote: Remote = {
    cancel,
    discard,
    recognition: async () => null,
    async run(input, _signal, _ids, remember, progress) {
      if (!input) return;
      if (input['action'] === 'apply') {
        apply(input);
        for (const id of input['ids'] as string[]) remember({ ...takes.get(id)!, accepted: true });
        return;
      }
      const lines = input['lines'] as DirectVoiceLine[];
      calls.push(lines.map((row) => row.text));
      for (const [index, line] of lines.entries()) {
        if (index === 1 && calls.length === 1) throw Error('failed');
        const take: RemoteTake = {
          expiresAt: Date.now() + 60000,
          remote: true,
          direct: true,
          accepted: false,
          clipId: line.id,
          duration: 1,
          url: 'blob:preview',
          textSnapshot: {
            kind: 'ai',
            textId: line.id,
            text: line.text,
            revision: 0,
            timingRevision: 0,
            start: 0,
            end: 1,
            timeDomain: 'result',
            profile: { modelId: 'model', voiceId: 'voice', responseFormat: 'mp3' },
          },
        };
        takes.set(line.id, take);
        remember(take);
        progress(index + 1);
      }
    },
  };
  const { session } = createTextTakeBatchFixture(0);
  const beforeRequest = vi.fn(async () => undefined);
  const access = { session: Object.assign(session, { voice: remote }), beforeRequest };
  const voiceover = { opener: { current: null }, close: vi.fn(), requestClose: { current: null } };
  await act(async () =>
    root.render(
      <AiVoiceoverPanel
        access={access}
        voiceover={voiceover}
        placement={{ at: 2, end: 6, duration: 40 }}
        onApplied={onApplied}
      />
    )
  );
  const field = host.querySelector('textarea')!;
  const fill = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        field,
        value
      );
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const button = (key: string) =>
    host.querySelector<HTMLButtonElement>('button[aria-label="gallery.videoReview.' + key + '"]');
  const generate = () =>
    button(session.getSnapshot().autosaveEnabled ? 'aiVoiceoverGenerate' : 'textVoiceSaveStart')!;
  return {
    calls,
    apply,
    onApplied,
    cancel,
    discard,
    beforeRequest,
    field,
    fill,
    button,
    generate,
    voiceover,
  };
}
it('guards the focused draft before any transmission, including multiline and UTF-16 limits', async () => {
  const form = await mount();
  expect(document.activeElement).toBe(form.field);
  for (const text of [' \n ', '💬'.repeat(2049), 'line\n'.repeat(129)]) {
    form.fill(text);
    expect(form.field.value).toBe(text);
    expect(form.generate().disabled).toBe(true);
  }
  form.fill('💬'.repeat(2048));
  expect(form.generate().disabled).toBe(false);
  expect(form.beforeRequest).not.toHaveBeenCalled();
  expect(form.calls).toEqual([]);
  form.fill('');
  act(() => {
    form.field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(form.voiceover.close).toHaveBeenCalledOnce();
});
it('keeps ready lines on failure, retries only missing lines and preserves audio on a subtitle change', async () => {
  const form = await mount();
  form.fill('One\n\nTwo');
  await act(async () => {
    form.generate().click();
    form.generate().click();
  });
  expect(form.calls).toEqual([['One', 'Two']]);
  expect(host.querySelectorAll('audio')).toHaveLength(1);
  expect(form.button('speechApply')).toBeNull();
  await act(async () => form.generate().click());
  expect(form.calls).toEqual([['One', 'Two'], ['Two']]);
  expect(form.button('speechApply')?.disabled).toBe(false);
  act(() => form.button('aiVoiceoverSubtitles')!.click());
  expect(form.button('aiVoiceoverSubtitles')?.getAttribute('aria-checked')).toBe('true');
  expect(host.querySelectorAll('audio')).toHaveLength(2);
  form.fill('Two\nOne');
  expect(host.querySelectorAll('audio')).toHaveLength(2);
  form.fill('Two\nThree');
  expect(form.discard).toHaveBeenCalledOnce();
  expect(host.querySelectorAll('audio')).toHaveLength(1);
  expect(form.calls).toHaveLength(2);
  await act(async () => form.generate().click());
  expect(form.calls[2]).toEqual(['Three']);
});

it('keeps interval warnings visible and reuses the preview after correcting the end', async () => {
  const form = await mount();
  const end = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.aiVoiceoverEnd"]'
  )!;
  const interval = end.closest('details')!;
  const toggle = () =>
    act(() => {
      interval.querySelector('summary')!.click();
      interval.dispatchEvent(new Event('toggle'));
    });
  const changeEnd = (value: string) => {
    act(() => end.focus());
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(end, value);
      end.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => end.blur());
  };
  expect(interval.open).toBe(false);
  expect(interval.querySelector('summary')?.textContent).toContain('aiVoiceoverAvailable');
  expect(form.button('aiVoiceoverSubtitles')!.closest('details')).toBeNull();
  form.fill('First');
  await act(async () => form.generate().click());
  toggle();
  expect(interval.open).toBe(true);
  changeEnd('2.5');
  toggle();
  expect(interval.open).toBe(false);
  const warning = host.querySelector('[role="alert"]')!;
  expect(warning.textContent).toContain('aiVoiceoverShort');
  expect(warning.closest('details')).toBeNull();
  expect(form.button('speechApply')?.disabled).toBe(true);
  toggle();
  changeEnd('3.5');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(form.button('speechApply')?.disabled).toBe(false);
  changeEnd('3');
  form.fill('First\nTwo');
  expect(form.generate().disabled).toBe(true);
  expect(host.textContent).toContain('aiVoiceoverShort');
  expect(form.calls).toEqual([['First']]);
});

it('applies ordered rows in the selected interval only after the author accepts the batch', async () => {
  const form = await mount();
  form.fill('First');
  await act(async () => form.generate().click());
  act(() => form.button('aiVoiceoverSubtitles')!.click());
  expect(form.apply).not.toHaveBeenCalled();
  await act(async () => form.button('speechApply')!.click());
  expect(form.apply).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      action: 'apply',
      direct: { at: 2, end: 6, subtitles: true },
      muteSource: false,
    })
  );
  const [id] = form.apply.mock.calls[0]![0].ids as string[];
  expect(form.onApplied).toHaveBeenCalledExactlyOnceWith(id, id);
  expect(form.calls).toEqual([['First']]);
});

it('cancels while preparing a request and keeps the draft', async () => {
  const form = await mount();
  const gate = Promise.withResolvers<undefined>();
  form.beforeRequest.mockReturnValueOnce(gate.promise);
  form.fill('Keep this');
  await act(async () => form.generate().click());
  const cancel = host.querySelector<HTMLButtonElement>(
    'button[aria-label="common.actions.cancel"]'
  )!;
  act(() => cancel.click());
  await act(async () => gate.resolve(undefined));
  expect(form.cancel).toHaveBeenCalledOnce();
  expect(form.calls).toHaveLength(0);
  expect(form.field.value).toBe('Keep this');
  expect(form.generate().disabled).toBe(false);
});

it('expires unpublished audio without resending the retained text', async () => {
  vi.useFakeTimers();
  const form = await mount();
  form.fill('Keep this');
  await act(async () => form.generate().click());
  expect(host.querySelectorAll('audio')).toHaveLength(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60002);
  });
  expect(host.querySelectorAll('audio')).toHaveLength(0);
  expect(form.generate().disabled).toBe(false);
  expect(form.field.value).toBe('Keep this');
  expect(form.discard).toHaveBeenCalledOnce();
  expect(form.calls).toHaveLength(1);
});
