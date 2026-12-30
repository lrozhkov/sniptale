// @vitest-environment jsdom
import en from '../../platform/i18n/catalogs/en.json';
import ru from '../../platform/i18n/catalogs/ru.json';
import { prepareTranslations, setLocalePreference } from '../../platform/i18n/locale/state';
import type { AppLocale } from '@sniptale/platform/i18n/config';
import * as recognitionHooks from './use-recognition';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (language: AppLocale) => Promise.resolve(catalogFixtureMessages(language)),
}));

beforeAll(async () => {
  await prepareTranslations('gallery', 'ru');
  await setLocalePreference('ru');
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

import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { editSequenceSound } from '../../features/video/review/montage/audio';
import { insertRecordingGroup } from '../../features/video/review/montage/recording-group';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { SequenceSoundSelection } from './sequence-audio';
import { SpeechAccessContext, type SpeechAccess } from './use-speech-enhancement';
import {
  addReviewTextFragment,
  createReviewTextDocument,
} from '../../features/video/review/text-document';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type {
  ReviewRecognitionJob,
  ReviewRecognitionProposal,
} from '../../workflows/video-review/recognition';
import { translate } from '../../platform/i18n';
import { AudioJobProviderError } from '../../workflows/audio-jobs/failure';
import type { AIScenarioSelection } from '../../contracts/settings/ai-catalog';
import { createReviewSpeechEditGuard } from './speech-edit-guard';
const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  run: vi.fn(),
  apply: vi.fn(),
  wasApplied: vi.fn(),
  multimodal: false,
  destination: 'a',
  remember: vi.fn(),
  remembered: null as AIScenarioSelection | null,
  catalogFailed: false,
  emptyCatalog: false,
}));
vi.mock('../../workflows/video-review/recognition', () => ({
  prepareReviewRecognition: mocks.prepare,
  runReviewRecognition: mocks.run,
  applyReviewRecognition: mocks.apply,
  reviewRecognitionWasApplied: mocks.wasApplied,
}));
vi.mock('../../workflows/ai-settings/query', () => ({
  rememberAIScenarioModelSelection: mocks.remember,
  requestAIScenarioModelSelection: async () => {
    if (mocks.catalogFailed) throw new Error('catalog unavailable');
    if (mocks.emptyCatalog) {
      return {
        models: [],
        providers: [],
        scenario: 'gallery-transcription',
        remembered: mocks.remembered,
        resolution: mocks.remembered
          ? {
              status: 'unavailable',
              modelId: null,
              previousSelection: mocks.remembered,
              reason: 'model-unavailable',
            }
          : { status: 'empty', modelId: null, previousSelection: null, reason: null },
        globalSystemPrompt: '',
      };
    }
    return {
      models: [
        {
          id: 'model',
          modelCode: 'speech-model',
          displayName: 'Model',
          providerId: 'provider',
          ...(mocks.multimodal
            ? {
                operation: 'transcription',
                audio: {
                  transcription: {
                    transport: 'audio-chat',
                    chatProtocol: 'bothub',
                    structuredOutput: 'json_schema',
                    responseFormat: 'json',
                    timestampGranularity: 'none',
                  },
                },
              }
            : {}),
        },
      ],
      providers: [
        {
          id: 'provider',
          name: 'Provider',
          connectionType: 'openai-compatible',
          incarnation: 'initial',
          destinationBinding: `sha256:${mocks.destination.repeat(64)}`,
          destinationKind: 'external',
          hasStoredApiKey: true,
          createdAt: 1,
        },
      ],
      scenario: 'gallery-transcription',
      remembered: mocks.remembered,
      resolution: mocks.remembered
        ? {
            status: 'unavailable',
            modelId: null,
            previousSelection: mocks.remembered,
            reason: 'model-unavailable',
          }
        : { status: 'initial', modelId: 'model', previousSelection: null, reason: null },
      globalSystemPrompt: '',
    };
  },
}));
vi.mock('../../features/ai/model-selector', () => ({
  AIModelSelector: (props: {
    selectedModelId: string | null;
    onSelect(id: string | null): void;
    onOpen?: () => void;
  }) => (
    <select
      aria-label="configured model"
      value={props.selectedModelId ?? ''}
      onMouseDown={props.onOpen}
      onChange={(event) => props.onSelect(event.target.value)}
    >
      <option value="" />
      <option value="model">Model</option>
    </select>
  ),
}));
import { ReviewSpeechPanel, ReviewOriginalSpeechPanel } from './speech-panel';
async function chooseField(
  key: Parameters<typeof translate>[0],
  optionKey: Parameters<typeof translate>[0]
) {
  await act(async () => {
    host.querySelector<HTMLButtonElement>(`button[aria-label="${translate(key)}"]`)!.click();
  });
  const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (entry) => entry.textContent === translate(optionKey)
  );
  if (!option) throw new Error('Missing option: ' + optionKey);
  await act(async () => option.click());
}

