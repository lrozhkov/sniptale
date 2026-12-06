// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translate, type TranslationKey } from '../../../../platform/i18n';
import { DesignReviewToolPanel } from './panel';

vi.mock('../../../platform/dom-host', () => ({
  isContentOwnedElement: () => false,
  useContentUiScale: () => 1,
  resolveContentShadowRoot: () => null,
}));
vi.mock('../popover/position', () => ({ useDesignReviewPopoverMetrics: () => null }));
const dragMock = vi.hoisted(() => ({ dragging: false }));
vi.mock('../popover/drag', () => ({
  useDesignReviewPopoverDrag: (props: { basePosition: { left: number; top: number } }) => ({
    cancelPointerDrag: vi.fn(),
    dragging: dragMock.dragging,
    position: props.basePosition,
    onPointerDown: vi.fn(),
    onPointerMove: vi.fn(),
    onPointerUp: vi.fn(),
  }),
}));
vi.mock('../settings/sections/tools', () => ({
  ReviewToolsSection: (props: { tool: string }) => <div data-tool-fields={props.tool} />,
}));
vi.mock('./measure', () => ({ DesignReviewMeasureSection: () => <div data-measure-fields /> }));

type Props = ComponentProps<typeof DesignReviewToolPanel>;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function createProps(): Props {
  return {
    tool: 'inspect',
    open: true,
    measureModel: { kind: 'incomplete', a: null, b: null, rectA: null, rectB: null },
    workspace: { collapsed: false, toggleCollapsed: vi.fn(), close: vi.fn(), comment: vi.fn() },
    actions: {
      close: vi.fn(),
      comment: {
        commit: vi.fn(() => true),
        endComposition: vi.fn(),
        startComposition: vi.fn(),
        updateDraft: vi.fn(),
      },
      copyElement: vi.fn(async () => true),
      copyPath: vi.fn(async () => undefined),
      navigateElement: vi.fn(),
      delete: vi.fn(),
      resetValue: vi.fn(),
      selectAction: vi.fn(),
      setSettingsOpen: vi.fn(),
      text: { edit: vi.fn(), reset: vi.fn() },
      updateValue: vi.fn(),
      updateValues: vi.fn(),
      voice: { start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
    },
    state: {
      action: 'refine',
      anchor: null,
      comment: { commitFailed: false, draft: '', marker: null },
      defaultValues: {},
      draftPatch: { declarations: [] },
      modifiedProperties: [],
      selection: null,
      settingsOpen: false,
      text: { editable: true, modified: false, preview: '', resettable: false },
      treeNavigation: { parent: null, child: null },
      values: {},
      voice: {
        active: false,
        pending: false,
        audioLevel: 0,
        caretPosition: null,
        errorCode: null,
        phase: 'idle',
      },
    },
  };
}
function createChecks(): NonNullable<Props['checks']> {
  return {
    scope: 'selected',
    running: false,
    pendingScan: null,
    cancel: vi.fn(),
    setScope: vi.fn(),
    result: null,
    unavailable: false,
    navigationFailed: false,
    setNavigationFailed: vi.fn(),
    newScan: vi.fn(),
    recheck: vi.fn(),
    canScan: false,
    currentViewport: null,
    rootUnavailable: false,
    contentChanged: false,
    candidateLabel: null,
    candidateMatchesResult: false,
    viewportChanged: false,
  };
}
function selectElement(props: Props) {
  const parent = document.createElement('section');
  const element = document.createElement('div');
  parent.append(element);
  document.body.append(parent);
  props.state.selection = {
    element,
    domPath: 'section > div',
    selectorLabel: 'div',
    tagName: 'div',
    kind: 'text',
    patch: { declarations: [] },
    textPreview: '',
  };
  props.state.treeNavigation.parent = parent;
  return { parent, element };
}
function render(props: Props) {
  act(() => root.render(<DesignReviewToolPanel {...props} />));
}
function button(key: TranslationKey): HTMLButtonElement {
  const label = translate(key);
  const match = [...host.querySelectorAll('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent === label
  );
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}
it('keeps Close and Collapse separate, hides body on collapse, and unmounts on close', () => {
  const props = createProps();
  selectElement(props);
  render(props);
  expect(host.querySelector('[data-tool-fields="inspect"]')).not.toBeNull();
  act(() => button('content.designReview.workspaceCollapse').click());
  expect(props.workspace.toggleCollapsed).toHaveBeenCalledOnce();
  expect(props.workspace.close).not.toHaveBeenCalled();
  props.workspace.collapsed = true;
  render(props);
  expect(button('content.designReview.workspaceExpand').getAttribute('aria-expanded')).toBe(
    'false'
  );
  const collapsedBody = host.querySelector<HTMLElement>('header')!
    .nextElementSibling as HTMLElement | null;
  expect(collapsedBody).not.toBeNull();
  expect(collapsedBody!.hidden).toBe(true);
  expect(collapsedBody!.style.display).toBe('none');
  expect(host.querySelector('[data-tool-fields="inspect"]')).not.toBeNull();
  act(() => button('content.designReview.workspaceExpand').click());
  act(() => button('content.designReview.close').click());
  expect(props.workspace.close).toHaveBeenCalledOnce();
  expect(props.actions.close).not.toHaveBeenCalled();
  props.workspace.collapsed = false;
  render(props);
  expect(collapsedBody!.hidden).toBe(false);
  expect(host.querySelector('[data-tool-fields="inspect"]')).not.toBeNull();
  act(() => button('content.designReview.workspaceComment').click());
  expect(props.workspace.comment).toHaveBeenCalledOnce();
  props.open = false;
  render(props);
  expect(host.querySelector('aside')!.hidden).toBe(true);
  expect(host.querySelector('aside')!.style.display).toBe('none');
  expect(host.querySelector('[data-tool-fields="inspect"]')).toBeNull();
});
it('navigates to the exact parent or chosen child and disables missing directions', () => {
  const props = createProps();
  const { parent, element } = selectElement(props);
  const named = document.createElement('button');
  named.id = 'save';
  named.textContent = 'Save changes';
  const empty = document.createElement('img');
  element.append(named, empty);
  props.state.treeNavigation.children = [named, empty];
  render(props);
  const tree = host.querySelector<HTMLElement>('[data-ui="content.design-review.workspace-tree"]')!;
  const shell = tree.querySelector<HTMLElement>(
    '[data-ui="content.design-review.workspace-children"]'
  )!;
  const picker = button('content.designReview.workspaceChildren');
  expect(tree.children).toHaveLength(2);
  expect(tree.className).toContain('flex');
  expect(shell.className).toContain('!max-w-none');
  expect(shell.parentElement?.className).toContain('flex-1');
  expect(picker.textContent).toBe('div');
  expect(picker.className).toContain('!text-[var(--sniptale-color-text-primary)]');
  expect(picker.getAttribute('aria-description')).toBe('section > div');
  expect(picker.hasAttribute('title')).toBe(false);
  act(() => button('content.designReview.workspaceParent').click());
  expect(props.actions.navigateElement).toHaveBeenLastCalledWith(parent);
  act(() => button('content.designReview.workspaceChildren').click());
  const menu = document.querySelector<HTMLElement>('.sniptale-design-review-children-menu')!;
  expect(menu.querySelector('[role="listbox"]')).not.toBeNull();
  expect(menu.className).toContain('sniptale-design-review-children-menu');
  expect(menu.className).toContain('sniptale-compact-workspace');
  expect(menu.className).toContain('!font-normal');
  expect(menu.className).toContain('[&_.sniptale-select-option]:!font-normal');
  expect(menu.className).toContain('[&_.sniptale-select-value-label]:!font-normal');
  expect(menu.className).toContain('[&_.sniptale-select-option]:!min-h-7');
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(options.map((item) => item.textContent)).toEqual(['button#save · Save changes', 'img']);
  const search = menu.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  expect(search).not.toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'img');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const filteredOptions = [...menu.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(filteredOptions.map((item) => item.textContent)).toEqual(['img']);
  act(() => filteredOptions[0]!.click());
  expect(props.actions.navigateElement).toHaveBeenLastCalledWith(empty);
  props.state.selection = {
    ...props.state.selection!,
    element: empty,
    domPath: 'section > div > img',
    selectorLabel: 'img',
  };
  props.state.treeNavigation = { parent: null, child: null };
  render(props);
  expect(button('content.designReview.workspaceParent').disabled).toBe(true);
  const leafPicker = button('content.designReview.workspaceChildren');
  expect(leafPicker.disabled).toBe(true);
  expect(leafPicker.textContent).toBe('img');
  expect(leafPicker.className).toContain('disabled:!opacity-100');
  expect(leafPicker.getAttribute('aria-description')).toBe('section > div > img');
  expect(document.querySelector('.sniptale-design-review-children-menu')).toBeNull();
});
it.each(['inspect', 'move', 'compare'] as const)(
  'shows a selection prompt for empty %s and preserves inspector errors',
  (tool) => {
    const props = createProps();
    props.tool = tool;
    props.state.valueError = true;
    render(props);
    expect(host.textContent).toContain(translate('content.designReview.toolChooseElement'));
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(
      translate('content.designReview.workspaceValueError')
    );
    expect(host.querySelector('footer')).toBeNull();
  }
);
it('uses a disclosure for Measure hierarchy and renders its dedicated controls', () => {
  const props = createProps();
  props.tool = 'compare';
  selectElement(props);
  props.state.measure = { a: null, b: null, preview: null, slot: 'a', replacing: false };
  render(props);
  const tree = host.querySelector('details')!;
  expect(tree.open).toBe(false);
  act(() => {
    tree.open = true;
    tree.dispatchEvent(new Event('toggle', { bubbles: true }));
  });
  expect(tree.open).toBe(true);
  const hierarchy = tree.querySelector('[data-ui="content.design-review.workspace-tree"]')!;
  expect(hierarchy.children).toHaveLength(2);
  expect(button('content.designReview.workspaceChildren').textContent).toBe('div');
  expect(host.querySelector('[data-measure-fields]')).not.toBeNull();
  expect(host.querySelector('[data-tool-fields="inspect"]')).toBeNull();
  props.tool = 'move';
  render(props);
  expect(host.querySelector('[data-measure-fields]')).toBeNull();
  expect(host.querySelector('[data-tool-fields="move"]')).not.toBeNull();
});
it('disambiguates same-tag Measure children and discards search when the target changes', () => {
  const props = createProps();
  props.tool = 'compare';
  const { element } = selectElement(props);
  const first = document.createElement('div');
  const second = document.createElement('div');
  first.textContent = second.textContent = 'Same label';
  element.append(first, second);
  props.state.treeNavigation.children = [first, second];
  render(props);
  const hierarchy = host.querySelector('details')!;
  act(() => {
    hierarchy.open = true;
    hierarchy.dispatchEvent(new Event('toggle', { bubbles: true }));
  });
  act(() => button('content.designReview.workspaceChildren').click());
  const menu = document.querySelector('.sniptale-design-review-children-menu')!;
  expect([...menu.querySelectorAll('[role="option"]')].map((item) => item.textContent)).toEqual([
    'div:nth-of-type(1) · Same label',
    'div:nth-of-type(2) · Same label',
  ]);
  act(() => menu.querySelectorAll<HTMLButtonElement>('[role="option"]')[1]!.click());
  expect(props.actions.navigateElement).toHaveBeenLastCalledWith(second);
  act(() => button('content.designReview.workspaceChildren').click());
  props.state.selection = {
    ...props.state.selection!,
    element: second,
    selectorLabel: 'div:nth-of-type(2)',
  };
  props.state.treeNavigation = { parent: element, child: null, children: [] };
  render(props);
  expect(document.querySelector('.sniptale-design-review-children-menu')).toBeNull();
  expect(button('content.designReview.workspaceChildren').disabled).toBe(true);
});

it('shows Check independently of the active tool and without hierarchy or element feedback', () => {
  const props = createProps();
  selectElement(props);
  props.checkOpen = true;
  props.checks = createChecks();
  props.onFinding = vi.fn();
  render(props);
  expect(host.querySelector('aside')!.getAttribute('aria-label')).toBe(
    translate('content.designReview.checkTitle')
  );
  expect(host.querySelector('[data-ui="content.design-review.checks"]')).not.toBeNull();
  expect(host.querySelector('footer')).toBeNull();
  expect(
    host.querySelector('[aria-label="' + translate('content.designReview.workspaceParent') + '"]')
  ).toBeNull();
  expect(props.onFinding).not.toHaveBeenCalled();
  const checksView = host.querySelector('[data-ui="content.design-review.checks"]')!;
  const checkBody = checksView.closest('[data-ui="content.design-review.tool-panel-body"]');
  props.checkOpen = false;
  props.workspace.returnToChecks = vi.fn();
  render(props);
  expect(host.querySelector('[data-ui="content.design-review.checks"]')).toBe(checksView);
  expect(checkBody?.hasAttribute('hidden')).toBe(true);
  const back = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.return-to-checks"]'
  )!;
  act(() => back.click());
  expect(props.workspace.returnToChecks).toHaveBeenCalledOnce();
  props.checkOpen = true;
  props.workspace.returnToChecks = undefined;
  render(props);
  expect(host.querySelector('[data-ui="content.design-review.checks"]')).toBe(checksView);
  expect(checkBody?.hasAttribute('hidden')).toBe(false);
});

it('restores focus to the active rule when the inspected target is removed', () => {
  const props = createProps();
  const { element } = selectElement(props);
  element.getClientRects = () => [new DOMRect(0, 0, 100, 20)] as unknown as DOMRectList;
  props.checkOpen = true;
  props.checks = {
    ...createChecks(),
    canScan: true,
    result: {
      root: element,
      scope: 'selected',
      rootLabel: 'div',
      completedAt: 1,
      viewport: { width: 1280, height: 560, frame: false },
      visited: 1,
      inspected: 1,
      truncated: false,
      totalFindings: 1,
      skipped: { hidden: 0, owned: 0, boundaries: 0, unknownNames: 0, unknownContrast: 0 },
      findings: [
        {
          id: 'contrast',
          target: element,
          label: 'div',
          kind: 'contrast',
          evidence: { ratio: 2, required: 4.5, foreground: '#aaa', background: '#fff' },
        },
      ],
    },
  };
  props.onFinding = vi.fn();
  render(props);
  const rule = host.querySelector<HTMLDetailsElement>(
    '[data-ui="content.design-review.check-rule.contrast"]'
  )!;
  act(() => {
    rule.open = true;
    rule.dispatchEvent(new Event('toggle', { bubbles: true }));
  });
  const property = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.check-action.inspect"]'
  )!;
  expect(property.disabled).toBe(false);
  act(() => {
    property.focus();
    property.click();
  });
  expect(props.onFinding).toHaveBeenLastCalledWith(props.checks.result!.findings[0], 'inspect');
  props.checkOpen = false;
  props.workspace.returnToChecks = vi.fn();
  render(props);
  const back = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.return-to-checks"]'
  )!;
  expect(document.activeElement).toBe(back);
  const header = host.querySelector('header')!;
  expect(header.firstElementChild).toBe(back);
  const dragHandle = header.querySelector(
    '[data-ui="content.design-review.tool-panel-drag-handle"]'
  );
  expect(dragHandle?.querySelector('svg')?.classList.contains('order-1')).toBe(true);
  element.remove();
  props.checkOpen = true;
  props.workspace.returnToChecks = undefined;
  render(props);
  expect(property.disabled).toBe(true);
  expect(document.activeElement).toBe(rule.querySelector('summary'));
});

