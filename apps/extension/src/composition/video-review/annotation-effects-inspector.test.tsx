// @vitest-environment jsdom
import { createLiveTool } from './live-region-edit';
import { createBundledAnimationReader } from '../../features/video/review/annotation-effects/bundled-animation.test-support';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validateAnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import {
  resolveEffectLocaleText,
  resolveEffectControlGroup,
  resolveEffectControlDefault,
} from '@sniptale/runtime-contracts/effect-controls';
import { getCurrentLocale, translate } from '../../platform/i18n';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import {
  initializeReviewAnnotationEffectAnchors,
  resolveReviewAnnotationEffectControls,
} from '../../features/video/review/annotation-effects/layout';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import {
  createReviewAnnotationGeometry,
  reviewAnnotationBodyMeasurementKey,
} from './annotation-effects-geometry';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import { ReviewAnnotationInspector } from './annotation-effects-inspector';
import { ReviewAnnotationIssue } from './annotation-feedback';
import { GraphicInspector } from './graphic-inspector';
import type { GraphicLayoutSelection } from './graphic-selection';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';

let root: Root;
let host: HTMLDivElement;
const geometry = createReviewAnnotationGeometry({
  source: { width: 640, height: 360 },
  output: { width: 1280, height: 720 },
  camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  background: { enabled: false },
})!;
const readAnimation = createBundledAnimationReader();
function fixture(name: string) {
  const { document, snapshot } = readAnimation(name);
  const { source } = snapshot;
  const controls = Object.fromEntries(
    document.controls.map((control) => [
      control.id,
      resolveEffectControlDefault(control, getCurrentLocale()),
    ])
  );
  const bound = new Set(
    document.objectLayout?.handles?.flatMap((handle) => [handle.xControl, handle.yControl])
  );
  const transform = { x: 0.1, y: 0.1, width: 0.4, height: 0.2, rotation: 0 };
  const anchors = initializeReviewAnnotationEffectAnchors(
    document,
    transform,
    controls,
    geometry.content
  );
  const instance: ReviewAnnotationEffect = {
    id: 'selected',
    snapshotId: 'source',
    start: 0,
    end: 4,
    enabled: true,
    attachment: 'content',
    transform,
    controls: Object.fromEntries(Object.entries(controls).filter(([id]) => !bound.has(id))),
    ...(anchors ? { anchors } : {}),
    order: 0,
  };
  const lane = { enabled: true, instances: [instance] };
  let currentGeometry: ReturnType<typeof createReviewAnnotationGeometry> = geometry;
  const geometryListeners = new Set<() => void>();
  const editor: ReturnType<typeof useReviewAnnotationEffects> = {
    lane,
    previewLane: lane,
    geometry: {
      read: () => currentGeometry,
      subscribe(listener) {
        geometryListeners.add(listener);
        return () => {
          geometryListeners.delete(listener);
        };
      },
    },
    gestureId: null,
    placementGestureActive: false,
    setGeometry: vi.fn((next) => {
      currentGeometry = next;
      for (const listener of geometryListeners) listener();
    }),
    pending: false,
    failure: null,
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
    changeText: vi.fn(),
    change: vi.fn(),
    enabled: vi.fn(),
    remove: vi.fn(),
    duplicate: vi.fn(),
    beginGesture: vi.fn(() => true),
    bodyMeasurements: new Map(),
    refreshBodyGeometry: vi.fn(),
    movement: { subscribe: vi.fn(() => () => undefined) },
    previewMovement: vi.fn(() => false),
    previewGesture: vi.fn(),
    cancelGesture: vi.fn(),
    commitGesture: vi.fn(async () => true),
    hasPending: vi.fn(() => false),
    flush: vi.fn(async () => undefined),
    retry: vi.fn(),
  };
  return { source, document, instance, editor };
}
function render(
  value: ReturnType<typeof fixture>,
  source: string | undefined = value.source,
  busy = false,
  history?: React.ComponentProps<typeof ReviewAnnotationInspector>['history']
) {
  act(() =>
    root.render(
      <ReviewAnnotationInspector
        editor={value.editor}
        alignment={<div data-graphic-alignment="" />}
        id="selected"
        source={source}
        history={history}
        duration={4}
        busy={busy}
      />
    )
  );
  openSection('placement');
}
function openSection(id: string) {
  const tab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((node) =>
    node.getAttribute('aria-controls')?.endsWith(`-${id}`)
  );
  if (tab) act(() => tab.click());
}
function reveal(selector: string): Element | null {
  let found = host.querySelector(selector);
  if (found) return found;
  for (const tab of host.querySelectorAll<HTMLButtonElement>('[role="tab"]')) {
    act(() => tab.click());
    found = host.querySelector(selector);
    if (found) return found;
  }
  return null;
}
function input(label: string) {
  const node = reveal(`input[aria-label="${label}"]`) as HTMLInputElement | null;
  if (!node) throw new Error(`Missing fixture field: ${label}`);
  return node;
}
function type(node: HTMLInputElement | HTMLTextAreaElement, value: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(
      node instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      'value'
    )?.set;
    if (!setter) throw new Error('Missing native value setter');
    setter.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function graphicPanel() {
  const group = {
    id: 'group',
    name: 'Lower third',
    members: ['background', 'caption', 'arrow'],
    x: 0.5,
    y: 0.75,
    width: 0.8,
    height: 0.2,
    scale: 1.25,
    rotation: -20,
  };
  const change = vi.fn<GraphicLayoutSelection['change']>();
  const run = vi.fn<GraphicLayoutSelection['run']>();
  const selection: GraphicLayoutSelection = {
    ids: group.members,
    units: 3,
    visible: 3,
    canOrder: true,
    canGroup: true,
    group: undefined,
    inside: undefined,
    pose: { scale: 1, rotation: 0 },
    change,
    run,
  };
  const saved = { group, units: 1, visible: 2, canGroup: false, pose: group };
  function show(state: Partial<GraphicLayoutSelection> = {}, disabled = false) {
    act(() =>
      root.render(
        <InspectorLayout>
          <GraphicInspector layout={{ ...selection, ...state }} disabled={disabled} />
        </InspectorLayout>
      )
    );
  }
  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  return { show, saved, change, run, button };
}

it('previews, cancels and commits group scale in percent and rotation in degrees', () => {
  const { show, saved, change } = graphicPanel();
  show(saved);
  const scale = translate('gallery.videoReview.graphicScale');
  const rotation = translate('gallery.videoReview.annotationRotation');
  expect(input(scale).value).toBe('125');
  expect(input(rotation).value).toBe('-20');
  function increase(label: string) {
    const field = input(label).closest(
      '[data-ui="shared.ui.compact-inspector.numeric-value-field"]'
    )!;
    const name = translate('shared.ui.numericIncrease').replace('{field}', label);
    const button = field.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    act(() => button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  }
  increase(scale);
  expect(input(scale).value).toBe('126');
  expect(change).toHaveBeenCalledExactlyOnceWith({ scale: 1.26 }, 'preview');
  act(() => window.dispatchEvent(new MouseEvent('pointercancel')));
  expect(input(scale).value).toBe('125');
  expect(change).toHaveBeenLastCalledWith({}, 'cancel');
  increase(rotation);
  expect(change).toHaveBeenLastCalledWith({ rotation: -19 }, 'preview');
  act(() => window.dispatchEvent(new MouseEvent('pointerup')));
  expect(change).toHaveBeenLastCalledWith({ rotation: -19 }, 'commit');
  const field = input(scale);
  act(() => field.focus());
  type(field, '157.5');
  act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(change).toHaveBeenLastCalledWith({ scale: 1.575 }, 'commit');
  expect(change).toHaveBeenCalledTimes(5);
});

it('offers group commands according to plane, dependencies, visibility and editing locks', () => {
  const { show, saved, run, button } = graphicPanel();
  const group = translate('gallery.videoReview.graphicGroup');
  const enter = translate('gallery.videoReview.graphicEnter');
  const ungroup = translate('gallery.videoReview.graphicUngroup');
  const planes = translate('gallery.videoReview.graphicSeparatePlanes');
  const dependency = translate('gallery.videoReview.graphicGroupDependency');
  const scale = translate('gallery.videoReview.graphicScale');
  show({ pose: undefined, canGroup: false });
  expect(host.querySelector('input')).toBeNull();
  expect(host.textContent).toContain(planes);
  expect(button(group).disabled).toBe(true);
  show({ canGroup: false });
  expect(input(scale).disabled).toBe(false);
  expect(host.textContent).toContain(dependency);
  expect(host.textContent).not.toContain(planes);
  expect(button(group).disabled).toBe(true);
  act(() => button(group).click());
  expect(run).not.toHaveBeenCalled();
  show();
  expect(input(scale).value).toBe('100');
  expect(host.textContent).not.toContain(dependency);
  expect(button(enter)).toBeNull();
  expect(button(group).getAttribute('aria-keyshortcuts')).toBe('Control+G Meta+G');
  act(() => button(group).click());
  expect(run).toHaveBeenCalledExactlyOnceWith('group');
  show(saved, true);
  expect(input(scale).disabled).toBe(true);
  expect(input(translate('gallery.videoReview.annotationRotation')).disabled).toBe(true);
  expect(button(enter).disabled).toBe(true);
  expect(button(ungroup).disabled).toBe(true);
  show(saved);
  expect(host.textContent).toContain(saved.group.name);
  expect(host.textContent).toContain(
    translate('gallery.videoReview.graphicVisible')
      .replace('{visible}', '2')
      .replace('{total}', '3')
  );
  expect(button(ungroup).getAttribute('aria-keyshortcuts')).toBe('Control+Shift+G Meta+Shift+G');
  act(() => button(enter).click());
  expect(run).toHaveBeenLastCalledWith('enter');
  show({ ...saved, visible: 0, pose: undefined });
  expect(host.querySelector('input')).toBeNull();
  expect(host.textContent).not.toContain(planes);
  expect(button(enter).disabled).toBe(true);
  act(() => button(enter).click());
  expect(button(ungroup).disabled).toBe(false);
  act(() => button(ungroup).click());
  expect(run.mock.calls).toEqual([['group'], ['enter'], ['ungroup']]);
});

const outlineDimensions: Record<string, readonly string[]> = {
  frame: ['stroke', 'radius'],
  corners: ['stroke'],
  arrow: ['stroke', 'radius'],
  'leader-labels': ['lineWidth', 'radius', 'markerSize'],
  chapters: ['radius', 'accentWidth'],
  title: ['radius', 'accentWidth'],
  'lower-third': ['radius'],
};

it.each([
  'lower-third',
  'title',
  'chapters',
  'callout',
  'frame',
  'corners',
  'arrow',
  'leader-labels',
])('renders every declared SDK control and group for %s', (name) => {
  const value = fixture(name);
  render(value);
  for (const control of value.document.controls) {
    expect(
      reveal(
        `[aria-label="${resolveEffectLocaleText(control.label, getCurrentLocale()) || control.id}"]:not([role="tab"])`
      )
    ).not.toBeNull();
    if (control.kind === 'number' && !control.options?.length) {
      const label = resolveEffectLocaleText(control.label, getCurrentLocale());
      if (outlineDimensions[name]?.includes(control.id)) {
        expect(input(label).closest('[data-stepper-placement="sides"]')).not.toBeNull();
        expect(reveal(`[aria-label="${label} range"]`)).toBeNull();
      } else if (control.presentation === 'slider' && control.id !== 'opacity') {
        expect(input(`${label} range`)).not.toBeNull();
      }
    }
  }
  const expected = new Set(
    value.document.controls.map(
      (control) =>
        `sdk:${resolveEffectControlGroup(control.group, value.document.controlGroups) ?? 'advanced'}`
    )
  );
  for (const group of expected) {
    openSection(group);
    expect(host.querySelector(`[data-section="${group}"]`)).not.toBeNull();
  }
  expect(value.editor.change).not.toHaveBeenCalled();
});

it('previews multiline text without history, commits once on Ctrl+Enter and cancels on Escape', () => {
  const value = fixture('title');
  render(value);
  const control = value.document.controls.find((item) => item.id === 'title')!;
  const node = reveal(
    `textarea[aria-label="${resolveEffectLocaleText(control.label, getCurrentLocale())}"]`
  ) as HTMLTextAreaElement;
  expect(node.parentElement?.querySelector('.sniptale-field-clear')).toBeNull();
  type(node, 'Typed value');
  expect(value.editor.previewGesture).toHaveBeenLastCalledWith({
    controls: { title: 'Typed value' },
  });
  expect(value.editor.commitGesture).not.toHaveBeenCalled();
  act(() =>
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
  );
  expect(value.editor.commitGesture).toHaveBeenCalledOnce();
  vi.mocked(value.editor.commitGesture).mockClear();
  type(node, 'Cancelled value');
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(value.editor.cancelGesture).toHaveBeenCalledOnce();
  expect(value.editor.commitGesture).not.toHaveBeenCalled();
});

it('applies an SDK visual preset without changing text, geometry or fixed anchors', async () => {
  const value = fixture('callout');
  render(value);
  expect(host.querySelector('[role="tab"][aria-controls$="-presets"]')).toBeNull();
  openSection('sdk:appearance');
  const trigger = [...host.querySelectorAll<HTMLButtonElement>('button:not([role="tab"])')].find(
    (node) => node.getAttribute('aria-label') === translate('gallery.videoReview.annotationPresets')
  )!;
  const row = trigger.closest('.sniptale-parameter-row');
  expect(row?.getAttribute('data-layout')).toBe('inline');
  expect(row?.textContent).toContain(translate('gallery.videoReview.annotationPresets'));
  expect(trigger.closest('details')).toBeNull();
  await act(async () => {
    trigger.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  const option = host.querySelector<HTMLButtonElement>('.review-preset-card[aria-pressed="false"]');
  if (!option) throw new Error('Missing preset option');
  await act(async () => option.click());
  expect(value.editor.change).not.toHaveBeenCalled();
  await act(async () => option.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  const selected = value.document.controlPresets?.find(
    (preset) => preset.id === option.dataset['presetValue']
  );
  expect(selected).toBeDefined();
  const edit = vi.mocked(value.editor.change).mock.lastCall?.[1];
  const current = {
    ...value.instance,
    controls: { ...value.instance.controls, title: 'Latest title' },
  };
  const patch = typeof edit === 'function' ? edit(current) : edit;
  expect(patch?.controls?.['title']).toBe('Latest title');
  expect(patch?.controls?.['accent']).toBe(selected?.values['accent']);
  expect(patch?.transform).toBeUndefined();
  expect(patch?.anchors).toBeUndefined();
});

it('edits a bound numeric control through its anchor and preserves native aspect for scale bodies', () => {
  const value = fixture('callout');
  render(value);
  const handle = value.document.objectLayout?.handles?.[0];
  if (!handle) throw new Error('Missing handle fixture');
  const control = value.document.controls.find((item) => item.id === handle.xControl)!;
  const node = input(resolveEffectLocaleText(control.label, getCurrentLocale()));
  type(node, '123');
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  const patch = vi.mocked(value.editor.previewGesture).mock.lastCall?.[0];
  expect(patch?.anchors?.[handle.id]).toBeDefined();
  expect(patch?.controls).toBeUndefined();
  vi.mocked(value.editor.previewGesture).mockClear();
  const width = input(translate('gallery.videoReview.annotationWidth'));
  type(width, '50');
  act(() => width.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  const next = vi.mocked(value.editor.previewGesture).mock.lastCall?.[0]?.transform;
  expect(
    (next!.width * geometry.content.width) / (next!.height * geometry.content.height)
  ).toBeCloseTo(value.document.animation.w / value.document.animation.h);
});

it('keeps intrinsic aspect when metadata is absent and never mislabels Lottie as full-scene', () => {
  const value = fixture('frame');
  render(value);
  const width = input(translate('gallery.videoReview.annotationWidth'));
  type(width, '55');
  act(() => width.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  const resized = vi.mocked(value.editor.previewGesture).mock.lastCall?.[0]?.transform;
  expect(
    (resized!.width * geometry.content.width) / (resized!.height * geometry.content.height)
  ).toBeCloseTo(value.document.animation.w / value.document.animation.h);
  const { objectLayout: discarded, ...fullScene } = value.document;
  void discarded;
  render(value, JSON.stringify(fullScene));
  expect(host.textContent).not.toContain(translate('gallery.videoReview.annotationFullScene'));
  expect(input(translate('gallery.videoReview.annotationWidth')).disabled).toBe(false);
});

it('shows unavailable immutable source and disables pending controls without repairing content', () => {
  const value = fixture('title');
  render(value, undefined, true);
  // Explicit undefined selects the fixture default; missing source is a separate reachable props state.
  act(() =>
    root.render(
      <ReviewAnnotationInspector
        editor={value.editor}
        id="selected"
        source={undefined}
        duration={4}
        busy={false}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.annotationInspector"]')).not.toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.inspectorSections"]')).not.toBeNull();
  const missingAlert = host.querySelector('.review-inspector-notice[role="alert"]');
  expect(missingAlert?.textContent).toBe(translate('gallery.videoReview.annotationSourceMissing'));
  const deleteMissing = host.querySelector<HTMLButtonElement>('[data-selection-action="delete"]');
  expect(deleteMissing).not.toBeNull();
  expect(deleteMissing?.disabled).toBe(false);
  act(() => deleteMissing!.click());
  expect(value.editor.remove).toHaveBeenCalledWith(value.instance.id);
  act(() =>
    root.render(
      <ReviewAnnotationInspector
        editor={value.editor}
        id="selected"
        source={undefined}
        duration={4}
        busy={true}
      />
    )
  );
  expect(host.querySelector<HTMLButtonElement>('[data-selection-action="delete"]')?.disabled).toBe(
    true
  );
  expect(value.editor.change).not.toHaveBeenCalled();
  render(value, value.source, true);
  expect([...host.querySelectorAll<HTMLInputElement>('input')].every((node) => node.disabled)).toBe(
    true
  );
});

it('disables reflected attachment conversion and restores it when valid geometry returns', async () => {
  const value = fixture('title');
  value.editor.setGeometry({
    ...geometry,
    contentToViewport: [-2, 0.5, 0, 0, 2, 0, 0, 0, 1],
    viewportToContent: [-0.5, 0.125, 0, 0, 0.5, 0, 0, 0, 1],
  });
  render(value);
  expect(host.querySelector('.review-inspector-notice[role="status"]')?.textContent).toContain(
    translate('gallery.videoReview.annotationAttachmentUnavailable')
  );
  const open = async () => {
    const trigger = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (node) =>
        node.getAttribute('aria-label') === translate('gallery.videoReview.annotationAttachment')
    )!;
    await act(async () => {
      trigger.click();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    return [...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((node) =>
      node.textContent?.includes(translate('gallery.videoReview.annotationViewportAttachment'))
    )!;
  };
  expect((await open()).disabled).toBe(true);
  act(() => root.render(null));
  value.editor.setGeometry(geometry);
  render(value);
  expect(host.textContent).not.toContain(
    translate('gallery.videoReview.annotationAttachmentUnavailable')
  );
  const option = await open();
  expect(option.disabled).toBe(false);
  await act(async () => option.click());
  const [id, edit] = vi.mocked(value.editor.change).mock.lastCall ?? [];
  expect(id).toBe(value.instance.id);
  const current = { ...value.instance, transform: { ...value.instance.transform, rotation: 0.5 } };
  const patch = typeof edit === 'function' ? edit(current) : edit;
  expect(patch?.attachment).toBe('viewport');
  expect(patch?.transform?.rotation).toBeCloseTo(0.5, 10);
});

it('keeps the authored exact opacity domain when a slider has no upper bound', () => {
  const value = fixture('frame');
  const control = value.document.controls.find((item) => item.id === 'opacity');
  if (control?.kind !== 'number') throw new Error('Missing opacity fixture');
  delete control.max;
  expect(validateAnimationTemplate(value.document).ok).toBe(true);
  act(() =>
    root.render(
      <InspectorLayout>
        <ReviewAnnotationInspector
          editor={value.editor}
          id="selected"
          source={JSON.stringify(value.document)}
          duration={4}
          busy={false}
        />
      </InspectorLayout>
    )
  );
  const label = resolveEffectLocaleText(control.label, getCurrentLocale());
  const exact = input(label);
  expect(exact.type).toBe('text');
  expect(host.querySelector('.opacity-field')).toBeNull();
  act(() => exact.focus());
  type(exact, '125');
  act(() => exact.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(value.editor.previewGesture).toHaveBeenLastCalledWith({
    controls: { opacity: 125 },
  });
});

it('keeps a geometry-bound percent field on its authored exact editor', () => {
  const value = fixture('callout');
  const control = value.document.controls.find((item) => item.id === 'opacity');
  const handle = value.document.objectLayout?.handles?.[0];
  if (control?.kind !== 'number' || !handle) throw new Error('Missing geometry fixture');
  control.min = 0;
  control.max = 100;
  control.step = 1;
  control.unit = 'percent';
  control.presentation = 'slider';
  handle.xControl = control.id;
  const tip = value.document.objectLayout?.reflow?.tip;
  if (tip) tip.xControl = control.id;
  delete value.document.controlPresets;
  delete value.document.defaultControlPresetId;
  value.document.animation.w = 32;
  const validation = validateAnimationTemplate(value.document);
  expect(validation.ok, JSON.stringify(validation)).toBe(true);
  act(() =>
    root.render(
      <InspectorLayout>
        <ReviewAnnotationInspector
          editor={value.editor}
          id="selected"
          source={JSON.stringify(value.document)}
          duration={4}
          busy={false}
        />
      </InspectorLayout>
    )
  );
  const exact = input(resolveEffectLocaleText(control.label, getCurrentLocale()));
  expect(exact.type).toBe('text');
  expect(host.querySelector('.opacity-field')).toBeNull();
  act(() => exact.focus());
  type(exact, '80');
  act(() => exact.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(value.editor.previewGesture).toHaveBeenLastCalledWith(
    expect.objectContaining({
      anchors: expect.objectContaining({ [handle.id]: expect.anything() }),
    })
  );
});

it('retains the SDK type of numeric select options and their localized labels', async () => {
  const value = fixture('chapters');
  const control = value.document.controls.find((item) => item.id === 'opacity')!;
  if (control.kind !== 'number') throw new Error('Missing scalar fixture');
  control.defaultValue = 25;
  control.options = [
    { value: 25, label: { en: 'Soft', ru: 'Мягко' } },
    { value: 75, label: { en: 'Strong', ru: 'Сильно' } },
  ];
  control.presentation = 'dropdown';
  value.instance.controls[control.id] = 25;
  expect(validateAnimationTemplate(value.document).ok).toBe(true);
  render(value, JSON.stringify(value.document));
  reveal(
    `button:not([role="tab"])[aria-label="${resolveEffectLocaleText(control.label, getCurrentLocale())}"]`
  );
  const trigger = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) =>
      node.getAttribute('aria-label') === resolveEffectLocaleText(control.label, getCurrentLocale())
  )!;
  await act(async () => {
    trigger.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  const options = [...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const option = control.options?.[1];
  if (!option || !options[1]) throw new Error('Missing numeric option fixture');
  expect(options[1].textContent).toContain(
    resolveEffectLocaleText(option.label, getCurrentLocale())
  );
  await act(async () => options[1]?.click());
  expect(value.editor.previewGesture).toHaveBeenLastCalledWith({
    controls: { [control.id]: option.value },
  });
  expect(typeof option.value).toBe('number');
  expect(value.editor.commitGesture).toHaveBeenCalledOnce();
});

it.each(['save', 'edit', 'acquisition'] as const)(
  'keeps one admitted Retry for a completed %s failure when the inspector closes',
  async (failure) => {
    const { editor, source } = fixture('title');
    editor.failure = failure;
    let admitted: (() => void) | undefined;
    const show = (open: boolean, busy = false) =>
      act(() =>
        root.render(
          <>
            <ReviewAnnotationIssue
              editor={editor}
              busy={busy}
              admit={(action) => {
                admitted = action;
              }}
            />
            {open && (
              <ReviewAnnotationInspector
                editor={editor}
                id="selected"
                source={source}
                duration={4}
                busy={busy}
              />
            )}
          </>
        )
      );
    const retry = () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!;
    show(true, true);
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      translate(
        failure === 'acquisition'
          ? 'gallery.videoReview.annotationEffectsAddFailed'
          : 'gallery.videoReview.annotationEditFailed'
      )
    );
    expect(retry().disabled).toBe(true);
    show(false);
    await act(async () => retry().click());
    expect(editor.retry).not.toHaveBeenCalled();
    act(() => admitted?.());
    expect(editor.retry).toHaveBeenCalledOnce();
    expect(editor.flush).not.toHaveBeenCalled();
    editor.failure = null;
    show(false);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  }
);

it('uses exact placement fields and retains the explicit SDK slider', () => {
  const value = fixture('callout');
  value.instance.transform.x = 5;
  render(value);
  const links = host
    .querySelector(`[aria-label="${translate('gallery.videoReview.annotationAttachment')}"]`)!
    .closest('details')!;
  expect(links.nextElementSibling?.hasAttribute('data-graphic-alignment')).toBe(true);
  expect(links.parentElement?.nextElementSibling).toBe(
    input(translate('gallery.videoReview.annotationX')).closest('details')
  );
  for (const [key, expected] of [
    ['annotationX', '500'],
    ['annotationWidth', '40'],
  ] as const) {
    const label = translate(`gallery.videoReview.${key}`);
    const field = input(label);
    expect(field.value).toBe(expected);
    expect(field.closest('[data-stepper-placement="sides"]')).not.toBeNull();
    expect(host.querySelector(`input[aria-label="${label} range"]`)).toBeNull();
  }
  const handle = value.document.objectLayout!.handles![0]!;
  const control = value.document.controls.find((item) => item.id === handle.xControl)!;
  const anchor = input(`${resolveEffectLocaleText(control.label, getCurrentLocale())} range`);
  expect(Number(anchor.min)).toBe(Math.min(-value.document.animation.w, Number(anchor.value)));
  expect(Number(anchor.max)).toBe(2 * value.document.animation.w);
  expect(value.editor.beginGesture).not.toHaveBeenCalled();
  expect(value.editor.change).not.toHaveBeenCalled();
});

it.each(['Enter', 'Escape'] as const)('ends exact placement entry with %s', (key) => {
  const value = fixture('callout');
  value.instance.transform.x = 5;
  render(value);
  const node = input(translate('gallery.videoReview.annotationX'));
  act(() => node.focus());
  type(node, '410');
  expect(value.editor.commitGesture).not.toHaveBeenCalled();
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  if (key === 'Enter') {
    expect(value.editor.previewGesture).toHaveBeenLastCalledWith({
      transform: { ...value.instance.transform, x: 4.1 },
    });
    expect(value.editor.commitGesture).toHaveBeenCalledOnce();
  } else {
    expect(node.value).toBe('500');
    expect(value.editor.commitGesture).not.toHaveBeenCalled();
  }
});

it.each(['Escape', 'Undo', 'pointercancel', 'blur', 'unmount', 'boundary'])(
  'releases the annotation gesture after a numeric hold ends with %s',
  (ending) => {
    const value = fixture('callout');
    let open = false;
    vi.mocked(value.editor.beginGesture).mockImplementation(() => {
      if (open) return false;
      open = true;
      return true;
    });
    vi.mocked(value.editor.cancelGesture).mockImplementation(() => {
      open = false;
    });
    vi.mocked(value.editor.commitGesture).mockImplementation(async () => {
      open = false;
      return true;
    });
    if (ending === 'boundary') value.instance.transform.rotation = -2 * Math.PI;
    render(value);
    const startLabel = translate('gallery.videoReview.annotationRotation');
    const start = input(startLabel);
    const step = (label: string, direction: 'increase' | 'decrease') => {
      const container = input(label).closest(
        '[data-ui="shared.ui.compact-inspector.numeric-value-field"]'
      );
      const ariaLabel = translate(
        direction === 'increase' ? 'shared.ui.numericIncrease' : 'shared.ui.numericDecrease'
      ).replace('{field}', label);
      const button = container?.querySelector<HTMLButtonElement>(
        `button[aria-label="${ariaLabel}"]`
      );
      if (!button) throw new Error(`Missing stepper ${label}`);
      act(() => button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
      return button;
    };
    act(() => start.focus());
    const startButton = step(startLabel, ending === 'boundary' ? 'decrease' : 'increase');
    if (ending === 'boundary') {
      expect(startButton.disabled).toBe(true);
      expect(value.editor.beginGesture).not.toHaveBeenCalled();
      act(() => window.dispatchEvent(new MouseEvent('pointerup')));
      expect(value.editor.cancelGesture).not.toHaveBeenCalled();
      expect(value.editor.commitGesture).not.toHaveBeenCalled();
    } else {
      expect(value.editor.beginGesture).toHaveBeenCalledOnce();
      act(() => {
        if (ending === 'unmount') root.render(null);
        else if (ending === 'Escape' || ending === 'Undo')
          start.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: ending === 'Escape' ? 'Escape' : 'z',
              ctrlKey: ending === 'Undo',
              bubbles: true,
              cancelable: true,
            })
          );
        else if (ending === 'pointercancel')
          start.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }));
        else window.dispatchEvent(new MouseEvent(ending));
      });
      expect(value.editor.cancelGesture).toHaveBeenCalledOnce();
      expect(value.editor.commitGesture).not.toHaveBeenCalled();
      act(() => window.dispatchEvent(new MouseEvent('pointerup')));
      if (ending === 'unmount') render(value);
    }
    const endLabel = translate('gallery.videoReview.annotationY');
    act(() => input(endLabel).focus());
    step(endLabel, 'decrease');
    expect(value.editor.previewGesture).toHaveBeenLastCalledWith(
      expect.objectContaining({ transform: expect.objectContaining({ y: expect.any(Number) }) })
    );
    act(() => window.dispatchEvent(new MouseEvent('pointerup')));
    expect(value.editor.commitGesture).toHaveBeenCalledOnce();
  }
);

it('keeps the selected visual preset after editing one of its settings', async () => {
  const value = fixture('callout');
  const preset = value.document.controlPresets![0]!;
  value.instance.controls = { ...value.instance.controls, ...preset.values };
  render(value);
  openSection('sdk:appearance');
  let trigger = [...host.querySelectorAll<HTMLButtonElement>('button:not([role="tab"])')].find(
    (node) => node.getAttribute('aria-label') === translate('gallery.videoReview.annotationPresets')
  )!;
  expect(trigger.textContent).toContain(resolveEffectLocaleText(preset.label, getCurrentLocale()));
  const before = {
    ...createQuickEditAdvancedContent(),
    annotationEffects: { enabled: true, instances: [structuredClone(value.instance)] },
  };
  value.instance.controls['title'] = 'Changed text';
  value.instance.controls['accent'] = '#123456';
  value.instance.transform.x = 0.2;
  render(value, value.source, false, {
    cursor: 1,
    history: [
      {
        target: 'advancedContent',
        id: 'edit-appearance',
        at: 0,
        before,
        after: { ...before, annotationEffects: { enabled: true, instances: [value.instance] } },
      },
    ],
  });
  openSection('sdk:appearance');
  trigger = host.querySelector<HTMLButtonElement>(
    'button:not([role="tab"])[aria-label="gallery.videoReview.annotationPresets"]'
  )!;
  expect(trigger.textContent).toContain(resolveEffectLocaleText(preset.label, getCurrentLocale()));
  await act(async () => {
    trigger.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  expect(host.querySelector('.review-preset-card[aria-pressed="true"]')?.textContent).toContain(
    resolveEffectLocaleText(preset.label, getCurrentLocale())
  );
  expect(value.editor.change).not.toHaveBeenCalled();
});

it('preserves admitted unbounded auto fields without inventing a range', () => {
  const value = fixture('callout');
  const document = structuredClone(value.document);
  const control = document.controls.find((item) => item.id === 'fontSize');
  if (!control || control.kind !== 'number') throw new Error('Missing numeric fixture');
  delete control.min;
  delete control.max;
  control.presentation = 'auto';
  render(value, JSON.stringify(document));
  const label = resolveEffectLocaleText(control.label, getCurrentLocale());
  expect(input(label)).not.toBeNull();
  expect(host.querySelector(`input[aria-label="${label} range"]`)).toBeNull();
  expect(value.editor.beginGesture).not.toHaveBeenCalled();
});

it('keeps bound anchors and scale dimensions disabled without geometry, while plain SDK fields retain scrub', () => {
  const value = fixture('callout');
  value.editor.setGeometry(null);
  render(value);
  expect(input(translate('gallery.videoReview.annotationWidth')).disabled).toBe(true);
  const handle = value.document.objectLayout!.handles![0]!;
  const bound = value.document.controls.find((item) => item.id === handle.xControl)!;
  expect(input(resolveEffectLocaleText(bound.label, getCurrentLocale())).disabled).toBe(true);
  const font = value.document.controls.find((item) => item.id === 'fontSize')!;
  expect(input(`${resolveEffectLocaleText(font.label, getCurrentLocale())} range`).disabled).toBe(
    false
  );
  act(() => value.editor.setGeometry(geometry));
  expect(input(translate('gallery.videoReview.annotationWidth')).disabled).toBe(false);
  expect(input(resolveEffectLocaleText(bound.label, getCurrentLocale())).disabled).toBe(false);
  render(value, value.source, true);
  expect(host.querySelectorAll('input[type="range"]')).toHaveLength(0);
});

it('uses the shared exact pixel stepper for both stored Frame dimensions', () => {
  const value = fixture('frame');
  render(value);
  for (const id of ['stroke', 'radius']) {
    const control = value.document.controls.find((item) => item.id === id)!;
    const label = resolveEffectLocaleText(control.label, getCurrentLocale());
    expect(input(label).closest('[data-stepper-placement="sides"]')).not.toBeNull();
    expect(host.querySelector(`input[aria-label="${label} range"]`)).toBeNull();
  }
});

it('renders grouped compact endpoint steppers for Arrow and Callout geometry', () => {
  for (const [name, expectedGroups] of [
    ['arrow', ['start', 'end']],
    ['leader-labels', ['connector', 'tip', 'label']],
  ] as const) {
    const value = fixture(name);
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewAnnotationInspector
            editor={value.editor}
            id="selected"
            source={value.source}
            duration={4}
            busy={false}
          />
        </InspectorLayout>
      )
    );
    openSection('sdk:geometry');
    const rootGroup = host.querySelector<HTMLElement>('[data-effect-control-group="geometry"]');
    expect(rootGroup).not.toBeNull();
    const renderedGroups = [
      ...rootGroup!.querySelectorAll<HTMLElement>('[data-effect-control-group]'),
    ].map((node) => node.getAttribute('data-effect-control-group'));
    expect(renderedGroups).toEqual(expectedGroups);
    if (name === 'leader-labels') {
      const columns = rootGroup!.querySelectorAll(':scope > .sniptale-inspector-column');
      expect(columns).toHaveLength(2);
      expect(columns[0]!.querySelector('[data-effect-control-group="connector"]')).not.toBeNull();
      expect(columns[1]!.querySelector('[data-effect-control-group="label"]')).not.toBeNull();
      const groups = new Map(
        (value.document.controlGroups ?? []).map((group) => [group.id, group])
      );
      expect(groups.get('connector')?.collapsed).not.toBe(true);
      expect(groups.get('tip')?.collapsed).toBe(true);
      expect(groups.get('label')?.collapsed).toBe(true);
      const bend = value.document.controls.find((control) => control.id === 'bend');
      expect(bend).toMatchObject({ kind: 'number', min: 0, max: 100, unit: 'percent' });
      const marker = value.document.controls.find((control) => control.id === 'markerSize');
      expect(marker).toMatchObject({ kind: 'number', min: 0, max: 24, unit: 'px' });
      for (const trigger of rootGroup!.querySelectorAll<HTMLElement>(
        'button[aria-expanded="false"], details:not([open]) > summary'
      )) {
        act(() => trigger.click());
      }
    }
    const geometryNumbers = value.document.controls.filter(
      (control) =>
        control.kind === 'number' &&
        resolveEffectControlGroup(control.group, value.document.controlGroups) === 'geometry'
    );
    expect(geometryNumbers.length).toBeGreaterThan(0);
    for (const control of geometryNumbers) {
      const label = resolveEffectLocaleText(control.label, getCurrentLocale());
      expect(input(label).closest('[data-stepper-placement="sides"]')).not.toBeNull();
      expect(host.querySelector(`input[aria-label="${label} range"]`)).toBeNull();
    }
  }
});

const explicitSliderCases: Array<{
  bounds: { min?: number; max?: number };
  value: number;
  low: string;
  high: string;
}> = [
  { bounds: {}, value: 50, low: '0', high: '100' },
  { bounds: { min: 500 }, value: 550, low: '500', high: '600' },
  { bounds: { max: -500 }, value: -550, low: '-600', high: '-500' },
];
function rangeFixture(
  bounds: { min?: number; max?: number },
  value: number,
  presentation: 'slider' | 'auto'
) {
  const fixtureValue = fixture('frame');
  const document = structuredClone(fixtureValue.document);
  const control = document.controls.find((item) => item.id === 'stroke');
  if (!control || control.kind !== 'number') throw new Error('Missing numeric fixture');
  delete document.controlPresets;
  delete document.defaultControlPresetId;
  delete control.min;
  delete control.max;
  control.label = { en: 'Custom range' };
  control.defaultValue = value;
  control.presentation = presentation;
  Object.assign(control, bounds);
  fixtureValue.instance.controls['stroke'] = value;
  const source = JSON.stringify(document);
  expect(validateAnimationTemplate(document).diagnostics).toEqual([]);
  expect(readReviewAnnotationEffectDocument(source)).not.toBeNull();
  return { fixtureValue, source };
}
it.each(explicitSliderCases)(
  'honors explicit imported sliders with partial bounds $bounds',
  ({ bounds, value, low, high }) => {
    const fixture = rangeFixture(bounds, value, 'slider');
    render(fixture.fixtureValue, fixture.source);
    const slider = input('Custom range range');
    expect([slider.min, slider.max, slider.value]).toEqual([low, high, String(value)]);
    expect(input('Custom range').value).toBe(String(value));
    expect(fixture.fixtureValue.editor.change).not.toHaveBeenCalled();
  }
);
it('keeps an unbounded auto number as an ordinary field without forcing a slider', () => {
  const fixture = rangeFixture({}, 50, 'auto');
  render(fixture.fixtureValue, fixture.source);
  expect(input('Custom range').value).toBe('50');
  expect(host.querySelector('input[aria-label="Custom range range"]')).toBeNull();
});

it('keeps a custom group from repeating the host placement icon', () => {
  const value = fixture('callout');
  value.document.controlGroups = [
    {
      id: 'tracing',
      parentId: 'geometry',
      label: { en: 'Pointer', ru: 'Указатель' },
      icon: 'move',
    },
  ];
  for (const control of value.document.controls)
    if (control.group === 'geometry') control.group = 'tracing';
  const source = JSON.stringify(value.document);
  expect(validateAnimationTemplate(value.document).ok).toBe(true);
  render(value, source);
  expect(host.querySelectorAll('[role="tab"] svg.lucide-move')).toHaveLength(1);
  openSection('sdk:geometry');
  expect(host.querySelector('[data-effect-control-group="tracing"] input')).not.toBeNull();
});

it('uses measured visible bounds even when inspector metadata is a different parsed document', () => {
  const value = fixture('frame');
  const controls = resolveReviewAnnotationEffectControls(
    value.document,
    value.instance,
    geometry.content
  );
  const key = reviewAnnotationBodyMeasurementKey(value.instance, controls);
  value.editor.bodyMeasurements.set(key, {
    x: value.document.animation.w / 4,
    y: value.document.animation.h / 4,
    width: value.document.animation.w / 2,
    height: value.document.animation.h / 2,
  });
  render(value);
  expect(Number(input(translate('gallery.videoReview.annotationWidth')).value)).toBeCloseTo(20, 6);
  expect(Number(input(translate('gallery.videoReview.annotationHeight')).value)).toBeCloseTo(10, 6);
});

it('keeps presets under Appearance when a template has no appearance control group', () => {
  const value = fixture('callout');
  for (const control of value.document.controls) {
    if (resolveEffectControlGroup(control.group, value.document.controlGroups) === 'appearance')
      control.group = 'typography';
  }
  expect(validateAnimationTemplate(value.document).ok).toBe(true);
  render(value, JSON.stringify(value.document));
  expect(host.querySelector('[role="tab"][aria-controls$="-presets"]')).toBeNull();
  openSection('sdk:appearance');
  expect(
    host.querySelector(
      '[data-section="sdk:appearance"] button[aria-label="gallery.videoReview.annotationPresets"]'
    )
  ).not.toBeNull();
});

it('starts with SDK text and omits identity, timing, and proportional-scale hints', () => {
  const value = fixture('callout');
  render(value);
  const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  expect(tabs[0]?.getAttribute('aria-controls')).toContain('-sdk:content');
  expect(tabs.some((tab) => tab.getAttribute('aria-controls')?.endsWith('-timing'))).toBe(false);
  expect(host.textContent).not.toContain(translate('gallery.videoReview.annotationScaleHint'));
  expect(host.textContent).not.toContain(translate('gallery.videoReview.annotationName'));
  openSection('sdk:appearance');
  expect(host.textContent).not.toContain(translate('gallery.videoReview.annotationEnabled'));
});

it('offers to restore a hidden SDK annotation without changing track output', () => {
  const value = fixture('callout');
  value.instance.enabled = false;
  render(value);
  openSection('sdk:appearance');
  const enabledGroup =
    [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')].find((node) => {
      const labelledBy = node.getAttribute('aria-labelledby');
      const label = labelledBy
        ? document.getElementById(labelledBy)?.textContent
        : node.getAttribute('aria-label');
      return label === translate('gallery.videoReview.annotationEnabled');
    }) ?? null;
  expect(enabledGroup).not.toBeNull();
  expect(enabledGroup?.closest('details')).toBeNull();
  const enable =
    enabledGroup?.querySelector<HTMLButtonElement>(
      `[role="radio"][aria-label="${translate('shared.ui.stateChoice.on')}"]`
    ) ?? null;
  expect(enable).not.toBeNull();
  act(() => enable!.click());
  expect(value.editor.change).toHaveBeenCalledWith(value.instance.id, { enabled: true });
  expect(value.editor.enabled).not.toHaveBeenCalled();
});

it('renders multiline textareas for Callout title and subtitle and exposes motion choice', () => {
  const value = fixture('leader-labels');
  render(value);
  openSection('sdk:content');
  for (const id of ['title', 'subtitle']) {
    const control = value.document.controls.find((item) => item.id === id)!;
    const label = resolveEffectLocaleText(control.label, getCurrentLocale());
    expect(host.querySelector(`textarea[aria-label="${label}"]`)).not.toBeNull();
  }
  openSection('sdk:animation');
  expect(host.querySelector('[data-section="sdk:animation"]')).not.toBeNull();
  const motion = value.document.controls.find((item) => item.id === 'motionStyle')!;
  const row = host.querySelector('[data-effect-control-id="motionStyle"] .sniptale-parameter-row');
  expect(row?.getAttribute('data-layout')).toBe('inline');
  expect(row?.textContent).toContain(resolveEffectLocaleText(motion.label, getCurrentLocale()));
});

it('resets only appearance SDK controls while preserving content, geometry, and motion overrides', () => {
  const frame = fixture('frame');
  frame.instance.controls = {
    ...frame.instance.controls,
    accent: '#123456',
    stroke: 14,
    radius: 30,
    title: 'Authored Frame Text',
  };
  render(frame);
  const frameReset = host.querySelector<HTMLButtonElement>('[data-selection-action="reset"]');
  expect(frameReset).not.toBeNull();
  act(() => frameReset!.click());
  expect(frame.editor.change).toHaveBeenCalledOnce();
  const [frameId, framePatch] = vi.mocked(frame.editor.change).mock.lastCall ?? [];
  expect(frameId).toBe(frame.instance.id);
  const frameResolved = typeof framePatch === 'function' ? framePatch(frame.instance) : framePatch;
  expect(frameResolved?.controls?.['stroke']).toBe(
    resolveEffectControlDefault(
      frame.document.controls.find((item) => item.id === 'stroke')!,
      getCurrentLocale()
    )
  );
  expect(frameResolved?.controls?.['accent']).toBe(
    resolveEffectControlDefault(
      frame.document.controls.find((item) => item.id === 'accent')!,
      getCurrentLocale()
    )
  );
  expect(frameResolved?.controls?.['title']).toBe('Authored Frame Text');
  expect(frameResolved?.transform).toBeUndefined();
  expect(frameResolved?.anchors).toBeUndefined();

  const callout = fixture('leader-labels');
  callout.instance.controls = {
    ...callout.instance.controls,
    accent: '#123456',
    lineWidth: 6,
    radius: 20,
    textColor: '#abcdef',
    title: 'Authored Callout Title',
    subtitle: 'Authored Callout Subtitle',
    side: 'right',
    bend: 80,
    motionStyle: 'fade',
  };
  render(callout);
  const calloutReset = host.querySelector<HTMLButtonElement>('[data-selection-action="reset"]');
  expect(calloutReset).not.toBeNull();
  act(() => calloutReset!.click());
  expect(callout.editor.change).toHaveBeenCalledOnce();
  const [calloutId, calloutPatch] = vi.mocked(callout.editor.change).mock.lastCall ?? [];
  expect(calloutId).toBe(callout.instance.id);
  const calloutResolved =
    typeof calloutPatch === 'function' ? calloutPatch(callout.instance) : calloutPatch;
  expect(calloutResolved?.controls?.['accent']).toBe(
    resolveEffectControlDefault(
      callout.document.controls.find((item) => item.id === 'accent')!,
      getCurrentLocale()
    )
  );
  expect(calloutResolved?.controls?.['lineWidth']).toBe(
    resolveEffectControlDefault(
      callout.document.controls.find((item) => item.id === 'lineWidth')!,
      getCurrentLocale()
    )
  );
  expect(calloutResolved?.controls?.['title']).toBe('Authored Callout Title');
  expect(calloutResolved?.controls?.['subtitle']).toBe('Authored Callout Subtitle');
  expect(calloutResolved?.controls?.['side']).toBe('right');
  expect(calloutResolved?.controls?.['bend']).toBe(80);
  expect(calloutResolved?.controls?.['motionStyle']).toBe('fade');
  expect(calloutResolved?.transform).toBeUndefined();
  expect(calloutResolved?.anchors).toBeUndefined();
});

it('renders phase tempo controls for bundled and legacy templates with text controls', () => {
  const phaseInput = (phase: 'enter' | 'hold' | 'exit') => {
    openSection('sdk:animation');
    const row = host.querySelector<HTMLElement>(`[data-annotation-phase-tempo="${phase}"]`);
    expect(row, `Missing phase tempo control for ${phase}`).not.toBeNull();
    const field = row!.querySelector<HTMLInputElement>('input:not([type="range"])');
    if (!field) throw new Error(`Missing numeric input for phase ${phase}`);
    return field;
  };

  for (const name of ['title', 'frame', 'leader-labels'] as const) {
    const value = fixture(name);
    render(value);
    for (const phase of ['enter', 'hold', 'exit'] as const) {
      const field = phaseInput(phase);
      expect(Number(field.value)).toBeCloseTo(1, 6);
      expect(field.disabled).toBe(false);
    }

    // Editing enter tempo previews and commits without stretching clip duration.
    const enterField = phaseInput('enter');
    act(() => enterField.focus());
    type(enterField, '2');
    act(() =>
      enterField.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
    const previewPatch = vi.mocked(value.editor.previewGesture).mock.lastCall?.[0] as
      | {
          phaseTempo?: { enter?: number; hold?: number; exit?: number };
          start?: number;
          end?: number;
        }
      | undefined;
    expect(previewPatch?.phaseTempo).toEqual({ enter: 2 });
    expect(previewPatch?.start).toBeUndefined();
    expect(previewPatch?.end).toBeUndefined();
    expect(value.editor.commitGesture).toHaveBeenCalledOnce();

    // Returning enter tempo to default 1 omits default from the patch.
    vi.mocked(value.editor.previewGesture).mockClear();
    vi.mocked(value.editor.commitGesture).mockClear();
    (value.instance as { phaseTempo?: { enter?: number } }).phaseTempo = { enter: 2 };
    render(value);
    const resetField = phaseInput('enter');
    act(() => resetField.focus());
    type(resetField, '1');
    act(() =>
      resetField.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
    const defaultPatch = vi.mocked(value.editor.previewGesture).mock.lastCall?.[0] as
      | { phaseTempo?: { enter?: number; hold?: number; exit?: number } }
      | undefined;
    expect(defaultPatch?.phaseTempo).toBeUndefined();
    expect(value.editor.commitGesture).toHaveBeenCalledOnce();

    // Existing text controls in sdk:content remain preserved.
    openSection('sdk:content');
    const titleControl = value.document.controls.find((item) => item.id === 'title')!;
    const titleLabel = resolveEffectLocaleText(titleControl.label, getCurrentLocale());
    expect(
      host.querySelector(`textarea[aria-label="${titleLabel}"], input[aria-label="${titleLabel}"]`)
    ).not.toBeNull();

    // Appearance Reset preserves phaseTempo overrides.
    (value.instance as { phaseTempo?: { enter?: number; exit?: number } }).phaseTempo = {
      enter: 2,
      exit: 0.5,
    };
    render(value);
    const resetButton = host.querySelector<HTMLButtonElement>('[data-selection-action="reset"]');
    if (resetButton) {
      vi.mocked(value.editor.change).mockClear();
      act(() => resetButton.click());
      const edit = vi.mocked(value.editor.change).mock.lastCall?.[1];
      const resolved = typeof edit === 'function' ? edit(value.instance) : edit;
      expect((resolved as { phaseTempo?: unknown } | null)?.phaseTempo).toBeUndefined();
    }
  }

  // Legacy bundled snapshots (exact old bytes without declared phases) still expose phase controls.
  const legacy = fixture('title');
  const legacyTitleSource = legacy.source.replace(
    /\n {2}"phases": \{\n {4}"enterEnd": \d+,\n {4}"exitStart": \d+\n {2}\},/u,
    ''
  );
  expect(legacyTitleSource).not.toBe(legacy.source);
  render(legacy, legacyTitleSource);
  for (const phase of ['enter', 'hold', 'exit'] as const) {
    expect(phaseInput(phase).disabled).toBe(false);
  }
  const legacyCallout = fixture('callout');
  render(legacyCallout);
  for (const phase of ['enter', 'hold', 'exit'] as const) {
    expect(phaseInput(phase).disabled).toBe(false);
  }
});

it('hides phase tempo controls for unsupported custom templates even when reusing a bundled template id', () => {
  // Same header/layers with modified keyframes must NOT expose phase tempo controls.
  const spoofed = fixture('title');
  const legacyTitleSource = spoofed.source.replace(
    /\n {2}"phases": \{\n {4}"enterEnd": \d+,\n {4}"exitStart": \d+\n {2}\},/u,
    ''
  );
  const modifiedKeyframesSource = legacyTitleSource.replace('"t": 6,', '"t": 20,');
  expect(modifiedKeyframesSource).not.toBe(legacyTitleSource);
  render(spoofed, modifiedKeyframesSource);
  expect(host.querySelectorAll('[data-annotation-phase-tempo]')).toHaveLength(0);

  // Spoofed custom template reusing sniptale-title id with modified animation content and no phases.
  const spoofedRaw = structuredClone(spoofed.document) as unknown as Record<string, unknown>;
  delete spoofedRaw['phases'];
  const spoofedAnimation = structuredClone(spoofed.document.animation);
  spoofedAnimation.op = 120;
  spoofedRaw['animation'] = spoofedAnimation;
  render(spoofed, JSON.stringify(spoofedRaw));
  expect(host.querySelectorAll('[data-annotation-phase-tempo]')).toHaveLength(0);
  // Existing text controls still render normally for custom templates.
  openSection('sdk:content');
  const titleControl = spoofed.document.controls.find((item) => item.id === 'title')!;
  const titleLabel = resolveEffectLocaleText(titleControl.label, getCurrentLocale());
  expect(host.querySelector(`textarea[aria-label="${titleLabel}"]`)).not.toBeNull();

  // Custom template with partial declared phases (enter + hold, no exit) exposes only enter and hold.
  const partialRaw = {
    ...spoofedRaw,
    id: 'custom-enter-hold',
    phases: { enterEnd: 30, exitStart: 120 },
  };
  render(spoofed, JSON.stringify(partialRaw));
  openSection('sdk:animation');
  expect(host.querySelector('[data-annotation-phase-tempo="enter"]')).not.toBeNull();
  expect(host.querySelector('[data-annotation-phase-tempo="hold"]')).not.toBeNull();
  expect(host.querySelector('[data-annotation-phase-tempo="exit"]')).toBeNull();
});

it('places trackField inside Linked items and omits geometry attachment notice for canvas graphics', () => {
  const value = fixture('title');
  value.instance.graphicTrack = null;
  value.editor.setGeometry({
    ...geometry,
    contentToViewport: [-2, 0.5, 0, 0, 2, 0, 0, 0, 1],
    viewportToContent: [-0.5, 0.125, 0, 0, 0.5, 0, 0, 0, 1],
  });
  act(() =>
    root.render(
      <ReviewAnnotationInspector
        trackField={<div data-test-track-field="transfer" />}
        editor={value.editor}
        id="selected"
        source={value.source}
        duration={4}
        busy={false}
      />
    )
  );
  openSection('placement');
  const slot = host.querySelector<HTMLElement>('[data-test-track-field="transfer"]');
  expect(slot).not.toBeNull();
  const linksGroup = slot!.closest('details');
  expect(linksGroup?.querySelector('summary')?.textContent).toContain(
    translate('gallery.videoReview.clipLinks')
  );
  const attachment = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) =>
      node.getAttribute('aria-label') === translate('gallery.videoReview.annotationAttachment')
  );
  expect(attachment?.disabled).toBe(true);
  expect(host.querySelector('.review-inspector-notice[role="status"]')).toBeNull();
});
