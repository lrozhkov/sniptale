// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import type { ReviewSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { ReviewSequenceContext } from './use-sequence';
import { detachSequenceSound } from '../../features/video/review/montage/audio';
import { splitAt } from '../../features/video/review/montage/clips';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createDefaultQuickEditCursorAppearance } from '../../features/video/review/advanced/cursor-appearance';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import type { AudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import type { LibraryOption } from './tool-template-audio';
import type { ReviewAudioAuditionSource } from './audio-preset-drawer';
import type { SavedToolTemplate } from './tool-template-catalog';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import {
  applyReviewTextTemplate,
  reviewBuiltinTextTemplates,
} from '../../features/video/review/annotation-effects/text-templates';
import type { ReviewDocument, ReviewOperation } from '../../features/video/review/types';
import { prepareTranslations, translate, type AppLocale } from '../../platform/i18n';
import { catalogFixtureMessages } from '../../platform/i18n/catalog-fixture.test-support';
import { createReviewInspectorTrackView } from './inspector-navigation';
import { InspectorDisclosurePreferences } from '../inspector-disclosures/state';
import { createInspectorDisclosureStore } from '../persistence/inspector-disclosures/store';
import { ReviewPresetDrawerHost } from './preset-drawer';
import { createTemplateMemory } from './use-tool-templates';
import { ReviewToolTemplates } from './tool-templates';
import { groupLabel, label, toolLabel, toolTitle } from './tool-template-labels';
import type { TemplateSelection } from './tool-template-selection';
import type { TemplatePreview } from './tool-template-preview';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: AppLocale) => catalogFixtureMessages(locale),
}));
beforeAll(async () => {
  await prepareTranslations('gallery', 'en');
});

const audition = vi.hoisted(() => ({ listen: vi.fn(), stop: vi.fn() }));
vi.mock('./audio-preset-drawer', () => ({
  useReviewAudioExamples(props: {
    audition: ReviewAudioAuditionSource | undefined;
    prepare(option: LibraryOption): AudioProcessing | null;
  }) {
    return {
      stop: audition.stop,
      render: (option: LibraryOption) => (
        <button
          type="button"
          className="audition"
          onClick={() =>
            props.audition &&
            audition.listen(
              props.audition.asset,
              props.audition.start(),
              props.audition.end,
              props.prepare(option)
            )
          }
        >
          {option.label}
        </button>
      ),
    };
  },
}));

const catalog = vi.hoisted(() => ({
  records: [] as SavedToolTemplate[],
  status: 'ready',
  disabledAudioIds: [],
  defaultAudioId: null as string | null,
  busy: false,
  reload: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('./tool-template-catalog', () => ({ useToolTemplateCatalog: () => catalog }));
vi.mock('../../workflows/fonts/prepare', () => ({ prepareLibraryFonts: async () => {} }));

const clean = reviewBuiltinTextTemplates.clean;
const marker = reviewBuiltinTextTemplates.marker;
function project(): ReviewDocument {
  const textClips = ['a', 'b', 'c'].map((id, i) =>
    applyReviewTextTemplate(
      createReviewAnnotationTextClip(id, 'Title ' + id, i, i + 1, i),
      i ? clean : marker
    )
  );
  return {
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      annotationEffects: {
        enabled: true,
        instances: [],
        textClips,
        shapeClips: [{ ...createReviewRectangle(0, 3, 5), id: 'arrow' }],
      },
    },
    edits: [],
    annotations: [],
    canvasComments: [],
  };
}

const disposables = new Set<() => void>();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  catalog.status = 'ready';
  catalog.records = [];
  catalog.defaultAudioId = null;
  vi.clearAllMocks();
});
afterEach(() => {
  for (const dispose of disposables) dispose();
  disposables.clear();
  vi.unstubAllGlobals();
});

