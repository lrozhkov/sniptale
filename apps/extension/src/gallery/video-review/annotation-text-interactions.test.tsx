// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  ANNOTATION_TEXT_TEMPLATES_KEY,
  createBrowserReviewTextTemplateStorage,
} from '../../composition/persistence/annotation-text-templates/storage';
import { installPersistenceLockManagerForTests } from '../../composition/persistence/infrastructure/mutation-barrier';
import { reviewBuiltinTextTemplates } from '../../features/video/review/annotation-effects/text-templates';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { anchorReviewVisual } from '../../features/video/review/visual-anchor';
import { prepareTranslations, translate, type AppLocale } from '../../platform/i18n';
import { catalogFixtureMessages } from '../../platform/i18n/catalog-fixture.test-support';
import {
  createReviewAnnotationGeometry,
  reviewAnnotationTextAttachment,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import type { ReviewAnnotationEditing } from './annotation-effects-overlay';
import { ReviewAnnotationTextInspector } from './annotation-text-inspector';
import { ReviewAnnotationTextOverlay } from './annotation-text-overlay';
import { ReviewInspectorPresentation } from './inspector-sections';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: AppLocale) => catalogFixtureMessages(locale),
}));

beforeAll(async () => {
  await prepareTranslations('gallery', 'en');
});

let root: Root;
let host: HTMLDivElement;
const size = { width: 640, height: 360 };
const labels = (name: Parameters<typeof translate>[0]) => translate(name);
const title = createReviewAnnotationTextClip('title', 'Title', 1, 4, 0);
function fixture() {
  const lane = { enabled: true, instances: [], textClips: [title] };
  const editor = {
    lane,
    previewLane: lane,
    pending: false,
    failure: null,
    gestureId: null,
    geometry: { read: () => null, subscribe: () => () => undefined },
    refreshBodyGeometry: vi.fn(),
    bodyMeasurements: new Map(),
    placementGestureActive: false,
    movement: { subscribe: vi.fn(() => () => undefined) },
    setGeometry: vi.fn(),
    add: vi.fn(),
    addText: vi.fn(),
    change: vi.fn(),
    changeText: vi.fn<ReviewAnnotationEditing['editor']['changeText']>(),
    enabled: vi.fn(),
    remove: vi.fn(),
    duplicate: vi.fn(),
    beginGesture: vi.fn(() => true),
    previewMovement: vi.fn(() => false),
    previewGesture: vi.fn(),
    cancelGesture: vi.fn(),
    commitGesture: vi.fn(async () => true),
    hasPending: vi.fn(() => false),
    flush: vi.fn(async () => undefined),
    retry: vi.fn(),
  } satisfies ReviewAnnotationEditing['editor'];
  const binding = {
    editor,
    snapshots: [],
    segments: [],
    time: 2,
    selectedId: title.id,
    busy: false,
    onSelect: vi.fn(),
  } satisfies ReviewAnnotationEditing;
  return { binding, editor };
}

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
  installPersistenceLockManagerForTests(null);
});

function input(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set?.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}
function key(node: EventTarget, name: string, shiftKey = false) {
  node.dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true }));
}
function field(name: Parameters<typeof translate>[0], index = 0) {
  const node = host.querySelectorAll<HTMLInputElement>(`input[aria-label="${labels(name)}"]`)[
    index
  ];
  if (!node) throw new Error(`Missing numeric parameter ${name}`);
  return node;
}
function setValue(name: Parameters<typeof translate>[0], text: string, index = 0) {
  const node = field(name, index);
  act(() => {
    node.focus();
    input(node, text);
    key(node, 'Enter');
  });
}

async function choose(
  control: Parameters<typeof translate>[0],
  option: Parameters<typeof translate>[0]
) {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${labels(control)}"]`);
  if (!button) throw new Error(`Missing selector ${control}`);
  await act(async () => button.click());
  const search = host.querySelector<HTMLInputElement>('input[type="search"]');
  if (search) act(() => input(search, labels(option)));
  const target = [
    ...document.querySelectorAll<HTMLElement>('[role="option"], .review-preset-card'),
  ].find((node) => node.textContent?.trim() === labels(option));
  if (!target) throw new Error(`Missing choice ${option}`);
  await act(async () => {
    if (target.matches('.review-preset-card'))
      target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    else target.click();
  });
}

