// @vitest-environment jsdom
import { ReviewFeedbackHost, ReviewFeedbackProvider } from './feedback';
import { ReviewAnnotationIssue } from './annotation-feedback';
import {
  createReviewPrivacy,
  createReviewRectangle,
} from '../../features/video/review/annotation-effects/shape';
import {
  cameraSplitPanels,
  interpolateCameraScreen,
  type CameraScreenPanel,
} from '../../features/video/project/camera/split';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import { createLiveTool } from './live-region-edit';
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  ANNOTATION_TEXT_TEMPLATES_KEY,
  createBrowserReviewTextTemplateStorage,
} from '../persistence/annotation-text-templates/storage';
import { installPersistenceLockManagerForTests } from '../persistence/infrastructure/mutation-barrier';
import {
  captureReviewTextTemplate,
  reviewBuiltinTextTemplates,
} from '../../features/video/review/annotation-effects/text-templates';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { parseVideoWorkspace } from '../persistence/review-workspaces/parser';
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { useReviewAdvanced } from './use-advanced';
import { useReviewAnnotationEffects } from './annotation-effects-editor';
import { useReviewSnapshot } from './use-session';
import type { ReviewOperation } from '../../features/video/review/types';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { anchorReviewVisual } from '../../features/video/review/visual-anchor';
import { prepareTranslations, translate, type AppLocale } from '../../platform/i18n';
import { catalogFixtureMessages } from '../../platform/i18n/catalog-fixture.test-support';
import {
  createReviewAnnotationGeometry,
  reviewAnnotationSplitScreenTransform,
  reviewAnnotationTextAttachment,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import type { ReviewAnnotationEditing } from './annotation-effects-overlay';
import { ReviewAnnotationTextInspector } from './annotation-text-inspector';
import {
  createReviewTextTemplateIdentityStore,
  ReviewTextTemplateIdentityContext,
} from './annotation-text-templates';
import { ReviewAnnotationTextOverlay } from './annotation-text-overlay';
import { ReviewInspectorPresentation } from './inspector-sections';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: AppLocale) => catalogFixtureMessages(locale),
}));
vi.mock('../../features/editor-history/policy', async (load) => ({
  ...(await load<typeof import('../../features/editor-history/policy')>()),
  EDITOR_HISTORY_LIMITS: Object.freeze({ maxActions: 12, maxBytes: 8 * 1024 * 1024 }),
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
    changeShape: vi.fn(),
    splitShape: vi.fn(),
    copyGroup: vi.fn(),
    canvasActive: false,
    selectCanvas: vi.fn(),
    updateCanvas: vi.fn(),
    transfer: vi.fn(),
    reorderLayers: vi.fn(),
    orderShape: vi.fn(),
    liveTool: createLiveTool(),
    solo: { read: () => null, subscribe: () => () => {}, show: () => () => {} },
    layout: { read: () => null, subscribe: () => () => {}, show: () => () => {} },
    selectGraphic: vi.fn(),
    previewBatch: vi.fn(),
    applyBatch: vi.fn(),
    curveSelection: { read: () => null, subscribe: () => () => {}, show: () => () => {} },
    change: vi.fn(),
    changeText: vi.fn<ReviewAnnotationEditing['editor']['changeText']>(),
    enabled: vi.fn(),
    remove: vi.fn(),
    duplicate: vi.fn(),
    beginGesture: vi.fn<ReviewAnnotationEditing['editor']['beginGesture']>(() => true),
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
  const motion = host.querySelector<HTMLDetailsElement>('[data-section="animation"] details')!;
  expect(motion.open).toBe(false);
  await act(async () => motion.querySelector('summary')!.click());
  expect(motion.open).toBe(true);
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
  setValue('gallery.videoReview.annotationTextPhaseTime', '0.6');
  setValue('gallery.videoReview.annotationTextDistance', '24');
  const selectPhase = (index: number) => {
    const buttons = host.querySelectorAll<HTMLButtonElement>(
      '[data-property-segments]:has(+ .review-text-motion-phase) button'
    );
    const before = value;
    act(() => buttons[index]!.click());
    expect(buttons[index]!.getAttribute('aria-pressed')).toBe('true');
    expect(value).toBe(before);
  };
  selectPhase(1);
  await choose(
    'gallery.videoReview.annotationTextHold',
    'gallery.videoReview.annotationTextPreset_shine'
  );
  expect(
    host.querySelector(
      `input[aria-label="${labels('gallery.videoReview.annotationTextPhaseTime')}"]`
    )
  ).toBeNull();
  setValue('gallery.videoReview.annotationTextPeriod', '2.5');
  setValue('gallery.videoReview.annotationTextAmount', '60');
  selectPhase(2);
  await choose(
    'gallery.videoReview.annotationTextExit',
    'gallery.videoReview.annotationTextPreset_cascade'
  );
  setValue('gallery.videoReview.annotationTextPhaseTime', '0.9');
  setValue('gallery.videoReview.annotationTextStagger', '70');
  setValue('gallery.videoReview.annotationTextFontSize', '11');
  expect(value).toMatchObject({
    entrance: { preset: 'slide', direction: 'left', duration: 0.6, distance: 0.24 },
    loop: { preset: 'shine', period: 2.5, amount: 0.6 },
    exit: { preset: 'cascade', duration: 0.9, stagger: 0.7 },
    fontSize: 0.11,
  });
  selectPhase(0);
  expect(Number(field('gallery.videoReview.annotationTextDistance').value)).toBe(24);
  selectPhase(1);
  await choose(
    'gallery.videoReview.annotationTextHold',
    'gallery.videoReview.annotationTextPreset_none'
  );
  expect(value.loop).toEqual({ preset: 'none', period: 2.5, amount: 0.6 });
});

function alignmentButtons() {
  const name = labels('gallery.videoReview.annotationTextAlign');
  return [
    ...host.querySelectorAll<HTMLButtonElement>(`[role="group"][aria-label="${name}"] button`),
  ];
}

it('lets a busy inspector show another phase while keeping its edits disabled', () => {
  const { editor } = fixture();
  act(() =>
    root.render(
      <ReviewInspectorPresentation value="all">
        <ReviewAnnotationTextInspector clip={title} busy editor={editor} />
      </ReviewInspectorPresentation>
    )
  );
  const alignment = alignmentButtons();
  expect(alignment).toHaveLength(3);
  expect(alignment.every((option) => option.disabled)).toBe(true);
  act(() => alignment[0]!.click());
  expect(editor.changeText).not.toHaveBeenCalled();
  const exit = host.querySelectorAll<HTMLButtonElement>(
    '[data-property-segments]:has(+ .review-text-motion-phase) button'
  )[2]!;
  act(() => exit.click());
  expect(exit.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector<HTMLButtonElement>('.review-text-motion-phase button')?.disabled).toBe(
    true
  );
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
  if (node) return node;
  const group = [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')].find((element) => {
    if (element.getAttribute('aria-label') === name) return true;
    const labelledBy = element.getAttribute('aria-labelledby');
    return Boolean(
      labelledBy && host.ownerDocument.getElementById(labelledBy)?.textContent?.trim() === name
    );
  });
  const radio = group?.querySelector<HTMLButtonElement>(
    'button[role="radio"][aria-checked="false"]'
  );
  if (radio) return radio;
  throw new Error(`Missing button ${name}`);
}

async function chooseTemplate(name: string) {
  await act(async () => button(labels('gallery.videoReview.annotationTextTemplates')).click());
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => input(search, name));
  const choice = [...host.querySelectorAll<HTMLButtonElement>('.review-preset-card')].find(
    (node) => node.lastElementChild?.textContent === name
  );
  if (!choice) throw new Error(`Missing template ${name}`);
  await act(async () => {
    choice.click();
    choice.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
}

function expectTemplate(name: string) {
  expect(button(labels('gallery.videoReview.annotationTextTemplates')).textContent).toContain(name);
}

it('hides a title from its actions and restores it inline without changing its other fields', async () => {
  const mounted = mountEditableTitle();
  await mounted.render();
  const label = labels('gallery.videoReview.annotationEnabled');
  expect(host.textContent).not.toContain(label);
  act(() => button(labels('gallery.videoReview.hideFromVideo')).click());
  expect(mounted.read()).toEqual({ ...title, enabled: false });
  act(() => button(labels('gallery.videoReview.showInVideo')).click());
  expect(mounted.read()).toEqual(title);
  act(() => button(labels('gallery.videoReview.hideFromVideo')).click());
  const show = button(label);
  expect(show.getAttribute('aria-label')).toBe(labels('shared.ui.stateChoice.on'));
  act(() => show.click());
  expect(mounted.read()).toEqual(title);
  expect(host.textContent).not.toContain(label);
});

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
  const alignment = alignmentButtons();
  expect(alignment.map((option) => option.getAttribute('aria-label'))).toEqual([
    labels('gallery.videoReview.annotationTextAlignLeft'),
    labels('gallery.videoReview.annotationTextAlignCenter'),
    labels('gallery.videoReview.annotationTextAlignRight'),
  ]);
  expect(alignment[1]!.getAttribute('aria-pressed')).toBe('true');
  act(() => alignment[2]!.click());
  expect(alignment[1]!.getAttribute('aria-pressed')).toBe('false');
  expect(alignment[2]!.getAttribute('aria-pressed')).toBe('true');
  setValue('gallery.videoReview.annotationTextLineHeight', '130');
  setValue('gallery.videoReview.annotationTextLetterSpacing', '4');
  expect(Number(field('gallery.videoReview.annotationTextOpacity').value)).toBe(100);
  setValue('gallery.videoReview.annotationTextOpacity', '70');
  setValue('gallery.videoReview.annotationTextPaddingX', '25');
  setValue('gallery.videoReview.annotationTextPaddingY', '10');
  act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
  setValue('gallery.videoReview.annotationTextOutlineWidth', '8');
  setValue('gallery.videoReview.annotationTextOutlineOpacity', '80');
  act(() => button(labels('gallery.videoReview.annotationTextShadow')).click());
  const shadow = field('gallery.videoReview.annotationTextShadowBlur').closest('details')!;
  expect(field('gallery.videoReview.annotationTextShadowOpacity').closest('details')).toBe(shadow);
  expect(shadow.open).toBe(false);
  await act(async () => shadow.querySelector('summary')!.click());
  expect(shadow.open).toBe(true);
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
          storage = { ...storage, ...next };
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
  expect(personal?.querySelector('legend')).toBeNull();
  expect(personal?.getAttribute('aria-label')).toBe(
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
  expect(confirm().disabled).toBe(true);
  act(() => button(labels('gallery.videoReview.annotationTextTemplateSaveNew')).click());
  expect(profile.read()).toMatchObject({ records: [] });
  expect(name.value).toBe('Свежий заголовок');
  expect(confirm().disabled).toBe(false);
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
  const personalDisclosure = [
    ...host.querySelectorAll<HTMLDetailsElement>('[data-ui="gallery.videoReview.disclosure"]'),
  ].find((node) =>
    node
      .querySelector('summary')
      ?.textContent?.includes(labels('gallery.videoReview.annotationTextTemplatesPersonal'))
  )!;
  await act(async () => {
    personalDisclosure.querySelector('summary')!.click();
  });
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
  const personalDisclosure = [
    ...host.querySelectorAll<HTMLDetailsElement>('[data-ui="gallery.videoReview.disclosure"]'),
  ].find((node) =>
    node
      .querySelector('summary')
      ?.textContent?.includes(labels('gallery.videoReview.annotationTextTemplatesPersonal'))
  )!;
  await act(async () => {
    personalDisclosure.querySelector('summary')!.click();
  });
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

function withTextFeedback(editor: ReviewAnnotationEditing['editor'], inspector: ReactNode) {
  return (
    <ReviewFeedbackProvider>
      {inspector}
      <ReviewAnnotationIssue editor={editor} busy={false} admit={(action) => action()} />
      <ReviewFeedbackHost />
    </ReviewFeedbackProvider>
  );
}

it('cancels or confirms a text draft and routes retry through the editor', () => {
  const { editor } = fixture();
  const render = (overrides: Partial<ReviewAnnotationEditing['editor']> = {}) => {
    const current = { ...editor, ...overrides };
    act(() =>
      root.render(
        withTextFeedback(
          current,
          <ReviewAnnotationTextInspector clip={title} editor={current} busy={false} />
        )
      )
    );
  };
  render();
  const text = host.querySelector('textarea')!;
  expect(text.maxLength).toBe(4096);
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
  expect(host.querySelectorAll('[data-review-issue="annotation-save"]')).toHaveLength(1);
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
function pointer(node: SVGGeometryElement, type: string, x: number, y: number, id = 1, button = 0) {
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

it('moves a mirrored layer title consistently with the screen pointer and arrow keys', () => {
  const { binding, editor } = fixture();
  const geometry: ReviewAnnotationGeometry = {
    ...createReviewAnnotationGeometry({
      source: size,
      output: size,
      background: { enabled: false },
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    })!,
    layer: {
      stage: size,
      matrix: [-0.5, 0, 640, 0, 0.5, 0, 0, 0, 1],
      inverse: [-2, 0, 1280, 0, 2, 0, 0, 0, 1],
    },
  };
  host.setAttribute('data-ui', 'gallery.videoReview.stage');
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 640, 360));
  act(() =>
    root.render(
      <ReviewAnnotationTextOverlay
        binding={binding}
        size={{ width: 320, height: 180 }}
        geometry={geometry}
      />
    )
  );
  const rect = host.querySelector('rect')!;
  vi.spyOn(rect.ownerSVGElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(330, 20, 320, 180)
  );
  Object.assign(rect, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  pointer(rect, 'pointerdown', 490, 110);
  pointer(rect, 'pointerup', 500, 110);
  const expected = { transform: { ...title.transform, x: title.transform.x - 10 / 320 } };
  expect(editor.previewGesture).toHaveBeenLastCalledWith(expected);
  act(() => key(rect, 'ArrowRight', true));
  expect(editor.previewGesture).toHaveBeenLastCalledWith(expected);
  expect(editor.commitGesture).toHaveBeenCalledTimes(2);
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

it('projects text overlays into split panes, unprojects drags, and keeps overlay untransformed', () => {
  const shrink = cameraSplitPanels('right', 'shrink').screen;
  const shift = cameraSplitPanels('right', 'shift', {
    ratio: '1/2',
    screenPan: { x: 0.2, y: 0 },
  }).screen;
  const interpolated = interpolateCameraScreen(shrink, shift, 0.5);
  const overlaySplit = cameraSplitPanels('right', 'overlay').screen;

  const baseGeometry = createReviewAnnotationGeometry({
    source: size,
    output: size,
    background: { enabled: false },
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  })!;
  const zoomGeometry = createReviewAnnotationGeometry({
    source: size,
    output: size,
    background: { enabled: false },
    camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
  })!;

  const mountTextOverlay = (
    binding: ReviewAnnotationEditing,
    geometry: ReviewAnnotationGeometry,
    splitScreen?: CameraScreenPanel | null
  ) => {
    act(() =>
      root.render(
        <ReviewAnnotationTextOverlay
          binding={binding}
          size={size}
          geometry={geometry}
          splitScreen={splitScreen}
        />
      )
    );
    const view = host.querySelector<SVGSVGElement>(
      '[data-ui="gallery.videoReview.annotationTextOverlay"]'
    )!;
    const target = view.querySelector<SVGGeometryElement>('[role="button"]')!;
    vi.spyOn(view, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, size.width, size.height)
    );
    Object.assign(target, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
    });
    return { view, target };
  };

  // Viewport text across shrink, shift, and interpolated split panes.
  for (const split of [shrink, shift, interpolated]) {
    const { binding, editor } = fixture();
    const { target } = mountTextOverlay(binding, baseGeometry, split);
    const expected = reviewAnnotationSplitScreenTransform(baseGeometry.viewport, split)!;
    const pane = host.querySelector('[data-ui="gallery.videoReview.annotationTextSplitPane"]');
    const group = host.querySelector(
      '[data-ui="gallery.videoReview.annotationTextSplitTransform"]'
    );
    expect(pane?.getAttribute('clip-path')).toMatch(/^url\(#.+-split\)$/);
    expect(group?.getAttribute('transform')).toBe(expected.svgTransform);
    const clipRect = host.querySelector('clipPath[id$="-split"] rect')!;
    expect(Number(clipRect.getAttribute('x'))).toBeCloseTo(expected.clipRect.x, 6);
    expect(Number(clipRect.getAttribute('y'))).toBeCloseTo(expected.clipRect.y, 6);
    expect(Number(clipRect.getAttribute('width'))).toBeCloseTo(expected.clipRect.width, 6);
    expect(Number(clipRect.getAttribute('height'))).toBeCloseTo(expected.clipRect.height, 6);

    // Pointer in the webcam pane (right half, outside screen clip) must not start a drag.
    pointer(target, 'pointerdown', 560, 180);
    pointer(target, 'pointermove', 590, 200);
    pointer(target, 'pointerup', 590, 200);
    expect(editor.beginGesture).not.toHaveBeenCalled();
    expect(editor.previewGesture).not.toHaveBeenCalled();
    expect(editor.commitGesture).not.toHaveBeenCalled();

    // Drag inside the screen pane maps delta back through split scale into canonical space.
    const startX = expected.clipRect.x + 40;
    const startY = expected.clipRect.y + 20;
    pointer(target, 'pointerdown', startX, startY);
    pointer(target, 'pointermove', startX + 32, startY + 18);
    pointer(target, 'pointerup', startX + 32, startY + 18);
    const lastDrag = editor.previewGesture.mock.lastCall?.[0] as {
      transform?: typeof title.transform;
    };
    expect(lastDrag?.transform?.x).toBeCloseTo(
      title.transform.x + 32 / (size.width * split.width),
      8
    );
    expect(lastDrag?.transform?.y).toBeCloseTo(
      title.transform.y + 18 / (size.height * split.height),
      8
    );
    expect(editor.commitGesture).toHaveBeenCalledOnce();

    // Keyboard nudging remains functional in canonical space.
    act(() => key(target, 'ArrowRight', true));
    const lastKey = editor.previewGesture.mock.lastCall?.[0] as {
      transform?: typeof title.transform;
    };
    expect(lastKey?.transform?.x).toBeCloseTo(title.transform.x + 10 / size.width, 8);
  }

  // Content-attached text under zoomed camera + shrink split unprojects through split and zoom.
  {
    const { binding, editor } = fixture();
    const contentClip = { ...title, attachment: 'content' as const };
    const lane = { ...editor.lane, textClips: [contentClip] };
    const expectedShrink = reviewAnnotationSplitScreenTransform(zoomGeometry.viewport, shrink)!;
    const { target } = mountTextOverlay(
      { ...binding, editor: { ...editor, lane, previewLane: lane } },
      zoomGeometry,
      shrink
    );
    expect(target.tagName.toLowerCase()).toBe('polygon');
    expect(
      host
        .querySelector('[data-ui="gallery.videoReview.annotationTextSplitTransform"]')
        ?.getAttribute('transform')
    ).toBe(expectedShrink.svgTransform);

    pointer(target, 'pointerdown', 560, 180);
    pointer(target, 'pointermove', 590, 200);
    pointer(target, 'pointerup', 590, 200);
    expect(editor.beginGesture).not.toHaveBeenCalled();

    const startX = expectedShrink.clipRect.x + 40;
    const startY = expectedShrink.clipRect.y + 20;
    pointer(target, 'pointerdown', startX, startY);
    pointer(target, 'pointermove', startX + 32, startY + 18);
    pointer(target, 'pointerup', startX + 32, startY + 18);
    const lastContent = editor.previewGesture.mock.lastCall?.[0] as {
      transform?: typeof title.transform;
    };
    expect(lastContent?.transform?.x).toBeCloseTo(
      contentClip.transform.x + 32 / (size.width * 2 * shrink.width),
      8
    );
    expect(lastContent?.transform?.y).toBeCloseTo(
      contentClip.transform.y + 18 / (size.height * 2 * shrink.height),
      8
    );
    expect(editor.commitGesture).toHaveBeenCalledOnce();
  }

  // Shape-parented text under shrink split preserves parent/fontSize while unprojecting drag delta.
  {
    const { binding, editor } = fixture();
    const shape = createReviewRectangle(0, 5, 0);
    const parent = shapeParent(shape.id, shape);
    const parented = { ...title, parent };
    const lane = { ...editor.lane, textClips: [parented], shapeClips: [shape] };
    const expectedShrink = reviewAnnotationSplitScreenTransform(baseGeometry.viewport, shrink)!;
    const { target } = mountTextOverlay(
      { ...binding, editor: { ...editor, lane, previewLane: lane } },
      baseGeometry,
      shrink
    );
    expect(
      host
        .querySelector('[data-ui="gallery.videoReview.annotationTextSplitTransform"]')
        ?.getAttribute('transform')
    ).toBe(expectedShrink.svgTransform);

    const startX = expectedShrink.clipRect.x + 40;
    const startY = expectedShrink.clipRect.y + 20;
    pointer(target, 'pointerdown', startX, startY);
    pointer(target, 'pointermove', startX + 32, startY + 18);
    pointer(target, 'pointerup', startX + 32, startY + 18);
    const lastParented = editor.previewGesture.mock.lastCall?.[0] as {
      parent?: typeof parent;
      fontSize?: number;
      transform?: typeof title.transform;
    };
    expect(lastParented?.parent).toEqual(parent);
    expect(lastParented?.fontSize).toBe(parented.fontSize);
    expect(lastParented?.transform?.x).toBeCloseTo(
      parented.transform.x + 32 / (size.width * shrink.width),
      8
    );
    expect(lastParented?.transform?.y).toBeCloseTo(
      parented.transform.y + 18 / (size.height * shrink.height),
      8
    );
    expect(editor.commitGesture).toHaveBeenCalledOnce();
  }

  // Overlay split and ordinary (null) keep the untransformed path without split wrappers.
  for (const inactive of [overlaySplit, null]) {
    const { binding, editor } = fixture();
    const { target } = mountTextOverlay(binding, baseGeometry, inactive);
    expect(
      host.querySelector('[data-ui="gallery.videoReview.annotationTextSplitPane"]')
    ).toBeNull();
    pointer(target, 'pointerdown', 10, 10);
    pointer(target, 'pointermove', 74, 46);
    pointer(target, 'pointerup', 74, 46);
    expect(editor.previewGesture).toHaveBeenLastCalledWith({
      transform: { ...title.transform, x: 0.25, y: 0.48 },
    });
    expect(editor.commitGesture).toHaveBeenCalledOnce();
  }
});

it('uses the same rectangle number for a text parent and a mask after a blur area', async () => {
  const { editor } = fixture();
  const blur = createReviewPrivacy(1, 4, 0, 'blur');
  const first = createReviewRectangle(1, 4, 1);
  const second = createReviewRectangle(1, 4, 2);
  const mask = { sourceId: second.id, inverted: false, feather: 0 };
  const clip = { ...title, order: 3, layerStyle: { mask } };
  const lane = { ...editor.lane, textClips: [clip], shapeClips: [blur, first, second] };
  const geometry = createReviewAnnotationGeometry({
    source: size,
    output: size,
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    background: { enabled: false },
  })!;
  let edited = title;
  act(() =>
    root.render(
      <ReviewInspectorPresentation value="all">
        <ReviewAnnotationTextInspector
          headerTemplates
          clip={clip}
          busy={false}
          time={2}
          editor={{
            ...editor,
            lane,
            previewLane: lane,
            geometry: { read: () => geometry, subscribe: () => () => undefined },
            changeText: (_id, change) => {
              edited = change(clip);
            },
          }}
        />
      </ReviewInspectorPresentation>
    )
  );
  const rectangle = labels('gallery.videoReview.shapeName');
  expect(button(labels('gallery.videoReview.layerSource')).textContent).toContain(rectangle + ' 3');
  await act(async () => button(labels('gallery.videoReview.annotationAttachment')).click());
  const parents = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].filter(
    (item) => item.textContent?.startsWith(rectangle)
  );
  expect(parents.map((item) => item.textContent)).toEqual([rectangle + ' 2', rectangle + ' 3']);
  await act(async () => parents[1]!.click());
  expect(edited.parent?.id).toBe(mask.sourceId);
  expect(edited.layerStyle?.mask).toEqual(mask);
});

it('binds a title to a moving shape and releases it in place at the selected time', async () => {
  const { editor } = fixture();
  const shape = createReviewRectangle(1, 4, 1);
  shape.keys = {
    x: [
      { at: 0, id: 'left', value: 0, transition: 'linear' },
      { at: 2, id: 'right', value: 0.2, transition: 'linear' },
    ],
  };
  const geometry = createReviewAnnotationGeometry({
    source: { width: 640, height: 360 },
    output: { width: 1280, height: 720 },
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    background: { enabled: false },
  })!;
  let value = title;
  function Harness({ time }: { time: number }) {
    const [clip, setClip] = useState(title);
    value = clip;
    const lane = { ...editor.lane, textClips: [clip], shapeClips: [shape] };
    return (
      <ReviewInspectorPresentation value="all">
        <ReviewAnnotationTextInspector
          time={time}
          clip={clip}
          busy={false}
          editor={{
            ...editor,
            lane,
            previewLane: lane,
            geometry: { read: () => geometry, subscribe: () => () => undefined },
            changeText: (_id, edit) => setClip(edit),
          }}
        />
      </ReviewInspectorPresentation>
    );
  }
  act(() => root.render(<Harness time={1} />));
  const select = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${labels('gallery.videoReview.annotationAttachment')}"]`
  )!;
  await act(async () => select.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
    item.textContent?.includes(labels('gallery.videoReview.shapeName'))
  )!;
  await act(async () => option.click());
  expect(value.parent?.id).toBe(shape.id);
  const end = shape.end;
  shape.end = 2;
  act(() => root.render(<Harness time={3} />));
  expect(select.disabled).toBe(true);
  await act(async () => select.click());
  expect(value.parent?.id).toBe(shape.id);
  shape.end = end;
  act(() => root.render(<Harness time={3} />));
  expect(select.disabled).toBe(false);
  await choose(
    'gallery.videoReview.annotationAttachment',
    'gallery.videoReview.annotationViewportAttachment'
  );
  expect(value.parent).toBeUndefined();
  expect(value.clipToBox).toBe(true);
  expect(value.transform.x).toBeCloseTo(title.transform.x + 0.2, 8);
});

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
          alignment={<div data-graphic-alignment="" />}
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
  const geometry = field('gallery.videoReview.annotationX').closest('details')!;
  const links = button(labels('gallery.videoReview.annotationAttachment')).closest('details')!;
  expect(links.nextElementSibling?.hasAttribute('data-graphic-alignment')).toBe(true);
  expect(links.parentElement?.nextElementSibling).toBe(geometry);
  expect(geometry.open).toBe(false);
  await act(async () => geometry.querySelector('summary')!.click());
  expect(geometry.open).toBe(true);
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

it(
  'keeps My templates collapsed by default, preserves template label after manual edits, ' +
    'and resets via changeText',
  async () => {
    const profile = templateProfile();
    const mounted = mountEditableTitle();
    await mounted.render();
    const personalDisclosure = [
      ...host.querySelectorAll<HTMLDetailsElement>('[data-ui="gallery.videoReview.disclosure"]'),
    ].find((node) =>
      node
        .querySelector('summary')
        ?.textContent?.includes(labels('gallery.videoReview.annotationTextTemplatesPersonal'))
    );
    expect(personalDisclosure).not.toBeNull();
    expect(personalDisclosure?.open).toBe(false);
    expect(personalDisclosure?.querySelector('fieldset')?.querySelector('legend')).toBeNull();

    // Built-in template stays visible in the trigger after a manual typography edit and can be reapplied.
    const markerLabel = labels('gallery.videoReview.annotationTextTemplate_marker');
    await chooseTemplate(markerLabel);
    expectTemplate(markerLabel);
    setValue('gallery.videoReview.annotationTextFontSize', '14');
    expectTemplate(markerLabel);
    expect(host.querySelector('.review-text-template-label')).toBeNull();
    await chooseTemplate(markerLabel);
    expect(mounted.read().fontSize).toBe(reviewBuiltinTextTemplates.marker.fontSize);

    // Personal template stays visible in the trigger after a manual edit without a stray duplicate span.
    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Custom Look'));
    await act(async () =>
      button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click()
    );
    expectTemplate('Custom Look');
    setValue('gallery.videoReview.annotationTextFontSize', '16');
    expectTemplate('Custom Look');
    expect(host.querySelector('.review-text-template-label')).toBeNull();
    expect(profile.read()).toMatchObject({ records: [{ name: 'Custom Look' }] });

    // Reset action restores clean template while preserving text, timing, and transform.
    const beforeReset = mounted.read();
    const reset = host.querySelector<HTMLButtonElement>('[data-selection-action="reset"]');
    expect(reset).not.toBeNull();
    act(() => reset!.click());
    expect(mounted.read()).toMatchObject({
      text: beforeReset.text,
      start: beforeReset.start,
      end: beforeReset.end,
      transform: beforeReset.transform,
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    });
  }
);

it(
  'renders standalone appearance groups, dependent parameter insets, separated motion phases, ' +
    'notices, and remembers tabs',
  async () => {
    const { editor } = fixture();
    const clipA = {
      ...title,
      id: 'clip-a',
      appearance: {
        ...reviewBuiltinTextTemplates.marker.appearance,
        outline: { ...reviewBuiltinTextTemplates.marker.appearance.outline, enabled: true },
        shadow: { ...reviewBuiltinTextTemplates.marker.appearance.shadow, enabled: true },
      },
      entrance: { ...title.entrance, preset: 'slide' as const },
      loop: { ...title.loop, preset: 'shine' as const },
      exit: { ...title.exit, preset: 'fade' as const },
    };
    const clipB = {
      ...title,
      id: 'clip-b',
      appearance: {
        ...reviewBuiltinTextTemplates.clean.appearance,
        background: {
          ...reviewBuiltinTextTemplates.clean.appearance.background,
          mode: 'none' as const,
        },
        outline: { ...reviewBuiltinTextTemplates.clean.appearance.outline, enabled: false },
        shadow: { ...reviewBuiltinTextTemplates.clean.appearance.shadow, enabled: false },
      },
    };

    const failed = { ...editor, failure: 'save' as const };
    act(() =>
      root.render(
        withTextFeedback(
          failed,
          <ReviewInspectorPresentation value="all">
            <ReviewAnnotationTextInspector clip={clipA} busy={false} editor={failed} />
          </ReviewInspectorPresentation>
        )
      )
    );
    // The preview owns recovery. The attachment status remains next to its controls.
    expect(
      host.querySelector('[data-review-issue="annotation-save"][role="alert"]')?.textContent
    ).toContain(labels('gallery.videoReview.annotationEditFailed'));
    expect(host.querySelector('.review-inspector-notice[role="alert"]')).toBeNull();
    expect(host.querySelector('.review-inspector-notice[role="status"]')).not.toBeNull();

    const background = field('gallery.videoReview.annotationTextOpacity').closest('details')!;
    const effects = button(labels('gallery.videoReview.annotationTextShadow')).closest('details')!;
    expect(background.open).toBe(true);
    expect(effects.open).toBe(true);
    expect(background.parentElement?.classList.contains('sniptale-inspector-column')).toBe(true);
    expect(effects.parentElement).toBe(background.parentElement);
    for (const keyName of [
      'gallery.videoReview.annotationTextOutline',
      'gallery.videoReview.annotationTextShadow',
    ] as const) {
      const toggle = button(labels(keyName));
      expect(toggle.closest('.sniptale-state-choice-parameter')).not.toBeNull();
    }

    // Dependent fields under Background, Outline, Shadow and motion phases use .review-annotation-dependent.
    const dependents = host.querySelectorAll('.review-annotation-dependent');
    expect(dependents.length).toBeGreaterThanOrEqual(4);

    // Keep the other presets visible without mounting their controls.
    const phases = host.querySelectorAll('fieldset.review-text-motion-phase');
    expect(phases).toHaveLength(1);
    expect(phases[0]!.closest('details')?.open).toBe(true);
    const summary = phases[0]!.previousElementSibling!;
    expect(summary.querySelectorAll('button')).toHaveLength(3);
    for (const preset of ['slide', 'shine', 'fade'] as const) {
      expect(summary.textContent).toContain(
        labels(`gallery.videoReview.annotationTextPreset_${preset}`)
      );
    }

    // Clean clip collapses Background and Effects by default while keeping Font open.
    act(() =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewAnnotationTextInspector key={clipB.id} clip={clipB} busy={false} editor={editor} />
        </ReviewInspectorPresentation>
      )
    );
    const disclosureByLabel = (name: string) =>
      [
        ...host.querySelectorAll<HTMLDetailsElement>('[data-ui="gallery.videoReview.disclosure"]'),
      ].find((node) => node.querySelector('summary')?.textContent?.trim() === name);
    expect(disclosureByLabel(labels('gallery.videoReview.annotationTextFont'))?.open).toBe(true);
    expect(disclosureByLabel(labels('gallery.videoReview.annotationTextBackground'))?.open).toBe(
      false
    );
    expect(disclosureByLabel(labels('gallery.videoReview.annotationTextEffects'))?.open).toBe(
      false
    );

    // rememberSection={true} preserves the active tab when switching between text clips.
    function SwitchHarness({ presentation }: { presentation: 'all' | 'sections' }) {
      const [active, setActive] = useState<'a' | 'b'>('a');
      return (
        <ReviewInspectorPresentation
          value={presentation}
          section="selected"
          selectionScope="annotation-text"
        >
          <button data-switch-clip onClick={() => setActive(active === 'a' ? 'b' : 'a')}>
            Switch
          </button>
          <ReviewAnnotationTextInspector
            key={active}
            clip={active === 'a' ? clipA : clipB}
            busy={false}
            editor={editor}
          />
        </ReviewInspectorPresentation>
      );
    }
    const render = (presentation: 'all' | 'sections') =>
      act(() => root.render(<SwitchHarness presentation={presentation} />));
    const phase = () => host.querySelector('.review-text-motion-phase')!;
    const exit = labels('gallery.videoReview.annotationTextExit');
    const entrance = labels('gallery.videoReview.annotationTextEntrance');
    render('sections');
    const animationTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) =>
      tab.textContent?.includes(labels('gallery.videoReview.annotationTextMotion'))
    )!;
    act(() => animationTab.click());
    expect(host.querySelector('[data-section="animation"] details[open]')).not.toBeNull();
    const exitButton = phase().previousElementSibling!.querySelectorAll('button')[2]!;
    act(() => exitButton.click());
    expect(exitButton.getAttribute('aria-pressed')).toBe('true');
    act(() => host.querySelector<HTMLButtonElement>('[role="tab"]')!.click());
    act(() => animationTab.click());
    expect(phase().getAttribute('aria-label')).toBe(exit);
    render('all');
    expect(phase().getAttribute('aria-label')).toBe(exit);
    render('sections');
    expect(phase().getAttribute('aria-label')).toBe(exit);
    act(() => host.querySelector<HTMLButtonElement>('[data-switch-clip]')!.click());
    expect(host.querySelector('[data-section="animation"]')).not.toBeNull();
    expect(phase().getAttribute('aria-label')).toBe(entrance);
    expect(editor.changeText).not.toHaveBeenCalled();
  }
);

it('tracks active text template across manual edits and history revert without overwriting user values', async () => {
  const { editor } = fixture();
  const initialClean = {
    ...title,
    id: 'clip-history',
    text: 'User authored title',
    color: reviewBuiltinTextTemplates.clean.color,
    fontSize: reviewBuiltinTextTemplates.clean.fontSize,
    appearance: reviewBuiltinTextTemplates.clean.appearance,
    entrance: reviewBuiltinTextTemplates.clean.entrance,
    loop: reviewBuiltinTextTemplates.clean.loop,
    exit: reviewBuiltinTextTemplates.clean.exit,
  };
  const markerClip = {
    ...initialClean,
    color: reviewBuiltinTextTemplates.marker.color,
    fontSize: reviewBuiltinTextTemplates.marker.fontSize,
    appearance: reviewBuiltinTextTemplates.marker.appearance,
    entrance: reviewBuiltinTextTemplates.marker.entrance,
    loop: reviewBuiltinTextTemplates.marker.loop,
    exit: reviewBuiltinTextTemplates.marker.exit,
  };
  const markerWithCustomOutline = {
    ...markerClip,
    appearance: {
      ...markerClip.appearance,
      outline: { ...markerClip.appearance.outline, enabled: true, width: 0.12 },
    },
  };
  const cleanWithCustomColor = {
    ...initialClean,
    color: '#123456',
  };

  let current: typeof title = initialClean;
  const renderCurrent = () => {
    act(() =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewAnnotationTextInspector
            key={initialClean.id}
            clip={current}
            busy={false}
            editor={{
              ...editor,
              changeText: (_id, edit) => {
                current = edit(current);
              },
            }}
          />
        </ReviewInspectorPresentation>
      )
    );
  };
  const presetValue = () =>
    button(labels('gallery.videoReview.annotationTextTemplates'))
      .querySelector('.review-preset-trigger-value')
      ?.textContent?.trim();

  renderCurrent();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));

  // Apply Marker template, then manually edit Outline: Marker stays active and user values remain intact.
  current = markerClip;
  renderCurrent();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

  current = markerWithCustomOutline;
  renderCurrent();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
  expect(current.text).toBe('User authored title');
  expect(current.appearance?.outline.enabled).toBe(true);

  // History revert back to Clean updates tracked active template to Clean.
  current = initialClean;
  renderCurrent();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));

  // Subsequent manual edit on Clean preserves Clean (not stale Marker) without replacing user values.
  current = cleanWithCustomColor;
  renderCurrent();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));
  expect(current.color).toBe('#123456');
  expect(current.text).toBe('User authored title');
});