let root: Root | undefined;
let host: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.multimodal = false;
  mocks.destination = 'a';
  mocks.remembered = null;
  mocks.catalogFailed = false;
  mocks.emptyCatalog = false;
  mocks.remember.mockResolvedValue(undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  host.remove();
  vi.unstubAllGlobals();
});
async function mount(
  withRelated = false,
  originalSelection?: { start: number; end: number },
  onEnableAdvanced?: () => void
) {
  const advanced = createQuickEditAdvancedState();
  const clip = {
    id: 'clip',
    assetId: 'project-asset:audio',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 5,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  advanced.audio.voiceover = [clip];
  if (withRelated) {
    let related = createReviewTextDocument();
    for (const id of ['authored', 'recognized', 'unrelated']) {
      const added = addReviewTextFragment(related, { id, text: id + ' text', start: 0, end: 2 });
      if (!added.ok) throw new Error('fixture');
      related = added.document;
    }
    advanced.text = {
      ...related,
      fragments: related.fragments.map((fragment) =>
        fragment.id === 'recognized'
          ? { ...fragment, origin: { kind: 'voiceover', clipId: 'clip', start: 0, end: 2 } }
          : fragment
      ),
    };
    advanced.audio.voiceover = [
      {
        ...clip,
        textSnapshot: {
          kind: 'ai',
          textId: 'authored',
          text: 'authored text',
          revision: 0,
          timingRevision: 0,
          start: 0,
          end: 2,
          timeDomain: 'result',
        },
      },
    ];
  }
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'video',
      sourceAssetId: 'source',
      formatVersion: 1,
      revision: 1,
      source: { duration: 10, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      advanced,
      history: [],
      cursor: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  const guard = createReviewSpeechEditGuard(vi.fn());
  const job: ReviewRecognitionJob = {
    id: 'job',
    identity: 'basis',
    workspaceId: 'video',
    workspaceRevision: 1,
    geometry: 'geometry',
    documentBasis: 'document',
    target: originalSelection ? { kind: 'original' } : { kind: 'voiceover', clipId: 'clip' },
    modelId: 'model',
    approvedProviderId: 'provider',
    grouping: 'sentences-pauses',
    source: clip.assetId,
    relatedIds: ['related'],
    ranges: [{ start: 0, end: 5 }],
    chunks: [{ range: 0, start: 0, end: 5 }],
  };
  let document = createReviewTextDocument();
  for (const id of ['first', 'second']) {
    const added = addReviewTextFragment(document, {
      id,
      text: id + ' phrase',
      start: id === 'first' ? 0 : 2,
      end: id === 'first' ? 2 : 4,
    });
    if (!added.ok) throw new Error('fixture');
    document = added.document;
  }
  const proposal: ReviewRecognitionProposal = { job, document };
  mocks.prepare.mockResolvedValue(job);
  mocks.run.mockResolvedValue(proposal);
  mocks.apply.mockResolvedValue(undefined);
  mocks.wasApplied.mockResolvedValue(false);
  const onSelectText = vi.fn();
  const render = async (selection?: typeof originalSelection, sourceAudioAvailable?: boolean) =>
    act(async () =>
      root!.render(
        <ReviewSpeechPanel
          session={session}
          target={job.target}
          original={
            job.target.kind === 'original'
              ? { file: new Blob(['source']), sourceAssetId: 'source' }
              : undefined
          }
          selection={selection}
          sourceAudioAvailable={sourceAudioAvailable}
          beforeAction={(action) => action()}
          flushAdvanced={async () => undefined}
          registerSpeechFlush={guard.register}
          onSelectText={onSelectText}
          {...(onEnableAdvanced ? { onEnableAdvanced } : {})}
          sound={(applying) => (
            <button disabled={applying} data-ui="gallery.videoReview.audioInspector">
              Sound controls
            </button>
          )}
        />
      )
    );
  await render(originalSelection);
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-recognition"]')!.click()
  );
  return { session, proposal, onSelectText, render };
}
function button(label: string) {
  const found = Array.from(
    host.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button,input[type=checkbox]')
  ).find((node) => node.getAttribute('aria-label') === label);
  if (!found) throw new Error('Missing button: ' + label);
  return found;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
it('keeps selected-only intent and blocks consent when the ruler interval disappears', async () => {
  const { render } = await mount(false, { start: 1, end: 4 });
  const missing = translate('gallery.videoReview.recognitionSelectionMissing');
  await click(translate('gallery.videoReview.recognitionSelection'));
  await click(translate('gallery.videoReview.recognitionStart'));
  expect(button(translate('gallery.videoReview.speechConsentContinue')).disabled).toBe(false);
  await render();
  expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(true);
  expect(button(translate('gallery.videoReview.speechConsentContinue')).disabled).toBe(true);
  expect(host.textContent).toContain(missing);
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.run).not.toHaveBeenCalled();
  await click(translate('common.actions.cancel'));
  expect(button(translate('gallery.videoReview.recognitionStart')).disabled).toBe(true);
  expect(host.textContent).toContain(missing);
  await click(translate('gallery.videoReview.recognitionSelection'));
  expect(host.textContent).not.toContain(missing);
  await click(translate('gallery.videoReview.recognitionStart'));
  await click(translate('gallery.videoReview.speechConsentContinue'));
  expect(mocks.prepare).toHaveBeenCalledOnce();
  expect(mocks.prepare.mock.calls[0]?.[5]).not.toHaveProperty('selection');
});
it('does not reuse approval for a different ruler interval or for the whole recording', async () => {
  const { render } = await mount(false, { start: 1, end: 4 });
  const scope = translate('gallery.videoReview.recognitionSelection');
  const start = translate('gallery.videoReview.recognitionStart');
  const proceed = translate('gallery.videoReview.speechConsentContinue');
  await click(scope);
  await click(start);
  await render({ start: 2, end: 4 });
  expect(button(proceed).disabled).toBe(true);
  await click(translate('common.actions.cancel'));
  await recognize();
  expect(mocks.prepare).toHaveBeenCalledOnce();
  await click(scope);
  await click(start);
  expect(button(proceed).disabled).toBe(false);
  expect(mocks.prepare).toHaveBeenCalledOnce();
});
it('explains unavailable source audio and preserves the scope until audio returns', async () => {
  const range = { start: 1, end: 4 };
  const { render } = await mount(false, range);
  const start = translate('gallery.videoReview.recognitionStart');
  const message = translate('gallery.videoReview.originalAudioUnavailable');
  await click(translate('gallery.videoReview.recognitionSelection'));
  await render(range, false);
  expect(button(start).disabled).toBe(true);
  expect(host.textContent).toContain(message);
  await render(range, true);
  expect(host.textContent).not.toContain(message);
  expect(button(start).disabled).toBe(false);
  await click(start);
  await render(range, false);
  expect(button(translate('gallery.videoReview.speechConsentContinue')).disabled).toBe(true);
  expect(host.textContent).toContain(message);
  expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(true);
  expect(mocks.prepare).not.toHaveBeenCalled();
});
async function recognize() {
  await click(translate('gallery.videoReview.recognitionStart'));
  await click(translate('gallery.videoReview.speechConsentContinue'));
}
it('offers advanced editing after accepted source recognition as an explicit action', async () => {
  const enable = vi.fn();
  await mount(false, { start: 0, end: 1 }, enable);
  await recognize();
  expect(
    host.querySelector('[aria-label="' + translate('gallery.videoReview.advancedEditing') + '"]')
  ).toBeNull();
  await click(translate('gallery.videoReview.recognitionApply'));
  expect(enable).not.toHaveBeenCalled();
  await click(translate('gallery.videoReview.advancedEditing'));
  expect(enable).toHaveBeenCalledOnce();
});
it('disables selected clip sound controls only while Apply is in flight', async () => {
  await mount();
  await recognize();
  const sound = () => {
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-audio"]')!.click()
    );
    return host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.audioInspector"]')!;
  };
  const recognition = () =>
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-recognition"]')!.click()
    );
  expect(sound().disabled).toBe(false);
  let release!: () => void;
  mocks.apply.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
  );
  recognition();
  await click(translate('gallery.videoReview.recognitionApply'));
  expect(sound().disabled).toBe(true);
  await act(async () => release());
  expect(sound().disabled).toBe(false);
});
it('keeps ordinary audio controls and one compact model form without requesting speech on mount', async () => {
  await mount();
  expect(host.querySelector('[role="tab"][aria-controls$="-audio"]')).not.toBeNull();
  expect(button(translate('gallery.videoReview.recognitionStart'))).toBeDefined();
  expect(host.querySelector('input[type="range"]')).toBeNull();
  expect(host.querySelectorAll('[role="dialog"]')).toHaveLength(0);
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(host.querySelector('fieldset p')).toBeNull();
  expect(host.textContent).not.toContain(translate('gallery.videoReview.speechSynthesisModel'));
});
it('requires provider consent in the inspector and lets the user cancel before egress', async () => {
  await mount();
  await click(translate('gallery.videoReview.recognitionStart'));
  expect(host.textContent).toContain('Provider');
  expect(host.textContent).toContain('Model');
  expect(mocks.prepare).not.toHaveBeenCalled();
  await click(translate('common.actions.cancel'));
  expect(mocks.prepare).not.toHaveBeenCalled();
  await recognize();
  expect(mocks.prepare.mock.calls[0]?.[3]).toBe('provider');
  expect(host.querySelector('[data-ui="gallery.videoReview.recognitionResult"]')).not.toBeNull();
  expect(mocks.apply).not.toHaveBeenCalled();
  expect(host.textContent).toContain(translate('gallery.videoReview.recognitionApproximate'));
});
it('uses one expandable phrase and allows all phrases to be collapsed', async () => {
  await mount();
  await recognize();
  const rows = () =>
    Array.from(host.querySelectorAll('[data-ui="gallery.videoReview.textPhrase"]'));
  const toggle = (index: number) => {
    const node = rows()[index]?.querySelector('button[aria-expanded]');
    if (!(node instanceof HTMLButtonElement)) throw new Error('Missing phrase toggle');
    node.click();
  };
  await act(async () => toggle(0));
  expect(host.querySelectorAll('textarea')).toHaveLength(1);
  await act(async () => toggle(1));
  expect(host.querySelectorAll('textarea')).toHaveLength(1);
  expect(host.querySelector('textarea')?.value).toBe('second phrase');
  for (const section of ['audio', 'recognition']) {
    await act(async () =>
      host.querySelector<HTMLButtonElement>(`[role="tab"][aria-controls$="-${section}"]`)!.click()
    );
    if (section === 'audio') expect(rows()).toHaveLength(0);
  }
  expect(host.querySelector('textarea')?.value).toBe('second phrase');
  await act(async () => toggle(1));
  expect(host.querySelectorAll('textarea')).toHaveLength(0);
});
it('applies only on explicit acceptance and enables another recognition after acceptance', async () => {
  const { proposal } = await mount();
  await recognize();
  expect(mocks.apply).not.toHaveBeenCalled();
  const first = host.querySelector('[data-ui="gallery.videoReview.textPhrase"]')!;
  const apply = button(translate('gallery.videoReview.recognitionApply'));
  expect(apply.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  mocks.apply.mockImplementationOnce(async () => {
    const before = createQuickEditAdvancedState();
    proposal.receipt = {
      id: 'op',
      at: 1,
      target: 'advancedContent',
      before,
      after: { ...before, text: proposal.document },
    };
  });
  await click(translate('gallery.videoReview.recognitionApply'));
  expect(mocks.apply.mock.calls[0]?.[3]).toBe('add');
  expect(host.textContent).toContain(translate('gallery.videoReview.recognitionAdded'));
  expect(host.textContent).not.toContain(translate('gallery.videoReview.recognitionMode'));
  expect(button(translate('gallery.videoReview.recognitionStart')).disabled).toBe(false);
});
it('requires an explicit replacement choice and preserves a failed Apply result for retry', async () => {
  const { proposal } = await mount();
  await recognize();
  await chooseField(
    'gallery.videoReview.recognitionMode',
    'gallery.videoReview.recognitionReplace'
  );
  expect(host.textContent).toContain(translate('gallery.videoReview.recognitionReplaceHint'));
  mocks.apply.mockImplementationOnce(async () => {
    const before = createQuickEditAdvancedState();
    proposal.receipt = {
      id: 'op',
      at: 1,
      target: 'advancedContent',
      before,
      after: { ...before, text: proposal.document },
    };
    throw new Error('lost acknowledgement');
  });
  await click(translate('gallery.videoReview.recognitionApply'));
  expect(mocks.apply.mock.calls[0]?.[3]).toBe('replace');
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.textPhrase"]')).toHaveLength(2);
  expect(button(translate('gallery.videoReview.recognitionApply')).disabled).toBe(false);
  expect(button(translate('gallery.videoReview.recognitionDiscard')).disabled).toBe(true);
  expect(host.textContent).toContain(translate('gallery.videoReview.recognitionReceiptHint'));
});
async function editRecognitionPhrase() {
  const expand = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.textPhrase"] button[aria-expanded]'
  )!;
  await act(async () => expand.click());
  const field = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      'Corrected phrase'
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
it('protects edited phrases from a second recognition until Apply succeeds', async () => {
  await mount();
  await recognize();
  const start = translate('gallery.videoReview.recognitionStart');
  const apply = translate('gallery.videoReview.recognitionApply');
  const hint = translate('gallery.videoReview.recognitionPendingEdits');
  expect(button(start).disabled).toBe(false);
  await editRecognitionPhrase();
  expect(button(start).disabled).toBe(true);
  expect(host.textContent).toContain(hint);
  await click(start);
  expect(mocks.prepare).toHaveBeenCalledOnce();
  mocks.apply.mockRejectedValueOnce(new Error('save failed'));
  await click(apply);
  expect(button(start).disabled).toBe(true);
  expect(host.querySelector('textarea')?.value).toBe('Corrected phrase');
  await click(apply);
  expect(mocks.apply.mock.calls[1]?.[1]).toMatchObject({
    document: { fragments: [{ text: 'Corrected phrase' }, { text: 'second phrase' }] },
  });
  expect(button(start).disabled).toBe(false);
  expect(host.textContent).not.toContain(hint);
});
it('guards pending consent after a phrase edit and permits explicit discard', async () => {
  await mount();
  await recognize();
  mocks.destination = 'b';
  const selector = host.querySelector<HTMLSelectElement>('select[aria-label="configured model"]')!;
  await act(async () => selector.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  await act(async () => {
    selector.value = 'model';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const start = translate('gallery.videoReview.recognitionStart');
  const confirm = translate('gallery.videoReview.speechConsentContinue');
  await click(start);
  expect(button(confirm).disabled).toBe(false);
  await editRecognitionPhrase();
  expect(button(confirm).disabled).toBe(true);
  await click(confirm);
  expect(mocks.prepare).toHaveBeenCalledOnce();
  await click(translate('common.actions.cancel'));
  await click(translate('gallery.videoReview.recognitionDiscard'));
  expect(button(start).disabled).toBe(false);
  expect(mocks.apply).not.toHaveBeenCalled();
});
it('discards the disposable result without modifying canonical text', async () => {
  const { session } = await mount();
  await recognize();
  await click(translate('gallery.videoReview.recognitionDiscard'));
  expect(host.querySelector('[data-ui="gallery.videoReview.recognitionResult"]')).toBeNull();
  expect(session.getSnapshot().document.advancedContent.text).toBeUndefined();
  expect(mocks.apply).not.toHaveBeenCalled();
});
it('links both authored snapshots and recognized origins to individual canonical text', async () => {
  const { onSelectText } = await mount(true);
  expect(button('authored text')).toBeDefined();
  expect(button('recognized text')).toBeDefined();
  expect(host.querySelector('button[aria-label="unrelated text"]')).toBeNull();
  await click('recognized text');
  expect(onSelectText).toHaveBeenCalledWith('recognized');
  expect(host.querySelector('[data-ui="gallery.videoReview.textDocument"]')).toBeNull();
});

it('discloses original audio including cuts for complete and selected requests', async () => {
  await mount(false, { start: 2, end: 4 });
  expect(host.textContent).not.toContain('включая вырезанные участки');
  await click(translate('gallery.videoReview.recognitionStart'));
  expect(host.textContent).toContain('включая вырезанные участки');
  expect(host.textContent).not.toContain('без вырезанных участков');
  await click(translate('common.actions.cancel'));
  await act(async () => button(translate('gallery.videoReview.recognitionSelection')).click());
  await click(translate('gallery.videoReview.recognitionStart'));
  expect(host.textContent).toContain('включая вырезанные участки');
  expect(host.textContent).not.toContain('без вырезанных участков');
});
it('preserves the retained-audio disclosure for voice clips', async () => {
  await mount();
  expect(host.textContent).not.toContain('без вырезанных участков');
  await click(translate('gallery.videoReview.recognitionStart'));
  expect(host.textContent).toContain('без вырезанных участков');
  expect(host.textContent).not.toContain('включая вырезанные участки');
});

it('uses compact multimodal controls and captures only the chosen rewrite instructions', async () => {
  mocks.multimodal = true;
  await mount(false, { start: 0, end: 1 });
  const select = async (key: Parameters<typeof translate>[0], value: string) => {
    const labels = {
      rewrite: 'gallery.videoReview.recognitionRewrite',
      transcribe: 'gallery.videoReview.recognitionVerbatim',
      paragraph: 'gallery.videoReview.recognitionParagraphs',
      phrase: 'gallery.videoReview.recognitionPhrases',
    } as const;
    await chooseField(key, labels[value as keyof typeof labels]);
  };
  expect(host.querySelector('fieldset p')).toBeNull();
  expect(host.querySelector('textarea')).toBeNull();
  await select('gallery.videoReview.recognitionProcessingMode', 'rewrite');
  await select('gallery.videoReview.recognitionGrouping', 'paragraph');
  const textarea = host.querySelector<HTMLTextAreaElement>('textarea');
  expect(textarea).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
      textarea,
      'Make the wording concise'
    );
    textarea?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await recognize();
  expect(mocks.prepare.mock.calls[0]?.[5]).toMatchObject({
    recognition: { mode: 'rewrite', granularity: 'paragraph', prompt: 'Make the wording concise' },
  });
  await click(translate('gallery.videoReview.recognitionDiscard'));
  await select('gallery.videoReview.recognitionProcessingMode', 'transcribe');
  await select('gallery.videoReview.recognitionGrouping', 'phrase');
  expect(host.querySelector('textarea')).toBeNull();
  await click(translate('gallery.videoReview.recognitionStart'));
  expect(mocks.prepare.mock.calls[1]?.[5]).toMatchObject({
    recognition: { mode: 'transcribe', granularity: 'phrase', prompt: '' },
  });
});

it('requests distinct approval for saved instructions after an audio-only approval at the same provider', async () => {
  await mount(false, { start: 0, end: 1 });
  await recognize();
  await click(translate('gallery.videoReview.recognitionDiscard'));
  mocks.multimodal = true;
  await act(async () => {
    host
      .querySelector('select[aria-label="configured model"]')!
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  await click(translate('gallery.videoReview.recognitionStart'));
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
  expect(button(translate('gallery.videoReview.speechConsentContinue'))).toBeDefined();
  expect(host.textContent).toContain(
    translate('gallery.videoReview.speechConsentAudioInstructions').replace(
      '{provider}',
      'Provider'
    )
  );
  await click(translate('common.actions.cancel'));
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
  await recognize();
  expect(mocks.prepare).toHaveBeenCalledTimes(2);
  expect(mocks.prepare.mock.calls[1]?.[5]).toMatchObject({
    recognition: { mode: 'transcribe', granularity: 'sentence', prompt: '' },
  });
  expect(host.textContent).not.toContain(
    translate('gallery.videoReview.speechConsentAudioInstructions').replace(
      '{provider}',
      'Provider'
    )
  );
  await click(translate('gallery.videoReview.recognitionDiscard'));
  await click(translate('gallery.videoReview.recognitionStart'));
  expect(mocks.prepare).toHaveBeenCalledTimes(3);
});

it('shows preference refusal without discarding form values or preparing recognition', async () => {
  mocks.multimodal = true;
  await mount();
  await chooseField(
    'gallery.videoReview.recognitionProcessingMode',
    'gallery.videoReview.recognitionRewrite'
  );
  const draft = host.querySelector<HTMLTextAreaElement>('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
      draft,
      'Keep this instruction'
    );
    draft.dispatchEvent(new Event('input', { bubbles: true }));
  });
  mocks.remember.mockRejectedValueOnce(new Error('refused'));
  await recognize();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    translate('aiModal.modelSelectionSaveFailed')
  );
  expect(draft.value).toBe('Keep this instruction');
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.run).not.toHaveBeenCalled();
  expect(button(translate('gallery.videoReview.recognitionStart'))?.disabled).toBe(false);
});
it('requires fresh provider consent after its destination changes under the same provider ID', async () => {
  await mount();
  await recognize();
  expect(mocks.prepare).toHaveBeenCalledOnce();
  mocks.destination = 'b';
  const selector = host.querySelector<HTMLSelectElement>('select[aria-label="configured model"]')!;
  await act(async () => selector.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  await act(async () => {
    selector.value = 'model';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(translate('gallery.videoReview.recognitionStart'));
  expect(button(translate('gallery.videoReview.speechConsentContinue'))).toBeDefined();
  expect(mocks.prepare).toHaveBeenCalledOnce();
  await click(translate('gallery.videoReview.speechConsentContinue'));
  expect(mocks.prepare).toHaveBeenCalledTimes(2);
});

it.each([
  ['invalid-credential', 'settings.aiProviders.providerStatusInvalidKey'],
  ['permission-denied', 'settings.aiProviders.providerStatusDenied'],
  ['model-unavailable', 'settings.aiProviders.providerStatusModelUnavailable'],
  ['quota-exceeded', 'settings.aiProviders.providerStatusQuota'],
  ['rate-limited', 'settings.aiProviders.providerStatusRate'],
  ['network', 'settings.aiProviders.providerStatusNetwork'],
  ['timeout', 'settings.aiProviders.providerStatusTimeout'],
  ['service-error', 'settings.aiProviders.providerStatusUnavailable'],
] as const)(
  'explains %s in the mounted recognition panel without changing source',
  async (reason, key) => {
    const { session } = await mount();
    const before = structuredClone(session.getSnapshot().snapshot);
    mocks.run.mockRejectedValueOnce(new AudioJobProviderError(reason, 'provider-failed'));
    await recognize();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(translate(key));
    expect(session.getSnapshot().snapshot).toEqual(before);
    expect(mocks.apply).not.toHaveBeenCalled();
  }
);

it('shows gain and processing in Basic without starting recognition or model requests', async () => {
  const { session } = await mount();
  mocks.remember.mockClear();
  mocks.prepare.mockClear();
  const change = vi.fn();
  const processing = vi.fn();
  const recognitionHook = vi.spyOn(recognitionHooks, 'useReviewRecognition');
  await act(async () =>
    root!.render(
      <ReviewOriginalSpeechPanel
        session={session}
        original={{ file: new Blob(['source']), sourceAssetId: 'source' }}
        masterAudio={{ volume: 0.37, muted: true }}
        masterDisabled={false}
        onMasterVolumeChange={change}
        onProcessingChange={processing}
        recognitionEnabled={false}
        beforeAction={(action) => action()}
        flushAdvanced={async () => undefined}
        registerSpeechFlush={() => () => {}}
      />
    )
  );
  expect(host.textContent).toContain(translate('gallery.videoReview.volume'));
  const volume = host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.volume')}"]`
  )!;
  expect(volume.value).toBe('37');
  expect(change).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain(translate('gallery.videoReview.recognitionTitle'));
  expect(host.querySelector('[data-ui="gallery.videoReview.speechRecognition"]')).toBeNull();
  expect(host.querySelector('[data-ui="audio.processing-fields"]')).toBeNull();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-audio-effects"]')!.click()
  );
  expect(host.querySelector('[data-ui="audio.processing-fields"]')).not.toBeNull();
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(`[aria-label="${translate('audioProcessing.denoise')}"]`)!
      .click()
  );
  expect(processing).toHaveBeenCalledOnce();
  expect(processing.mock.calls[0]![0]).toMatchObject({ denoise: { enabled: true } });
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.remember).not.toHaveBeenCalled();
  expect(recognitionHook).not.toHaveBeenCalled();
  recognitionHook.mockRestore();
});