it('applies independent phase options and exposes only the settings each active preset uses', async () => {
  const { editor } = fixture();
  let value = title;
  function Harness() {
    const [clip, setClip] = useState(title);
    value = clip;
    const lane = { ...editor.lane, textClips: [clip] };
    return (
      <ReviewInspectorPresentation value="all">
        <ReviewAnnotationTextInspector
          clip={clip}
          busy={false}
          editor={{
            ...editor,
            lane,
            previewLane: lane,
            changeText: (_id, edit) => setClip(edit),
          }}
        />
      </ReviewInspectorPresentation>
    );
  }
  act(() => root.render(<Harness />));
  expect(
    host.querySelector(`[aria-label="${labels('gallery.videoReview.annotationTextPeriod')}"]`)
  ).toBeNull();
  await choose(
    'gallery.videoReview.annotationTextEntrance',
    'gallery.videoReview.annotationTextPreset_slide'
  );
  await choose(
    'gallery.videoReview.annotationTextDirection',
    'gallery.videoReview.annotationTextDirection_left'
  );
  await choose(
    'gallery.videoReview.annotationTextHold',
    'gallery.videoReview.annotationTextPreset_shine'
  );
  await choose(
    'gallery.videoReview.annotationTextExit',
    'gallery.videoReview.annotationTextPreset_cascade'
  );
  setValue('gallery.videoReview.annotationTextPhaseTime', '0.6');
  setValue('gallery.videoReview.annotationTextPhaseTime', '0.9', 1);
  setValue('gallery.videoReview.annotationTextDistance', '24');
  setValue('gallery.videoReview.annotationTextStagger', '70');
  setValue('gallery.videoReview.annotationTextPeriod', '2.5');
  setValue('gallery.videoReview.annotationTextAmount', '60');
  setValue('gallery.videoReview.annotationTextFontSize', '11');
  expect(value).toMatchObject({
    entrance: { preset: 'slide', direction: 'left', duration: 0.6, distance: 0.24 },
    loop: { preset: 'shine', period: 2.5, amount: 0.6 },
    exit: { preset: 'cascade', duration: 0.9, stagger: 0.7 },
    fontSize: 0.11,
  });
  await choose(
    'gallery.videoReview.annotationTextHold',
    'gallery.videoReview.annotationTextPreset_none'
  );
  expect(value.loop).toEqual({ preset: 'none', period: 2.5, amount: 0.6 });
});

function mountEditableTitle() {
  const { editor } = fixture();
  let value = title;
  let restoreClip: (clip: typeof title) => void = () => undefined;
  function Harness() {
    const [clip, setClip] = useState(title);
    value = clip;
    restoreClip = setClip;
    return (
      <ReviewInspectorPresentation value="all">
        <ReviewAnnotationTextInspector
          clip={clip}
          busy={false}
          editor={{ ...editor, changeText: (_id, edit) => setClip(edit) }}
        />
      </ReviewInspectorPresentation>
    );
  }
  return {
    render: () => act(async () => root.render(<Harness />)),
    read: () => value,
    restore: (clip: typeof title) => act(() => restoreClip(clip)),
  };
}

function button(name: string) {
  const node = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.getAttribute('aria-label') === name || button.title === name
  );
  if (!node) throw new Error(`Missing button ${name}`);
  return node;
}

async function chooseTemplate(name: string) {
  await act(async () => button(labels('gallery.videoReview.annotationTextTemplates')).click());
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => input(search, name));
  const choice = [...host.querySelectorAll<HTMLButtonElement>('.review-preset-card')].find(
    (node) => node.lastElementChild?.textContent === name
  );
  if (!choice) throw new Error(`Missing template ${name}`);
  await act(async () => choice.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
}

function expectTemplate(name: string) {
  expect(button(labels('gallery.videoReview.annotationTextTemplates')).textContent).toContain(name);
}

it('applies a template and edits font, marker and outline independently of its timing', async () => {
  const mounted = mountEditableTitle();
  await mounted.render();
  await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
  expect(mounted.read()).toMatchObject({
    start: title.start,
    end: title.end,
    text: title.text,
    transform: title.transform,
    entrance: { preset: 'cascade' },
    appearance: { background: { mode: 'marker' } },
  });
  await choose(
    'gallery.videoReview.annotationTextFamily',
    'gallery.videoReview.annotationTextTypeface_oswald'
  );
  await choose(
    'gallery.videoReview.annotationTextAlign',
    'gallery.videoReview.annotationTextAlignRight'
  );
  setValue('gallery.videoReview.annotationTextLineHeight', '130');
  setValue('gallery.videoReview.annotationTextLetterSpacing', '4');
  setValue('gallery.videoReview.annotationTextOpacity', '70');
  setValue('gallery.videoReview.annotationTextPaddingX', '25');
  setValue('gallery.videoReview.annotationTextPaddingY', '10');
  act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
  setValue('gallery.videoReview.annotationTextOutlineWidth', '8');
  setValue('gallery.videoReview.annotationTextOutlineOpacity', '80');
  act(() => button(labels('gallery.videoReview.annotationTextShadow')).click());
  setValue('gallery.videoReview.annotationTextShadowOpacity', '40');
  expect(mounted.read().appearance).toMatchObject({
    family: 'oswald',
    weight: 700,
    align: 'right',
    lineHeight: 1.3,
    letterSpacing: 0.04,
    background: { mode: 'marker', opacity: 0.7, paddingX: 0.25, paddingY: 0.1 },
    outline: { enabled: true, width: 0.08, opacity: 0.8 },
    shadow: { enabled: true, opacity: 0.4 },
  });
  await choose(
    'gallery.videoReview.annotationTextBackgroundMode',
    'gallery.videoReview.annotationTextTemplate_block'
  );
  setValue('gallery.videoReview.annotationTextRadius', '35');
  expect(mounted.read().appearance?.background).toMatchObject({ mode: 'block', radius: 0.35 });
});

function templateProfile() {
  let storage: Record<string, unknown> = {};
  let refuse = false;
  let refuseRead = false;
  const changes = {
    addListener: vi.fn<(listener: (value: object, area: string) => void) => void>(),
    removeListener: vi.fn(),
  };
  vi.stubGlobal('chrome', {
    runtime: {},
    storage: {
      onChanged: changes,
      local: {
        get: (keys: string[] | null, callback: (record: object) => void) => {
          if (refuseRead && keys?.includes(ANNOTATION_TEXT_TEMPLATES_KEY))
            throw new Error('Profile read unavailable');
          callback(storage);
        },
        set: (next: Record<string, unknown>, callback: () => void) => {
          if (refuse) throw new Error('Storage offline');
          storage = next;
          callback();
        },
      },
    },
  });
  installPersistenceLockManagerForTests({
    request: async (_name, _options, task) => task({}),
  });
  return {
    listen: (area: string) => {
      for (const [listener] of changes.addListener.mock.calls) listener(storage, area);
    },
    fail: (value: boolean) => {
      refuse = value;
    },
    failRead: (value: boolean) => {
      refuseRead = value;
    },
    read: () => storage[ANNOTATION_TEXT_TEMPLATES_KEY],
  };
}