const active = (id: string) => ({ kind: 'annotation-effect' as const, id });
async function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const header = document.createElement('div');
  const canvas = document.createElement('div');
  const watermark = document.createElement('div');
  host.append(header, canvas, watermark);
  const root = createRoot(header);
  const store = createInspectorDisclosureStore({
    get: async () => ({}),
    set: async () => undefined,
  });
  const renderInspector = (children: ReactNode) =>
    root.render(
      <InspectorDisclosurePreferences scope="gallery:inspector" store={store}>
        {children}
      </InspectorDisclosurePreferences>
    );
  const basis = project();
  const execution: { current?: ReviewSequenceExecution } = {};
  const memory = createTemplateMemory();
  const view = createReviewInspectorTrackView();
  const projectView = createReviewInspectorTrackView(undefined, true);
  const original: { current: ReviewAudioAuditionSource | undefined } = {
    current: { asset: new Blob(['A']), start: () => 0 },
  };
  const pending: { content?: ReviewDocument['advancedContent'] } = {};
  const flush = vi.fn(async () => {
    if (pending.content) basis.advancedContent = pending.content;
    delete pending.content;
  });
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const commit = vi.fn(async (_operation: ReviewOperation) => {});
  const preview = vi.fn((_draft: TemplatePreview | null) => {});
  const session = {
    getSnapshot: () => ({ document: basis, snapshot: { workspace: { advanced } } }),
    commit,
  };
  const onMessage = vi.fn();
  const render = async (
    selection: TemplateSelection,
    track?: 'originalAudio' | 'voiceover' | 'music' | 'cursorMotion' | 'source',
    panel?: 'project' | 'style'
  ) => {
    await act(async () =>
      renderInspector(
        <ReviewPresetDrawerHost scope={JSON.stringify(selection)}>
          <ReviewSequenceContext value={execution.current}>
            <ReviewToolTemplates
              workspace="work"
              basis={basis}
              ui={advanced.ui}
              selection={selection}
              memory={memory}
              busy={false}
              track={track ?? 'annotationEffects'}
              view={view}
              projectView={projectView}
              projectMenus={{ canvas, watermark }}
              shown={panel === 'project' ? 'preview' : track ? 'track' : 'selected'}
              styleLane={panel === 'style'}
              sequenceItem={false}
              readCurrentContent={() => pending.content ?? basis.advancedContent}
              original={original.current}
              commands={{
                session,
                run: (action) => action(),
                flush,
                canStart: () => true,
              }}
              onMessage={onMessage}
              onPreview={preview}
            />
          </ReviewSequenceContext>
        </ReviewPresetDrawerHost>
      )
    );
  };
  disposables.add(() => {
    act(() => root.unmount());
    host.remove();
  });
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
  const trigger = () => button('[data-ui="gallery.videoReview.templateMenuTrigger"]');
  const menu = () => host.querySelector<HTMLElement>('.review-template-menu')!;
  const command = (name: string) =>
    [...menu().querySelectorAll('button')].find((item) => item.textContent?.includes(name))!;
  const click = async (element: HTMLElement) => {
    await act(async () => element.click());
  };
  await render({ active: active('a') });
  return {
    host,
    render,
    click,
    button,
    command,
    menu,
    trigger,
    basis,
    execution,
    commit,
    preview,
    memory,
    original,
    view,
    projectView,
    canvas,
    watermark,
    showAll: (all: boolean) =>
      act(() => store.set(JSON.stringify(['gallery:inspector', 'show-all']), all)),
    pending,
    flush,
    onMessage,
  };
}

it('opens by keyboard, restores focus, and reapplying a checked choice writes nothing', async () => {
  const { host, trigger, button, click, commit } = await mount();
  const key = (node: Element, value: string) =>
    act(() => {
      node.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: value, cancelable: true })
      );
    });
  expect(trigger().getAttribute('aria-label')).toContain(toolTitle('text'));
  key(trigger(), 'ArrowDown');
  expect(document.activeElement).toBe(button('[role="menuitemradio"]'));
  expect(host.querySelectorAll('[role="menuitemradio"]')).toHaveLength(2);
  key(document.activeElement!, 'Escape');
  expect(document.activeElement).toBe(trigger());
  await click(trigger());
  await click(button('[aria-checked="true"]'));
  expect(commit).not.toHaveBeenCalled();
  await click(trigger());
  await click(button('[aria-checked="false"]'));
  expect(commit).toHaveBeenCalledTimes(1);
});

