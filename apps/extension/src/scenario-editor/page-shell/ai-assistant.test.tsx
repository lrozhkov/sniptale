// @vitest-environment jsdom
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from './test-support/translations.test-support';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioTranslations);

import { act, useRef, useState, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createGuideProject,
  createGuideStep,
  createGuideParagraphs,
  createGuideImageBlock,
} from '../../features/scenario/project/public';
import { createTranslator } from '../../platform/i18n';
const io = vi.hoisted(() => ({
  configuration: vi.fn(),
  request: vi.fn(),
  verify: vi.fn(),
  remember: vi.fn(),
}));
vi.mock('./runtime/ai-request', async (original) => ({
  ...(await original<typeof import('./runtime/ai-request')>()),
  requestGuideAiProposal: io.request,
  verifyGuideAiBasis: io.verify,
}));
vi.mock('../../workflows/ai-settings/query', () => ({
  requestAIScenarioModelSelection: io.configuration,
  rememberAIScenarioModelSelection: io.remember,
}));
vi.mock('../../features/prompt-templates/hooks/use-prompt-templates', () => ({
  usePromptTemplates: () => ({ templates: [], isLoading: false, isMutating: false, error: null }),
}));
import { GuideAiInspector, GuideAiEntry } from './ai-assistant';
import { GuideAiStaleError, GuideAiProviderError } from './runtime/ai-request';
const project = createGuideProject('Guide');
const step = createGuideStep('Before title', 'step');
step.blocks = [{ kind: 'text', id: 'text', paragraphs: createGuideParagraphs('Before text') }];
project.items = [step];
const proposal = {
  baseRevision: 1,
  changes: [
    {
      operation: { type: 'setStepTitle', stepId: 'step', title: 'After title' },
      before: 'Before title',
      after: 'After title',
    },
    {
      operation: { type: 'setText', stepId: 'step', blockId: 'text', text: 'After text' },
      before: 'Before text',
      after: 'After text',
    },
  ],
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const change = vi.fn();
const inspectorSelector = '[data-ui="scenario-editor.ai-inspector"]';

function button(text: string) {
  const match = [...document.querySelectorAll('button')].find(
    (node) =>
      node.textContent === text ||
      node.title === text ||
      node.getAttribute('aria-label') === text ||
      (text === 'Apply selected' && node.textContent?.startsWith('Apply selected ('))
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

function scopeSelect() {
  const match = document.querySelector<HTMLButtonElement>('button[aria-label="Selection scope"]');
  if (!match) throw new Error('Missing scope select');
  return match;
}

async function chooseScope(name: string) {
  await act(async () => scopeSelect().click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (element) => element.textContent?.trim() === name
  );
  if (!option) throw new Error(`Missing scope: ${name}`);
  await act(async () => option.click());
}

function InspectorFixture({
  status = 'ready',
  ...props
}: Omit<ComponentProps<typeof GuideAiInspector>, 'open' | 'onBack' | 'onClose'> & {
  status?: string;
}) {
  const [active, setActive] = useState(false);
  const [visible, setVisible] = useState(true);
  const trigger = useRef<HTMLButtonElement>(null);
  const exit = () => {
    setActive(false);
    trigger.current?.focus();
  };
  return (
    <>
      <GuideAiEntry
        active={active && visible}
        status={status}
        triggerRef={trigger}
        onToggle={() => {
          if (active && visible) exit();
          else {
            setActive(true);
            setVisible(true);
          }
        }}
        disabled={false}
        t={props.t}
      />
      <button type="button">Canvas</button>
      {active && (
        <GuideAiInspector
          {...props}
          open={visible}
          onBack={exit}
          onClose={() => {
            setVisible(false);
            trigger.current?.focus();
          }}
        />
      )}
    </>
  );
}

async function open(
  guide = project,
  selectedBlockId: string | null = null,
  prepareProject = async () => guide
) {
  await act(async () =>
    root.render(
      <InspectorFixture
        prepareProject={prepareProject}
        project={guide}
        selectedStepId="step"
        selectedBlockId={selectedBlockId}
        disabled={false}
        onChange={change}
        onReload={async () => {}}
        t={createTranslator('en')}
      />
    )
  );
  if (!document.querySelector(inspectorSelector))
    await act(async () => button('AI assistance').click());
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetAllMocks();
  io.remember.mockResolvedValue(undefined);
  io.configuration.mockResolvedValue({
    scenario: 'scenario-edit',
    providers: [
      {
        id: 'provider',
        name: 'NeuralDeep',
        connectionType: 'neuraldeep',
        incarnation: 'one',
        destinationKind: 'external',
        createdAt: 1,
        hasStoredApiKey: true,
      },
    ],
    models: [{ id: 'model', providerId: 'provider', modelCode: 'model', displayName: 'Model' }],
    remembered: null,
    resolution: { status: 'initial', modelId: 'model', previousSelection: null, reason: null },
  });
  io.request.mockResolvedValue(proposal);
  io.verify.mockResolvedValue(1);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it('requests only explicitly, previews and applies a selected subset once, then restores focus', async () => {
  await open();
  expect(io.request).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(document.querySelector(inspectorSelector));
  await act(async () => button('Get suggestions').click());
  expect(change).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('After title');
  await act(async () =>
    document.querySelector<HTMLInputElement>('[aria-label^="Include change 1:"]')!.click()
  );
  await act(async () => {
    button('Apply selected').click();
    button('Apply selected').click();
  });
  expect(change).toHaveBeenCalledTimes(1);
  expect(change.mock.calls[0]![0].items[0]).toMatchObject({
    title: 'Before title',
    blocks: [{ paragraphs: createGuideParagraphs('After text') }],
  });
  expect(document.querySelector(inspectorSelector)).toBeNull();
  expect(document.activeElement).toBe(button('AI assistance'));
});
it('stops waiting and ignores late results without losing the request', async () => {
  let resolve: ((value: typeof proposal) => void) | undefined;
  io.request.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  await open();
  await act(async () => {
    button('Get suggestions').click();
    button('Get suggestions').click();
  });
  expect(io.request).toHaveBeenCalledTimes(1);
  await act(async () => button('Stop waiting').click());
  expect(io.request.mock.calls[0]![0].signal.aborted).toBe(true);
  await act(async () => resolve?.(proposal));
  expect(document.querySelector('textarea')).not.toBeNull();
  expect(document.body.textContent).not.toContain('After title');
  expect(change).not.toHaveBeenCalled();
});

it('keeps an active request when the panel is hidden and restores the proposal on reopen', async () => {
  let release!: () => void;
  io.request.mockReturnValueOnce(
    new Promise((resolve) => {
      release = () => resolve(proposal);
    })
  );
  await open();
  await act(async () => button('Get suggestions').click());
  await act(async () => button('Close').click());
  expect(document.querySelector(inspectorSelector)?.hasAttribute('hidden')).toBe(true);
  expect(io.request.mock.calls[0]![0].signal.aborted).toBe(false);
  await act(async () => release());
  expect(document.activeElement).toBe(button('AI assistance'));
  await act(async () => button('AI assistance').click());
  expect(document.querySelector(inspectorSelector)?.hasAttribute('hidden')).toBe(false);
  expect(document.querySelector(inspectorSelector)?.textContent).toContain('After title');
  expect(change).not.toHaveBeenCalled();
});
it('preserves proposals when the committed basis is stale and never applies them', async () => {
  await open();
  await act(async () => button('Get suggestions').click());
  io.verify.mockRejectedValue(new GuideAiStaleError());
  await act(async () => button('Apply selected').click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('changed');
  expect(change).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('After title');
});

it('disables applying a proposal immediately after the guide content changes', async () => {
  await open();
  await act(async () => button('Get suggestions').click());
  await open({ ...project, name: 'Updated on the canvas' });
  expect(button('Apply selected').disabled).toBe(true);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Edit the request');
  await act(async () => button('Edit request').click());
  expect(document.querySelector('textarea')?.value).toContain('Make the selected text');
  expect(change).not.toHaveBeenCalled();
});

it('keeps a removed block unsendable until another scope is explicitly chosen', async () => {
  await open(project, 'text');
  await open({ ...project, items: [{ ...step, blocks: [] }] }, 'text');
  expect(button('Get suggestions').disabled).toBe(true);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('original selection');
  expect(io.request).not.toHaveBeenCalled();
});
it('retries configuration failure and reports request failure without discarding input', async () => {
  io.configuration.mockRejectedValueOnce(new Error('configuration'));
  await open();
  await act(async () => button('Retry').click());
  expect(io.configuration).toHaveBeenCalledTimes(2);
  io.request.mockRejectedValue(new Error('provider'));
  const instruction = document.querySelector('textarea')!.value;
  await act(async () => button('Get suggestions').click());
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(document.querySelector('textarea')!.value).toBe(instruction);
});

it('distinguishes a pending model catalog from an empty catalog before requesting suggestions', async () => {
  const emptyCatalog = {
    scenario: 'scenario-edit',
    providers: [],
    models: [],
    remembered: null,
    resolution: { status: 'initial', modelId: null, previousSelection: null, reason: null },
  };
  let finishCatalog!: (catalog: typeof emptyCatalog) => void;
  io.configuration.mockReturnValueOnce(
    new Promise<typeof emptyCatalog>((resolve) => {
      finishCatalog = resolve;
    })
  );

  await open();
  const dialog = document.querySelector(inspectorSelector);
  const modelField = dialog?.querySelector<HTMLButtonElement>('button[data-state="loading"]');
  const t = createTranslator('en');
  expect(modelField?.disabled).toBe(true);
  expect(dialog?.textContent).not.toContain(t('scenario.editor.guideAiConfigure'));
  expect(dialog?.textContent).not.toContain(t('scenario.editor.guideAiConfigurationFailed'));

  await act(async () => finishCatalog(emptyCatalog));
  expect(modelField?.getAttribute('data-state')).toBe('empty');
  expect(modelField?.textContent).toBe(t('aiModal.modelsNotAvailable'));
  expect(dialog?.textContent).toContain(t('scenario.editor.guideAiConfigure'));
  expect(button('Get suggestions').disabled).toBe(true);
  expect(io.request).not.toHaveBeenCalled();
  expect(io.remember).not.toHaveBeenCalled();
});

it('selects steps explicitly, keeps an empty selection unsendable, and edits the request after preview', async () => {
  await open();
  await chooseScope('Choose steps');
  const checkbox = document.querySelector<HTMLInputElement>(
    '.guide-ai-step-selection input[type="checkbox"]'
  )!;
  await act(async () => checkbox.click());
  expect(button('Get suggestions').disabled).toBe(true);
  await act(async () => checkbox.click());
  await act(async () => {
    const field = document.querySelector('textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      'Shorten this step'
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const instruction = document.querySelector('textarea')!.value;
  await act(async () => button('Get suggestions').click());
  expect(io.request.mock.calls[0]![0]).toMatchObject({
    scope: { stepIds: ['step'], blockIds: [] },
    instruction,
  });
  await act(async () => button('Edit request').click());
  expect(document.querySelector('textarea')!.value).toBe(instruction);
  io.request.mockResolvedValue({ baseRevision: 1, changes: [] });
  await act(async () => button('Get suggestions').click());
  expect(document.body.textContent).toContain('No changes proposed');
  expect(button('Apply selected').disabled).toBe(true);
});
it('leaves the canvas focusable and restores the trigger on Escape from the inspector header', async () => {
  await open();
  expect(document.querySelector('[aria-modal]')).toBeNull();
  const back = button('Back to inspector');
  back.focus();
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  back.dispatchEvent(tab);
  expect(tab.defaultPrevented).toBe(false);
  button('Canvas').focus();
  expect(document.activeElement).toBe(button('Canvas'));
  expect(document.querySelector(inspectorSelector)).not.toBeNull();
  back.focus();
  await act(async () =>
    back.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );
  expect(document.querySelector(inspectorSelector)).toBeNull();
  expect(document.activeElement).toBe(button('AI assistance'));
});
it('aborts an outstanding request when the inspector is left and ignores its late completion', async () => {
  let done: ((value: typeof proposal) => void) | undefined;
  io.request.mockImplementation(
    () =>
      new Promise((resolve) => {
        done = resolve;
      })
  );
  await open();
  await act(async () => button('Get suggestions').click());
  await act(async () => button('Back to inspector').click());
  expect(io.request.mock.calls[0]![0].signal.aborted).toBe(true);
  await act(async () => done?.(proposal));
  expect(change).not.toHaveBeenCalled();
  expect(document.querySelector(inspectorSelector)).toBeNull();
});
it.each(['supported', 'unsupported', 'withdrawn'] as const)(
  'checks image input and explicit opt-in (%s)',
  async (mode) => {
    const catalog = await io.configuration();
    const configureImages = (image: 'supported' | 'unsupported') => {
      io.configuration.mockResolvedValue({
        ...catalog,
        models: catalog.models.map((model: object) => ({
          ...model,
          capabilities: {
            operations: { text: 'supported' },
            input: { image },
            output: {},
            features: {},
          },
        })),
      });
    };
    configureImages(mode === 'unsupported' ? 'unsupported' : 'supported');
    const image = createGuideImageBlock({
      id: 'image',
      assetId: 'asset',
      width: 100,
      height: 100,
      source: { kind: 'import', filename: 'image.png' },
    });
    const withImage = { ...project, items: [{ ...step, blocks: [...step.blocks, image] }] };
    const render = async (status: string) =>
      act(async () =>
        root.render(
          <InspectorFixture
            prepareProject={async () => withImage}
            project={withImage}
            status={status}
            selectedStepId="step"
            selectedBlockId="image"
            disabled={false}
            onChange={change}
            onReload={async () => {}}
            t={createTranslator('en')}
          />
        )
      );
    await render('dirty');
    expect(button('AI assistance').disabled).toBe(false);
    await render('saving');
    expect(button('AI assistance').disabled).toBe(false);
    await render('conflict');
    expect(button('AI assistance').disabled).toBe(true);
    await render('ready');
    expect(button('AI assistance').disabled).toBe(false);
    await act(async () => button('AI assistance').click());
    const frames = button('Image frames (1)');
    expect(frames.getAttribute('aria-pressed')).toBe('false');
    expect(frames.disabled).toBe(mode === 'unsupported');
    if (mode !== 'unsupported') {
      await act(async () => frames.click());
      expect(frames.getAttribute('aria-pressed')).toBe('true');
    }
    if (mode === 'withdrawn') configureImages('unsupported');
    await act(async () => button('Get suggestions').click());
    expect(io.request.mock.calls[0]![0]).toMatchObject({
      includeImages: mode === 'supported',
      scope: { stepIds: ['step'], blockIds: ['image'] },
    });
  }
);

it('previews presentation changes with inspector labels and explains layout width reset', async () => {
  io.request.mockResolvedValue({
    baseRevision: 1,
    changes: [
      {
        operation: {
          type: 'setStepParameters',
          stepId: 'step',
          parameters: {
            layout: 'comparison',
            showNumber: false,
            styleOverrides: { font: 'serif', accentColor: null },
          },
        },
        before: JSON.stringify({ layout: 'stacked', showNumber: true, styleOverrides: {} }),
        after: JSON.stringify({
          layout: 'comparison',
          showNumber: false,
          styleOverrides: { font: 'serif', accentColor: null },
        }),
      },
    ],
  });
  await open();
  await act(async () => button('Get suggestions').click());
  expect(document.body.textContent).toContain('Step layout: Comparison');
  expect(document.body.textContent).toContain('Step number: Disabled');
  expect(document.body.textContent).toContain('Font: Serif');
  expect(document.body.textContent).toContain('Layouts change block widths');
  expect(document.body.textContent).not.toContain('styleOverrides');
});

it('sends all steps in document order from a block selection and restores a custom subset', async () => {
  const second = createGuideStep('Second title', 'second');
  const guide = { ...project, items: [step, second] };
  io.request.mockResolvedValue({ baseRevision: 1, changes: [] });
  await open(guide, 'text');
  await chooseScope('Choose steps');
  await act(async () => button('Clear selection').click());
  await act(async () =>
    document.querySelector<HTMLInputElement>('[aria-label="Second title"]')!.click()
  );
  await chooseScope('Entire guide');
  expect(document.body.textContent).toContain('Selected 2 of 2');
  await chooseScope('Choose steps');
  expect(document.querySelector<HTMLInputElement>('[aria-label="Before title"]')!.checked).toBe(
    false
  );
  expect(document.querySelector<HTMLInputElement>('[aria-label="Second title"]')!.checked).toBe(
    true
  );
  await chooseScope('Entire guide');
  await act(async () => button('Get suggestions').click());
  expect(io.request.mock.calls[0]![0]).toMatchObject({
    scope: { stepIds: ['step', 'second'], blockIds: [] },
    includeImages: false,
  });
});
it('searches the selection without changing it and adds only matching steps', async () => {
  const second = createGuideStep('Second title', 'second');
  second.blocks = [{ kind: 'heading', id: 'heading', text: 'Unique content' }];
  io.request.mockResolvedValue({ baseRevision: 1, changes: [] });
  await open({ ...project, items: [step, second] });
  await chooseScope('Choose steps');
  await act(async () => {
    const field = document.querySelector<HTMLInputElement>(
      '[aria-label="Find a step or section"]'
    )!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      field,
      'Unique'
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelector('[aria-label="Before title"]')).toBeNull();
  expect(document.body.textContent).toContain('Selected 1 of 2');
  await act(async () => button('Select visible').click());
  expect(document.body.textContent).toContain('Selected 2 of 2');
  await act(async () => button('Get suggestions').click());
  expect(io.request.mock.calls[0]![0].scope).toEqual({ stepIds: ['step', 'second'], blockIds: [] });
});

it('keeps selected-only filtering reversible and freezes the picker during a request', async () => {
  let finish!: (value: { baseRevision: number; changes: [] }) => void;
  io.request.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  await open({ ...project, items: [step, createGuideStep('Second title', 'second')] });
  await chooseScope('Choose steps');
  await act(async () => button('Hide unselected items').click());
  expect(document.querySelector('[aria-label="Second title"]')).toBeNull();
  await act(async () => button('Clear selection').click());
  expect(document.body.textContent).toContain('No matching steps');
  expect(button('Get suggestions').disabled).toBe(true);
  await act(async () => button('Show all items').click());
  await act(async () => button('Select visible').click());
  await act(async () => button('Get suggestions').click());
  expect(
    document.querySelector<HTMLInputElement>('[aria-label="Find a step or section"]')!.disabled
  ).toBe(true);
  expect(
    [...document.querySelectorAll<HTMLInputElement>('.guide-ai-selection-row input')].every(
      (input) => input.disabled
    )
  ).toBe(true);
  expect(scopeSelect().disabled).toBe(true);
  expect(button('Clear selection').disabled).toBe(true);
  await act(async () => button('Stop waiting').click());
  await act(async () => finish({ baseRevision: 1, changes: [] }));
  expect(document.body.textContent).not.toContain('Choose changes to apply');
});

it('waits for the current committed draft and accepts its own timestamp acknowledgement', async () => {
  const { name, ...rest } = project;
  const committed = { name, ...rest, updatedAt: project.updatedAt + 1 };
  let release!: () => void;
  const prepare = vi.fn(
    () =>
      new Promise<typeof project>((resolve) => {
        release = () => resolve(committed);
      })
  );
  await open(project, null, prepare);
  await act(async () => {
    button('Get suggestions').click();
    button('Get suggestions').click();
  });
  expect(prepare).toHaveBeenCalledOnce();
  expect(io.request).not.toHaveBeenCalled();
  await act(async () => release());
  expect(io.request).toHaveBeenCalledWith(expect.objectContaining({ project: committed }));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await act(async () => button('Apply selected').click());
  expect(change).toHaveBeenCalledOnce();
  expect(change.mock.calls[0]![0].updatedAt).toBe(committed.updatedAt);
});

it('cancels during save preparation without dispatching a late AI request', async () => {
  let release!: () => void;
  await open(
    project,
    null,
    () =>
      new Promise((resolve) => {
        release = () => resolve(project);
      })
  );
  await act(async () => button('Get suggestions').click());
  await act(async () => button('Stop waiting').click());
  await act(async () => release());
  expect(io.request).not.toHaveBeenCalled();
  expect(document.querySelector('textarea')).not.toBeNull();
});

it('retains the instruction and does not dispatch when saving the current draft fails', async () => {
  await open(project, null, async () => {
    throw new Error('Save failed');
  });
  const instruction = document.querySelector('textarea')!.value;
  await act(async () => button('Get suggestions').click());
  expect(io.request).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(document.querySelector('textarea')!.value).toBe(instruction);
});

it('rejects a late proposal when actual draft content changed during the request', async () => {
  let release!: () => void;
  io.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve(proposal);
      })
  );
  await open();
  await act(async () => button('Get suggestions').click());
  await open({ ...project, name: 'Newer draft' });
  await act(async () => release());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('changed');
  expect(change).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain('After title');
});

it('explains a refused model preference write and preserves the previous visible choice', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(10, 20, 200, 30)
  );
  await open();
  io.remember.mockRejectedValue(new Error('Storage refused'));
  const selector = document.querySelector<HTMLButtonElement>('button[data-state="selected"]')!;
  await act(async () => selector.click());
  const menu = document.getElementById(selector.getAttribute('aria-controls')!);
  const modelOption = [...(menu?.querySelectorAll('button') ?? [])].find(
    (option) => option.textContent === 'Model'
  );
  expect(modelOption).toBeDefined();
  await act(async () => modelOption?.click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'Could not save the model selection'
  );
  expect(selector.textContent).toContain('Model');
  expect(io.request).not.toHaveBeenCalled();
});

it.each([
  ['permission-denied', 'settings.aiProviders.providerStatusDenied'],
  ['quota-exceeded', 'settings.aiProviders.providerStatusQuota'],
  ['model-unavailable', 'settings.aiProviders.providerStatusModelUnavailable'],
] as const)('explains %s while preserving input and explicit retry', async (reason, key) => {
  await open();
  const instruction = document.querySelector('textarea')!.value;
  io.request.mockRejectedValueOnce(new GuideAiProviderError(reason));
  await act(async () => button('Get suggestions').click());
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(createTranslator('en')(key));
  expect(document.querySelector('textarea')!.value).toBe(instruction);
  expect(change).not.toHaveBeenCalled();
  expect(io.request).toHaveBeenCalledTimes(1);
  expect(button('Get suggestions').disabled).toBe(false);
});

it('shows the saved unavailable model name through the Scenario session without a request', async () => {
  io.configuration.mockResolvedValue({
    scenario: 'scenario-edit',
    providers: [],
    models: [],
    remembered: {
      modelId: 'removed-model',
      modelCode: 'removed-code',
      providerId: 'provider',
      providerIncarnation: 'one',
      displayName: 'Saved Scenario model',
      selectedAt: 1,
      source: 'explicit',
    },
    resolution: {
      status: 'unavailable',
      modelId: null,
      previousSelection: null,
      reason: 'missing',
    },
  });
  await open();
  const dialog = document.querySelector(inspectorSelector);
  expect(dialog?.textContent).toContain('Saved Scenario model');
  expect(button('Get suggestions').disabled).toBe(true);
  expect(io.request).not.toHaveBeenCalled();
  expect(io.remember).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
});

it('uses shared collapsible inspector sections expanded by default and preserves request input', async () => {
  await open();
  const dialog = document.querySelector(inspectorSelector)!;
  const toggles = [
    ...dialog.querySelectorAll<HTMLButtonElement>('button.guide-inspector-disclosure'),
  ];
  expect(toggles.map((toggle) => toggle.textContent)).toEqual([
    'Selection scope',
    'What to change',
    'Request settings',
  ]);
  for (const toggle of toggles) {
    const body = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(body.hidden).toBe(false);
  }
  const textarea = dialog.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      textarea,
      'Tighten the wording'
    );
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  for (const toggle of toggles) {
    const body = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(body.hidden).toBe(true);
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(body.hidden).toBe(false);
  }
  expect(dialog.querySelector('textarea')!.value).toBe('Tighten the wording');
  expect(scopeSelect().getAttribute('aria-label')).toBe('Selection scope');
  expect(dialog.querySelector('button[data-state="selected"]')?.textContent).toContain('Model');
});