it('restores customized prior text template across Undo, Redo, divergent edit, and catalog deletion', async () => {
  const profile = templateProfile();
  const external = createBrowserReviewTextTemplateStorage();
  const personalStyle = {
    ...reviewBuiltinTextTemplates.editorial,
    fontSize: 0.12,
  };
  const personalRecord = {
    id: crypto.randomUUID(),
    name: 'Editorial Accent',
    template: personalStyle,
  };
  await external.change({ ...personalRecord, type: 'create', afterDeletion: null });

  const { editor } = fixture();
  const cleanClip = {
    ...title,
    id: 'clip-branch',
    text: 'Branch title',
    color: reviewBuiltinTextTemplates.clean.color,
    fontSize: reviewBuiltinTextTemplates.clean.fontSize,
    appearance: reviewBuiltinTextTemplates.clean.appearance,
    entrance: reviewBuiltinTextTemplates.clean.entrance,
    loop: reviewBuiltinTextTemplates.clean.loop,
    exit: reviewBuiltinTextTemplates.clean.exit,
  };
  const otherClip = { ...cleanClip, id: 'clip-other', text: 'Other clip' };
  const baseContent = createQuickEditAdvancedContent();
  const makeLane = (clip: typeof title, extra = otherClip) => ({
    ...baseContent,
    annotationEffects: { enabled: true, instances: [], textClips: [clip, extra] },
  });

  let current: typeof title = cleanClip;
  let history: ReviewOperation[] = [];
  let cursor = 0;
  let nextOpSeq = 1;
  const changeSpy = vi.fn();

  const commit = (next: typeof title) => {
    const seq = nextOpSeq++;
    const op: ReviewOperation = {
      id: `op-${seq}`,
      at: seq,
      target: 'advancedContent',
      before: makeLane(current),
      after: makeLane(next),
    };
    history = [...history.slice(0, cursor), op];
    cursor = history.length;
    current = next;
  };
  const undo = () => {
    const op = history[cursor - 1];
    if (!op || op.target !== 'advancedContent') throw new Error('Nothing to undo');
    cursor -= 1;
    current = op.before.annotationEffects!.textClips!.find((c) => c.id === cleanClip.id)!;
  };
  const redo = () => {
    const op = history[cursor];
    if (!op || op.target !== 'advancedContent') throw new Error('Nothing to redo');
    cursor += 1;
    current = op.after.annotationEffects!.textClips!.find((c) => c.id === cleanClip.id)!;
  };

  const renderState = async () => {
    await act(async () => {
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewAnnotationTextInspector
            key={cleanClip.id}
            clip={current}
            history={{ history, cursor }}
            busy={false}
            editor={{
              ...editor,
              lane: { enabled: true, instances: [], textClips: [current, otherClip] },
              previewLane: { enabled: true, instances: [], textClips: [current, otherClip] },
              changeText: (_id, edit) => {
                changeSpy();
                commit(edit(current));
              },
            }}
          />
        </ReviewInspectorPresentation>
      );
    });
  };
  const presetValue = () =>
    button(labels('gallery.videoReview.annotationTextTemplates'))
      .querySelector('.review-preset-trigger-value')
      ?.textContent?.trim();

  await renderState();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));

  // Apply Marker, customize outline so no exact template matches, then apply Block.
  await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
  await renderState();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

  act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
  await renderState();
  const customizedMarker = current;
  expect(customizedMarker.appearance?.outline.enabled).toBe(true);
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

  await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_block'));
  await renderState();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_block'));

  // Undo returns to customized Marker without mutating style; chooser must show Marker (not Block).
  changeSpy.mockClear();
  undo();
  await renderState();
  expect(changeSpy).not.toHaveBeenCalled();
  expect(current).toEqual(customizedMarker);
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

  // Redo returns to Block without mutating style.
  redo();
  await renderState();
  expect(changeSpy).not.toHaveBeenCalled();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_block'));

  // Undo back to customized Marker, then make a divergent custom edit (font size).
  undo();
  await renderState();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
  setValue('gallery.videoReview.annotationTextFontSize', '14');
  await renderState();
  expect(current.appearance?.outline.enabled).toBe(true);
  expect(current.fontSize).toBe(0.14);
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

  // Reapplying the shown Marker template restores exact Marker style.
  await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
  await renderState();
  expect(current.appearance?.outline.enabled).toBe(
    reviewBuiltinTextTemplates.marker.appearance.outline.enabled
  );
  expect(current.fontSize).toBe(reviewBuiltinTextTemplates.marker.fontSize);

  // Personal template survives customization + second template + Undo, and clears if deleted from catalog.
  await chooseTemplate(personalRecord.name);
  await renderState();
  expect(presetValue()).toBe(personalRecord.name);
  act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
  await renderState();
  await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_clean'));
  await renderState();
  expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));
  undo();
  await renderState();
  expect(presetValue()).toBe(personalRecord.name);

  // Deleting the personal record from profile storage removes it as an active restored choice.
  const loaded = (await external.load()).records[0]!;
  await external.change({ type: 'delete', id: loaded.id, previous: loaded.revision });
  await act(async () => profile.listen('local'));
  await renderState();
  expect(presetValue()).not.toBe(personalRecord.name);
});