it('freezes settings independently and confirms only included mixed selection targets', async () => {
  const {
    render,
    click,
    trigger,
    command,
    menu,
    button,
    host,
    basis,
    commit,
    preview,
    onMessage,
    memory,
  } = await mount();
  await click(trigger());
  await click(command(label('copy')));
  expect(onMessage).toHaveBeenCalledWith(label('copied'));
  expect(memory.copy?.name).toBe(toolLabel('text'));
  expect(JSON.stringify(memory.copy)).not.toContain('Title a');
  basis.advancedContent.annotationEffects!.textClips![0]!.color = '#224466';
  await render({ active: active('b'), graphics: ['b', 'c', 'arrow'] });
  await click(trigger());
  expect(menu().textContent).not.toContain(label('copy'));
  expect(command(toolLabel('text')).textContent).toContain('2');
  await click(command(toolLabel('shape')));
  expect(command(label('all'))).toBeDefined();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });
  await click(command(label('pasteType').replace('{tool}', toolLabel('text'))));
  expect(commit).not.toHaveBeenCalled();
  expect(host.querySelector('.review-template-form')?.textContent).not.toContain('Title a');
  const submit = button('.review-preset-footer-apply');
  expect(submit.textContent).toContain('2');
  expect(host.querySelectorAll('[data-outcome="other"]')).toHaveLength(1);
  expect(preview.mock.calls.at(-1)?.[0]?.after.annotationEffects?.textClips?.[1]?.color).toBe(
    marker.color
  );
  await click(host.querySelectorAll<HTMLInputElement>('[data-outcome="changed"] input')[1]!);
  expect(submit.textContent).toContain('1');
  await click(submit);
  expect(commit).toHaveBeenCalledTimes(1);
  const step = commit.mock.calls[0]![0];
  expect(step.target).toBe('advancedContent');
  if (step.target !== 'advancedContent') throw Error('Wrong history owner');
  const recipients = step.after.annotationEffects!.textClips!;
  expect(recipients[1]).toMatchObject({ text: 'Title b', color: marker.color, start: 1 });
  expect(recipients[2]).toEqual(basis.advancedContent.annotationEffects!.textClips![2]);
  expect(preview.mock.calls.at(-1)?.[0]).toBeNull();
});

it('starts with no other recipients and drops the preview when a different object becomes active', async () => {
  const { render, click, trigger, command, button, host, commit, preview, memory } = await mount();
  await click(trigger());
  const recipients = () => host.querySelector<HTMLDetailsElement>('.review-template-form details')!;
  await click(command(label('others')));
  expect(recipients().open).toBe(true);
  await click(recipients().querySelector('summary')!);
  await click(button('.review-detail-back'));
  await click(trigger());
  await click(command(label('others')));
  expect(recipients().open).toBe(false);
  await click(recipients().querySelector('summary')!);
  expect(button('.review-preset-footer-apply').disabled).toBe(true);
  expect(host.querySelectorAll('[data-outcome="excluded"]')).toHaveLength(2);
  await click(button('.review-template-scope button:last-child'));
  expect(button('.review-preset-footer-apply').disabled).toBe(false);
  await render({ active: active('c') });
  expect(host.querySelector('.review-template-form')).toBeNull();
  expect(preview.mock.calls.at(-1)?.[0]).toBeNull();
  expect(commit).not.toHaveBeenCalled();
  expect(memory.copy).toBeUndefined();
});