it('saves, updates and removes profile templates without altering the current clip', async () => {
  const profile = templateProfile();
  const mounted = mountEditableTitle();
  await mounted.render();
  await act(async () => profile.listen('sync'));
  await act(async () => profile.listen('local'));
  await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
  const clip = mounted.read();
  const save = () => button(labels('gallery.videoReview.annotationTextTemplateSave'));
  const submit = () => button(labels('gallery.videoReview.annotationTextTemplateConfirm'));
  const name = () => field('gallery.videoReview.annotationTextTemplateName');
  const personal = save().closest('fieldset');
  expect(personal?.querySelector('legend')?.textContent).toBe(
    labels('gallery.videoReview.annotationTextTemplatesPersonal')
  );
  act(() => save().click());
  expect(personal?.contains(name())).toBe(true);
  expect(submit().disabled).toBe(true);
  act(() => input(name(), 'Мой стиль'));
  act(() => {
    name().dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        isComposing: true,
      })
    );
  });
  expect(name().value).toBe('Мой стиль');
  profile.fail(true);
  await act(async () => submit().click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    labels('gallery.videoReview.annotationTextTemplateFailed')
  );
  profile.fail(false);
  await act(async () => submit().click());
  expect(profile.read()).toMatchObject({ version: 1, records: [{ name: 'Мой стиль' }] });
  expect(mounted.read()).toBe(clip);
  expectTemplate('Мой стиль');
  const storage = createBrowserReviewTextTemplateStorage();
  const first = (await storage.load()).records[0]!;
  setValue('gallery.videoReview.annotationTextFontSize', '12');
  const editedClip = mounted.read();
  act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
  expect(name().value).toBe(first.name);
  act(() => input(name(), 'Заголовок'));
  await act(async () =>
    button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click()
  );
  expect(profile.read()).toMatchObject({
    records: [{ id: first.id, name: 'Заголовок', template: { fontSize: editedClip.fontSize } }],
  });
  act(() => save().click());
  act(() => button(labels('gallery.videoReview.annotationTextTemplateCancel')).click());
  expect(host.querySelector('form')).toBeNull();
  await act(async () => button(labels('gallery.videoReview.annotationTextTemplateDelete')).click());
  expect(profile.read()).toMatchObject({ records: [] });
  expect(mounted.read()).toBe(editedClip);
});

it('deletes the personal template marked active after Undo restores a different title style', async () => {
  const profile = templateProfile();
  const mounted = mountEditableTitle();
  await mounted.render();
  const save = async (name: string) => {
    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() => input(field('gallery.videoReview.annotationTextTemplateName'), name));
    await act(async () =>
      button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click()
    );
  };
  await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
  setValue('gallery.videoReview.annotationTextFontSize', '9');
  await save('Маркер проекта');
  await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_block'));
  setValue('gallery.videoReview.annotationTextFontSize', '10');
  await save('Плашка проекта');
  await chooseTemplate('Маркер проекта');
  const before = mounted.read();
  await chooseTemplate('Плашка проекта');
  mounted.restore(before);
  expectTemplate('Маркер проекта');
  await act(async () => button(labels('gallery.videoReview.annotationTextTemplateDelete')).click());
  expect(profile.read()).toMatchObject({ records: [{ name: 'Плашка проекта' }] });
  expect(mounted.read()).toBe(before);
});

it('retries a new template after another window deletes a different record', async () => {
  const profile = templateProfile();
  const external = createBrowserReviewTextTemplateStorage();
  const record = {
    id: crypto.randomUUID(),
    name: 'Ярлык',
    template: reviewBuiltinTextTemplates.marker,
  };
  await external.change({ ...record, type: 'create', afterDeletion: null });
  const previous = (await external.load()).records[0]!;
  const mounted = mountEditableTitle();
  await mounted.render();
  act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
  const name = field('gallery.videoReview.annotationTextTemplateName');
  act(() => input(name, 'Свежий заголовок'));
  await external.change({ type: 'delete', id: previous.id, previous: previous.revision });
  const confirm = () => button(labels('gallery.videoReview.annotationTextTemplateConfirm'));
  await act(async () => confirm().click());
  expect(profile.read()).toMatchObject({ records: [] });
  expect(name.value).toBe('Свежий заголовок');
  await act(async () => confirm().click());
  expect(profile.read()).toMatchObject({ records: [{ name: 'Свежий заголовок' }] });
});