it('surfaces initial profile catalog read failure outside closed disclosure and recovers on Reload', async () => {
  const profile = templateProfile();
  const external = createBrowserReviewTextTemplateStorage();
  const saved = {
    id: crypto.randomUUID(),
    name: 'Saved Brand',
    template: { ...reviewBuiltinTextTemplates.marker, fontSize: 0.13 },
  };
  await external.change({ ...saved, type: 'create', afterDeletion: null });
  profile.failRead(true);

  const mounted = mountEditableTitle();
  await mounted.render();

  const personalDisclosure = [
    ...host.querySelectorAll<HTMLDetailsElement>('[data-ui="gallery.videoReview.disclosure"]'),
  ].find((node) =>
    node
      .querySelector('summary')
      ?.textContent?.includes(labels('gallery.videoReview.annotationTextTemplatesPersonal'))
  )!;
  expect(personalDisclosure).not.toBeNull();
  expect(personalDisclosure.open).toBe(false);

  // Alert and Reload button must be visible outside the closed disclosure, with no duplicate alerts.
  const alerts = [...host.querySelectorAll<HTMLElement>('[role="alert"]')];
  expect(alerts).toHaveLength(1);
  const alert = alerts[0]!;
  expect(personalDisclosure.contains(alert)).toBe(false);
  expect(alert.textContent).toContain(labels('gallery.videoReview.annotationTextTemplateFailed'));
  const reload = alert.querySelector<HTMLButtonElement>(
    `button[aria-label="${labels('gallery.videoReview.annotationTextTemplatesReloadList')}"]`
  );
  expect(reload).not.toBeNull();

  // Built-in templates remain usable while profile catalog read is unavailable.
  await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
  expectTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));

  // Opening the disclosure while failed must not duplicate the alert.
  act(() => {
    personalDisclosure.open = true;
  });
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);

  // Closing again and clicking Reload recovers the catalog and removes the alert.
  act(() => {
    personalDisclosure.open = false;
  });
  profile.failRead(false);
  await act(async () => reload!.click());
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
  await chooseTemplate(saved.name);
  expectTemplate(saved.name);
});

it(
  'preserves explicit personal template identity for duplicate styles across Undo, Redo, ' +
    'divergent edits, history replacement, and deletion',
  async () => {
    const profile = templateProfile();
    const external = createBrowserReviewTextTemplateStorage();
    const { editor } = fixture();
    const cleanClip = {
      ...title,
      id: 'clip-dup',
      text: 'Duplicate style title',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };
    const otherClip = { ...cleanClip, id: 'clip-dup-other', text: 'Other clip' };
    const baseContent = createQuickEditAdvancedContent();
    const makeLane = (clip: typeof title, extra: typeof title) => ({
      ...baseContent,
      annotationEffects: { enabled: true, instances: [], textClips: [clip, extra] },
    });

    let current: typeof title = cleanClip;
    let currentOther: typeof title = otherClip;
    let history: ReviewOperation[] = [];
    let cursor = 0;
    let nextOpSeq = 1;
    const changeSpy = vi.fn();

    const commitClips = (nextCurrent: typeof title, nextOther = currentOther) => {
      const op: ReviewOperation = {
        id: `op-seq-${nextOpSeq++}`,
        at: nextOpSeq,
        target: 'advancedContent',
        before: makeLane(current, currentOther),
        after: makeLane(nextCurrent, nextOther),
      };
      history = [...history.slice(0, cursor), op];
      cursor = history.length;
      current = nextCurrent;
      currentOther = nextOther;
    };
    const undo = () => {
      const op = history[cursor - 1];
      if (!op || op.target !== 'advancedContent') throw new Error('Nothing to undo');
      cursor -= 1;
      current = op.before.annotationEffects!.textClips!.find((c) => c.id === cleanClip.id)!;
      currentOther = op.before.annotationEffects!.textClips!.find((c) => c.id === otherClip.id)!;
    };
    const redo = () => {
      const op = history[cursor];
      if (!op || op.target !== 'advancedContent') throw new Error('Nothing to redo');
      cursor += 1;
      current = op.after.annotationEffects!.textClips!.find((c) => c.id === cleanClip.id)!;
      currentOther = op.after.annotationEffects!.textClips!.find((c) => c.id === otherClip.id)!;
    };

    const readAcceptedCapture = (): import('./use-advanced-content').ReviewContentCapture => {
      const checkpoint = cursor === 0 ? null : history[cursor - 1]!.id;
      const outcome = { status: 'accepted' as const, checkpoint };
      return {
        id: cursor,
        readOutcome: () => outcome,
        subscribe: () => () => undefined,
      };
    };
    const identityStore = createReviewTextTemplateIdentityStore();
    const renderClip = async (
      target: typeof title = current,
      workspaceScope = { aggregateId: 'agg-1', sourceAssetId: 'src-1' }
    ) => {
      await act(async () => {
        root.render(
          <ReviewTextTemplateIdentityContext value={identityStore}>
            <ReviewInspectorPresentation value="all">
              <ReviewAnnotationTextInspector
                key={`${workspaceScope.sourceAssetId}:${target.id}`}
                clip={target}
                history={{ history, cursor, ...workspaceScope }}
                busy={false}
                editor={{
                  ...editor,
                  lane: { enabled: true, instances: [], textClips: [current, currentOther] },
                  previewLane: { enabled: true, instances: [], textClips: [current, currentOther] },
                  readContentCapture: readAcceptedCapture,
                  readPendingContentCaptures: () => [],
                  changeText: (id, edit, onAdmitted) => {
                    changeSpy();
                    if (id === current.id) commitClips(edit(current), currentOther);
                    else commitClips(current, edit(currentOther));
                    onAdmitted?.(readAcceptedCapture());
                  },
                }}
              />
            </ReviewInspectorPresentation>
          </ReviewTextTemplateIdentityContext>
        );
      });
    };
    const renderUnmounted = async () => {
      await act(async () => {
        root.render(
          <ReviewTextTemplateIdentityContext value={identityStore}>
            <div data-ui="gallery.videoReview.editHistory" />
          </ReviewTextTemplateIdentityContext>
        );
      });
    };
    const presetValue = () =>
      button(labels('gallery.videoReview.annotationTextTemplates'))
        .querySelector('.review-preset-trigger-value')
        ?.textContent?.trim();
    const personalActionsGroup = (name: string) =>
      host.querySelector<HTMLElement>(`.review-text-template-actions[aria-label="${name}"]`);
    const updateButton = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
      );
    const deleteButton = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateDelete')}"]`
      );

    await renderClip();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));

    // 1. Apply built-in Marker, save exact style as 'Brand Marker' without altering it.
    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
    await renderClip();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Brand Marker'));
    await act(async () =>
      button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click()
    );
    await renderClip();
    expect(presetValue()).toBe('Brand Marker');
    expect(personalActionsGroup('Brand Marker')).not.toBeNull();
    expect(updateButton()).not.toBeNull();
    expect(deleteButton()).not.toBeNull();

    // 1b. Manual Outline on then off returns to the exact duplicate signature without dropping Brand Marker.
    act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await renderClip();
    expect(current.appearance?.outline.enabled).toBe(true);
    expect(presetValue()).toBe('Brand Marker');

    act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await renderClip();
    expect(current.appearance?.outline.enabled).toBe(false);
    expect(presetValue()).toBe('Brand Marker');
    expect(personalActionsGroup('Brand Marker')).not.toBeNull();
    expect(updateButton()).not.toBeNull();
    expect(deleteButton()).not.toBeNull();

    // Manual edit that happens to match Clean appearance must not silently switch away from Brand Marker.
    commitClips({
      ...current,
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    });
    await renderClip();
    expect(presetValue()).toBe('Brand Marker');
    expect(updateButton()).not.toBeNull();
    undo();
    await renderClip();
    expect(presetValue()).toBe('Brand Marker');

    // 2. Customize Outline, interleave another clip edit, apply Block, then navigate via Edit History (unmount/remount).
    act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await renderClip();
    const customizedBrand = current;
    expect(customizedBrand.appearance?.outline.enabled).toBe(true);
    expect(presetValue()).toBe('Brand Marker');

    commitClips(current, { ...currentOther, text: 'Edited other clip' });
    await renderClip();
    expect(presetValue()).toBe('Brand Marker');

    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_block'));
    await renderClip();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_block'));
    expect(updateButton()).toBeNull();

    changeSpy.mockClear();
    const storageBeforeUndo = structuredClone(profile.read());
    await renderUnmounted();
    undo();
    await renderClip();
    expect(changeSpy).not.toHaveBeenCalled();
    expect(profile.read()).toEqual(storageBeforeUndo);
    expect(current).toEqual(customizedBrand);
    expect(presetValue()).toBe('Brand Marker');
    expect(personalActionsGroup('Brand Marker')).not.toBeNull();
    expect(updateButton()).not.toBeNull();
    expect(deleteButton()).not.toBeNull();

    // Switching selected clip A -> B -> A preserves Brand Marker on A, and another workspace does not inherit it.
    await renderClip(currentOther);
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));
    await renderClip(current, { aggregateId: 'agg-other', sourceAssetId: 'src-other' });
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    expect(updateButton()).toBeNull();
    await renderClip(current);
    expect(presetValue()).toBe('Brand Marker');
    expect(personalActionsGroup('Brand Marker')).not.toBeNull();
    expect(updateButton()).not.toBeNull();
    expect(deleteButton()).not.toBeNull();

    // Redo restores Block without writes. Undo and a divergent edit keep Brand Marker.
    // Reset intentionally switches to Clean.
    redo();
    await renderClip();
    expect(changeSpy).not.toHaveBeenCalled();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_block'));
    expect(updateButton()).toBeNull();

    undo();
    await renderClip();
    expect(presetValue()).toBe('Brand Marker');
    setValue('gallery.videoReview.annotationTextFontSize', '14');
    await renderClip();
    expect(current.appearance?.outline.enabled).toBe(true);
    expect(current.fontSize).toBe(0.14);
    expect(presetValue()).toBe('Brand Marker');
    expect(personalActionsGroup('Brand Marker')).not.toBeNull();

    const resetButton = host.querySelector<HTMLButtonElement>('[data-selection-action="reset"]')!;
    expect(resetButton).not.toBeNull();
    act(() => resetButton.click());
    await renderClip();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));
    expect(updateButton()).toBeNull();
    expect(deleteButton()).toBeNull();
    undo();
    await renderClip();
    expect(presetValue()).toBe('Brand Marker');
    expect(updateButton()).not.toBeNull();
    redo();
    await renderClip();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));
    undo();
    await renderClip();
    expect(presetValue()).toBe('Brand Marker');

    // 4. Two personal templates with identical Marker values under distinct UUIDs.
    const brandMarker = (await external.load()).records[0]!;
    const secondRecord = {
      id: crypto.randomUUID(),
      name: 'Brand Marker Copy',
      template: reviewBuiltinTextTemplates.marker,
    };
    await external.change({ ...secondRecord, type: 'create', afterDeletion: null });
    await act(async () => profile.listen('local'));
    await renderClip();

    await chooseTemplate('Brand Marker Copy');
    await renderClip();
    expect(presetValue()).toBe('Brand Marker Copy');
    expect(personalActionsGroup('Brand Marker Copy')).not.toBeNull();

    act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await renderClip();
    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_block'));
    await renderClip();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_block'));

    changeSpy.mockClear();
    undo();
    await renderClip();
    expect(changeSpy).not.toHaveBeenCalled();
    expect(presetValue()).toBe('Brand Marker Copy');
    expect(personalActionsGroup('Brand Marker Copy')).not.toBeNull();

    redo();
    await renderClip();
    expect(changeSpy).not.toHaveBeenCalled();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_block'));

    undo();
    await renderClip();
    expect(presetValue()).toBe('Brand Marker Copy');

    // Deleting active duplicate personal preset removes only its UUID and clears its actions.
    await act(async () => deleteButton()!.click());
    await renderClip();
    expect((await external.load()).records.map((r) => r.id)).toEqual([brandMarker.id]);
    expect(presetValue()).not.toBe('Brand Marker Copy');
    expect(personalActionsGroup('Brand Marker Copy')).toBeNull();

    // 5. Replacing history at the same cursor index must not reuse an older operation's choice.
    while (cursor > 0) undo();
    await renderClip();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));

    await chooseTemplate('Brand Marker');
    await renderClip();
    expect(presetValue()).toBe('Brand Marker');
    act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await renderClip();

    undo();
    undo();
    await renderClip();
    expect(cursor).toBe(0);

    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
    await renderClip();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    act(() => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await renderClip();
    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_block'));
    await renderClip();
    undo();
    await renderClip();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    expect(updateButton()).toBeNull();
    expect(deleteButton()).toBeNull();

    // 6. Other clip with Marker style does not inherit this clip's personal choice.
    const otherMarker = {
      ...currentOther,
      color: reviewBuiltinTextTemplates.marker.color,
      fontSize: reviewBuiltinTextTemplates.marker.fontSize,
      appearance: reviewBuiltinTextTemplates.marker.appearance,
      entrance: reviewBuiltinTextTemplates.marker.entrance,
      loop: reviewBuiltinTextTemplates.marker.loop,
      exit: reviewBuiltinTextTemplates.marker.exit,
    };
    commitClips(current, otherMarker);
    await renderClip(currentOther);
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    expect(updateButton()).toBeNull();
  }
);