it('does not let a catalog double click bypass batch confirmation and supports cancel', async () => {
  const { render, click, trigger, command, button, commit, preview } = await mount();
  await render({ active: active('b'), timeline: ['annotation:b', 'annotation:c'] });
  await click(trigger());
  await click(command(label('all')));
  const option = button('[data-preset-value="marker"]');
  await click(option);
  await act(async () => {
    option.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  expect(commit).not.toHaveBeenCalled();
  expect(button('.review-preset-footer-apply').textContent).toContain('2');
  await click(button('.review-preset-back'));
  expect(preview.mock.calls.at(-1)?.[0]).toBeNull();
  expect(commit).not.toHaveBeenCalled();
});

it('restores a partial transfer after cancelling deletion only for the same revision', async () => {
  const personal: SavedToolTemplate = {
    id: 'tool:personal',
    revision: 'r1',
    name: 'Title',
    snapshot: {
      tool: 'text',
      version: 1,
      groups: { font: { fontSize: 0.1 }, paint: { color: '#224466' } },
    },
  };
  catalog.records = [personal];
  const { render, click, trigger, command, host, button, commit, preview } = await mount();
  const selection = { active: active('b'), graphics: ['b', 'c'] };
  await render(selection);
  await click(trigger());
  await click(command(label('all')));
  const card = () => button('[data-preset-value="tool:personal"]');
  const remove = async () => {
    await click(button('.review-template-manage > button'));
    await click(button('.review-template-manage [role="group"] button:last-child'));
  };
  await click(card());
  const groups = host.querySelectorAll<HTMLElement>('.review-template-confirm details summary');
  await click(groups[0]!);
  await click(host.querySelector<HTMLInputElement>('[data-outcome="changed"] input')!);
  await click(groups[1]!);
  const font = () =>
    host.querySelector<HTMLInputElement>(`input[aria-label="${groupLabel('font')}"]`)!;
  await click(font());
  await remove();
  await click(button('.review-detail-back'));
  expect(font().checked).toBe(false);
  expect(host.querySelectorAll('[data-outcome="excluded"]')).toHaveLength(1);
  expect(button('.review-preset-footer-apply').textContent).toContain('1');
  const clips = preview.mock.calls.at(-1)?.[0]?.after.annotationEffects?.textClips;
  expect(clips?.[1]?.color).toBe(clean.color);
  expect(clips?.[2]).toMatchObject({ color: '#224466', fontSize: clean.fontSize });

  await remove();
  catalog.records = [{ ...personal, revision: 'r2' }];
  await render(selection);
  await click(button('.review-detail-back'));
  expect(card().getAttribute('aria-pressed')).toBe('false');
  expect(button('.review-preset-footer-apply').disabled).toBe(true);
  expect(preview.mock.calls.at(-1)?.[0]).toBeNull();
  await click(card());
  expect(host.querySelectorAll('[data-outcome="excluded"]')).toHaveLength(1);
  expect(catalog.remove).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
});

it('cancels the save form from the name field and restores focus to the bookmark', async () => {
  const { click, trigger, command, host, commit } = await mount();
  await click(trigger());
  await click(command(translate('gallery.videoReview.annotationTextTemplateSave')));
  const input = host.querySelector<HTMLInputElement>('.review-template-form input')!;
  expect(host.querySelector('.review-detail-back')?.getAttribute('aria-label')).toBe(label('back'));
  expect(input.getAttribute('aria-required')).toBe('true');
  expect(document.activeElement).toBe(input);
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
  });
  expect(host.querySelector('.review-template-form')).toBeNull();
  expect(document.activeElement).toBe(trigger());
  expect(catalog.create).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
});

it('identifies clip style recipients by track and start time after omitting the source', async () => {
  const { click, trigger, command, host, render, basis, commit } = await mount();
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const [first, rest] = splitAt(track.clips[0]!, 2, () => 'a2');
  const [second, third] = splitAt(rest, 5, () => 'a3');
  basis.sequence = {
    ...sequence,
    tracks: [{ ...track, name: 'Slides', clips: [first, second, third] }],
  };
  await render({ active: { kind: 'none' }, clips: [first.id], styleTrack: track.id });
  await click(trigger());
  await click(command(label('others')));
  const recipients = [...host.querySelectorAll<HTMLLabelElement>('[data-outcome="excluded"]')];
  expect(recipients).toHaveLength(2);
  for (const [index, time] of ['0:02.000', '0:05.000'].entries()) {
    const row = recipients[index]!;
    expect(row.textContent).toContain(time + ' · Slides');
    expect(row.querySelector('input')?.getAttribute('aria-label')).toContain(time + ' · Slides');
  }
  expect(commit).not.toHaveBeenCalled();
});

