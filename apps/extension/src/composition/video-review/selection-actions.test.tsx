// @vitest-environment jsdom
import { act, Profiler, useContext, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import {
  ReviewSelectionActionsSurface,
  ReviewSelectionActionsToolbar,
  ReviewTimelineMultiSelectionContext,
  useReviewSelectionActions,
} from './selection-actions';
import { ReviewInspectorSections, reviewInspectorActions } from './inspector-sections';
import { ReviewButton } from './controls';
it('limits pointer focus suppression to the current timeline control until navigation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <ReviewSelectionActionsSurface selection={{ kind: 'none' }} visible disabled={false}>
          <div data-ui="gallery.videoReview.timeline">
            <button>First</button>
            <button>Second</button>
          </div>
          <button>Inspector</button>
        </ReviewSelectionActionsSurface>
      )
    );
    const [first, second, inspector] = Array.from(host.querySelectorAll('button'));
    const mark = '[data-review-pointer-selection="true"]';
    first!.focus();
    first!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(Array.from(host.querySelectorAll(mark))).toEqual([first]);
    second!.focus();
    expect(Array.from(host.querySelectorAll(mark))).toEqual([second]);
    inspector!.focus();
    expect(host.querySelector(mark)).toBeNull();
    first!.focus();
    expect(Array.from(host.querySelectorAll(mark))).toEqual([first]);
    first!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(host.querySelector(mark)).toBeNull();
    second!.focus();
    expect(host.querySelector(mark)).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps five fixed toolbar slots and routes guarded inspector commands into them', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const command = vi.fn();
  const interval = vi.fn();
  let disabled = false;
  function Fixture() {
    const [selected, select] = useState(false);
    return (
      <dialog open>
        <ReviewSelectionActionsSurface
          selection={selected ? { kind: 'edit', id: 'one' } : { kind: 'none' }}
          visible
          disabled={disabled}
          onSelectInterval={interval}
        >
          <div data-ui="gallery.videoReview.timeline">
            <div data-ui="gallery.videoReview.toolbar">
              <ReviewSelectionActionsToolbar />
            </div>
            <button data-review-removal-key="edit:one" onClick={() => select(true)}>
              Edit
            </button>
          </div>
          <ReviewInspectorSections
            sections={[
              reviewInspectorActions(
                <ReviewButton label="Remove" selectionAction="delete" onClick={command}>
                  Remove text
                </ReviewButton>
              ),
            ]}
          />
        </ReviewSelectionActionsSurface>
      </dialog>
    );
  }
  try {
    await act(async () => root.render(<Fixture />));
    const panel = host.querySelector<HTMLFieldSetElement>(
      '[data-ui="gallery.videoReview.selectionActions"]'
    )!;
    const slots = [...panel.querySelectorAll('[data-selection-slot]')];
    expect(slots.map((slot) => slot.getAttribute('data-selection-slot'))).toEqual([
      'interval',
      'fragment',
      'duplicate',
      'reset',
      'delete',
    ]);
    expect(panel.disabled).toBe(false);
    expect([...panel.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
    const item = host.querySelector<HTMLButtonElement>('[data-review-removal-key]')!;
    await act(async () => item.click());
    expect(host.querySelector('[data-ui="gallery.videoReview.selectionActions"]')).toBe(panel);
    expect([...panel.querySelectorAll('[data-selection-slot]')]).toEqual(slots);
    await act(async () => slots[0]!.querySelector<HTMLButtonElement>('button')!.click());
    expect(interval).toHaveBeenCalledWith([]);
    expect(panel.closest('[data-ui="gallery.videoReview.toolbar"]')).not.toBeNull();
    const remove = panel.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')!;
    expect(remove.closest('[data-selection-slot]')?.getAttribute('data-selection-slot')).toBe(
      'delete'
    );
    await act(async () => remove.click());
    expect(command).toHaveBeenCalledOnce();
    disabled = true;
    await act(async () => root.render(<Fixture />));
    expect(panel.disabled).toBe(true);
    await act(async () => remove.click());
    expect(command).toHaveBeenCalledOnce();
    disabled = false;
    await act(async () => root.render(<Fixture />));
    await act(async () =>
      panel.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.selectionActions"]')).toBe(panel);
    expect(panel.disabled).toBe(false);
    expect([...panel.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
    expect(panel.querySelector('button[aria-label="Remove"]')).toBeNull();
    expect(
      host.querySelector('[data-section="actions"] button[aria-label="Remove"]')
    ).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('anchors every supported selection identity and preserves ordered Ctrl and Shift selection', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  type Selection = import('../../features/video/review/types').ReviewSelection;
  let selected: Selection = { kind: 'none' };
  let disabled = false;
  let actions!: ReturnType<typeof useReviewSelectionActions>;
  const command = vi.fn();
  const choices: { selection: Selection; key: string }[] = [
    { selection: { kind: 'edit', id: 'a' }, key: 'edit:a' },
    { selection: { kind: 'edit', id: 'b' }, key: 'edit:b' },
    { selection: { kind: 'zoom', id: 'zoom' }, key: 'focus:zoom' },
    { selection: { kind: 'annotation-effect', id: 'annotation' }, key: 'annotation:annotation' },
    { selection: { kind: 'text', id: 'text' }, key: 'text:text' },
    { selection: { kind: 'audio', lane: 'music', id: 'music' }, key: 'audio:music' },
    { selection: { kind: 'original-audio', id: 'original' }, key: 'original-audio:original' },
    {
      selection: { kind: 'telemetry', ref: { kind: 'action', id: 'click' } },
      key: 'telemetry:action:click',
    },
    { selection: { kind: 'cursor-motion', id: 'cursor' }, key: 'cursor-motion:cursor' },
    { selection: { kind: 'cursor-focus', id: 'point', time: 0 }, key: 'cursor-focus:point' },
    { selection: { kind: 'zoom-link', id: 'link' }, key: 'zoom-link:link' },
    { selection: { kind: 'webcam-position', id: 'position' }, key: 'webcam-position:position' },
    { selection: { kind: 'webcam-hidden', id: 'hidden' }, key: 'webcam-hidden:hidden' },
  ];
  function Fixture() {
    actions = useReviewSelectionActions(selected, true, disabled, command);
    return (
      <dialog open>
        <div
          data-ui="gallery.videoReview.timeline"
          onPointerDownCapture={(event) => {
            actions.capture(event);
            actions.multiSelection.captureModified(event);
          }}
        >
          <div data-review-track="source">
            {choices.map(({ key }, index) => (
              <button
                key={key}
                data-review-removal-key={index === 9 ? undefined : key}
                data-cursor-focus-key={index === 9 ? 'point' : undefined}
                data-choice={key}
              >
                {key}
              </button>
            ))}
            <div data-playback-range-edge="start" />
          </div>
        </div>
      </dialog>
    );
  }
  const render = () => act(() => root.render(<Fixture />));
  const pointer = (index: number, options: MouseEventInit = {}) =>
    act(() =>
      host
        .querySelectorAll('button')
        [index]!.dispatchEvent(
          new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, ...options })
        )
    );
  const visible = vi
    .spyOn(HTMLElement.prototype, 'getClientRects')
    .mockReturnValue({ length: 1 } as DOMRectList);
  try {
    for (const [index, choice] of choices.entries()) {
      selected = choice.selection;
      render();
      pointer(index);
      expect(actions.target?.key).toBe(choice.key);
    }
    selected = { kind: 'none' };
    render();
    pointer(0);
    expect(actions.target).toBeNull();
    selected = choices[0]!.selection;
    render();
    pointer(0);
    act(() => actions.capture({ target: host.querySelector('[data-playback-range-edge]')! }));
    expect(actions.target?.key).toBe('edit:a');
    pointer(1, { ctrlKey: true });
    expect(actions.multiSelection.keys).toEqual(['edit:a', 'edit:b']);
    expect(host.querySelectorAll('[data-review-multi-selected]')).toHaveLength(2);
    pointer(2, { shiftKey: true });
    expect(actions.multiSelection.keys).toContain('focus:zoom');
    pointer(1, { metaKey: true });
    expect(actions.multiSelection.keys).not.toContain('edit:b');
    pointer(0, { ctrlKey: true });
    expect(actions.multiSelection.keys.length).toBeGreaterThan(1);
    const groupAnchor = actions.target?.key;
    expect(groupAnchor).toBeTruthy();
    selected = choices.find((choice) => choice.key === groupAnchor)!.selection;
    render();
    expect(actions.target?.key).toBe(groupAnchor);
    selected = { kind: 'none' };
    render();
    expect(actions.target?.key).toBe(groupAnchor);
    selected = choices[0]!.selection;
    render();
    disabled = true;
    render();
    const before = actions.multiSelection.keys;
    pointer(3, { ctrlKey: true });
    expect(actions.multiSelection.keys).toEqual(before);
    act(() => actions.multiSelection.clear());
    expect(actions.multiSelection.keys).toEqual([]);
    expect(actions.target?.key).toBe('edit:a');
    act(() =>
      actions.capture({ target: host.querySelector('[data-ui="gallery.videoReview.timeline"]')! })
    );
    expect(actions.target).toBeNull();
    expect(command).toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    visible.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('keeps fragment active for an interval without a selected object, including outside properties', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const download = vi.fn();
  let busy = false;
  const render = () =>
    act(async () =>
      root.render(
        <ReviewSelectionActionsSurface
          selection={{ kind: 'none' }}
          visible={false}
          disabled={busy}
          fragmentAction={() => (
            <ReviewButton label="Fragment" onClick={download}>
              Download
            </ReviewButton>
          )}
        >
          <ReviewSelectionActionsToolbar />
        </ReviewSelectionActionsSurface>
      )
    );
  try {
    await render();
    const button = host.querySelector<HTMLButtonElement>(
      '[data-selection-slot="fragment"] button'
    )!;
    await act(async () => button.click());
    expect(download).toHaveBeenCalledOnce();
    expect(
      host.querySelector<HTMLButtonElement>('[data-selection-slot="interval"] button')!.disabled
    ).toBe(true);
    busy = true;
    await render();
    await act(async () => button.click());
    expect(download).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('publishes the canonical selected key in its first and only selection commit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let selected = 'first';
  let actions!: ReturnType<typeof useReviewSelectionActions>;
  const commits = vi.fn();
  const renders = vi.fn();
  const targets: (string | null)[] = [];
  function Fixture() {
    renders();
    actions = useReviewSelectionActions({ kind: 'zoom', id: selected }, true, false);
    const key = actions.target?.key ?? null;
    useLayoutEffect(() => {
      targets.push(key);
    });
    return (
      <div data-ui="gallery.videoReview.timeline">
        <button data-review-action-key={`focus:${selected}`} />
      </div>
    );
  }
  const render = () =>
    act(() =>
      root.render(
        <Profiler id="selection-actions" onRender={commits}>
          <Fixture />
        </Profiler>
      )
    );
  try {
    render();
    commits.mockClear();
    targets.length = 0;
    renders.mockClear();
    selected = 'second';
    render();
    expect.soft(renders).toHaveBeenCalledTimes(1);
    expect.soft(targets[0]).toBe('focus:second');
    expect.soft(commits).toHaveBeenCalledTimes(1);
    const target = actions.target;
    commits.mockClear();
    targets.length = 0;
    const item = host.querySelector('button')!;
    act(() => actions.capture({ target: item }));
    act(() => actions.capture({ target: item }));
    act(() => actions.multiSelection.clear());
    expect.soft(actions.target).toBe(target);
    expect(commits).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('scopes dismissal to its selection and restores commands through reselect and visibility changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let selection: import('../../features/video/review/types').ReviewSelection = {
    kind: 'zoom',
    id: 'first',
  };
  let visible = true;
  let disabled = false;
  let actions!: ReturnType<typeof useReviewSelectionActions>;
  function Fixture() {
    actions = useReviewSelectionActions(selection, visible, disabled);
    return (
      <div data-ui="gallery.videoReview.timeline">
        <button data-review-action-key="focus:first" />
        <button data-review-action-key="focus:second" />
        <div data-playback-range-edge="start" />
        <div data-ui="gallery.videoReview.toolbar">
          <button data-review-action-key="toolbar" />
        </div>
      </div>
    );
  }
  const render = () => act(() => root.render(<Fixture />));
  try {
    render();
    expect(actions.target?.key).toBe('focus:first');
    act(() => actions.target?.dismiss());
    expect(actions.target).toBeNull();
    render();
    expect(actions.target).toBeNull();
    act(() =>
      actions.capture({ target: host.querySelector('[data-review-action-key="focus:first"]')! })
    );
    expect(actions.target?.key).toBe('focus:first');
    act(() => actions.target?.dismiss());
    selection = { kind: 'zoom', id: 'second' };
    render();
    expect(actions.target?.key).toBe('focus:second');
    selection = { kind: 'zoom', id: 'first' };
    render();
    expect(actions.target?.key).toBe('focus:first');
    act(() => actions.target?.dismiss());
    visible = false;
    render();
    expect(actions.target).toBeNull();
    visible = true;
    disabled = true;
    render();
    expect(actions.target?.key).toBe('focus:first');
    expect(actions.target?.disabled).toBe(true);
    const target = actions.target;
    act(() => actions.capture({ target: host.querySelector('[data-playback-range-edge]')! }));
    act(() =>
      actions.capture({ target: host.querySelector('[data-review-action-key="toolbar"]')! })
    );
    act(() =>
      actions.capture({
        target: host.querySelector('[data-review-action-key="focus:second"]')!,
        button: 2,
      })
    );
    expect(actions.target).toBe(target);
    selection = { kind: 'none' };
    render();
    expect(actions.target).toBeNull();
    visible = false;
    selection = { kind: 'zoom', id: 'second' };
    render();
    expect(actions.target).toBeNull();
    visible = true;
    render();
    expect(actions.target?.key).toBe('focus:second');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('guards multi-selection deletion and labels the active shortcut slots', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const batchDelete = vi.fn();
  const setDeleteAction = (slot: { current: (() => void) | null }, action: (() => void) | null) => {
    slot.current = action;
  };
  let batchDeleteEnabled = true;
  const visible = vi
    .spyOn(HTMLElement.prototype, 'getClientRects')
    .mockReturnValue({ length: 1 } as DOMRectList);
  function MultiHarness({ enabled }: { enabled: boolean }) {
    const group = useContext(ReviewTimelineMultiSelectionContext);
    useLayoutEffect(() => {
      if (!group) return;
      const deleteAction = group.deleteAction;
      setDeleteAction(deleteAction, enabled ? batchDelete : null);
      return () => setDeleteAction(deleteAction, null);
    }, [group, enabled]);
    return (
      <div data-ui="gallery.videoReview.timeline">
        <div data-ui="gallery.videoReview.toolbar">
          <ReviewSelectionActionsToolbar />
        </div>
        <div
          data-review-track="source"
          onPointerDownCapture={(event) => {
            group?.captureModified(event);
          }}
        >
          <button data-review-removal-key="edit:a">A</button>
          <button data-review-removal-key="edit:b">B</button>
        </div>
        <textarea />
      </div>
    );
  }
  const renderHarness = () =>
    act(async () =>
      root.render(
        <div data-ui="gallery.videoReview.dialog">
          <ReviewSelectionActionsSurface
            selection={{ kind: 'edit', id: 'a' }}
            visible
            disabled={false}
            onSelectInterval={vi.fn()}
          >
            <MultiHarness enabled={batchDeleteEnabled} />
            <ReviewInspectorSections
              sections={[
                reviewInspectorActions(
                  <>
                    <ReviewButton label="Copy" selectionAction="duplicate" onClick={vi.fn()} />
                    <ReviewButton label="Remove" selectionAction="delete" onClick={vi.fn()} />
                  </>
                ),
              ]}
            />
          </ReviewSelectionActionsSurface>
        </div>
      )
    );
  try {
    await renderHarness();
    const panel = host.querySelector('[data-ui="gallery.videoReview.selectionActions"]')!;
    expect(
      panel
        .querySelector('[data-selection-slot="interval"] button')
        ?.getAttribute('aria-keyshortcuts')
    ).toMatch(/^(Control|Meta)\+I$/);
    expect(
      panel
        .querySelector(
          '[data-selection-slot="duplicate"] button[data-selection-action="duplicate"]'
        )
        ?.getAttribute('aria-keyshortcuts')
    ).toMatch(/^(Control|Meta)\+D$/);
    expect(
      panel
        .querySelector('[data-selection-slot="duplicate"] .review-selection-action-fallback')
        ?.hasAttribute('aria-keyshortcuts')
    ).toBe(false);
    const deleteButton = panel.querySelector<HTMLButtonElement>(
      '[data-selection-slot="delete"] button[data-selection-action="delete"]'
    );
    expect(deleteButton?.getAttribute('aria-label')).toBe('Remove');
    expect(deleteButton?.getAttribute('aria-keyshortcuts')).toMatch(
      /^Delete Backspace (Control|Meta)\+Backspace$/
    );

    const [first, second] = host.querySelectorAll<HTMLButtonElement>('[data-review-removal-key]');
    await act(async () => {
      first!.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: true })
      );
      second!.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: true })
      );
    });
    const dispatch = (target: Element, key: string, options: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...options,
      });
      target.dispatchEvent(event);
      return event;
    };
    const textarea = host.querySelector('textarea')!;
    expect(dispatch(textarea, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatch(first!, 'Delete', { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(
      false
    );
    expect(dispatch(first!, 'Backspace', { altKey: true }).defaultPrevented).toBe(false);
    expect(dispatch(first!, 'Backspace', { isComposing: true }).defaultPrevented).toBe(false);
    expect(dispatch(first!, 'Process').defaultPrevented).toBe(false);
    expect(batchDelete).not.toHaveBeenCalled();

    expect(dispatch(first!, 'Backspace', { ctrlKey: true, repeat: true }).defaultPrevented).toBe(
      true
    );
    expect(batchDelete).not.toHaveBeenCalled();
    expect(dispatch(first!, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(batchDelete).toHaveBeenCalledTimes(1);

    // Without a batch delete command, plain Delete still blocks single fallback while Ctrl+Backspace is unconsumed.
    batchDeleteEnabled = false;
    await renderHarness();
    expect(dispatch(first!, 'Delete').defaultPrevented).toBe(true);
    expect(dispatch(first!, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(batchDelete).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    visible.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('disables interval when bounds are unavailable and skips inactive checks', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  type Selection = import('../../features/video/review/types').ReviewSelection;
  let selection: Selection = { kind: 'none' };
  let visible = true;
  let disabled = false;
  let pending = false;
  let tick = 0;
  const selectInterval = vi.fn();
  const remove = vi.fn();
  const canSelectInterval = vi.fn((keys: readonly string[]) => keys.length > 1);
  const visibleRects = vi
    .spyOn(HTMLElement.prototype, 'getClientRects')
    .mockReturnValue({ length: 1 } as DOMRectList);
  function Harness() {
    const group = useContext(ReviewTimelineMultiSelectionContext);
    return (
      <div data-ui="gallery.videoReview.timeline" data-tick={tick}>
        <div data-ui="gallery.videoReview.toolbar">
          <ReviewSelectionActionsToolbar />
        </div>
        <div
          data-review-track="focus"
          onPointerDownCapture={(event) => {
            group?.captureModified(event);
          }}
        >
          <button data-cursor-focus-key="a">A</button>
          <button data-cursor-focus-key="b">B</button>
        </div>
      </div>
    );
  }
  const render = () =>
    act(async () =>
      root.render(
        <div data-ui="gallery.videoReview.dialog">
          <ReviewSelectionActionsSurface
            selection={selection}
            visible={visible}
            disabled={disabled}
            canSelectInterval={canSelectInterval}
            onSelectInterval={pending ? undefined : (keys) => selectInterval(keys)}
          >
            <Harness />
            <ReviewInspectorSections
              sections={[
                reviewInspectorActions(
                  <ReviewButton label="Remove" selectionAction="delete" onClick={remove} />
                ),
              ]}
            />
          </ReviewSelectionActionsSurface>
        </div>
      )
    );
  try {
    // Inactive/none/disabled/pending states never compute interval bounds.
    await render();
    const intervalButton = () =>
      host.querySelector<HTMLButtonElement>('[data-selection-slot="interval"] button')!;
    expect(intervalButton().disabled).toBe(true);
    expect(intervalButton().hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(canSelectInterval).not.toHaveBeenCalled();

    selection = { kind: 'cursor-focus', id: 'a', time: 1 };
    visible = false;
    await render();
    visible = true;
    disabled = true;
    await render();
    disabled = false;
    pending = true;
    await render();
    expect(canSelectInterval).not.toHaveBeenCalled();

    // Point selection disables interval and omits shortcut metadata while keeping other commands active.
    pending = false;
    await render();
    expect(canSelectInterval).toHaveBeenCalledTimes(1);
    expect(canSelectInterval).toHaveBeenLastCalledWith([]);
    expect(intervalButton().disabled).toBe(true);
    expect(intervalButton().hasAttribute('aria-keyshortcuts')).toBe(false);
    const label = intervalButton().getAttribute('aria-label');
    expect(label).toBeTruthy();
    const deleteButton = host.querySelector<HTMLButtonElement>(
      '[data-selection-slot="delete"] button[data-selection-action="delete"]'
    )!;
    expect(deleteButton.disabled).toBe(false);
    await act(async () => deleteButton.click());
    expect(remove).toHaveBeenCalledTimes(1);

    // Unrelated parent re-renders (e.g. playhead updates) do not recompute interval bounds.
    tick += 1;
    await render();
    expect(canSelectInterval).toHaveBeenCalledTimes(1);

    // Multi-selection that yields valid bounds enables interval and restores shortcut metadata.
    const second = host.querySelector<HTMLButtonElement>('[data-cursor-focus-key="b"]')!;
    await act(async () => {
      second.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: true })
      );
    });
    expect(intervalButton().disabled).toBe(false);
    expect(intervalButton().getAttribute('aria-keyshortcuts')).toMatch(/^(Control|Meta)\+I$/);
    expect(intervalButton().getAttribute('aria-label')).toBe(label);
    await act(async () => intervalButton().click());
    expect(selectInterval).toHaveBeenCalledWith(['cursor-focus:a', 'cursor-focus:b']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    visibleRects.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('syncs click capture drag intent to hold + 6px on timeline items and immediate 4px on resize handles', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let now = 1000;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onItemClick = vi.fn();
  let multiKeys: readonly string[] = [];
  function Harness() {
    const group = useContext(ReviewTimelineMultiSelectionContext);
    multiKeys = group?.keys ?? [];
    return (
      <div
        data-ui="gallery.videoReview.timeline"
        onPointerDownCapture={(event) => {
          group?.captureModified(event);
        }}
      >
        <div data-review-removal-key="focus:a" onClick={onItemClick}>
          <span data-edge="start" />
        </div>
        <button type="button" data-review-removal-key="focus:b" onClick={onItemClick}>
          B
        </button>
      </div>
    );
  }
  const visible = vi
    .spyOn(HTMLElement.prototype, 'getClientRects')
    .mockReturnValue({ length: 1 } as DOMRectList);
  const dispatchPointer = (
    target: Element,
    type: string,
    clientX: number,
    extra: MouseEventInit = {}
  ) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      clientX,
      ...extra,
    });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    target.dispatchEvent(event);
  };
  try {
    await act(async () =>
      root.render(
        <div data-ui="gallery.videoReview.dialog">
          <ReviewSelectionActionsSurface
            selection={{ kind: 'zoom', id: 'a' }}
            visible
            disabled={false}
          >
            <Harness />
          </ReviewSelectionActionsSurface>
        </div>
      )
    );
    const second = host.querySelector<HTMLButtonElement>('[data-review-removal-key="focus:b"]')!;
    const resizeHandle = host.querySelector<HTMLElement>('[data-edge="start"]')!;

    // 5px right-to-left Ctrl+click keeps click capture active for multi-selection.
    await act(async () => {
      dispatchPointer(second, 'pointerdown', 200, { ctrlKey: true });
      now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      dispatchPointer(second, 'pointermove', 195, { ctrlKey: true });
      dispatchPointer(second, 'pointerup', 195, { ctrlKey: true });
      second.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
          detail: 1,
          clientX: 195,
          ctrlKey: true,
        })
      );
    });
    expect(multiKeys).toEqual(['focus:a', 'focus:b']);

    // Quick >6px swipe before hold expires keeps click capture active for selection.
    onItemClick.mockClear();
    await act(async () => {
      dispatchPointer(second, 'pointerdown', 200);
      now += 40;
      dispatchPointer(second, 'pointermove', 170);
      dispatchPointer(second, 'pointerup', 170);
      second.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
          detail: 1,
          clientX: 170,
        })
      );
    });
    expect(onItemClick).toHaveBeenCalledTimes(1);

    // Held 5px right-to-left plain click does not suppress item click.
    onItemClick.mockClear();
    await act(async () => {
      dispatchPointer(second, 'pointerdown', 200);
      now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      dispatchPointer(second, 'pointermove', 195);
      dispatchPointer(second, 'pointerup', 195);
      second.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
          detail: 1,
          clientX: 195,
        })
      );
    });
    expect(onItemClick).toHaveBeenCalledTimes(1);

    // Held 6px right-to-left drag suppresses item click.
    onItemClick.mockClear();
    await act(async () => {
      dispatchPointer(second, 'pointerdown', 200);
      now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      dispatchPointer(second, 'pointermove', 194);
      dispatchPointer(second, 'pointerup', 194);
      second.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
          detail: 1,
          clientX: 194,
        })
      );
    });
    expect(onItemClick).not.toHaveBeenCalled();

    // 4px resize handle drag suppresses item click immediately without waiting for hold.
    onItemClick.mockClear();
    await act(async () => {
      dispatchPointer(resizeHandle, 'pointerdown', 200);
      dispatchPointer(resizeHandle, 'pointermove', 196);
      dispatchPointer(resizeHandle, 'pointerup', 196);
      resizeHandle.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
          detail: 1,
          clientX: 196,
        })
      );
    });
    expect(onItemClick).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
    await act(async () => root.unmount());
    host.remove();
    visible.mockRestore();
    vi.unstubAllGlobals();
  }
});