it('preserves default built-in fallback for reopened histories without explicit choice', async () => {
  templateProfile();
  const external = createBrowserReviewTextTemplateStorage();
  await external.change({
    id: crypto.randomUUID(),
    name: 'Brand Marker',
    template: reviewBuiltinTextTemplates.marker,
    type: 'create',
    afterDeletion: null,
  });

  const { editor } = fixture();
  const cleanClip = {
    ...title,
    id: 'clip-reopened',
    color: reviewBuiltinTextTemplates.clean.color,
    fontSize: reviewBuiltinTextTemplates.clean.fontSize,
    appearance: reviewBuiltinTextTemplates.clean.appearance,
    entrance: reviewBuiltinTextTemplates.clean.entrance,
    loop: reviewBuiltinTextTemplates.clean.loop,
    exit: reviewBuiltinTextTemplates.clean.exit,
  };
  const markerClip = {
    ...cleanClip,
    color: reviewBuiltinTextTemplates.marker.color,
    fontSize: reviewBuiltinTextTemplates.marker.fontSize,
    appearance: reviewBuiltinTextTemplates.marker.appearance,
    entrance: reviewBuiltinTextTemplates.marker.entrance,
    loop: reviewBuiltinTextTemplates.marker.loop,
    exit: reviewBuiltinTextTemplates.marker.exit,
  };
  const customizedMarker = {
    ...markerClip,
    appearance: {
      ...markerClip.appearance,
      outline: { ...markerClip.appearance.outline, enabled: true },
    },
  };
  const blockClip = {
    ...cleanClip,
    color: reviewBuiltinTextTemplates.block.color,
    fontSize: reviewBuiltinTextTemplates.block.fontSize,
    appearance: reviewBuiltinTextTemplates.block.appearance,
    entrance: reviewBuiltinTextTemplates.block.entrance,
    loop: reviewBuiltinTextTemplates.block.loop,
    exit: reviewBuiltinTextTemplates.block.exit,
  };
  const baseContent = createQuickEditAdvancedContent();
  const laneOf = (clip: typeof title) => ({
    ...baseContent,
    annotationEffects: { enabled: true, instances: [], textClips: [clip] },
  });
  const reopenedHistory: ReviewOperation[] = [
    {
      id: 'reopened-op-1',
      at: 1,
      target: 'advancedContent',
      before: laneOf(cleanClip),
      after: laneOf(markerClip),
    },
    {
      id: 'reopened-op-2',
      at: 2,
      target: 'advancedContent',
      before: laneOf(markerClip),
      after: laneOf(customizedMarker),
    },
    {
      id: 'reopened-op-3',
      at: 3,
      target: 'advancedContent',
      before: laneOf(customizedMarker),
      after: laneOf(blockClip),
    },
  ];
  const changeSpy = vi.fn();

  await act(async () => {
    root.render(
      <ReviewInspectorPresentation value="all">
        <ReviewAnnotationTextInspector
          key={cleanClip.id}
          clip={customizedMarker}
          history={{ history: reopenedHistory, cursor: 2 }}
          busy={false}
          editor={{ ...editor, changeText: changeSpy }}
        />
      </ReviewInspectorPresentation>
    );
  });

  const value = button(labels('gallery.videoReview.annotationTextTemplates'))
    .querySelector('.review-preset-trigger-value')
    ?.textContent?.trim();
  expect(value).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
  expect(
    host.querySelector(
      `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
    )
  ).toBeNull();
  expect(changeSpy).not.toHaveBeenCalled();
});

it(
  'keeps delete, stale-delete, and save/update recovery readable and operable when My templates ' +
    'closes while pending',
  async () => {
    let storage: Record<string, unknown> = {};
    let holdSet: (() => void) | null = null;
    let rejectNextSet = false;
    const changes = {
      addListener: vi.fn<(listener: (value: object, area: string) => void) => void>(),
      removeListener: vi.fn(),
    };
    vi.stubGlobal('chrome', {
      runtime: {},
      storage: {
        onChanged: changes,
        local: {
          get: (_keys: string[] | null, callback: (record: object) => void) => {
            callback(storage);
          },
          set: (next: Record<string, unknown>, callback: () => void) => {
            const finish = () => {
              if (rejectNextSet) {
                rejectNextSet = false;
                throw new Error('Storage offline');
              }
              storage = { ...storage, ...next };
              callback();
            };
            if (holdSet) {
              const release = finish;
              holdSet = release;
              return;
            }
            finish();
          },
        },
      },
    });
    let releaseLock: (() => void) | null = null;
    let lockDone: Promise<void> = Promise.resolve();
    let holdLock = false;
    installPersistenceLockManagerForTests({
      request: async (_name, _options, task) => {
        if (holdLock) {
          holdLock = false;
          let finish!: () => void;
          lockDone = new Promise<void>((resolve) => {
            finish = resolve;
          });
          await new Promise<void>((resolve) => {
            releaseLock = resolve;
          });
          try {
            return await task({});
          } finally {
            finish();
          }
        }
        return task({});
      },
    });
    const releaseHeldSave = async () => {
      expect(releaseLock).not.toBeNull();
      await act(async () => {
        const release = releaseLock!;
        releaseLock = null;
        release();
        await lockDone;
      });
    };

    const external = createBrowserReviewTextTemplateStorage();
    const saved = {
      id: crypto.randomUUID(),
      name: 'Brand Style',
      template: { ...reviewBuiltinTextTemplates.marker, fontSize: 0.13 },
    };
    await external.change({ ...saved, type: 'create', afterDeletion: null });

    const mounted = mountEditableTitle();
    await mounted.render();
    await chooseTemplate(saved.name);

    const personalDisclosure = () =>
      [
        ...host.querySelectorAll<HTMLDetailsElement>('[data-ui="gallery.videoReview.disclosure"]'),
      ].find((node) =>
        node
          .querySelector('summary')
          ?.textContent?.includes(labels('gallery.videoReview.annotationTextTemplatesPersonal'))
      )!;

    // 1. Delete rejected while My templates closes during pending operation.
    act(() => {
      personalDisclosure().open = true;
    });
    holdLock = true;
    rejectNextSet = true;
    act(() => {
      button(labels('gallery.videoReview.annotationTextTemplateDelete')).click();
    });
    act(() => {
      personalDisclosure().open = false;
    });
    await releaseHeldSave();

    const deleteAlerts = [...host.querySelectorAll<HTMLElement>('[role="alert"]')];
    expect(deleteAlerts).toHaveLength(1);
    expect(personalDisclosure().contains(deleteAlerts[0]!)).toBe(false);
    expect(deleteAlerts[0]!.textContent).toContain(saved.name);
    const retryDeleteLabel = labels(
      'gallery.videoReview.annotationTextTemplateDeleteNamed'
    ).replace('{name}', saved.name);
    expect(
      deleteAlerts[0]!.querySelector(`button[aria-label="${retryDeleteLabel}"]`)
    ).not.toBeNull();
    const dismissBtn = deleteAlerts[0]!.querySelector<HTMLButtonElement>(
      `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateDismiss')}"]`
    );
    expect(dismissBtn).not.toBeNull();
    act(() => dismissBtn!.click());
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);

    // 2. Stale-revision delete while My templates closes during pending operation; retry while closed.
    act(() => {
      personalDisclosure().open = true;
    });
    const currentBefore = (await external.load()).records[0]!;
    holdLock = true;
    act(() => {
      button(labels('gallery.videoReview.annotationTextTemplateDelete')).click();
    });
    act(() => {
      personalDisclosure().open = false;
    });
    // Mutate storage directly to simulate another window updating the record before our lock runs.
    const nextRevision = crypto.randomUUID();
    storage = {
      [ANNOTATION_TEXT_TEMPLATES_KEY]: {
        version: 1,
        deletionRevision: null,
        records: [{ ...currentBefore, name: 'Brand Style v2', revision: nextRevision }],
      },
    };
    await releaseHeldSave();

    const staleAlerts = [...host.querySelectorAll<HTMLElement>('[role="alert"]')];
    expect(staleAlerts).toHaveLength(1);
    expect(personalDisclosure().contains(staleAlerts[0]!)).toBe(false);
    expect(staleAlerts[0]!.textContent).toContain('Brand Style v2');
    const retryUpdatedLabel = labels(
      'gallery.videoReview.annotationTextTemplateDeleteNamed'
    ).replace('{name}', 'Brand Style v2');
    const retryUpdatedBtn = staleAlerts[0]!.querySelector<HTMLButtonElement>(
      `button[aria-label="${retryUpdatedLabel}"]`
    );
    expect(retryUpdatedBtn).not.toBeNull();
    await act(async () => retryUpdatedBtn!.click());
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
    expect((await external.load()).records).toHaveLength(0);

    // 3. Save rejected while My templates closes during pending operation; retry while closed.
    act(() => {
      personalDisclosure().open = true;
    });
    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Collapsed Save'));
    holdLock = true;
    rejectNextSet = true;
    act(() => {
      button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click();
    });
    act(() => {
      personalDisclosure().open = false;
    });
    await releaseHeldSave();

    const writeAlerts = [...host.querySelectorAll<HTMLElement>('[role="alert"]')];
    expect(writeAlerts).toHaveLength(1);
    expect(personalDisclosure().contains(writeAlerts[0]!)).toBe(false);
    expect(writeAlerts[0]!.textContent).toContain(
      labels('gallery.videoReview.annotationTextTemplateFailed')
    );
    expect(writeAlerts[0]!.textContent).toContain('Collapsed Save');
    const retrySaveBtn = writeAlerts[0]!.querySelector<HTMLButtonElement>(
      `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
    );
    expect(retrySaveBtn).not.toBeNull();
    await act(async () => retrySaveBtn!.click());
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
    expect((await external.load()).records).toMatchObject([{ name: 'Collapsed Save' }]);
    expect(personalDisclosure().open).toBe(false);

    // 4. Stale-revision Update conflict while My templates closes during pending operation.
    const savedForUpdate = (await external.load()).records[0]!;
    act(() => {
      personalDisclosure().open = true;
    });
    act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
    act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'My Renamed Draft'));
    holdLock = true;
    act(() => {
      button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click();
    });
    act(() => {
      personalDisclosure().open = false;
    });
    storage = {
      [ANNOTATION_TEXT_TEMPLATES_KEY]: {
        version: 1,
        deletionRevision: null,
        records: [
          {
            ...savedForUpdate,
            name: 'External Renamed',
            revision: crypto.randomUUID(),
          },
        ],
      },
    };
    await releaseHeldSave();

    const conflictAlerts = [...host.querySelectorAll<HTMLElement>('[role="alert"]')];
    expect(conflictAlerts).toHaveLength(1);
    expect(personalDisclosure().contains(conflictAlerts[0]!)).toBe(false);
    expect(conflictAlerts[0]!.textContent).toContain('External Renamed');
    expect(conflictAlerts[0]!.textContent).toContain(
      labels('gallery.videoReview.annotationTextTemplateChanged')
    );
    const reloadConflictBtn = conflictAlerts[0]!.querySelector<HTMLButtonElement>(
      `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateReload')}"]`
    );
    expect(reloadConflictBtn).not.toBeNull();
    expect(personalDisclosure().open).toBe(false);
    act(() => reloadConflictBtn!.click());
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
    expect(personalDisclosure().open).toBe(true);
    const refreshedInput = field('gallery.videoReview.annotationTextTemplateName');
    expect(personalDisclosure().contains(refreshedInput)).toBe(true);
    expect(refreshedInput.value).toBe('My Renamed Draft');
    expect(document.activeElement).toBe(refreshedInput);
    const confirmUpdateBtn = button(
      labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')
    );
    expect(personalDisclosure().contains(confirmUpdateBtn)).toBe(true);
    expect(confirmUpdateBtn.disabled).toBe(false);
    await act(async () => confirmUpdateBtn.click());
    expect((await external.load()).records).toMatchObject([{ name: 'My Renamed Draft' }]);

    // 5. Stale-revision Update conflict after external deletion while My templates is closed:
    // Save as new reveals My templates, preserves draft, focuses name input, and creates a new record.
    const deletedTarget = (await external.load()).records[0]!;
    expect(personalDisclosure().open).toBe(true);
    act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
    act(() =>
      input(field('gallery.videoReview.annotationTextTemplateName'), 'Saved After External Delete')
    );
    holdLock = true;
    act(() => {
      button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click();
    });
    act(() => {
      personalDisclosure().querySelector('summary')!.click();
    });
    expect(personalDisclosure().open).toBe(false);
    storage = {
      [ANNOTATION_TEXT_TEMPLATES_KEY]: {
        version: 1,
        deletionRevision: crypto.randomUUID(),
        records: [],
      },
    };
    await releaseHeldSave();

    const deletedConflictAlerts = [...host.querySelectorAll<HTMLElement>('[role="alert"]')];
    expect(deletedConflictAlerts).toHaveLength(1);
    expect(personalDisclosure().contains(deletedConflictAlerts[0]!)).toBe(false);
    const saveNewBtn = deletedConflictAlerts[0]!.querySelector<HTMLButtonElement>(
      `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateSaveNew')}"]`
    );
    expect(saveNewBtn).not.toBeNull();
    expect(personalDisclosure().open).toBe(false);
    act(() => saveNewBtn!.click());
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
    expect(personalDisclosure().open).toBe(true);
    const saveNewInput = field('gallery.videoReview.annotationTextTemplateName');
    expect(personalDisclosure().contains(saveNewInput)).toBe(true);
    expect(saveNewInput.value).toBe('Saved After External Delete');
    expect(document.activeElement).toBe(saveNewInput);
    const confirmSaveNewBtn = button(labels('gallery.videoReview.annotationTextTemplateConfirm'));
    expect(personalDisclosure().contains(confirmSaveNewBtn)).toBe(true);
    expect(confirmSaveNewBtn.disabled).toBe(false);
    await act(async () => confirmSaveNewBtn.click());
    const recreated = (await external.load()).records;
    expect(recreated).toHaveLength(1);
    expect(recreated[0]!.name).toBe('Saved After External Delete');
    expect(recreated[0]!.id).not.toBe(deletedTarget.id);
  }
);