it('requires explicit confirmation of the refreshed target after a concurrent update', async () => {
  const profile = templateProfile();
  const external = createBrowserReviewTextTemplateStorage();
  const saved = {
    id: crypto.randomUUID(),
    name: 'Версия 1',
    template: reviewBuiltinTextTemplates.marker,
  };
  await external.change({ ...saved, type: 'create', afterDeletion: null });
  const previous = (await external.load()).records[0]!;
  const mounted = mountEditableTitle();
  await mounted.render();
  await chooseTemplate(saved.name);
  act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
  const name = field('gallery.videoReview.annotationTextTemplateName');
  act(() => input(name, 'Моя версия'));
  await external.change({
    ...saved,
    type: 'update',
    previous: previous.revision,
    name: 'Версия 2',
  });
  const confirm = () => button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate'));
  await act(async () => confirm().click());
  expect(profile.read()).toMatchObject({ records: [{ name: 'Версия 2' }] });
  expect(name.value).toBe('Моя версия');
  expect(confirm().disabled).toBe(true);
  act(() => button(labels('gallery.videoReview.annotationTextTemplateReload')).click());
  expect(name.value).toBe('Моя версия');
  expect(document.activeElement).toBe(name);
  await act(async () => confirm().click());
  expect(profile.read()).toMatchObject({ records: [{ name: 'Моя версия' }] });

  const updated = (await external.load()).records[0]!;
  act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
  act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Отдельная версия'));
  await external.change({ type: 'delete', id: updated.id, previous: updated.revision });
  await act(async () => confirm().click());
  expect(confirm().disabled).toBe(true);
  act(() => button(labels('gallery.videoReview.annotationTextTemplateSaveNew')).click());
  expect(profile.read()).toMatchObject({ records: [] });
  expect(field('gallery.videoReview.annotationTextTemplateName').value).toBe('Отдельная версия');
  await act(async () =>
    button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click()
  );
  const replacement = (await external.load()).records[0]!;
  expect(replacement.name).toBe('Отдельная версия');
  expect(replacement.id).not.toBe(updated.id);
});

it('names the original update target and restores focus when its action is replaced', async () => {
  const profile = templateProfile();
  const external = createBrowserReviewTextTemplateStorage();
  const first = {
    id: crypto.randomUUID(),
    name: 'Первый стиль',
    template: { ...reviewBuiltinTextTemplates.marker, fontSize: 0.11 },
  };
  const second = {
    id: crypto.randomUUID(),
    name: 'Второй стиль',
    template: { ...reviewBuiltinTextTemplates.marker, fontSize: 0.15 },
  };
  await external.change({ ...first, type: 'create', afterDeletion: null });
  await external.change({ ...second, type: 'create', afterDeletion: null });
  const mounted = mountEditableTitle();
  await mounted.render();
  await chooseTemplate(first.name);
  act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
  act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Черновик'));
  await chooseTemplate(second.name);
  expect(host.querySelector('form')?.textContent).toContain(first.name);
  expect(field('gallery.videoReview.annotationTextTemplateName').value).toBe('Черновик');
  act(() => key(field('gallery.videoReview.annotationTextTemplateName'), 'Escape'));
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  expect(document.activeElement).toBe(
    button(labels('gallery.videoReview.annotationTextTemplateSave'))
  );
  expect((await external.load()).records.map(({ name }) => name)).toEqual([
    first.name,
    second.name,
  ]);

  await chooseTemplate(first.name);
  const removedOpener = button(labels('gallery.videoReview.annotationTextTemplateUpdate'));
  act(() => removedOpener.click());
  const { revision } = (await external.load()).records[0]!;
  await external.change({ type: 'delete', id: first.id, previous: revision });
  await act(async () => profile.listen('local'));
  expect(removedOpener.isConnected).toBe(false);
  expect(host.querySelector('form')?.textContent).toContain(first.name);
  act(() => key(field('gallery.videoReview.annotationTextTemplateName'), 'Escape'));
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  expect(document.activeElement).toBe(
    button(labels('gallery.videoReview.annotationTextTemplateSave'))
  );
});