it('switches header and panel cursor between grab and grabbing while dragging', () => {
  const props = createProps();
  dragMock.dragging = false;
  render(props);
  const panel = host.querySelector<HTMLElement>('[data-ui="content.design-review.tool-panel"]')!;
  const handle = host.querySelector<HTMLElement>(
    '[data-ui="content.design-review.tool-panel-drag-handle"]'
  )!;
  expect(panel.dataset['dragging']).toBeUndefined();
  expect(handle.style.cursor).toBe('grab');
  dragMock.dragging = true;
  render(props);
  expect(panel.dataset['dragging']).toBe('true');
  expect(panel.style.cursor).toBe('grabbing');
  expect(handle.style.cursor).toBe('grabbing');
  dragMock.dragging = false;
  render(props);
  expect(panel.dataset['dragging']).toBeUndefined();
  expect(handle.style.cursor).toBe('grab');
});

it('hands off scrolling to CategorizedInspector in inspect mode without affecting other tools', () => {
  const props = createProps();
  selectElement(props);
  render(props);
  const body = host.querySelector<HTMLElement>(
    '[data-ui="content.design-review.tool-panel-body"]'
  )!;
  expect(body.className).toContain('flex-col');
  expect(body.className).toContain('has-[[data-scroll-layout="content"]]:overflow-hidden');
  expect(body.className).toContain(
    'has-[[data-scroll-layout="content"]]:[&>[data-ui="content.design-review.inspector-controls"]]:flex-1'
  );
  expect(body.className).toContain(
    'has-[[data-scroll-layout="content"]]:[&_[data-ui="content.design-review.settings"]]:flex-1'
  );

  props.tool = 'move';
  render(props);
  expect(body.className).toContain('overflow-y-auto');
  expect(body.className).toContain('px-3 pb-3');
  expect(body.className).not.toContain('has-[[data-scroll-layout="content"]]:overflow-hidden');
});