function createRealTextOwnerHarness(
  initialClips: (typeof title)[],
  options?: {
    initialText?: ReturnType<typeof createQuickEditAdvancedContent>['text'];
    autosaveEnabled?: boolean;
  }
) {
  let storage: Record<string, unknown> = {};
  let failProfileWrites = 0;
  const changes = {
    addListener: vi.fn<(listener: (value: object, area: string) => void) => void>(),
    removeListener: vi.fn(),
  };
  vi.stubGlobal('chrome', {
    runtime: {},
    storage: {
      onChanged: changes,
      local: {
        get: (_keys: string[] | null, callback: (record: object) => void) => {
          callback(storage);
        },
        set: (next: Record<string, unknown>, callback: () => void) => {
          if (failProfileWrites > 0) {
            failProfileWrites -= 1;
            throw new Error('Storage offline');
          }
          storage = { ...storage, ...next };
          callback();
        },
      },
    },
  });
  let releaseLock: (() => void) | null = null;
  let lockDone: Promise<void> = Promise.resolve();
  let holdLock = false;
  const previousLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: async (
        _name: string,
        optionsOrCallback: unknown,
        maybeCallback?: (lock: unknown) => Promise<unknown>
      ) => {
        const callback =
          typeof optionsOrCallback === 'function'
            ? (optionsOrCallback as (lock: unknown) => Promise<unknown>)
            : maybeCallback!;
        return await callback({});
      },
    },
  });
  installPersistenceLockManagerForTests({
    request: async (_name, _options, task) => {
      if (holdLock) {
        holdLock = false;
        let finish!: () => void;
        lockDone = new Promise<void>((resolve) => {
          finish = resolve;
        });
        await new Promise<void>((resolve) => {
          releaseLock = resolve;
        });
        try {
          return await task({});
        } finally {
          finish();
        }
      }
      return task({});
    },
  });

  const initialAdvanced = createQuickEditAdvancedState();
  initialAdvanced.ui.mode = 'advanced';
  initialAdvanced.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: structuredClone(initialClips),
  };
  if (options?.initialText) initialAdvanced.text = structuredClone(options.initialText);
  let stored: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:f7-receipt',
      sourceAssetId: 'source:f7-receipt',
      formatVersion: 1,
      source: { duration: 6, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: initialAdvanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const read = vi.fn(async () => structuredClone(stored));
  const save = vi.fn(
    async (
      args: Parameters<
        NonNullable<Parameters<typeof createVideoReviewSession>[1]>['saveVideoWorkspaceSnapshot']
      >[0]
    ) => {
      const workspace = parseVideoWorkspace(args.workspace);
      if (!workspace) throw new Error('Invalid fixture workspace.');
      stored = {
        workspace: { ...workspace, revision: stored.workspace.revision + 1 },
        draft: null,
      };
      return structuredClone(stored);
    }
  );
  const session = createVideoReviewSession(stored, {
    readVideoWorkspace: read,
    moveVideoWorkspaceHistory: read,
    saveVideoWorkspaceAdvanced: read,
    saveVideoWorkspaceDraft: read,
    commitVideoWorkspace: read,
    saveVideoWorkspaceSnapshot: save,
  });
  session.setAutosaveEnabled(options?.autosaveEnabled ?? false);

  let holdQueue = false;
  let flushGate: PromiseWithResolvers<void> | null = null;
  let failNextFlush = false;
  let allowed = true;
  let activeClipId = initialClips[0]!.id;
  let unmounted = false;
  const setLaneSpy = vi.fn();
  const identityStore = createReviewTextTemplateIdentityStore();
  let advancedApi!: ReturnType<typeof useReviewAdvanced>;
  let editorApi!: ReturnType<typeof useReviewAnnotationEffects>;
  let forceRerender!: () => void;

  function Harness() {
    const [, setTick] = useState(0);
    forceRerender = () => setTick((n) => n + 1);
    const snapshot = useReviewSnapshot(session);
    const advanced = useReviewAdvanced(session);
    advancedApi = advanced;
    const editor = useReviewAnnotationEffects({
      session,
      lane: advanced.advanced.annotationEffects,
      readLane: () => advanced.readCurrentContent().annotationEffects,
      setLane: (update, discrete) => {
        setLaneSpy();
        return advanced.setAnnotationEffects(update, discrete);
      },
      readContentCapture: advanced.readContentCapture,
      readPendingContentCaptures: advanced.readPendingContentCaptures,
      readContentBaseline: advanced.readContentBaseline,
      subscribeContentHistoryTransitions: advanced.subscribeContentHistoryTransitions,
      flush: async () => {
        while (holdQueue) {
          flushGate ??= Promise.withResolvers<void>();
          await flushGate.promise;
        }
        if (failNextFlush) {
          failNextFlush = false;
          throw new Error('Controlled field flush failure');
        }
        await advanced.flush();
      },
      drainLocal: async () => {
        while (holdQueue) {
          flushGate ??= Promise.withResolvers<void>();
          await flushGate.promise;
        }
        if (failNextFlush) {
          failNextFlush = false;
          throw new Error('Controlled field flush failure');
        }
        await advanced.drainLocal();
      },
      allowed: () => allowed,
      pause: vi.fn(),
      select: vi.fn(),
    });
    editorApi = editor;
    const clip = editor.lane?.textClips?.find((item) => item.id === activeClipId);
    return (
      <ReviewTextTemplateIdentityContext value={identityStore}>
        <ReviewInspectorPresentation value="all">
          {!unmounted && clip ? (
            <ReviewAnnotationTextInspector
              key={`${snapshot.snapshot.workspace.sourceAssetId}:${clip.id}`}
              clip={clip}
              editor={editor}
              history={snapshot.snapshot.workspace}
              busy={false}
            />
          ) : null}
        </ReviewInspectorPresentation>
      </ReviewTextTemplateIdentityContext>
    );
  }

  return {
    session,
    save,
    setLaneSpy,
    setTrackVisibility: async (
      track: Parameters<ReturnType<typeof useReviewAdvanced>['setTrackVisibility']>[0],
      enabled: boolean
    ) => {
      await act(async () => {
        await advancedApi.setTrackVisibility(track, enabled);
      });
    },
    setTrackOutputVisibility: async (
      track: Parameters<ReturnType<typeof useReviewAdvanced>['setTrackOutputVisibility']>[0],
      visible: boolean
    ) => {
      await act(async () => {
        await advancedApi.setTrackOutputVisibility(track, visible);
      });
    },
    mount: async () => {
      await act(async () => {
        root.render(<Harness />);
      });
    },
    holdFieldQueue: () => {
      holdQueue = true;
      flushGate = Promise.withResolvers<void>();
    },
    releaseFieldQueue: async () => {
      holdQueue = false;
      const gate = flushGate;
      flushGate = null;
      await act(async () => {
        gate?.resolve();
        await advancedApi.flush();
      });
    },
    flush: async () => {
      await act(async () => {
        await advancedApi.flush();
      });
    },
    holdProfileSave: () => {
      holdLock = true;
    },
    failProfileWrites: (count: number) => {
      failProfileWrites = count;
    },
    replaceStoredAndReload: async (nextClips: (typeof title)[]) => {
      const freshAdvanced = createQuickEditAdvancedState();
      freshAdvanced.ui.mode = 'advanced';
      freshAdvanced.annotationEffects = {
        enabled: true,
        instances: [],
        textClips: structuredClone(nextClips),
      };
      stored = {
        workspace: {
          ...stored.workspace,
          formatVersion: 1,
          revision: stored.workspace.revision + 1,
          history: [],
          cursor: 0,
          advanced: freshAdvanced,
          updatedAt: stored.workspace.updatedAt + 1,
        },
        draft: null,
      };
      delete stored.workspace.baseline;
      await act(async () => {
        await session.reload();
      });
    },
    releaseProfileSave: async () => {
      expect(releaseLock).not.toBeNull();
      await act(async () => {
        const release = releaseLock!;
        releaseLock = null;
        release();
        await lockDone;
      });
    },
    setAllowed: (next: boolean) => {
      allowed = next;
    },
    selectClip: async (id: string) => {
      activeClipId = id;
      await act(async () => forceRerender());
    },
    setUnmounted: async (next: boolean) => {
      unmounted = next;
      await act(async () => forceRerender());
    },
    undo: async () => {
      await act(async () => {
        await session.history('undo');
      });
    },
    redo: async () => {
      await act(async () => {
        await session.history('redo');
      });
    },
    resetPending: async () => {
      await act(async () => {
        advancedApi.reset();
      });
    },
    failNextFieldFlush: () => {
      failNextFlush = true;
    },
    retryField: async () => {
      await act(async () => {
        editorApi.retry();
        await Promise.resolve();
      });
      await act(async () => {
        await advancedApi.flush();
      });
    },
    editTitleText: async (nextText: string) => {
      await act(async () => {
        editorApi.changeText(activeClipId, (clip) => ({ ...clip, text: nextText }));
      });
    },
    editPlacementX: async (x: number) => {
      await act(async () => {
        editorApi.changeText(activeClipId, (clip) => ({
          ...clip,
          transform: { ...clip.transform, x },
        }));
      });
    },
    dispose: async () => {
      await session.dispose();
      if (previousLocks) Object.defineProperty(navigator, 'locks', previousLocks);
      else Reflect.deleteProperty(navigator, 'locks');
    },
  };
}

it(
  '1A: attaches duplicate builtin equality-no-op after held Outline on/off to the later capture ' +
    'without extra write',
  async () => {
    const cleanClip = {
      ...title,
      id: 'clip-1a',
      text: 'Title 1A',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };
    const harness = createRealTextOwnerHarness([cleanClip]);
    try {
      const external = createBrowserReviewTextTemplateStorage();
      await external.change({
        id: crypto.randomUUID(),
        name: 'Brand Marker',
        template: reviewBuiltinTextTemplates.marker,
        type: 'create',
        afterDeletion: null,
      });
      await harness.mount();

      const presetValue = () =>
        button(labels('gallery.videoReview.annotationTextTemplates'))
          .querySelector('.review-preset-trigger-value')
          ?.textContent?.trim();
      const updateButton = () =>
        host.querySelector<HTMLButtonElement>(
          `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
        );

      await chooseTemplate('Brand Marker');
      await harness.flush();
      expect(presetValue()).toBe('Brand Marker');
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);

      harness.holdFieldQueue();
      harness.setLaneSpy.mockClear();

      // Toggle Outline ON, then Outline OFF (both held in the real content queue).
      await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
      await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());

      // Choose duplicate built-in Marker: equal committed AND optimistic signatures.
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

      await harness.releaseFieldQueue();
      // Exactly two actual field writes (Outline ON, Outline OFF); no extra write for selection.
      expect(harness.setLaneSpy).toHaveBeenCalledTimes(2);
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(3);
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();

      // Undo Outline OFF -> Outline ON retains Brand Marker.
      await harness.undo();
      expect(presetValue()).toBe('Brand Marker');
      expect(updateButton()).not.toBeNull();

      // Undo Outline ON -> committed Brand Marker retains Brand Marker.
      await harness.undo();
      expect(presetValue()).toBe('Brand Marker');
      expect(updateButton()).not.toBeNull();

      // Redo back to Outline OFF restores built-in Marker.
      await harness.redo();
      expect(presetValue()).toBe('Brand Marker');
      await harness.redo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();
    } finally {
      await harness.dispose();
    }
  }
);

it(
  '1B: matches held vs accepted Undo identity ordering for personal preset -> title edit -> ' +
    'builtin equality-no-op',
  async () => {
    const runSequence = async (held: boolean) => {
      const cleanClip = {
        ...title,
        id: `clip-1b-${held ? 'held' : 'accepted'}`,
        text: 'Initial 1B',
        color: reviewBuiltinTextTemplates.clean.color,
        fontSize: reviewBuiltinTextTemplates.clean.fontSize,
        appearance: reviewBuiltinTextTemplates.clean.appearance,
        entrance: reviewBuiltinTextTemplates.clean.entrance,
        loop: reviewBuiltinTextTemplates.clean.loop,
        exit: reviewBuiltinTextTemplates.clean.exit,
      };
      const harness = createRealTextOwnerHarness([cleanClip]);
      try {
        const external = createBrowserReviewTextTemplateStorage();
        await external.change({
          id: crypto.randomUUID(),
          name: 'Brand Marker',
          template: reviewBuiltinTextTemplates.marker,
          type: 'create',
          afterDeletion: null,
        });
        await harness.mount();
        const presetValue = () =>
          button(labels('gallery.videoReview.annotationTextTemplates'))
            .querySelector('.review-preset-trigger-value')
            ?.textContent?.trim();

        if (held) harness.holdFieldQueue();
        await chooseTemplate('Brand Marker');
        if (!held) await harness.flush();
        await harness.editTitleText('Edited 1B');
        if (!held) await harness.flush();
        await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
        if (held) await harness.releaseFieldQueue();
        else await harness.flush();

        expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
        const afterAll = presetValue();
        await harness.undo();
        const afterUndoText = presetValue();
        await harness.undo();
        const afterUndoPreset = presetValue();
        return [afterAll, afterUndoText, afterUndoPreset];
      } finally {
        await harness.dispose();
      }
    };

    const acceptedOrder = await runSequence(false);
    const heldOrder = await runSequence(true);
    expect(acceptedOrder).toEqual([
      labels('gallery.videoReview.annotationTextTemplate_marker'),
      'Brand Marker',
      labels('gallery.videoReview.annotationTextTemplate_clean'),
    ]);
    expect(heldOrder).toEqual(acceptedOrder);

    // Prior variant: held Brand Marker -> held Outline ON -> held built-in Marker (3 ops),
    // plus legitimate identity-only coalescing (held Brand Marker -> held built-in Marker = 1 op).
    const cleanClip = {
      ...title,
      id: 'clip-1b-prior',
      text: 'Prior 1B',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };
    const harness = createRealTextOwnerHarness([cleanClip]);
    try {
      const external = createBrowserReviewTextTemplateStorage();
      await external.change({
        id: crypto.randomUUID(),
        name: 'Brand Marker',
        template: reviewBuiltinTextTemplates.marker,
        type: 'create',
        afterDeletion: null,
      });
      await harness.mount();
      const presetValue = () =>
        button(labels('gallery.videoReview.annotationTextTemplates'))
          .querySelector('.review-preset-trigger-value')
          ?.textContent?.trim();

      harness.holdFieldQueue();
      await chooseTemplate('Brand Marker');
      await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.releaseFieldQueue();
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(3);
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.undo();
      expect(presetValue()).toBe('Brand Marker');
      await harness.undo();
      expect(presetValue()).toBe('Brand Marker');
      await harness.undo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));

      harness.holdFieldQueue();
      harness.setLaneSpy.mockClear();
      await chooseTemplate('Brand Marker');
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.releaseFieldQueue();
      expect(harness.setLaneSpy).toHaveBeenCalledTimes(1);
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.undo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));
    } finally {
      await harness.dispose();
    }
  }
);

it(
  '2A: attaches held Save of committed style to the submitted capture across an intervening ' +
    'text edit and Undo',
  async () => {
    const cleanClip = {
      ...title,
      id: 'clip-2a',
      text: 'Initial 2A',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };
    const harness = createRealTextOwnerHarness([cleanClip]);
    try {
      await harness.mount();
      const presetValue = () =>
        button(labels('gallery.videoReview.annotationTextTemplates'))
          .querySelector('.review-preset-trigger-value')
          ?.textContent?.trim();
      const updateButton = () =>
        host.querySelector<HTMLButtonElement>(
          `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
        );

      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.flush();
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);

      act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
      act(() =>
        input(field('gallery.videoReview.annotationTextTemplateName'), 'Committed Save 2A')
      );
      harness.holdProfileSave();
      act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());

      // Unrelated text and placement edits commit while Save is pending.
      await harness.editTitleText('Updated 2A');
      await harness.flush();
      await harness.editPlacementX(0.35);
      await harness.flush();
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(3);

      await harness.releaseProfileSave();
      expect(presetValue()).toBe('Committed Save 2A');
      expect(updateButton()).not.toBeNull();

      // Undo unrelated placement and text edits -> saved identity belongs to the submitted capture.
      await harness.undo();
      expect(presetValue()).toBe('Committed Save 2A');
      expect(updateButton()).not.toBeNull();
      await harness.undo();
      expect(presetValue()).toBe('Committed Save 2A');
      expect(updateButton()).not.toBeNull();

      // Undo Marker -> Clean.
      await harness.undo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));
      expect(updateButton()).toBeNull();
    } finally {
      await harness.dispose();
    }
  }
);

it('2B: persists valid Save but refuses to stamp a recreated same-value branch after Undo', async () => {
  const cleanClip = {
    ...title,
    id: 'clip-2b',
    text: 'Initial 2B',
    color: reviewBuiltinTextTemplates.clean.color,
    fontSize: reviewBuiltinTextTemplates.clean.fontSize,
    appearance: reviewBuiltinTextTemplates.clean.appearance,
    entrance: reviewBuiltinTextTemplates.clean.entrance,
    loop: reviewBuiltinTextTemplates.clean.loop,
    exit: reviewBuiltinTextTemplates.clean.exit,
  };
  const harness = createRealTextOwnerHarness([cleanClip]);
  try {
    const external = createBrowserReviewTextTemplateStorage();
    await harness.mount();
    const presetValue = () =>
      button(labels('gallery.videoReview.annotationTextTemplates'))
        .querySelector('.review-preset-trigger-value')
        ?.textContent?.trim();
    const updateButton = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
      );

    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
    await harness.flush();
    expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);

    // Hold Outline ON, submit Save, let Outline ON publish, then Undo and recreate Outline ON.
    harness.holdFieldQueue();
    await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());

    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Branch Save 2B'));
    harness.holdProfileSave();
    act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());

    await harness.releaseFieldQueue();
    expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(2);

    await harness.undo();
    await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await harness.flush();
    expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(2);

    await harness.releaseProfileSave();
    // Catalog result persisted independently, but replacement branch op must NOT be stamped.
    expect((await external.load()).records.map((r) => r.name)).toContain('Branch Save 2B');
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    expect(updateButton()).toBeNull();
  } finally {
    await harness.dispose();
  }
});