it('retries deletion only against its original identity after the selected style changes', async () => {
  const profile = templateProfile();
  const external = createBrowserReviewTextTemplateStorage();
  const first = {
    id: crypto.randomUUID(),
    name: 'Первый маркер $&',
    template: { ...reviewBuiltinTextTemplates.marker, fontSize: 0.11 },
  };
  const second = { ...first, id: crypto.randomUUID(), name: 'Второй маркер' };
  await external.change({ ...first, type: 'create', afterDeletion: null });
  await external.change({ ...second, type: 'create', afterDeletion: null });
  const original = (await external.load()).records[0]!;
  const mounted = mountEditableTitle();
  await mounted.render();
  await chooseTemplate(first.name);
  act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
  act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Новый черновик'));
  const changed = {
    ...first,
    name: 'Обновлённый-маркер-'.repeat(3) + '$& архив',
    template: { ...first.template, fontSize: 0.15 },
  };
  await external.change({ ...changed, type: 'update', previous: original.revision });
  const remove = () => button(labels('gallery.videoReview.annotationTextTemplateDelete'));
  await act(async () => remove().click());
  expect(profile.read()).toMatchObject({ records: [{ id: first.id }, { id: second.id }] });
  expectTemplate(second.name);
  expect(remove().disabled).toBe(true);
  const retry = labels('gallery.videoReview.annotationTextTemplateDeleteNamed').replace(
    '{name}',
    () => changed.name
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(changed.name);
  expect(button(retry).textContent).toBe(
    labels('gallery.videoReview.annotationTextTemplateDelete')
  );
  await act(async () => button(retry).click());
  expect(profile.read()).toMatchObject({ records: [{ id: second.id }] });
  expect(field('gallery.videoReview.annotationTextTemplateName').value).toBe('Новый черновик');
});

it('reloads the catalog in the inspector before retrying a failed deletion', async () => {
  const profile = templateProfile();
  const external = createBrowserReviewTextTemplateStorage();
  const saved = {
    id: crypto.randomUUID(),
    name: 'Мой маркер',
    template: reviewBuiltinTextTemplates.marker,
  };
  await external.change({ ...saved, type: 'create', afterDeletion: null });
  const mounted = mountEditableTitle();
  await mounted.render();
  await chooseTemplate(saved.name);
  profile.failRead(true);
  await act(async () => button(labels('gallery.videoReview.annotationTextTemplateDelete')).click());
  expect(profile.read()).toMatchObject({ records: [{ id: saved.id }] });
  profile.failRead(false);
  await act(async () =>
    button(labels('gallery.videoReview.annotationTextTemplatesReloadList')).click()
  );
  expect(profile.read()).toMatchObject({ records: [{ id: saved.id }] });
  const retry = labels('gallery.videoReview.annotationTextTemplateDeleteNamed').replace(
    '{name}',
    saved.name
  );
  await act(async () => button(retry).click());
  expect(profile.read()).toMatchObject({ records: [] });
});

it('keeps the latest profile templates when an older read finishes or fails later', async () => {
  const pending: ((value: Record<string, unknown>) => void)[] = [];
  const runtime: { lastError?: { message: string } } = {};
  const addListener = vi.fn<(listener: (value: object, area: string) => void) => void>();
  vi.stubGlobal('chrome', {
    runtime,
    storage: {
      local: {
        get: (keys: string[] | null, callback: (value: Record<string, unknown>) => void) => {
          if (keys?.includes(ANNOTATION_TEXT_TEMPLATES_KEY)) pending.push(callback);
          else callback({});
        },
      },
      onChanged: { addListener, removeListener: vi.fn() },
    },
  });
  const mounted = mountEditableTitle();
  await mounted.render();
  expect(addListener).toHaveBeenCalled();
  const change = { [ANNOTATION_TEXT_TEMPLATES_KEY]: {} };
  const refresh = () => {
    for (const [listener] of addListener.mock.calls) listener(change, 'local');
  };
  const stored = {
    [ANNOTATION_TEXT_TEMPLATES_KEY]: {
      version: 1,
      deletionRevision: null,
      records: [
        {
          id: crypto.randomUUID(),
          revision: crypto.randomUUID(),
          name: 'Новый шаблон',
          template: reviewBuiltinTextTemplates.marker,
        },
      ],
    },
  };
  await act(async () => {
    refresh();
    pending[1]!(stored);
    pending[0]!({});
  });
  await act(async () => button(labels('gallery.videoReview.annotationTextTemplates')).click());
  expect(host.querySelector('[data-ui="gallery.videoReview.presetDrawer"]')?.textContent).toContain(
    'Новый шаблон'
  );
  await act(async () => {
    refresh();
    refresh();
    pending[3]!(stored);
    runtime.lastError = { message: 'Profile read unavailable' };
    pending[2]!({});
    delete runtime.lastError;
  });
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.presetDrawer"]')?.textContent).toContain(
    'Новый шаблон'
  );
});

it('cancels or confirms a text draft and routes retry through the editor', () => {
  const { editor } = fixture();
  const render = (overrides: Partial<ReviewAnnotationEditing['editor']> = {}) =>
    act(() =>
      root.render(
        <ReviewAnnotationTextInspector
          clip={title}
          editor={{ ...editor, ...overrides }}
          busy={false}
        />
      )
    );
  render();
  const text = host.querySelector('textarea')!;
  act(() => {
    text.focus();
    input(text, 'Unconfirmed');
    key(text, 'Escape');
  });
  expect(editor.beginGesture).toHaveBeenCalledWith(title.id, 'field');
  expect(editor.previewGesture).toHaveBeenCalledWith({ text: 'Unconfirmed' });
  expect(editor.cancelGesture).toHaveBeenCalledOnce();
  expect(editor.commitGesture).not.toHaveBeenCalled();
  render({ gestureId: title.id, previewLane: undefined });
  act(() => {
    text.focus();
    input(text, 'Confirmed');
    text.blur();
  });
  expect(editor.beginGesture).toHaveBeenCalledOnce();
  expect(editor.previewGesture).toHaveBeenCalledWith({ text: 'Confirmed' });
  expect(editor.commitGesture).toHaveBeenCalledOnce();
  render({ failure: 'save', pending: true });
  const retry = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${labels('gallery.videoReview.retry')}"]`
  )!;
  expect(retry.disabled).toBe(true);
  render({ failure: 'save' });
  act(() => retry.click());
  expect(editor.retry).toHaveBeenCalledOnce();
});

function renderOverlay(binding: ReviewAnnotationEditing, plane = size) {
  const geometry = createReviewAnnotationGeometry({
    source: size,
    output: plane,
    background: { enabled: false },
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  })!;
  act(() =>
    root.render(<ReviewAnnotationTextOverlay binding={binding} size={size} geometry={geometry} />)
  );
  const view = host.querySelector('svg');
  const target = view?.querySelector('rect');
  if (!view || !target) return null;
  vi.spyOn(view, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 360));
  Object.assign(target, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    releasePointerCapture: vi.fn(),
  });
  return target;
}
function pointer(node: SVGRectElement, type: string, x: number, y: number, id = 1, button = 0) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button });
  Object.defineProperty(event, 'pointerId', { value: id });
  act(() => node.dispatchEvent(event));
}