it('opens the linked microphone or its selected split without recognizing or changing the recording', async () => {
  const { session } = await mount();
  const base = sequenceFixture(10);
  const screen = base.sources[0]!;
  const grouped = insertRecordingGroup(
    {
      ...base,
      sources: [{ ...screen, recording: { id: 'screen', role: 'display', groupId: 'lesson' } }],
    },
    [
      {
        offset: 0,
        source: {
          ...screen,
          id: 'mic',
          mediaId: 'recording:mic',
          assetId: 'mic-asset',
          width: 0,
          height: 0,
          mimeType: 'audio/webm',
          recording: { id: 'voice', role: 'microphone', groupId: 'lesson' },
        },
      },
    ],
    () => 'take'
  );
  const open = vi.fn();
  const change = vi.fn();
  const { document: current, snapshot } = session.getSnapshot();
  const file = new File(['video'], 'lesson.webm');
  const show = (sequence: typeof grouped) => {
    const access: SpeechAccess = {
      resource: {
        source: snapshot.workspace.source,
        file,
        telemetry: null,
        url: 'local',
        session,
      },
      model: {
        document: { ...current, sequence },
        advanced: snapshot.workspace.advanced,
        selection: { kind: 'point', time: 0 },
        segments: [],
        playbackRange: null,
        resultDuration: 10,
        playing: false,
      },
      disabled: false,
      track: sequence.tracks[0],
      index: null,
      pause: vi.fn(),
      position: () => ({ resultTime: 0 }),
      flush: async () => undefined,
      change,
    };
    return act(async () =>
      root!.render(
        <SpeechAccessContext value={access}>
          <SequenceSoundSelection value={{ open }}>
            <ReviewOriginalSpeechPanel
              session={session}
              original={{ file, sourceAssetId: 'source' }}
              masterAudio={{ volume: 1, muted: false }}
              masterDisabled={false}
              onMasterVolumeChange={change}
              onProcessingChange={change}
              recognitionEnabled={false}
              beforeAction={(action) => action()}
              flushAdvanced={access.flush}
              registerSpeechFlush={() => () => {}}
            />
          </SequenceSoundSelection>
        </SpeechAccessContext>
      )
    );
  };
  await show(grouped);
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-audio-effects"]')!.click()
  );
  const label = translate('gallery.videoReview.enhanceSpeechMic');
  await click(label);
  expect(open).toHaveBeenCalledExactlyOnceWith(grouped.sounds[0]);
  const split = editSequenceSound(
    grouped,
    'take',
    { kind: 'split', time: 4 },
    () => 'second',
    new Set()
  );
  await show(split);
  await click(label);
  const choices = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const second = choices.find((node) => node.textContent?.includes('4.0–10.0'));
  expect(second).toBeDefined();
  await act(async () => second!.click());
  expect(open).toHaveBeenLastCalledWith(split.sounds[1]);
  expect(change).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();
});