it('remembers template contents for clip styles independently of other tools', async () => {
  const { click, trigger, command, host, button, render, basis, commit } = await mount();
  basis.sequence = sequenceFixture();
  const clip = { active: { kind: 'none' as const }, clips: ['a1'], styleTrack: 'screen' };
  const openSave = async () => {
    await click(trigger());
    await click(command(translate('gallery.videoReview.annotationTextTemplateSave')));
    return host.querySelector<HTMLDetailsElement>('.review-template-form details')!;
  };
  await render(clip);
  const contents = await openSave();
  expect(contents.open).toBe(false);
  expect(contents.textContent).toContain(groupLabel('sourceFilters'));
  await click(contents.querySelector('summary')!);
  expect(contents.open).toBe(true);
  await click(button('.review-detail-back'));
  await render({ active: active('a') });
  expect((await openSave()).open).toBe(false);
  await click(button('.review-detail-back'));
  await render(clip);
  expect((await openSave()).open).toBe(true);
  expect(commit).not.toHaveBeenCalled();
});

it('keeps the name and composition after a failed profile save and retries without a project edit', async () => {
  const { click, trigger, command, host, button, commit } = await mount();
  catalog.create.mockResolvedValueOnce('failed').mockResolvedValueOnce('saved');
  await click(trigger());
  await click(command(translate('gallery.videoReview.annotationTextTemplateSave')));
  const input = host.querySelector<HTMLInputElement>(
    '.review-template-form input[type="text"], .review-template-form input:not([type])'
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
      input,
      'Title style'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(host.querySelector<HTMLInputElement>('.review-template-details input')!);
  await click(button('.review-preset-footer-apply'));
  expect(input.value).toBe('Title style');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await click(button('.review-preset-footer-apply'));
  expect(catalog.create).toHaveBeenCalledTimes(2);
  const groups = catalog.create.mock.calls[1]![1].groups;
  expect(Object.keys(groups)).toEqual(['paint', 'motion']);
  expect(commit).not.toHaveBeenCalled();
});

it('returns from a template submenu to the branch that opened it', async () => {
  const { render, click, trigger, host } = await mount();
  await render({ active: active('b'), graphics: ['b', 'c', 'arrow'] });
  const branches = () =>
    host.querySelectorAll<HTMLButtonElement>('.review-template-menu button[aria-haspopup="menu"]');
  const press = async (key: string) => {
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      );
    });
  };
  await click(trigger());
  expect(branches()).toHaveLength(2);
  await press('ArrowDown');
  expect(document.activeElement).toBe(branches()[1]);
  for (const key of ['ArrowLeft', 'Escape']) {
    await press('ArrowRight');
    expect(branches()).toHaveLength(1);
    await press(key);
    expect(document.activeElement).toBe(branches()[1]);
  }
});

it('compares a mixed selection and skips an attached title when transferring position', async () => {
  const { render, click, trigger, command, host, button, preview, commit, basis } = await mount();
  const clips = basis.advancedContent.annotationEffects!.textClips!;
  clips[1]!.attachment = 'content';
  await click(trigger());
  await click(command(label('copy')));
  await render({ active: active('b'), graphics: ['b', 'c', 'arrow'] });
  await click(trigger());
  await act(async () => {
    command(toolLabel('text')).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
        cancelable: true,
      })
    );
  });
  await click(command(label('pasteType').replace('{tool}', toolLabel('text'))));
  const controls = [
    ...host.querySelectorAll<HTMLInputElement>('.review-template-form details:last-of-type input'),
  ];
  const pose = controls.find((input) =>
    input.closest('label')?.textContent?.includes(groupLabel('position'))
  );
  await click(pose!);
  expect(host.querySelectorAll('[data-outcome="incompatible"]')).toHaveLength(1);
  expect(button('.review-preset-footer-apply').textContent).toContain('1');
  await click(button('.review-template-compare button:first-child'));
  expect(preview.mock.calls.at(-1)?.[0]).toBeNull();
  await click(button('.review-template-compare button:last-child'));
  expect(preview.mock.calls.at(-1)?.[0]?.tool).toBe('text');
  await click(pose!);
  expect(button('.review-preset-footer-apply').textContent).toContain('2');
  await click(button('.review-detail-back'));
  expect(commit).not.toHaveBeenCalled();
  expect(groupLabel('new-group')).toBe('new-group');
});