it('moves a tight rotated text frame around the authored pivot in the canonical plane', () => {
  const measured = {
    measureText: (text: string) => ({
      width: text.length * 10,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: text.length * 10,
      actualBoundingBoxAscent: 4,
      actualBoundingBoxDescent: 3,
    }),
  } as CanvasRenderingContext2D;
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(measured);
  const { binding, editor } = fixture();
  const clip = {
    ...title,
    appearance: reviewBuiltinTextTemplates.marker.appearance,
    transform: { ...title.transform, rotation: Math.PI / 6 },
  };
  const lane = { ...editor.lane, textClips: [clip] };
  const plane = { width: 1280, height: 720 };
  try {
    const rect = renderOverlay({ ...binding, editor: { ...editor, previewLane: lane } }, plane)!;
    expect(rect.ownerSVGElement?.getAttribute('viewBox')).toBe('0 0 1280 720');
    const [, angle, cx, cy] = rect
      .getAttribute('transform')!
      .match(/^rotate\(([^ ]+) ([^ ]+) ([^)]+)\)$/)!;
    expect(Number(angle)).toBeCloseTo(30);
    expect(Number(cx)).toBeCloseTo((clip.transform.x + clip.transform.width / 2) * plane.width);
    expect(Number(cy)).toBeCloseTo((clip.transform.y + clip.transform.height / 2) * plane.height);
    const markerWidth = 50 + 2 * clip.appearance.background.paddingX * clip.fontSize * plane.height;
    expect(Number(rect.getAttribute('width'))).toBeCloseTo(markerWidth);
    expect(Number(rect.getAttribute('x'))).toBeCloseTo(Number(cx) - markerWidth / 2);
    pointer(rect, 'pointerdown', 320, 170);
    pointer(rect, 'pointerup', 384, 206);
    expect(editor.previewGesture).toHaveBeenLastCalledWith({
      transform: { ...clip.transform, x: 0.25, y: 0.48 },
    });
    expect(editor.commitGesture).toHaveBeenCalledOnce();
  } finally {
    context.mockRestore();
  }
});

it('commits one viewport move per drag and cancels click, escape or lost capture', () => {
  const { binding, editor } = fixture();
  const rect = renderOverlay(binding)!;
  pointer(rect, 'pointerdown', 610, 250, 1, 2);
  expect(editor.beginGesture).not.toHaveBeenCalled();
  pointer(rect, 'pointerdown', 10, 10);
  pointer(rect, 'pointermove', 74, 46, 2);
  expect(editor.previewGesture).not.toHaveBeenCalled();
  pointer(rect, 'pointermove', 74, 46);
  expect(editor.previewGesture).toHaveBeenLastCalledWith({
    transform: { ...title.transform, x: 0.25, y: 0.48 },
  });
  expect(editor.commitGesture).not.toHaveBeenCalled();
  pointer(rect, 'pointerup', 74, 46);
  expect(editor.commitGesture).toHaveBeenCalledOnce();
  pointer(rect, 'pointerdown', 10, 10);
  pointer(rect, 'pointerup', 10, 10);
  pointer(rect, 'pointerdown', 10, 10);
  pointer(rect, 'pointermove', 74, 46);
  act(() => key(window, 'Escape'));
  pointer(rect, 'pointerdown', 10, 10);
  pointer(rect, 'lostpointercapture', 74, 46);
  expect(editor.cancelGesture).toHaveBeenCalledTimes(3);
  expect(editor.commitGesture).toHaveBeenCalledOnce();
});

it('moves with the keyboard after admission and hides the handle outside its half-open range', () => {
  const { binding, editor } = fixture();
  const admit = vi.fn<(action: () => void) => void>();
  const rect = renderOverlay({ ...binding, beforeAction: admit })!;
  act(() => key(rect, 'Enter'));
  act(() => key(rect, 'ArrowRight', true));
  expect(admit).toHaveBeenCalledOnce();
  expect(editor.commitGesture).not.toHaveBeenCalled();
  act(() => admit.mock.calls[0]![0]());
  expect(editor.previewGesture).toHaveBeenCalledWith({
    transform: { ...title.transform, x: title.transform.x + 10 / size.width },
  });
  expect(editor.commitGesture).toHaveBeenCalledOnce();
  expect(renderOverlay({ ...binding, busy: true })?.getAttribute('aria-disabled')).toBe('true');
  expect(renderOverlay({ ...binding, time: 0.99 })).toBeNull();
  expect(renderOverlay({ ...binding, time: 4 })).toBeNull();
  expect(renderOverlay({ ...binding, selectedId: null })).toBeNull();
});