it(
  'handles matching pending Save, abandoned Save, unmount/clip switch, refusal, and retry ' +
    'through real owners',
  async () => {
    const cleanClip = {
      ...title,
      id: 'clip-2b-ext',
      text: 'Initial ext',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };
    const otherClip = { ...cleanClip, id: 'clip-2b-other', text: 'Other ext', order: 1 };
    const harness = createRealTextOwnerHarness([cleanClip, otherClip]);
    try {
      const external = createBrowserReviewTextTemplateStorage();
      await external.change({
        id: crypto.randomUUID(),
        name: 'Brand Marker',
        template: reviewBuiltinTextTemplates.marker,
        type: 'create',
        afterDeletion: null,
      });
      await harness.mount();
      const presetValue = () =>
        button(labels('gallery.videoReview.annotationTextTemplates'))
          .querySelector('.review-preset-trigger-value')
          ?.textContent?.trim();
      const updateButton = () =>
        host.querySelector<HTMLButtonElement>(
          `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
        );

      // 1. Accepted matching pending capture: Save resolves BEFORE Outline ON publishes;
      // when Outline ON publishes, saved ID attaches to Outline ON (not earlier Marker).
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.flush();
      harness.holdFieldQueue();
      await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
      act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Pending Save'));
      await act(async () =>
        button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click()
      );
      expect(presetValue()).toBe('Pending Save');
      await harness.releaseFieldQueue();
      expect(presetValue()).toBe('Pending Save');
      expect(updateButton()).not.toBeNull();
      await harness.undo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();

      // 2. Abandoned pending capture while Save is pending: catalog persists, reverted state not stamped.
      harness.holdFieldQueue();
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_block'));
      act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Abandoned Block'));
      harness.holdProfileSave();
      act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());
      await harness.resetPending();
      await harness.releaseFieldQueue();
      await harness.releaseProfileSave();
      expect((await external.load()).records.map((r) => r.name)).toContain('Abandoned Block');
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();

      // 3. Clip switch and unmount while Save is pending: catalog persists, other clip is not stamped.
      act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Switched Save'));
      harness.holdProfileSave();
      act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());
      await harness.selectClip(otherClip.id);
      await harness.releaseProfileSave();
      expect((await external.load()).records.map((r) => r.name)).toContain('Switched Save');
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));
      expect(updateButton()).toBeNull();

      await harness.selectClip(cleanClip.id);
      act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Unmounted Save'));
      harness.holdProfileSave();
      act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());
      await harness.setUnmounted(true);
      await harness.releaseProfileSave();
      await harness.setUnmounted(false);
      expect((await external.load()).records.map((r) => r.name)).toContain('Unmounted Save');
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();

      // 4. Intentional newer preset choice (Reset -> Clean) while Save is pending must not be clobbered.
      act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Superseded Save'));
      harness.holdProfileSave();
      act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());
      const resetBtn = host.querySelector<HTMLButtonElement>('[data-selection-action="reset"]')!;
      await act(async () => resetBtn.click());
      await harness.flush();
      await harness.releaseProfileSave();
      expect((await external.load()).records.map((r) => r.name)).toContain('Superseded Save');
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_clean'));
      expect(updateButton()).toBeNull();
      await harness.undo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

      // 5. Refusal via authoring owner: refused template selection neither displays nor stamps.
      harness.setAllowed(false);
      await chooseTemplate('Brand Marker');
      harness.setAllowed(true);
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();

      // 6. Retry after field flush failure settles the SAME capture receipt and stamps the checkpoint.
      harness.failNextFieldFlush();
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_editorial'));
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_editorial'));
      await harness.retryField();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_editorial'));
      await harness.undo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    } finally {
      await harness.dispose();
    }
  }
);

it(
  'preserves held Save and Update identities when originating checkpoint moves into intact ' +
    'redo branch',
  async () => {
    const cleanClip = {
      ...title,
      id: 'clip-redo-branch',
      text: 'Redo Branch Title',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };
    const harness = createRealTextOwnerHarness([cleanClip]);
    try {
      await harness.mount();
      const presetValue = () =>
        button(labels('gallery.videoReview.annotationTextTemplates'))
          .querySelector('.review-preset-trigger-value')
          ?.textContent?.trim();
      const updateButton = () =>
        host.querySelector<HTMLButtonElement>(
          `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
        );
      const deleteButton = () =>
        host.querySelector<HTMLButtonElement>(
          `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateDelete')}"]`
        );

      // Build Marker (op1) -> Outline ON (op2), submit Save while held, then Undo to op1.
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.flush();
      await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
      await harness.flush();
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(2);

      act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Redo Save'));
      harness.holdProfileSave();
      act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());

      // Undo puts op2 on the intact redo side before Save returns.
      await harness.undo();
      expect(harness.session.getSnapshot().snapshot.workspace.cursor).toBe(1);
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();

      await harness.releaseProfileSave();
      // Current Undo state must stay unrelated (no stale association).
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();
      expect(deleteButton()).toBeNull();

      // Redo back to op2 activates the saved template identity and personal actions.
      await harness.redo();
      expect(presetValue()).toBe('Redo Save');
      expect(updateButton()).not.toBeNull();
      expect(deleteButton()).not.toBeNull();

      // Equivalent Update while originating step moves into redo history.
      await act(async () => button(labels('gallery.videoReview.annotationTextShadow')).click());
      await harness.flush();
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(3);

      act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Redo Save v2'));
      harness.holdProfileSave();
      act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click());

      // Undo twice to Marker (op1) so op3 sits intact on the redo branch.
      await harness.undo();
      await harness.undo();
      expect(harness.session.getSnapshot().snapshot.workspace.cursor).toBe(1);

      await harness.releaseProfileSave();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();

      await harness.redo();
      expect(presetValue()).toBe('Redo Save v2');
      await harness.redo();
      expect(presetValue()).toBe('Redo Save v2');
      expect(updateButton()).not.toBeNull();
      expect(deleteButton()).not.toBeNull();
    } finally {
      await harness.dispose();
    }
  }
);

it(
  'switches identity between canonical-equal templates on legacy text clip without ' +
    'materializing appearance',
  async () => {
    const { appearance: _absent, ...legacyClip } = {
      ...title,
      id: 'clip-legacy-absent',
      text: 'Legacy Title',
    };
    expect('appearance' in legacyClip).toBe(false);
    const canonicalLegacy = captureReviewTextTemplate(legacyClip);
    const harness = createRealTextOwnerHarness([legacyClip]);
    try {
      const external = createBrowserReviewTextTemplateStorage();
      await external.change({
        id: crypto.randomUUID(),
        name: 'Legacy Alpha',
        template: canonicalLegacy,
        type: 'create',
        afterDeletion: null,
      });
      await external.change({
        id: crypto.randomUUID(),
        name: 'Legacy Beta',
        template: canonicalLegacy,
        type: 'create',
        afterDeletion: null,
      });
      await harness.mount();

      const presetValue = () =>
        button(labels('gallery.videoReview.annotationTextTemplates'))
          .querySelector('.review-preset-trigger-value')
          ?.textContent?.trim();
      const currentClip = () =>
        (
          harness.session.getSnapshot().document.advancedContent.annotationEffects?.textClips ?? []
        ).find((item) => item.id === legacyClip.id)!;

      harness.setLaneSpy.mockClear();
      await chooseTemplate('Legacy Alpha');
      await harness.flush();
      expect(harness.setLaneSpy).not.toHaveBeenCalled();
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
      expect('appearance' in currentClip()).toBe(false);
      expect(presetValue()).toBe('Legacy Alpha');

      // Real unrelated text edit creates op1 while preserving absent appearance.
      await harness.editTitleText('Legacy Edited');
      await harness.flush();
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
      expect(currentClip().text).toBe('Legacy Edited');
      expect('appearance' in currentClip()).toBe(false);
      expect(presetValue()).toBe('Legacy Alpha');

      // Identity-only choice to Legacy Beta must NOT materialize appearance or add a write.
      harness.setLaneSpy.mockClear();
      await chooseTemplate('Legacy Beta');
      await harness.flush();
      expect(harness.setLaneSpy).not.toHaveBeenCalled();
      expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
      expect(currentClip().text).toBe('Legacy Edited');
      expect('appearance' in currentClip()).toBe(false);
      expect(presetValue()).toBe('Legacy Beta');

      // Undo restores Legacy Alpha; Redo restores Legacy Beta, both without appearance.
      await harness.undo();
      expect(currentClip().text).toBe('Legacy Title');
      expect('appearance' in currentClip()).toBe(false);
      expect(presetValue()).toBe('Legacy Alpha');

      await harness.redo();
      expect(currentClip().text).toBe('Legacy Edited');
      expect('appearance' in currentClip()).toBe(false);
      expect(presetValue()).toBe('Legacy Beta');
    } finally {
      await harness.dispose();
    }
  }
);

it(
  'preserves accepted template identity across history compaction and blocks unsafe carryover ' +
    'on reset or branch replacement',
  async () => {
    const cleanClip = {
      ...title,
      id: 'clip-retention',
      text: 'Retention Start',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };

    // 1. Prefix compaction via configured maxActions (12) moves Brand Marker op into baseline.
    const harness = createRealTextOwnerHarness([cleanClip]);
    try {
      const external = createBrowserReviewTextTemplateStorage();
      await external.change({
        id: crypto.randomUUID(),
        name: 'Brand Marker',
        template: reviewBuiltinTextTemplates.marker,
        type: 'create',
        afterDeletion: null,
      });
      await harness.mount();
      const presetValue = () =>
        button(labels('gallery.videoReview.annotationTextTemplates'))
          .querySelector('.review-preset-trigger-value')
          ?.textContent?.trim();
      const updateButton = () =>
        host.querySelector<HTMLButtonElement>(
          `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
        );

      await chooseTemplate('Brand Marker');
      await harness.flush();
      const brandOpId = harness.session.getSnapshot().snapshot.workspace.history[0]!.id;
      expect(presetValue()).toBe('Brand Marker');

      for (let step = 1; step <= 13; step++) {
        await harness.editTitleText(`Retention Step ${step}`);
        await harness.flush();
      }
      const compactedWorkspace = harness.session.getSnapshot().snapshot.workspace;
      expect(compactedWorkspace.baseline).toBeDefined();
      expect(compactedWorkspace.history.some((op) => op.id === brandOpId)).toBe(false);
      expect(presetValue()).toBe('Brand Marker');
      expect(updateButton()).not.toBeNull();

      // Undo all the way to cursor 0 (compacted baseline): Brand Marker stays active.
      while (harness.session.getSnapshot().snapshot.workspace.cursor > 0) {
        await harness.undo();
      }
      expect(presetValue()).toBe('Brand Marker');
      expect(updateButton()).not.toBeNull();

      // Real baseline replacement equivalent by values must NOT inherit earlier cursor-0 binding.
      const markerClip = {
        ...cleanClip,
        color: reviewBuiltinTextTemplates.marker.color,
        fontSize: reviewBuiltinTextTemplates.marker.fontSize,
        appearance: reviewBuiltinTextTemplates.marker.appearance,
        entrance: reviewBuiltinTextTemplates.marker.entrance,
        loop: reviewBuiltinTextTemplates.marker.loop,
        exit: reviewBuiltinTextTemplates.marker.exit,
      };
      await harness.replaceStoredAndReload([markerClip]);
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();

      // Different branch replacement discards old Brand Marker op and keeps new branch identity.
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_block'));
      await harness.flush();
      await chooseTemplate('Brand Marker');
      await harness.flush();
      expect(presetValue()).toBe('Brand Marker');
      await harness.undo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_block'));
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.flush();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();
      await harness.undo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_block'));
      await harness.redo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      expect(updateButton()).toBeNull();
    } finally {
      await harness.dispose();
    }

    // 2. Last assignment acknowledged directly during oversized compaction (history -> []).
    const oversizedText: NonNullable<ReturnType<typeof createQuickEditAdvancedContent>['text']> = {
      version: 1,
      fragments: Array.from({ length: 500 }, (_, index) => ({
        id: `retention-frag-${index}`,
        start: 1,
        end: 2,
        text: '界'.repeat(1600),
        originalText: '界'.repeat(1600),
        revision: 0,
        timingRevision: 0,
        alignment: 'manual' as const,
        timeDomain: 'result' as const,
        showInVideo: false,
      })),
    };
    const oversizedHarness = createRealTextOwnerHarness([cleanClip], {
      initialText: oversizedText,
    });
    try {
      const external = createBrowserReviewTextTemplateStorage();
      await external.change({
        id: crypto.randomUUID(),
        name: 'Brand Marker',
        template: reviewBuiltinTextTemplates.marker,
        type: 'create',
        afterDeletion: null,
      });
      await oversizedHarness.mount();
      const presetValue = () =>
        button(labels('gallery.videoReview.annotationTextTemplates'))
          .querySelector('.review-preset-trigger-value')
          ?.textContent?.trim();
      const updateButton = () =>
        host.querySelector<HTMLButtonElement>(
          `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
        );

      await chooseTemplate('Brand Marker');
      await oversizedHarness.flush();
      const ws = oversizedHarness.session.getSnapshot().snapshot.workspace;
      expect(ws.history).toEqual([]);
      expect(ws.cursor).toBe(0);
      expect(ws.baseline).toBeDefined();
      expect(presetValue()).toBe('Brand Marker');
      expect(updateButton()).not.toBeNull();
    } finally {
      await oversizedHarness.dispose();
    }
  }
);

it('retries frozen Save and Update command and capture after collapsed non-conflict refusal', async () => {
  const cleanClip = {
    ...title,
    id: 'clip-frozen-retry',
    text: 'Frozen Retry Title',
    color: reviewBuiltinTextTemplates.clean.color,
    fontSize: reviewBuiltinTextTemplates.clean.fontSize,
    appearance: reviewBuiltinTextTemplates.clean.appearance,
    entrance: reviewBuiltinTextTemplates.clean.entrance,
    loop: reviewBuiltinTextTemplates.clean.loop,
    exit: reviewBuiltinTextTemplates.clean.exit,
  };
  const harness = createRealTextOwnerHarness([cleanClip]);
  try {
    const external = createBrowserReviewTextTemplateStorage();
    await harness.mount();
    const presetValue = () =>
      button(labels('gallery.videoReview.annotationTextTemplates'))
        .querySelector('.review-preset-trigger-value')
        ?.textContent?.trim();
    const updateButton = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
      );
    const personalDisclosure = () =>
      [
        ...host.querySelectorAll<HTMLDetailsElement>('[data-ui="gallery.videoReview.disclosure"]'),
      ].find((node) =>
        node
          .querySelector('summary')
          ?.textContent?.includes(labels('gallery.videoReview.annotationTextTemplatesPersonal'))
      )!;
    const currentClip = () =>
      (
        harness.session.getSnapshot().document.advancedContent.annotationEffects?.textClips ?? []
      ).find((item) => item.id === cleanClip.id)!;

    // 1. Create (Save) for style A (Marker + Outline ON), collapse, edit to B (Shadow ON).
    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
    await harness.flush();
    await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await harness.flush();
    const styleA = captureReviewTextTemplate(currentClip());

    act(() => {
      personalDisclosure().querySelector('summary')!.click();
    });
    expect(personalDisclosure().open).toBe(true);
    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Frozen Create'));
    harness.holdProfileSave();
    harness.failProfileWrites(2);
    act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());

    // Collapse My templates during controlled write and edit appearance to style B.
    act(() => {
      personalDisclosure().querySelector('summary')!.click();
    });
    expect(personalDisclosure().open).toBe(false);
    await act(async () => button(labels('gallery.videoReview.annotationTextShadow')).click());
    await harness.flush();
    expect(currentClip().appearance?.shadow.enabled).toBe(true);

    // First request fails -> visible alert outside collapsed disclosure with focusable retry.
    await harness.releaseProfileSave();
    const firstAlert = host.querySelector<HTMLElement>('[role="alert"]')!;
    expect(firstAlert).not.toBeNull();
    expect(personalDisclosure().contains(firstAlert)).toBe(false);
    const retryCreateBtn = firstAlert.querySelector<HTMLButtonElement>(
      `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
    )!;
    expect(retryCreateBtn).not.toBeNull();
    retryCreateBtn.focus();
    expect(document.activeElement).toBe(retryCreateBtn);

    // Second attempt (first retry) also fails -> failure retained and control focused.
    await act(async () => retryCreateBtn.click());
    const retainedAlert = host.querySelector<HTMLElement>('[role="alert"]')!;
    expect(retainedAlert).not.toBeNull();
    expect(personalDisclosure().contains(retainedAlert)).toBe(false);
    const retryAgainBtn = retainedAlert.querySelector<HTMLButtonElement>(
      `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
    )!;
    expect(retryAgainBtn.disabled).toBe(false);
    expect.soft(document.activeElement === retryAgainBtn).toBe(true);

    // Third attempt (second retry) succeeds with frozen style A and capture A.
    await act(async () => retryAgainBtn.click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    const savedCreate = (await external.load()).records.find(
      (record) => record.name === 'Frozen Create'
    )!;
    expect(savedCreate).toBeDefined();
    expect(savedCreate.template).toEqual(styleA);
    // Clip still has style B as a later unrelated edit.
    expect(currentClip().appearance?.shadow.enabled).toBe(true);
    expect(presetValue()).toBe('Frozen Create');

    // Undo B -> A restores exact Frozen Create; Undo A -> Marker leaves Marker unrelated.
    await harness.undo();
    expect(currentClip().appearance?.shadow.enabled).toBe(false);
    expect(presetValue()).toBe('Frozen Create');
    expect(updateButton()).not.toBeNull();
    await harness.undo();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    expect(updateButton()).toBeNull();
    await harness.redo();
    expect(presetValue()).toBe('Frozen Create');
    await harness.redo();
    expect(currentClip().appearance?.shadow.enabled).toBe(true);

    // 2. Update for style A2 (Outline OFF, Shadow ON), collapse, edit to B2 (Shadow OFF).
    await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await harness.flush();
    const styleA2 = captureReviewTextTemplate(currentClip());

    act(() => {
      personalDisclosure().querySelector('summary')!.click();
    });
    expect(personalDisclosure().open).toBe(true);
    act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
    act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Frozen Update'));
    harness.holdProfileSave();
    harness.failProfileWrites(1);
    act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click());

    act(() => {
      personalDisclosure().querySelector('summary')!.click();
    });
    expect(personalDisclosure().open).toBe(false);
    await act(async () => button(labels('gallery.videoReview.annotationTextShadow')).click());
    await harness.flush();
    expect(currentClip().appearance?.shadow.enabled).toBe(false);

    await harness.releaseProfileSave();
    const updateAlert = host.querySelector<HTMLElement>('[role="alert"]')!;
    expect(updateAlert).not.toBeNull();
    expect(personalDisclosure().contains(updateAlert)).toBe(false);
    const retryUpdateBtn = updateAlert.querySelector<HTMLButtonElement>(
      `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')}"]`
    )!;
    expect(retryUpdateBtn).not.toBeNull();
    retryUpdateBtn.focus();
    expect(document.activeElement).toBe(retryUpdateBtn);

    await act(async () => retryUpdateBtn.click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    const savedUpdate = (await external.load()).records.find(
      (record) => record.name === 'Frozen Update'
    )!;
    expect(savedUpdate).toBeDefined();
    expect(savedUpdate.template).toEqual(styleA2);
    expect(currentClip().appearance?.shadow.enabled).toBe(false);

    // Undo B2 -> A2 restores Frozen Update with style A2.
    await harness.undo();
    expect(currentClip().appearance?.shadow.enabled).toBe(true);
    expect(presetValue()).toBe('Frozen Update');
    expect(updateButton()).not.toBeNull();
  } finally {
    await harness.dispose();
  }
});

const pendingCompactionClip = {
  ...title,
  id: 'clip-pending-compaction',
  text: 'Compaction Start',
  color: reviewBuiltinTextTemplates.clean.color,
  fontSize: reviewBuiltinTextTemplates.clean.fontSize,
  appearance: reviewBuiltinTextTemplates.clean.appearance,
  entrance: reviewBuiltinTextTemplates.clean.entrance,
  loop: reviewBuiltinTextTemplates.clean.loop,
  exit: reviewBuiltinTextTemplates.clean.exit,
};