it('reloads a missing library and manages a partial personal entry without editing the project', async () => {
  const record: SavedToolTemplate = {
    id: 'tool:personal',
    revision: 'r1',
    name: 'Display color',
    snapshot: { tool: 'text', version: 1, groups: { paint: { color: '#224466' } } },
  };
  catalog.status = 'unavailable';
  catalog.records = [record];
  const { click, trigger, command, host, button, commit, memory } = await mount();
  await click(trigger());
  await click(command(label('all')));
  await click(button('[role="alert"] button'));
  expect(catalog.reload).toHaveBeenCalledTimes(1);
  catalog.status = 'ready';
  const select = () => click(button('[data-preset-value="tool:personal"]'));
  await select();
  await click(button('.review-preset-star'));
  expect(memory.favorites.get('text')?.size).toBe(1);
  await click(button('.review-preset-star'));
  expect(memory.favorites.get('text')?.size).toBe(0);
  const manage = () => button('.review-template-manage > button');
  await click(manage());
  await act(async () => {
    manage().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });
  expect(manage().getAttribute('aria-expanded')).toBe('false');
  const before = () => button('.review-template-compare button:first-child');
  await click(before());
  await click(manage());
  await click(button('.review-template-manage [role="group"] button:first-child'));
  await click(button('.review-detail-back'));
  expect(before().getAttribute('aria-pressed')).toBe('true');
  await click(manage());
  await click(button('.review-template-manage [role="group"] button:first-child'));
  const name = host.querySelector<HTMLInputElement>('.review-template-form input')!;
  expect(name.value).toBe(record.name);
  catalog.update.mockResolvedValueOnce('conflict');
  await act(async () => {
    name.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
    );
  });
  expect(catalog.update).toHaveBeenCalledWith(
    record,
    record.name,
    expect.objectContaining({ groups: { paint: expect.any(Object) } })
  );
  expect(host.textContent).toContain(label('conflict'));
  catalog.create.mockResolvedValueOnce('saved');
  await click(button('.review-template-scope button:last-child'));
  expect(catalog.create).toHaveBeenCalledTimes(1);
  await select();
  await click(manage());
  await click(button('.review-template-manage [role="group"] button:last-child'));
  expect(host.textContent).toContain(record.name);
  catalog.remove.mockResolvedValueOnce('conflict');
  await click(button('.review-preset-footer-apply'));
  expect(catalog.remove).toHaveBeenCalledWith(record);
  await click(button('.review-template-scope button:first-child'));
  expect(catalog.reload).toHaveBeenCalledTimes(2);
  expect(host.querySelector('.review-template-surface')).not.toBeNull();
  expect(commit).not.toHaveBeenCalled();
});

it('explains why the default audio template cannot be deleted, even during confirmation', async () => {
  const { render, click, trigger, command, host, button, commit } = await mount();
  const selection = { active: { kind: 'none' as const } };
  const id = 'tool:personal';
  catalog.records = [
    {
      id,
      name: 'Audio',
      revision: 'r1',
      snapshot: { tool: 'audio', version: 1, groups: { bypass: false } },
    },
  ];
  catalog.defaultAudioId = id;
  await render(selection, 'originalAudio');
  await click(trigger());
  await click(command(label('all')));
  await click(button('[data-preset-value="tool:personal"]'));
  await click(button('.review-template-manage > button'));
  const remove = () => button('.review-template-manage [role="group"] button:last-of-type');
  const reason = translate('settings.editor.defaultCannotDelete');
  expect(remove().disabled).toBe(true);
  expect(host.querySelector('.review-template-manage')?.textContent).toContain(reason);
  catalog.defaultAudioId = null;
  await render(selection, 'originalAudio');
  await click(remove());
  expect(button('.review-preset-footer-apply').disabled).toBe(false);
  catalog.defaultAudioId = id;
  await render(selection, 'originalAudio');
  expect(host.querySelector('.review-template-form')?.textContent).toContain(reason);
  expect(button('.review-preset-footer-apply').disabled).toBe(true);
  await click(button('.review-detail-back'));
  expect(catalog.remove).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
});