it('gates a selected anchored title by its projected result range after a cut', () => {
  const { binding, editor } = fixture();
  const anchored = anchorReviewVisual(title, buildReviewTimeMap(10, []));
  const segments = buildReviewTimeMap(10, [
    { id: 'cut', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
  ]);
  const lane = { ...editor.lane, textClips: [anchored] };
  const anchoredBinding: ReviewAnnotationEditing = {
    ...binding,
    editor: { ...editor, lane, previewLane: lane },
    segments,
  };
  expect(renderOverlay({ ...anchoredBinding, time: 0.5 })).not.toBeNull();
  expect(renderOverlay({ ...anchoredBinding, time: 3 })).toBeNull();
  expect(renderOverlay({ ...anchoredBinding, time: 3.5 })).toBeNull();
});

it('publishes the final drag point after delayed admission even when the pointer was released', () => {
  const { binding, editor } = fixture();
  const admit = vi.fn<(action: () => void) => void>();
  const rect = renderOverlay({ ...binding, beforeAction: admit })!;
  pointer(rect, 'pointerdown', 10, 10);
  pointer(rect, 'pointermove', 42, 10);
  pointer(rect, 'pointerup', 74, 46);
  pointer(rect, 'lostpointercapture', 74, 46);
  expect(editor.previewGesture).not.toHaveBeenCalled();
  act(() => admit.mock.calls[0]![0]());
  expect(editor.previewGesture).toHaveBeenCalledExactlyOnceWith({
    transform: { ...title.transform, x: 0.25, y: 0.48 },
  });
  expect(editor.commitGesture).toHaveBeenCalledOnce();
});

it('cancels a released drag before delayed admission when the editor closes the selection', () => {
  const { binding, editor } = fixture();
  const admit = vi.fn<(action: () => void) => void>();
  const rect = renderOverlay({ ...binding, beforeAction: admit })!;
  pointer(rect, 'pointerdown', 10, 10);
  pointer(rect, 'pointerup', 74, 46);
  renderOverlay({ ...binding, selectedId: null });
  act(() => admit.mock.calls[0]![0]());
  expect(editor.beginGesture).not.toHaveBeenCalled();
  expect(editor.commitGesture).not.toHaveBeenCalled();
});

it('starts a fresh drag after admission refused the released drag on the same title', () => {
  const { binding, editor } = fixture();
  const admit = vi.fn<(action: () => void) => void>();
  const rect = renderOverlay({ ...binding, beforeAction: admit })!;
  pointer(rect, 'pointerdown', 10, 10);
  pointer(rect, 'pointerup', 80, 10);
  pointer(rect, 'pointerdown', 10, 10);
  pointer(rect, 'pointerup', 74, 46);
  expect(admit).toHaveBeenCalledTimes(2);
  act(() => admit.mock.calls[0]![0]());
  expect(editor.commitGesture).not.toHaveBeenCalled();
  act(() => admit.mock.calls[1]![0]());
  expect(editor.previewGesture).toHaveBeenCalledExactlyOnceWith({
    transform: { ...title.transform, x: 0.25, y: 0.48 },
  });
  expect(editor.commitGesture).toHaveBeenCalledOnce();
});

it.each([false, true])(
  'cancels a title drag on window blur with admission pending=%s',
  (pending) => {
    const { binding, editor } = fixture();
    const admit = vi.fn<(action: () => void) => void>();
    const rect = renderOverlay(pending ? { ...binding, beforeAction: admit } : binding)!;
    pointer(rect, 'pointerdown', 10, 10);
    pointer(rect, 'pointermove', 74, 46);
    act(() => window.dispatchEvent(new Event('blur')));
    pointer(rect, 'pointerup', 74, 46);
    if (pending) act(() => admit.mock.calls[0]![0]());
    expect(editor.commitGesture).not.toHaveBeenCalled();
    expect(editor.cancelGesture).toHaveBeenCalledTimes(pending ? 0 : 1);
    pointer(rect, 'pointerdown', 10, 10);
    pointer(rect, 'pointerup', 74, 46);
    if (pending) act(() => admit.mock.calls[1]![0]());
    expect(editor.commitGesture).toHaveBeenCalledOnce();
  }
);

it('switches text attachment in Placement and rejects unavailable conversions', async () => {
  const { editor } = fixture();
  let currentGeometry: ReviewAnnotationGeometry | null = null;
  const listeners = new Set<() => void>();
  const setGeometry = (next: ReviewAnnotationGeometry | null) => {
    currentGeometry = next;
    for (const listener of listeners) listener();
  };
  let value = title;
  const previewGesture = vi.fn();
  const commitGesture = vi.fn(async () => true);
  function Harness() {
    const [clip, setClip] = useState(title);
    value = clip;
    const lane = { ...editor.lane, textClips: [clip] };
    return (
      <ReviewInspectorPresentation value="all">
        <ReviewAnnotationTextInspector
          clip={clip}
          busy={false}
          editor={{
            ...editor,
            lane,
            previewLane: lane,
            geometry: {
              read: () => currentGeometry,
              subscribe: (listener) => {
                listeners.add(listener);
                return () => {
                  listeners.delete(listener);
                };
              },
            },
            changeText: (_id, edit) => setClip(edit),
            previewGesture,
            commitGesture,
          }}
        />
      </ReviewInspectorPresentation>
    );
  }
  act(() => root.render(<Harness />));

  // Unavailable feedback when geometry is absent.
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    labels('gallery.videoReview.annotationAttachmentUnavailable')
  );

  // Publishing valid zoomed geometry enables attachment switching and preserves visual placement.
  const zoomGeometry = createReviewAnnotationGeometry({
    source: { width: 640, height: 360 },
    output: { width: 1280, height: 720 },
    camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
    background: { enabled: false },
  })!;
  act(() => setGeometry(zoomGeometry));
  expect(host.querySelector('[role="status"]')).toBeNull();

  await choose(
    'gallery.videoReview.annotationAttachment',
    'gallery.videoReview.annotationContentAttachment'
  );
  expect(reviewAnnotationTextAttachment(value)).toBe('content');
  expect(value.transform.width).toBeCloseTo(title.transform.width / 2, 8);
  expect(value.transform.height).toBeCloseTo(title.transform.height / 2, 8);
  expect(value.fontSize).toBeCloseTo(title.fontSize / 2, 8);

  // Editing canonical placement fields previews and commits transform updates.
  setValue('gallery.videoReview.annotationX', '25');
  setValue('gallery.videoReview.annotationRotation', '45');
  expect(previewGesture).toHaveBeenCalledWith({
    transform: expect.objectContaining({ x: 0.25 }),
  });
  expect(previewGesture).toHaveBeenCalledWith({
    transform: expect.objectContaining({ rotation: Math.PI / 4 }),
  });
  expect(commitGesture).toHaveBeenCalledTimes(2);

  // Out-of-range geometry disables switching and shows placement feedback without mutating clip.
  const reflected = {
    ...zoomGeometry,
    contentToViewport: [-2, 0, 0, 0, 2, 0, 0, 0, 1] as typeof zoomGeometry.contentToViewport,
    viewportToContent: [-0.5, 0, 0, 0, 0.5, 0, 0, 0, 1] as typeof zoomGeometry.viewportToContent,
  };
  act(() => setGeometry(reflected));
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    labels('gallery.videoReview.annotationAttachmentUnavailable')
  );
  expect(reviewAnnotationTextAttachment(value)).toBe('content');
});