it('renders unavailable model warning with bdi once before the recognition action row', async () => {
  mocks.remembered = {
    modelId: 'missing',
    modelCode: 'missing-code',
    providerId: 'provider',
    providerIncarnation: 'initial',
    displayName: 'Retired transcription model',
    source: 'explicit',
    selectedAt: 1,
  };
  await mount();
  const alerts = host.querySelectorAll<HTMLElement>('[role="alert"]');
  expect(alerts).toHaveLength(1);
  const warning = alerts[0]!;
  expect(warning.querySelector('bdi')?.textContent).toBe('Retired transcription model');
  expect(warning.textContent).toContain(translate('aiModal.modelSelectionUnavailable'));
  const start = button(translate('gallery.videoReview.recognitionStart'));
  expect(Boolean(warning.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
    true
  );
  expect(start.disabled).toBe(true);
});

it('retains remembered unavailable model name and refresh across rejected replacement and reload', async () => {
  mocks.remembered = {
    modelId: 'missing',
    modelCode: 'missing-code',
    providerId: 'provider',
    providerIncarnation: 'initial',
    displayName: 'Retired transcription model',
    source: 'explicit',
    selectedAt: 1,
  };
  await mount();
  const selector = host.querySelector<HTMLSelectElement>('select[aria-label="configured model"]')!;
  expect(selector.value).toBe('');
  const refreshLabel = translate('gallery.videoReview.speechReloadModels');
  const startLabel = translate('gallery.videoReview.recognitionStart');

  mocks.remember.mockRejectedValueOnce(new Error('replacement save failed'));
  await act(async () => {
    selector.value = 'model';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const saveAlerts = host.querySelectorAll<HTMLElement>('[role="alert"]');
  expect(saveAlerts).toHaveLength(1);
  expect(saveAlerts[0]?.querySelector('bdi')?.textContent).toBe('Retired transcription model');
  expect(saveAlerts[0]?.textContent).toContain(translate('aiModal.modelSelectionSaveFailed'));
  expect(button(refreshLabel).disabled).toBe(false);
  expect(button(startLabel).disabled).toBe(true);

  mocks.catalogFailed = true;
  await click(refreshLabel);
  const reloadAlerts = host.querySelectorAll<HTMLElement>('[role="alert"]');
  expect(reloadAlerts).toHaveLength(1);
  expect(reloadAlerts[0]?.querySelector('bdi')?.textContent).toBe('Retired transcription model');
  expect(reloadAlerts[0]?.textContent).toContain(translate('aiModal.modelCatalogFailed'));
  expect(button(refreshLabel).disabled).toBe(false);
  expect(button(startLabel).disabled).toBe(true);

  mocks.catalogFailed = false;
  await act(async () => {
    selector.value = 'model';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
  expect(selector.value).toBe('model');
  expect(button(startLabel).disabled).toBe(false);
});

it('hides the redundant empty selector on initial catalog failure and places retry next to the alert', async () => {
  mocks.catalogFailed = true;
  await mount();
  const reloadLabel = translate('gallery.videoReview.speechReloadModels');
  const startLabel = translate('gallery.videoReview.recognitionStart');
  const grouping = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('gallery.videoReview.recognitionGrouping')}"]`
  )!;
  expect(host.querySelector('select[aria-label="configured model"]')).toBeNull();
  const alerts = host.querySelectorAll<HTMLElement>('[role="alert"]');
  expect(alerts).toHaveLength(1);
  const alert = alerts[0]!;
  expect(alert.textContent).toContain(translate('aiModal.modelCatalogFailed'));
  const reload = button(reloadLabel);
  const start = button(startLabel);
  expect(reload.disabled).toBe(false);
  expect(reload.getAttribute('data-command-primary')).toBeNull();
  expect(start.disabled).toBe(true);
  expect(start.getAttribute('data-command-primary')).toBe('true');
  expect(Boolean(alert.compareDocumentPosition(reload) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
    true
  );
  expect(Boolean(reload.compareDocumentPosition(grouping) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
    true
  );

  mocks.catalogFailed = false;
  await click(reloadLabel);
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
  expect(
    host.querySelector<HTMLSelectElement>('select[aria-label="configured model"]')?.value
  ).toBe('model');
  expect(host.querySelector(`button[aria-label="${reloadLabel}"]`)).toBeNull();
  expect(button(startLabel).disabled).toBe(false);
});

it('shows one empty model state with an adjacent refresh button when no models are configured', async () => {
  mocks.emptyCatalog = true;
  await mount();
  const reloadLabel = translate('gallery.videoReview.speechReloadModels');
  const startLabel = translate('gallery.videoReview.recognitionStart');
  const selector = host.querySelector<HTMLSelectElement>('select[aria-label="configured model"]')!;
  const grouping = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('gallery.videoReview.recognitionGrouping')}"]`
  )!;
  expect(selector).not.toBeNull();
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
  const reload = button(reloadLabel);
  expect(reload.disabled).toBe(false);
  expect(Boolean(selector.compareDocumentPosition(reload) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
    true
  );
  expect(Boolean(reload.compareDocumentPosition(grouping) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
    true
  );
  expect(button(startLabel).disabled).toBe(true);
});

it('preserves the current model and recognition access when model refresh fails', async () => {
  await mount();
  const reloadLabel = translate('gallery.videoReview.speechReloadModels');
  const startLabel = translate('gallery.videoReview.recognitionStart');
  const selector = host.querySelector<HTMLSelectElement>('select[aria-label="configured model"]')!;
  expect(selector.value).toBe('model');

  mocks.catalogFailed = true;
  await act(async () => {
    selector.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  expect(
    host.querySelector<HTMLSelectElement>('select[aria-label="configured model"]')?.value
  ).toBe('model');
  const alerts = host.querySelectorAll<HTMLElement>('[role="alert"]');
  expect(alerts).toHaveLength(1);
  expect(alerts[0]?.textContent).toContain(translate('aiModal.modelCatalogFailed'));
  const reload = button(reloadLabel);
  const grouping = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('gallery.videoReview.recognitionGrouping')}"]`
  )!;
  expect(reload.disabled).toBe(false);
  expect(
    Boolean(alerts[0]!.compareDocumentPosition(reload) & Node.DOCUMENT_POSITION_FOLLOWING)
  ).toBe(true);
  expect(Boolean(reload.compareDocumentPosition(grouping) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
    true
  );
  expect(button(startLabel).disabled).toBe(false);
});

it('uses primary hierarchy for main actions and secondary for cancel or discard', async () => {
  await mount();
  const start = button(translate('gallery.videoReview.recognitionStart'));
  expect(start.getAttribute('data-command-primary')).toBe('true');

  await click(translate('gallery.videoReview.recognitionStart'));
  expect(
    button(translate('gallery.videoReview.speechConsentContinue')).getAttribute(
      'data-command-primary'
    )
  ).toBe('true');
  expect(
    button(translate('common.actions.cancel')).getAttribute('data-command-primary')
  ).toBeNull();

  await click(translate('gallery.videoReview.speechConsentContinue'));
  expect(
    button(translate('gallery.videoReview.recognitionApply')).getAttribute('data-command-primary')
  ).toBe('true');
  expect(
    button(translate('gallery.videoReview.recognitionDiscard')).getAttribute('data-command-primary')
  ).toBeNull();
});