it('previews audio on the recipient clip, original or selected role before applying', async () => {
  const { render, click, trigger, command, button, basis, commit, preview, original } =
    await mount();
  for (const lane of ['voiceover', 'music'] as const) {
    const clip = createQuickEditAudioClip({
      id: lane,
      assetId: 'bytes-' + lane,
      timelineStart: 1,
      duration: 3,
      endMax: 10,
    });
    clip.sourceOffset = 2;
    basis.advancedContent.audio[lane].push(clip);
  }
  const open = async () => {
    await click(trigger());
    await click(command(label('all')));
  };
  const auditionFirst = () => click(button('.review-preset-grid .audition'));
  const cancel = () => click(button('.review-preset-back'));
  const active = { kind: 'none' as const };
  await render({ active }, 'originalAudio');
  await open();
  await auditionFirst();
  expect(audition.listen).toHaveBeenLastCalledWith(
    expect.any(Blob),
    0,
    undefined,
    expect.objectContaining({ effects: expect.any(Array) })
  );
  const second = new Blob(['B']);
  original.current = { asset: second, start: () => 1, end: 3 };
  await render({ active }, 'originalAudio');
  await auditionFirst();
  expect(audition.listen).toHaveBeenLastCalledWith(second, 1, 3, expect.any(Object));
  original.current = undefined;
  await render({ active }, 'originalAudio');
  await auditionFirst();
  expect(audition.listen).toHaveBeenCalledTimes(2);
  await cancel();
  original.current = { asset: second, start: () => 1, end: 3 };
  await render({ active, audioRole: 'sfx' }, 'music');
  await open();
  await auditionFirst();
  expect(audition.listen).toHaveBeenCalledTimes(2);
  await cancel();
  for (const audioRole of ['voiceover', 'music'] as const) {
    await render({ active, audioRole }, audioRole);
    await open();
    await auditionFirst();
    expect(audition.listen).toHaveBeenLastCalledWith(
      'bytes-' + audioRole,
      2,
      5,
      expect.objectContaining({ effects: expect.any(Array) })
    );
    await cancel();
  }
  await render({ active: { kind: 'audio', id: 'music', lane: 'music' } });
  await open();
  await click(button('[data-preset-value]'));
  await auditionFirst();
  expect(audition.listen).toHaveBeenLastCalledWith(
    'bytes-music',
    2,
    5,
    expect.objectContaining({ effects: expect.any(Array) })
  );
  await cancel();
  await click(trigger());
  await click(command(label('copy')));
  await render({ active: { kind: 'audio', id: 'voiceover', lane: 'voiceover' } });
  await click(trigger());
  await click(command(label('paste')));
  await click(button('.review-template-listen .audition'));
  expect(audition.listen).toHaveBeenLastCalledWith('bytes-voiceover', 2, 5, null);
  expect(commit).not.toHaveBeenCalled();
  expect(preview).not.toHaveBeenCalled();
});

it('offers each project template at its group without changing the remembered tab', async () => {
  const { render, projectView, trigger, basis, canvas, watermark, showAll, commit, click } =
    await mount();
  const selection = { active: { kind: 'none' as const } };
  await render(selection, 'source', 'project');
  await showAll(true);
  const menu = (group: HTMLElement) =>
    group.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.templateMenuTrigger"]');
  expect(menu(canvas)?.getAttribute('aria-label')).toContain(toolTitle('background'));
  expect(menu(watermark)).toBeNull();
  basis.advancedContent = {
    ...basis.advancedContent,
    watermark: createQuickEditWatermark('Mine'),
  };
  await render(selection, 'source', 'project');
  expect(menu(watermark)?.getAttribute('aria-label')).toContain(toolTitle('watermark'));
  await click(menu(watermark)!);
  expect(watermark.querySelector('[role="menu"]')?.textContent).toContain(label('all'));
  await showAll(false);
  expect(trigger()).toBeNull();
  act(() => projectView.choose('source', 'watermark'));
  await showAll(true);
  expect(menu(canvas)).not.toBeNull();
  await showAll(false);
  expect(trigger().getAttribute('aria-label')).toContain(toolTitle('watermark'));
  expect(menu(watermark)).toBeNull();
  expect(commit).not.toHaveBeenCalled();
});