it('activates a held Save after prefix compaction and preserves later edits through Undo and Redo', async () => {
  const heldHarness = createRealTextOwnerHarness([pendingCompactionClip]);
  try {
    await heldHarness.mount();
    const presetValue = () =>
      button(labels('gallery.videoReview.annotationTextTemplates'))
        .querySelector('.review-preset-trigger-value')
        ?.textContent?.trim();
    const updateButton = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
      );
    const deleteButton = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateDelete')}"]`
      );
    const currentClip = () =>
      (
        heldHarness.session.getSnapshot().document.advancedContent.annotationEffects?.textClips ??
        []
      ).find((item) => item.id === pendingCompactionClip.id)!;

    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
    await heldHarness.flush();
    const markerOpId = heldHarness.session.getSnapshot().snapshot.workspace.history[0]!.id;

    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() =>
      input(field('gallery.videoReview.annotationTextTemplateName'), 'Compacted Held Save')
    );
    heldHarness.holdProfileSave();
    act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());

    // No render activation while catalog write is still pending.
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    expect(updateButton()).toBeNull();

    for (let step = 1; step <= 26; step++) {
      await heldHarness.editTitleText(`Held Step ${step}`);
      await heldHarness.flush();
    }
    const ws = heldHarness.session.getSnapshot().snapshot.workspace;
    expect(ws.baseline).toBeDefined();
    expect(ws.history.some((op) => op.id === markerOpId)).toBe(false);
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

    await heldHarness.releaseProfileSave();
    expect(presetValue()).toBe('Compacted Held Save');
    expect(updateButton()).not.toBeNull();
    expect(deleteButton()).not.toBeNull();
    expect(currentClip().text).toBe('Held Step 26');

    while (heldHarness.session.getSnapshot().snapshot.workspace.cursor > 0) {
      await heldHarness.undo();
    }
    expect(presetValue()).toBe('Compacted Held Save');
    expect(updateButton()).not.toBeNull();
    expect(deleteButton()).not.toBeNull();

    while (
      heldHarness.session.getSnapshot().snapshot.workspace.cursor <
      heldHarness.session.getSnapshot().snapshot.workspace.history.length
    ) {
      await heldHarness.redo();
    }
    expect(presetValue()).toBe('Compacted Held Save');
    expect(currentClip().text).toBe('Held Step 26');
  } finally {
    await heldHarness.dispose();
  }
});

it('keeps frozen Save and Update retries across prefix compaction and repeated refusal', async () => {
  const retryHarness = createRealTextOwnerHarness([pendingCompactionClip]);
  try {
    await retryHarness.mount();
    const presetValue = () =>
      button(labels('gallery.videoReview.annotationTextTemplates'))
        .querySelector('.review-preset-trigger-value')
        ?.textContent?.trim();
    const updateButton = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
      );
    const deleteButton = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateDelete')}"]`
      );
    const currentClip = () =>
      (
        retryHarness.session.getSnapshot().document.advancedContent.annotationEffects?.textClips ??
        []
      ).find((item) => item.id === pendingCompactionClip.id)!;

    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
    await retryHarness.flush();
    const markerOpId = retryHarness.session.getSnapshot().snapshot.workspace.history[0]!.id;

    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() =>
      input(field('gallery.videoReview.annotationTextTemplateName'), 'Compacted Retry Save')
    );
    retryHarness.failProfileWrites(2);
    await act(async () =>
      button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click()
    );
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

    for (let step = 1; step <= 13; step++) {
      await retryHarness.editTitleText(`Retry Step ${step}`);
      await retryHarness.flush();
    }
    expect(
      retryHarness.session
        .getSnapshot()
        .snapshot.workspace.history.some((op) => op.id === markerOpId)
    ).toBe(false);

    const firstRetryBtn = host
      .querySelector<HTMLElement>('[role="alert"]')!
      .querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
      )!;
    await act(async () => firstRetryBtn.click());
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

    const secondRetryBtn = host
      .querySelector<HTMLElement>('[role="alert"]')!
      .querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
      )!;
    await act(async () => secondRetryBtn.click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(presetValue()).toBe('Compacted Retry Save');
    expect(updateButton()).not.toBeNull();
    expect(deleteButton()).not.toBeNull();
    expect(currentClip().text).toBe('Retry Step 13');

    // Frozen Update retry across another prefix compaction preserves later edits.
    act(() => updateButton()!.click());
    act(() =>
      input(field('gallery.videoReview.annotationTextTemplateName'), 'Compacted Retry Update')
    );
    retryHarness.failProfileWrites(1);
    await act(async () =>
      button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click()
    );
    expect(host.querySelector('[role="alert"]')).not.toBeNull();

    for (let step = 14; step <= 26; step++) {
      await retryHarness.editTitleText(`Retry Step ${step}`);
      await retryHarness.flush();
    }
    const retryUpdateBtn = host
      .querySelector<HTMLElement>('[role="alert"]')!
      .querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')}"]`
      )!;
    await act(async () => retryUpdateBtn.click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(presetValue()).toBe('Compacted Retry Update');
    expect(updateButton()).not.toBeNull();
    expect(deleteButton()).not.toBeNull();
    expect(currentClip().text).toBe('Retry Step 26');
  } finally {
    await retryHarness.dispose();
  }
});

it('rejects a held Save after a superseding choice, branch replacement, or equivalent reset', async () => {
  const guardHarness = createRealTextOwnerHarness([pendingCompactionClip]);
  try {
    const external = createBrowserReviewTextTemplateStorage();
    await external.change({
      id: crypto.randomUUID(),
      name: 'Later Brand Marker',
      template: reviewBuiltinTextTemplates.marker,
      type: 'create',
      afterDeletion: null,
    });
    await guardHarness.mount();
    const presetValue = () =>
      button(labels('gallery.videoReview.annotationTextTemplates'))
        .querySelector('.review-preset-trigger-value')
        ?.textContent?.trim();
    const updateButton = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateUpdate')}"]`
      );

    // 3a. Older held Save on op1 folded under later explicit choice on op2 must not clobber op2.
    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
    await guardHarness.flush();
    await guardHarness.editTitleText('Before Later Choice');
    await guardHarness.flush();
    await chooseTemplate('Later Brand Marker');
    await guardHarness.flush();

    await guardHarness.undo();
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));

    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Older Folded Save'));
    guardHarness.holdProfileSave();
    act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());

    await guardHarness.redo();
    expect(presetValue()).toBe('Later Brand Marker');
    for (let step = 1; step <= 13; step++) {
      await guardHarness.editTitleText(`Compete Step ${step}`);
      await guardHarness.flush();
    }
    await guardHarness.releaseProfileSave();
    expect((await external.load()).records.map((r) => r.name)).toContain('Older Folded Save');
    expect(presetValue()).toBe('Later Brand Marker');

    // 3b. Genuine branch replacement + compaction must reject held Save even for equal style.
    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
    await guardHarness.flush();
    await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await guardHarness.flush();

    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() =>
      input(field('gallery.videoReview.annotationTextTemplateName'), 'Replaced Branch Save')
    );
    guardHarness.holdProfileSave();
    act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());

    await guardHarness.undo();
    await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
    await guardHarness.flush();
    for (let step = 1; step <= 13; step++) {
      await guardHarness.editTitleText(`Branch Step ${step}`);
      await guardHarness.flush();
    }
    await guardHarness.releaseProfileSave();
    expect((await external.load()).records.map((r) => r.name)).toContain('Replaced Branch Save');
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    expect(updateButton()).toBeNull();

    // 3c. Genuine byte-equivalent baseline replacement must reject held Save.
    await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
    await guardHarness.flush();
    act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
    act(() =>
      input(field('gallery.videoReview.annotationTextTemplateName'), 'Reset Baseline Save')
    );
    guardHarness.holdProfileSave();
    act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());

    const markerClip = {
      ...pendingCompactionClip,
      color: reviewBuiltinTextTemplates.marker.color,
      fontSize: reviewBuiltinTextTemplates.marker.fontSize,
      appearance: reviewBuiltinTextTemplates.marker.appearance,
      entrance: reviewBuiltinTextTemplates.marker.entrance,
      loop: reviewBuiltinTextTemplates.marker.loop,
      exit: reviewBuiltinTextTemplates.marker.exit,
    };
    await guardHarness.replaceStoredAndReload([markerClip]);
    await guardHarness.releaseProfileSave();
    expect((await external.load()).records.map((r) => r.name)).toContain('Reset Baseline Save');
    expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
    expect(updateButton()).toBeNull();
  } finally {
    await guardHarness.dispose();
  }
});

it(
  'routes expanded, Enter, collapsed, and reopened retry affordances to the frozen write ' +
    'attempt and restores fresh submit after dismiss',
  async () => {
    const cleanClip = {
      ...title,
      id: 'clip-unified-retry',
      text: 'Unified Retry Title',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };
    const harness = createRealTextOwnerHarness([cleanClip]);
    try {
      const external = createBrowserReviewTextTemplateStorage();
      await harness.mount();
      const presetValue = () =>
        button(labels('gallery.videoReview.annotationTextTemplates'))
          .querySelector('.review-preset-trigger-value')
          ?.textContent?.trim();
      const personalDisclosure = () =>
        [
          ...host.querySelectorAll<HTMLDetailsElement>(
            '[data-ui="gallery.videoReview.disclosure"]'
          ),
        ].find((node) =>
          node
            .querySelector('summary')
            ?.textContent?.includes(labels('gallery.videoReview.annotationTextTemplatesPersonal'))
        )!;
      const currentClip = () =>
        (
          harness.session.getSnapshot().document.advancedContent.annotationEffects?.textClips ?? []
        ).find((item) => item.id === cleanClip.id)!;
      const confirmButtons = (labelKey: Parameters<typeof translate>[0]) =>
        [...host.querySelectorAll<HTMLButtonElement>('button')].filter(
          (node) => node.getAttribute('aria-label') === labels(labelKey)
        );
      const submitFormViaEnter = async () => {
        const nameInput = field('gallery.videoReview.annotationTextTemplateName');
        const form = nameInput.closest('form')!;
        await act(async () => {
          nameInput.focus();
          form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        });
      };

      // 1. Expanded Save failure -> single Confirm affordance; Enter submits frozen payload/capture.
      await chooseTemplate(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.flush();
      await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
      await harness.flush();
      const styleA = captureReviewTextTemplate(currentClip());

      await act(async () => {
        personalDisclosure().querySelector('summary')!.click();
      });
      expect(personalDisclosure().open).toBe(true);
      act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Expanded Enter'));
      harness.failProfileWrites(2);
      await act(async () =>
        button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click()
      );
      expect(host.querySelector('[role="alert"]')).not.toBeNull();
      // Only one Confirm affordance exposed while disclosure is expanded.
      expect(confirmButtons('gallery.videoReview.annotationTextTemplateConfirm')).toHaveLength(1);
      expect(
        host
          .querySelector('[role="alert"]')!
          .querySelector(
            `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
          )
      ).toBeNull();

      // Change appearance meanwhile to style B (Shadow ON).
      await act(async () => button(labels('gallery.videoReview.annotationTextShadow')).click());
      await harness.flush();
      expect(currentClip().appearance?.shadow.enabled).toBe(true);

      // First retry via Enter fails again -> retains frozen state and focuses visible Confirm button.
      await submitFormViaEnter();
      expect(host.querySelector('[role="alert"]')).not.toBeNull();
      const visibleSaveConfirm = confirmButtons(
        'gallery.videoReview.annotationTextTemplateConfirm'
      )[0]!;
      expect(document.activeElement).toBe(visibleSaveConfirm);

      // No double submission when Enter and click fire back-to-back while held.
      harness.holdProfileSave();
      const nameInput = field('gallery.videoReview.annotationTextTemplateName');
      const form = nameInput.closest('form')!;
      act(() => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        visibleSaveConfirm.click();
      });
      await harness.releaseProfileSave();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      const savedRecords = (await external.load()).records;
      expect(savedRecords).toHaveLength(1);
      expect(savedRecords[0]!.name).toBe('Expanded Enter');
      expect(savedRecords[0]!.template).toEqual(styleA);
      expect(currentClip().appearance?.shadow.enabled).toBe(true);
      expect(presetValue()).toBe('Expanded Enter');

      await harness.undo();
      expect(presetValue()).toBe('Expanded Enter');
      await harness.undo();
      expect(presetValue()).toBe(labels('gallery.videoReview.annotationTextTemplate_marker'));
      await harness.redo();
      await harness.redo();

      // 2. Collapse mid-save, reopen mid-failure -> Update click & Enter resend frozen style A2.
      await act(async () => button(labels('gallery.videoReview.annotationTextOutline')).click());
      await harness.flush();
      const styleA2 = captureReviewTextTemplate(currentClip());

      act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Reopened Update'));
      harness.holdProfileSave();
      act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click());

      await act(async () => {
        personalDisclosure().querySelector('summary')!.click();
      });
      expect(personalDisclosure().open).toBe(false);
      await act(async () => button(labels('gallery.videoReview.annotationTextShadow')).click());
      await harness.flush();
      expect(currentClip().appearance?.shadow.enabled).toBe(false);

      harness.failProfileWrites(1);
      await harness.releaseProfileSave();
      expect(host.querySelector('[role="alert"]')).not.toBeNull();
      expect(
        host
          .querySelector('[role="alert"]')!
          .querySelector(
            `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')}"]`
          )
      ).not.toBeNull();

      // Reopen My templates mid-failure -> alert retry button hides; form button retries frozen A2.
      await act(async () => {
        personalDisclosure().querySelector('summary')!.click();
      });
      expect(personalDisclosure().open).toBe(true);
      expect(
        confirmButtons('gallery.videoReview.annotationTextTemplateConfirmUpdate')
      ).toHaveLength(1);
      harness.failProfileWrites(1);
      await act(async () =>
        button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click()
      );
      expect(host.querySelector('[role="alert"]')).not.toBeNull();
      expect(document.activeElement).toBe(
        confirmButtons('gallery.videoReview.annotationTextTemplateConfirmUpdate')[0]!
      );

      await submitFormViaEnter();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      const updatedRecord = (await external.load()).records[0]!;
      expect(updatedRecord.name).toBe('Reopened Update');
      expect(updatedRecord.template).toEqual(styleA2);

      // 3. Intentional dismissal restores fresh submission with latest live appearance.
      act(() => button(labels('gallery.videoReview.annotationTextTemplateUpdate')).click());
      act(() =>
        input(field('gallery.videoReview.annotationTextTemplateName'), 'Fresh After Dismiss')
      );
      harness.failProfileWrites(1);
      await act(async () =>
        button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click()
      );
      expect(host.querySelector('[role="alert"]')).not.toBeNull();

      await act(async () => button(labels('gallery.videoReview.annotationTextShadow')).click());
      await harness.flush();
      const styleFresh = captureReviewTextTemplate(currentClip());

      act(() => button(labels('gallery.videoReview.annotationTextTemplateDismiss')).click());
      expect(host.querySelector('[role="alert"]')).toBeNull();
      await act(async () =>
        button(labels('gallery.videoReview.annotationTextTemplateConfirmUpdate')).click()
      );
      const freshRecord = (await external.load()).records[0]!;
      expect(freshRecord.name).toBe('Fresh After Dismiss');
      expect(freshRecord.template).toEqual(styleFresh);
    } finally {
      await harness.dispose();
    }
  }
);

it(
  'requires explicit refreshed confirmation for stale create after external deletion even when ' +
    'My templates is closed',
  async () => {
    const cleanClip = {
      ...title,
      id: 'clip-stale-create',
      text: 'Stale Create Title',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };
    const harness = createRealTextOwnerHarness([cleanClip]);
    try {
      const external = createBrowserReviewTextTemplateStorage();
      await external.change({
        id: crypto.randomUUID(),
        name: 'Other Record',
        template: reviewBuiltinTextTemplates.marker,
        type: 'create',
        afterDeletion: null,
      });
      const existing = (await external.load()).records[0]!;
      await harness.mount();

      const personalDisclosure = () =>
        [
          ...host.querySelectorAll<HTMLDetailsElement>(
            '[data-ui="gallery.videoReview.disclosure"]'
          ),
        ].find((node) =>
          node
            .querySelector('summary')
            ?.textContent?.includes(labels('gallery.videoReview.annotationTextTemplatesPersonal'))
        )!;

      // Open My templates, start Save, hold write, collapse disclosure, delete Other Record.
      act(() => {
        personalDisclosure().querySelector('summary')!.click();
      });
      expect(personalDisclosure().open).toBe(true);
      act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
      act(() =>
        input(field('gallery.videoReview.annotationTextTemplateName'), 'Draft After Delete')
      );
      harness.holdProfileSave();
      act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());

      act(() => {
        personalDisclosure().querySelector('summary')!.click();
      });
      expect(personalDisclosure().open).toBe(false);

      await external.change({ type: 'delete', id: existing.id, previous: existing.revision });
      const refreshedAuthority = await external.load();
      expect(refreshedAuthority.deletionRevision).not.toBeNull();
      expect(refreshedAuthority.records).toEqual([]);

      await harness.releaseProfileSave();
      expect((await external.load()).records).toEqual([]);

      // Conflict alert outside closed disclosure: no blind retry, explicit refresh offered.
      const alert = host.querySelector<HTMLElement>('[role="alert"]')!;
      expect(alert).not.toBeNull();
      expect(personalDisclosure().contains(alert)).toBe(false);
      expect(alert.textContent).toContain('Draft After Delete');
      expect(alert.textContent).toContain(
        labels('gallery.videoReview.annotationTextTemplateChanged')
      );
      expect(
        alert.querySelector(
          `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
        )
      ).toBeNull();
      expect(button(labels('gallery.videoReview.annotationTextTemplateConfirm')).disabled).toBe(
        true
      );

      // Blind form submit must not bypass deletion watermark guard.
      const hiddenForm = field('gallery.videoReview.annotationTextTemplateName').closest('form')!;
      await act(async () => {
        hiddenForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect((await external.load()).records).toEqual([]);

      const refreshBtn = alert.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateSaveNew')}"]`
      )!;
      expect(refreshBtn).not.toBeNull();
      refreshBtn.focus();
      expect(document.activeElement).toBe(refreshBtn);

      // Clicking refresh reopens My templates, preserves draft, focuses input, and does NOT write.
      act(() => refreshBtn.click());
      expect((await external.load()).records).toEqual([]);
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(personalDisclosure().open).toBe(true);
      const draftInput = field('gallery.videoReview.annotationTextTemplateName');
      expect(draftInput.value).toBe('Draft After Delete');
      expect(document.activeElement).toBe(draftInput);
      const confirmBtn = button(labels('gallery.videoReview.annotationTextTemplateConfirm'));
      expect(confirmBtn.disabled).toBe(false);
      confirmBtn.focus();
      expect(document.activeElement).toBe(confirmBtn);

      // Explicit confirmation succeeds against the refreshed deletion watermark.
      await act(async () => confirmBtn.click());
      const created = (await external.load()).records;
      expect(created).toHaveLength(1);
      expect(created[0]!.name).toBe('Draft After Delete');
    } finally {
      await harness.dispose();
    }
  }
);

it(
  'restores focus to a visible owning control after collapsed recovery without stealing moved, ' +
    'cross-clip, or unmounted focus',
  async () => {
    const cleanClip = {
      ...title,
      id: 'clip-focus-a',
      text: 'Focus Clip A',
      color: reviewBuiltinTextTemplates.clean.color,
      fontSize: reviewBuiltinTextTemplates.clean.fontSize,
      appearance: reviewBuiltinTextTemplates.clean.appearance,
      entrance: reviewBuiltinTextTemplates.clean.entrance,
      loop: reviewBuiltinTextTemplates.clean.loop,
      exit: reviewBuiltinTextTemplates.clean.exit,
    };
    const otherClip = { ...cleanClip, id: 'clip-focus-b', text: 'Focus Clip B', order: 1 };
    const harness = createRealTextOwnerHarness([cleanClip, otherClip]);
    try {
      await harness.mount();
      const personalDisclosure = () =>
        [
          ...host.querySelectorAll<HTMLDetailsElement>(
            '[data-ui="gallery.videoReview.disclosure"]'
          ),
        ].find((node) =>
          node
            .querySelector('summary')
            ?.textContent?.includes(labels('gallery.videoReview.annotationTextTemplatesPersonal'))
        )!;
      const summary = () => personalDisclosure().querySelector<HTMLElement>('summary')!;
      const flushFrame = () =>
        act(async () => {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        });

      const startCollapsedFailure = async (nameText: string, failures: number) => {
        if (!personalDisclosure().open) {
          act(() => summary().click());
        }
        act(() => button(labels('gallery.videoReview.annotationTextTemplateSave')).click());
        act(() => input(field('gallery.videoReview.annotationTextTemplateName'), nameText));
        harness.holdProfileSave();
        harness.failProfileWrites(failures);
        act(() => button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click());
        act(() => summary().click());
        expect(personalDisclosure().open).toBe(false);
        await harness.releaseProfileSave();
        return host.querySelector<HTMLElement>('[role="alert"]')!;
      };

      // 1. Keyboard collapsed retry -> fails again -> focuses visible retry button; succeeds -> summary.
      const alert1 = await startCollapsedFailure('Focus Keyboard', 2);
      const retry1 = alert1.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
      )!;
      retry1.focus();
      expect(document.activeElement).toBe(retry1);
      await act(async () => retry1.click());
      const retry1Again = host
        .querySelector<HTMLElement>('[role="alert"]')!
        .querySelector<HTMLButtonElement>(
          `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
        )!;
      expect(document.activeElement).toBe(retry1Again);

      await act(async () => retry1Again.click());
      await flushFrame();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(personalDisclosure().open).toBe(false);
      expect(document.activeElement).toBe(summary());

      // 2. Pointer collapsed retry (activeElement at body) -> succeeds -> focuses summary.
      const alert2 = await startCollapsedFailure('Focus Pointer', 1);
      (document.activeElement as HTMLElement | null)?.blur?.();
      const retry2 = alert2.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
      )!;
      await act(async () => retry2.click());
      await flushFrame();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(document.activeElement).toBe(summary());

      // 3. Collapsed dismiss -> focuses summary (never hidden opener inside closed disclosure).
      const alert3 = await startCollapsedFailure('Focus Dismiss', 1);
      const dismiss3 = alert3.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateDismiss')}"]`
      )!;
      dismiss3.focus();
      act(() => dismiss3.click());
      await flushFrame();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(personalDisclosure().open).toBe(false);
      expect(document.activeElement).toBe(summary());

      // 4. Expanded save -> succeeds -> returns focus to existing visible Save opener.
      await act(async () => summary().click());
      expect(personalDisclosure().open).toBe(true);
      act(() => button(labels('gallery.videoReview.annotationTextTemplateCancel')).click());
      await flushFrame();
      const saveOpener = button(labels('gallery.videoReview.annotationTextTemplateSave'));
      saveOpener.focus();
      act(() => saveOpener.click());
      await flushFrame();
      act(() => input(field('gallery.videoReview.annotationTextTemplateName'), 'Focus Expanded'));
      await act(async () =>
        button(labels('gallery.videoReview.annotationTextTemplateConfirm')).click()
      );
      await flushFrame();
      expect(personalDisclosure().open).toBe(true);
      expect(document.activeElement).toBe(saveOpener);

      // 5. Does not steal focus when user already moved to another control while retry is held.
      const alert5 = await startCollapsedFailure('Focus Moved', 1);
      const retry5 = alert5.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
      )!;
      harness.holdProfileSave();
      retry5.focus();
      act(() => retry5.click());
      const titleTextarea = host.querySelector<HTMLTextAreaElement>('textarea')!;
      titleTextarea.focus();
      expect(document.activeElement).toBe(titleTextarea);
      await harness.releaseProfileSave();
      await flushFrame();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(document.activeElement).toBe(titleTextarea);

      // 6. Does not steal focus when clip scope changes while retry is held.
      const alert6 = await startCollapsedFailure('Focus Scope', 1);
      const retry6 = alert6.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
      )!;
      harness.holdProfileSave();
      retry6.focus();
      act(() => retry6.click());
      await harness.selectClip(otherClip.id);
      const otherTextarea = host.querySelector<HTMLTextAreaElement>('textarea')!;
      otherTextarea.focus();
      await harness.releaseProfileSave();
      await flushFrame();
      expect(document.activeElement).toBe(otherTextarea);

      // 7. Does not throw or steal focus when editor unmounts while retry is held.
      await harness.selectClip(cleanClip.id);
      const alert7 = await startCollapsedFailure('Focus Unmount', 1);
      const retry7 = alert7.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels('gallery.videoReview.annotationTextTemplateConfirm')}"]`
      )!;
      harness.holdProfileSave();
      retry7.focus();
      act(() => retry7.click());
      await harness.setUnmounted(true);
      await harness.releaseProfileSave();
      await flushFrame();
    } finally {
      await harness.dispose();
    }
  }
);