it('shows the full target path tooltip only if the selector text is clipped', () => {
  const props = createProps();
  selectElement(props);
  const scrollWidth = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('sniptale-select-placeholder') ? 80 : 0;
    });
  const clientWidth = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('sniptale-select-placeholder') ? 100 : 0;
    });
  try {
    render(props);
    const picker = button('content.designReview.workspaceChildren');
    expect(picker.hasAttribute('title')).toBe(false);
    scrollWidth.mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('sniptale-select-placeholder') ? 240 : 0;
    });
    props.state.selection = {
      ...props.state.selection!,
      selectorLabel: 'div#very-long-selected-element',
      domPath: 'section > div#very-long-selected-element',
    };
    render(props);
    expect(picker.title).toBe('section > div#very-long-selected-element');
    expect(picker.textContent).toBe('div#very-long-selected-element');
  } finally {
    scrollWidth.mockRestore();
    clientWidth.mockRestore();
  }
});

it('keeps selected-frame visibility and reset-all controls independent of the selection', () => {
  const props = createProps();
  props.actions.toggleSelectionFrame = vi.fn();
  props.actions.resetAllValues = vi.fn();
  selectElement(props);
  render(props);
  const toggle = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.toggle-selection-frame"]'
  )!;
  const reset = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.reset-all-values"]'
  )!;
  expect(toggle.closest('footer')).not.toBeNull();
  expect(reset.closest('footer')).not.toBeNull();
  expect(host.querySelector('header')?.contains(reset)).toBe(false);
  expect(toggle.disabled).toBe(false);
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  expect(reset.disabled).toBe(true);
  act(() => toggle.click());
  expect(props.actions.toggleSelectionFrame).toHaveBeenCalledOnce();
  props.state.selectionFrameHidden = true;
  props.state.canResetAllValues = true;
  render(props);
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  expect(reset.disabled).toBe(false);
  act(() => reset.click());
  expect(props.actions.resetAllValues).toHaveBeenCalledOnce();
  expect(props.state.selection).not.toBeNull();
});