it('follows project tabs independently of the last track and retained sequence focus', async () => {
  const { render, view, projectView, trigger, basis } = await mount();
  basis.sequence = sequenceFixture();
  basis.advancedContent.watermark = createQuickEditWatermark('Mine');
  const active = { kind: 'none' as const };
  const selection = { active, audioRole: 'music' as const };
  await render(selection, 'music');
  expect(trigger().getAttribute('aria-label')).toContain(toolTitle('audio'));
  await render(selection, 'music', 'project');
  expect(trigger()).toBeNull();
  act(() => projectView.choose('source', 'canvas'));
  expect(trigger().getAttribute('aria-label')).toContain(toolTitle('background'));
  act(() => projectView.choose('source', 'watermark'));
  expect(trigger().getAttribute('aria-label')).toContain(toolTitle('watermark'));
  await render(selection, 'music');
  expect(trigger().getAttribute('aria-label')).toContain(toolTitle('audio'));
  const focused = { active, styleTrack: 'screen', clips: ['a1'] };
  view.choose('source', 'header');
  await render(focused, 'source', 'style');
  expect(trigger().getAttribute('aria-label')).toContain(toolTitle('source-style'));
  act(() => view.choose('source', 'filter'));
  expect(trigger().getAttribute('aria-label')).toContain(toolTitle('source-style'));
  act(() => view.choose('source', 'track-timing'));
  await render(focused, 'source');
  expect(trigger()).toBeNull();
});

it('matches pending cursor edits and reapplies a preset before autosave, even from an open menu', async () => {
  const { render, trigger, button, click, basis, commit, pending, flush } = await mount();
  catalog.records = [
    {
      id: 'tool:small',
      revision: 'r1',
      name: 'Small',
      snapshot: { tool: 'cursor', version: 1, groups: { appearance: { size: 30 } } },
    },
  ];
  const cursorAppearance = { ...createDefaultQuickEditCursorAppearance(true), size: 30 };
  basis.advancedContent = { ...basis.advancedContent, cursorAppearance };
  const target = { active: { kind: 'none' as const } };
  const edit = () => ({
    ...basis.advancedContent,
    cursorAppearance: { ...cursorAppearance, size: 42 },
  });
  pending.content = edit();
  await render(target, 'cursorMotion');
  await click(trigger());
  expect(button('[role="menuitemradio"]').getAttribute('aria-checked')).toBe('false');
  delete pending.content;
  await render(target, 'cursorMotion');
  const checked = button('[aria-checked="true"]');
  pending.content = edit();
  await click(checked);
  expect(flush).toHaveBeenCalledOnce();
  expect(commit).toHaveBeenCalledWith(
    expect.objectContaining({
      target: 'advancedContent',
      before: expect.objectContaining({ cursorAppearance: expect.objectContaining({ size: 42 }) }),
      after: expect.objectContaining({ cursorAppearance }),
    })
  );
});

it.each(['music', 'voiceover'] as const)(
  'auditions a detached %s sound on its file clock only for its own role',
  async (lane) => {
    const { render, execution, basis, click, trigger, command, button } = await mount();
    const sequence = detachSequenceSound(
      sequenceFixture(6),
      'screen',
      'a1',
      lane,
      () => 'detached'
    );
    const sound = sequence.sounds[0]!;
    basis.sequence = {
      ...sequence,
      sounds: [{ ...sound, sourceStart: 1, sourceEnd: 3, start: 5 }],
    };
    const file = new Blob(['detached']);
    const read = vi.fn(async () => ({ file }));
    execution.current = {
      sequence: basis.sequence,
      media: { read },
    } as unknown as ReviewSequenceExecution;
    const active = { kind: 'none' as const };
    const listen = async (role: 'music' | 'voiceover' | 'sfx') => {
      await render({ active, audioRole: role }, role === 'voiceover' ? role : 'music');
      await click(trigger());
      await click(command(label('all')));
      await click(button('.review-preset-grid .audition'));
      await click(button('.review-preset-back'));
    };
    await listen('sfx');
    expect(audition.listen).not.toHaveBeenCalled();
    await listen(lane);
    expect(read).not.toHaveBeenCalled();
    expect(audition.listen).toHaveBeenLastCalledWith(
      expect.any(Function),
      1,
      3,
      expect.any(Object)
    );
    const resolve = audition.listen.mock.calls.at(-1)![0] as (signal: AbortSignal) => Promise<Blob>;
    const { signal } = new AbortController();
    expect(await resolve(signal)).toBe(file);
    expect(read).toHaveBeenCalledWith(sound.sourceId, signal);
  }
);