it('moves projected content text with pointer and keyboard and cancels invalid projections', () => {
  const zoomGeometry = createReviewAnnotationGeometry({
    source: { width: 640, height: 360 },
    output: { width: 1280, height: 720 },
    camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
    background: { enabled: false },
  })!;
  const { binding, editor } = fixture();
  const contentClip = {
    ...title,
    attachment: 'content' as const,
    transform: { x: 0.3, y: 0.3, width: 0.2, height: 0.1, rotation: 0 },
  };
  const lane = { ...editor.lane, textClips: [contentClip] };
  const contentBinding: ReviewAnnotationEditing = {
    ...binding,
    editor: { ...editor, lane, previewLane: lane },
  };

  // With geometry, content overlay renders a projected polygon.
  act(() =>
    root.render(
      <ReviewAnnotationTextOverlay binding={contentBinding} geometry={zoomGeometry} size={size} />
    )
  );
  const svg = host.querySelector('svg')!;
  const polygon = svg.querySelector<SVGPolygonElement>('polygon[role="button"]')!;
  expect(polygon).not.toBeNull();
  expect(svg.getAttribute('viewBox')).toBe('0 0 1280 720');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 360));
  Object.assign(polygon, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    releasePointerCapture: vi.fn(),
  });

  // Dragging 64 CSS px right (= 128 viewport px = 32 content px = +0.05 normalized x under 2x zoom).
  const dispatch = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    act(() => polygon.dispatchEvent(event));
  };
  dispatch('pointerdown', 320, 180);
  dispatch('pointermove', 384, 216);
  dispatch('pointerup', 384, 216);
  expect(editor.previewGesture).toHaveBeenLastCalledWith({
    transform: {
      ...contentClip.transform,
      x: contentClip.transform.x + 0.05,
      y: contentClip.transform.y + 0.05,
    },
  });
  expect(editor.commitGesture).toHaveBeenCalledOnce();

  // Keyboard Shift+ArrowRight (10 CSS px = 20 viewport px = 5 content px = 5/640 normalized x).
  act(() => key(polygon, 'ArrowRight', true));
  expect(editor.previewGesture).toHaveBeenLastCalledWith({
    transform: {
      ...contentClip.transform,
      x: contentClip.transform.x + 5 / 640,
    },
  });
  expect(editor.commitGesture).toHaveBeenCalledTimes(2);

  // Invalid inverse projection refuses both pointer and keyboard commits, including mid-drag release.
  const horizonGeometry: ReviewAnnotationGeometry = {
    ...zoomGeometry,
    viewportToContent: [1, 0, 0, 0, 1, 0, -0.002, 0, 1.5],
  };
  act(() =>
    root.render(
      <ReviewAnnotationTextOverlay
        binding={contentBinding}
        geometry={horizonGeometry}
        size={size}
      />
    )
  );
  const horizonSvg = host.querySelector('svg')!;
  const horizonPolygon = horizonSvg.querySelector<SVGPolygonElement>('polygon[role="button"]')!;
  vi.spyOn(horizonSvg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 360));
  Object.assign(horizonPolygon, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    releasePointerCapture: vi.fn(),
  });
  const horizonDispatch = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 2 });
    act(() => horizonPolygon.dispatchEvent(event));
  };
  horizonDispatch('pointerdown', 320, 180);
  horizonDispatch('pointermove', 340, 180);
  horizonDispatch('pointerup', 400, 180);
  expect(editor.cancelGesture).toHaveBeenCalledOnce();
  expect(editor.commitGesture).toHaveBeenCalledTimes(2);

  const invalidInverse: ReviewAnnotationGeometry = {
    ...zoomGeometry,
    viewportToContent: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
  act(() =>
    root.render(
      <ReviewAnnotationTextOverlay binding={contentBinding} geometry={invalidInverse} size={size} />
    )
  );
  const badSvg = host.querySelector('svg')!;
  const badPolygon = badSvg.querySelector<SVGPolygonElement>('polygon[role="button"]')!;
  vi.spyOn(badSvg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 360));
  Object.assign(badPolygon, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    releasePointerCapture: vi.fn(),
  });
  const badDispatch = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 3 });
    act(() => badPolygon.dispatchEvent(event));
  };
  badDispatch('pointerdown', 320, 180);
  badDispatch('pointerup', 384, 216);
  act(() => key(badPolygon, 'ArrowRight', true));
  expect(editor.commitGesture).toHaveBeenCalledTimes(2);
});