it('coalesces real annotation stepper bursts and heterogeneous track edits until idle with distinct undo', async () => {
  vi.useFakeTimers();
  const clip = {
    ...title,
    id: 'clip-burst-coalesce',
    transform: { ...title.transform, x: 0.15, y: 0.2 },
  };
  const harness = createRealTextOwnerHarness([clip], { autosaveEnabled: true });
  try {
    await harness.mount();
    const stepper = (
      key: 'gallery.videoReview.annotationX' | 'gallery.videoReview.annotationY',
      action: 'increase' | 'decrease'
    ) => {
      const control = host.querySelector<HTMLButtonElement>(
        `button[aria-label="${labels(key)} ${action}"]`
      );
      if (!control) throw new Error(`Missing stepper button: ${labels(key)} ${action}`);
      return control;
    };
    const clickStepper = async (
      key: 'gallery.videoReview.annotationX' | 'gallery.videoReview.annotationY',
      action: 'increase' | 'decrease'
    ) => {
      await act(async () => {
        stepper(key, action).click();
        await Promise.resolve();
      });
    };
    const currentClip = () =>
      harness.session.getSnapshot().document.advancedContent.annotationEffects?.textClips?.[0];

    await clickStepper('gallery.videoReview.annotationX', 'increase');
    await act(async () => vi.advanceTimersByTimeAsync(200));
    await clickStepper('gallery.videoReview.annotationX', 'increase');
    await act(async () => vi.advanceTimersByTimeAsync(200));
    await clickStepper('gallery.videoReview.annotationX', 'increase');
    await act(async () => vi.advanceTimersByTimeAsync(200));
    await clickStepper('gallery.videoReview.annotationX', 'decrease');
    await act(async () => vi.advanceTimersByTimeAsync(200));
    await clickStepper('gallery.videoReview.annotationY', 'increase');
    await act(async () => vi.advanceTimersByTimeAsync(200));
    await harness.setTrackOutputVisibility('annotationEffects', false);
    await harness.setTrackVisibility('annotationEffects', false);

    expect(harness.save).toHaveBeenCalledTimes(0);
    expect(harness.session.getSnapshot().dirty).toBe(true);
    expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(6);
    expect(currentClip()?.transform.x).toBeCloseTo(0.17, 5);
    expect(currentClip()?.transform.y).toBeCloseTo(0.21, 5);
    expect(harness.session.getSnapshot().document.advancedContent.annotationEffects?.enabled).toBe(
      false
    );

    await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1));
    expect(harness.save).toHaveBeenCalledTimes(0);

    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(harness.save).toHaveBeenCalledTimes(1);
    expect(harness.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
    const published = parseVideoWorkspace(harness.save.mock.lastCall?.[0].workspace);
    expect(published?.history).toHaveLength(6);
    expect(published?.cursor).toBe(6);
    expect(published?.advanced.ui.tracks.annotationEffects).toBe(false);

    harness.session.setAutosaveEnabled(false);
    await harness.undo();
    expect(harness.session.getSnapshot().document.advancedContent.annotationEffects?.enabled).toBe(
      true
    );
    expect(currentClip()?.transform.x).toBeCloseTo(0.17, 5);
    expect(currentClip()?.transform.y).toBeCloseTo(0.21, 5);

    await harness.undo();
    expect(currentClip()?.transform.y).toBeCloseTo(0.2, 5);
    expect(currentClip()?.transform.x).toBeCloseTo(0.17, 5);

    await harness.undo();
    expect(currentClip()?.transform.x).toBeCloseTo(0.18, 5);

    await harness.undo();
    expect(currentClip()?.transform.x).toBeCloseTo(0.17, 5);

    await harness.undo();
    expect(currentClip()?.transform.x).toBeCloseTo(0.16, 5);

    await harness.undo();
    expect(currentClip()?.transform.x).toBeCloseTo(0.15, 5);
    expect(harness.save).toHaveBeenCalledTimes(1);
  } finally {
    await harness.dispose();
    vi.useRealTimers();
  }
});

it('coalesces mounted text duplicate and remove bursts until idle with separate undo', async () => {
  vi.useFakeTimers();
  const clip = {
    ...title,
    id: 'clip-duplicate-remove-burst',
    text: 'Burst copy title',
  };
  const harness = createRealTextOwnerHarness([clip], { autosaveEnabled: true });
  try {
    await harness.mount();
    const textClips = () =>
      harness.session.getSnapshot().document.advancedContent.annotationEffects?.textClips ?? [];
    const clickAction = async (labelKey: Parameters<typeof translate>[0]) => {
      await act(async () => {
        button(labels(labelKey)).click();
        await vi.advanceTimersByTimeAsync(0);
      });
    };

    await clickAction('gallery.videoReview.annotationDuplicate');
    const firstCopyId = textClips()[1]?.id;
    if (!firstCopyId) throw new Error('First duplicated text clip is missing');
    await act(async () => vi.advanceTimersByTimeAsync(200));

    await clickAction('gallery.videoReview.annotationDuplicate');
    const secondCopyId = textClips()[2]?.id;
    if (!secondCopyId) throw new Error('Second duplicated text clip is missing');
    await act(async () => vi.advanceTimersByTimeAsync(200));

    await harness.selectClip(secondCopyId);
    await clickAction('gallery.videoReview.deleteSelected');

    expect(harness.save).toHaveBeenCalledTimes(0);
    expect(harness.session.getSnapshot().dirty).toBe(true);
    expect(harness.session.getSnapshot().snapshot.workspace.history).toHaveLength(3);
    expect(textClips().map((item) => item.id)).toEqual([clip.id, firstCopyId]);

    await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1));
    expect(harness.save).toHaveBeenCalledTimes(0);

    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(harness.save).toHaveBeenCalledTimes(1);
    expect(harness.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
    const published = parseVideoWorkspace(harness.save.mock.lastCall?.[0].workspace);
    expect(published?.history).toHaveLength(3);
    expect(published?.cursor).toBe(3);

    harness.session.setAutosaveEnabled(false);
    await harness.undo();
    expect(textClips().map((item) => item.id)).toEqual([clip.id, firstCopyId, secondCopyId]);

    await harness.undo();
    expect(textClips().map((item) => item.id)).toEqual([clip.id, firstCopyId]);

    await harness.undo();
    expect(textClips().map((item) => item.id)).toEqual([clip.id]);
    expect(harness.save).toHaveBeenCalledTimes(1);
  } finally {
    await harness.dispose();
    vi.useRealTimers();
  }
});

it('attaches a grouped title only to a shape in its own group and keeps its current plane', async () => {
  const { editor } = fixture();
  const first = createReviewRectangle(1, 4, 1);
  const external = createReviewRectangle(1, 4, 2);
  const group = {
    id: 'group',
    name: 'Lower third',
    members: [title.id, first.id],
    x: 0.5,
    y: 0.5,
    width: 0.8,
    height: 0.3,
    scale: 1,
    rotation: 0,
  };
  const geometry = createReviewAnnotationGeometry({
    source: { width: 640, height: 360 },
    output: { width: 1280, height: 720 },
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    background: { enabled: false },
  })!;
  const lane = { ...editor.lane, shapeClips: [first, external], graphicGroups: [group] };
  let edited = title;
  act(() =>
    root.render(
      <ReviewInspectorPresentation value="all">
        <ReviewAnnotationTextInspector
          time={2}
          clip={title}
          busy={false}
          editor={{
            ...editor,
            lane,
            previewLane: lane,
            geometry: { read: () => geometry, subscribe: () => () => undefined },
            changeText: (_id, change) => {
              edited = change(title);
            },
          }}
        />
      </ReviewInspectorPresentation>
    )
  );
  await act(async () => button(labels('gallery.videoReview.annotationAttachment')).click());
  const options = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const content = options.find((item) =>
    item.textContent?.includes(labels('gallery.videoReview.annotationContentAttachment'))
  )!;
  expect(content.disabled).toBe(true);
  const shapes = options.filter((item) =>
    item.textContent?.includes(labels('gallery.videoReview.shapeName'))
  );
  expect(shapes.map((item) => item.disabled)).toEqual([false, true]);
  await act(async () => shapes[0]!.click());
  expect(edited.parent?.id).toBe(first.id);
});

it('holds the opposite corner when rounded multiline ink bounds differ from proportional scaling', () => {
  const measured = {
    measureText: (text: string) => ({
      width: text.length * 10,
      actualBoundingBoxLeft: 1,
      actualBoundingBoxRight: text.length * 10,
      actualBoundingBoxAscent: 5,
      actualBoundingBoxDescent: 3,
    }),
  } as CanvasRenderingContext2D;
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(measured);
  const { binding, editor } = fixture();
  const clip = {
    ...title,
    text: 'R7\nTypeface',
    transform: { ...title.transform, rotation: Math.PI / 6 },
  };
  const show = (value: typeof clip) =>
    renderOverlay({
      ...binding,
      editor: { ...editor, previewLane: { ...editor.lane, textClips: [value] } },
    });
  const point = (index: number) => {
    const handle = host.querySelector<SVGRectElement>('[data-handle="resize-' + index + '"]')!;
    const coordinates = handle
      .parentElement!.getAttribute('transform')!
      .match(/^translate\(([^ ]+) ([^)]+)\)/)!;
    return { handle, x: Number(coordinates[1]), y: Number(coordinates[2]) };
  };
  try {
    show(clip);
    const start = point(2);
    const anchor = point(0);
    Object.assign(start.handle, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    pointer(start.handle, 'pointerdown', start.x, start.y);
    pointer(start.handle, 'pointermove', (start.x + anchor.x) / 2, (start.y + anchor.y) / 2);
    const patch = vi.mocked(binding.editor.previewGesture).mock.lastCall![0];
    expect(patch.fontSize).toBeLessThan(clip.fontSize);
    show({ ...clip, transform: patch.transform!, fontSize: patch.fontSize! });
    const fixed = point(0);
    expect(fixed.x).toBeCloseTo(anchor.x, 6);
    expect(fixed.y).toBeCloseTo(anchor.y, 6);
    pointer(start.handle, 'pointercancel', start.x, start.y);
    expect(editor.commitGesture).not.toHaveBeenCalled();
    expect(editor.cancelGesture).toHaveBeenCalledOnce();
  } finally {
    context.mockRestore();
  }
});

it('resamples a held title rotation on Shift and cancels capture before an external action', () => {
  const { binding, editor } = fixture();
  const body = renderOverlay(binding)!;
  const x = Number(body.getAttribute('x')) + Number(body.getAttribute('width')) / 2;
  const y = Number(body.getAttribute('y')) + Number(body.getAttribute('height')) / 2;
  const grip = host.querySelector<SVGGeometryElement>('[data-handle="rotate"]')!;
  Object.assign(grip, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const rotation = () =>
    vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0].transform?.rotation;
  pointer(grip, 'pointerdown', x + 80, y);
  pointer(grip, 'pointermove', x + 80, y + 32);
  const angle = Math.atan2(32, 80);
  expect(rotation()).toBeCloseTo(angle, 5);
  act(() => key(window, 'Shift', true));
  expect(rotation()).toBeCloseTo(Math.PI / 12, 5);
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift' })));
  expect(rotation()).toBeCloseTo(angle, 5);
  const cancel = vi.mocked(binding.editor.beginGesture).mock.lastCall?.[2];
  expect(cancel).toBeDefined();
  act(() => cancel!());
  pointer(grip, 'pointerup', x + 80, y + 36);
  expect(editor.cancelGesture).toHaveBeenCalledOnce();
  expect(editor.commitGesture).not.toHaveBeenCalled();
});
