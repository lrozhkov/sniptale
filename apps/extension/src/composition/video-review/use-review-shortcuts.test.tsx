// @vitest-environment jsdom
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { clipboardActions } from './keyboard-context';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import * as packets from './insert-frame-step';
import { useReviewEditorShortcuts } from './use-review-shortcuts';

it('steps from the live clock, chains taps, and rejects stale packet reads', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  host.dataset['ui'] = 'gallery.videoReview.dialog';
  host.tabIndex = -1;
  document.body.append(host);
  host.focus();
  const root = createRoot(host);
  const seek = vi.fn();
  const seekResult = vi.fn();
  const unavailable = vi.fn();
  const pause = vi.fn();
  let clock = 2;
  const commands = createReviewCommandFixture(() => ({ duration: 10, time: clock }), { pause });
  const slow = Promise.withResolvers<number>();
  const read = vi.fn(async (time: number, direction: -1 | 1) => time + direction / 10);
  const open = vi.spyOn(packets, 'openInsertFrames').mockResolvedValue(read);
  function Harness() {
    useReviewEditorShortcuts({
      commands,
      seekResult,
      unavailable,
      frameRate: 10,
      time: clock,
      navigation: { start: 0, end: 10 },
      seek,
      play: vi.fn(),
      composerAnnotation: null,
      busy: false,
      exporterPhase: 'idle',
      exporterAvailable: true,
      boundaries: undefined,
      run: async (action) => action(),
      undo: async () => {},
      redo: async () => {},
      cancelDrawing: vi.fn(),
      pointTool: vi.fn(),
      remove: vi.fn(),
      addComment: vi.fn(),
      toggleCut: vi.fn(),
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));
    clock = 6;
    const tap = (key = 'ArrowRight') => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key }));
    };
    expect(open).not.toHaveBeenCalled();
    await act(async () => {
      tap();
      tap();
      tap('ArrowLeft');
    });
    expect(pause).toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
    expect(seekResult).toHaveBeenCalledExactlyOnceWith(expect.closeTo(6.1, 6));
    expect(seek).not.toHaveBeenCalled();
    read.mockReturnValueOnce(slow.promise);
    await act(async () => tap());
    window.dispatchEvent(new Event('blur'));
    await act(async () => slow.resolve(7));
    expect(open.mock.calls[0]![1].aborted).toBe(true);
    expect(seekResult).toHaveBeenCalledTimes(1);
    open.mockRejectedValueOnce(new Error('missing-video'));
    await act(async () => tap('ArrowLeft'));
    expect(seekResult).toHaveBeenLastCalledWith(5.9);
    expect(unavailable).toHaveBeenCalledOnce();
  } finally {
    open.mockRestore();
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('uses physical shortcut keys across layouts and leaves text editing alone', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  host.dataset['ui'] = 'gallery.videoReview.dialog';
  host.tabIndex = -1;
  document.body.append(host);
  host.focus();
  const root = createRoot(host);
  const undo = vi.fn(async () => {});
  const redo = vi.fn(async () => {});
  const save = vi.fn();
  const toggleCut = vi.fn();
  const play = vi.fn();
  const openSelector = vi.fn();
  const seek = vi.fn();
  function Harness() {
    useReviewEditorShortcuts({
      commands: createReviewCommandFixture(() => ({ duration: 10, time: 0 })),
      time: 0,
      navigation: { start: 2, end: 8 },
      seek,
      play,
      composerAnnotation: null,
      busy: false,
      exporterPhase: 'idle',
      exporterAvailable: true,
      boundaries: undefined,
      run: async (action) => action(),
      undo,
      redo,
      save,
      cancelDrawing: vi.fn(),
      pointTool: vi.fn(),
      remove: vi.fn(),
      addComment: vi.fn(),
      toggleCut,
    });
    return (
      <>
        <textarea />
        <button data-toolbar-action>Toolbar action</button>
        <button
          aria-haspopup="listbox"
          aria-expanded="false"
          onKeyDown={(event) => {
            if (event.key === ' ') {
              event.preventDefault();
              openSelector();
            }
          }}
        >
          Closed selector
        </button>
        <div role="slider" aria-valuenow={0} data-custom-slider tabIndex={0} />
        <div role="dialog" hidden>
          <button>Recorder action</button>
        </div>
        <div role="alertdialog" hidden>
          <button>Keep recording</button>
        </div>
        <div
          role="slider"
          data-ui="gallery.videoReview.timePlane"
          tabIndex={0}
          aria-valuemin={0}
          aria-valuemax={10}
          aria-valuenow={0}
        />
        <input type="range" />
        <aside data-ui="gallery.videoReview.inspector">
          <details>
            <summary>Section</summary>
          </details>
          <button>Category</button>
        </aside>
      </>
    );
  }
  try {
    act(() => root.render(<Harness />));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'я', code: 'KeyZ', ctrlKey: true }));
    expect(undo).toHaveBeenCalledTimes(1);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Я', code: 'KeyZ', metaKey: true, shiftKey: true })
    );
    expect(redo).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'с', code: 'KeyC' }));
    expect(toggleCut).toHaveBeenCalledTimes(1);
    const controls = Array.from(host.querySelectorAll('summary, button')).filter(
      (node) => !node.closest('[hidden]')
    );
    const triggerSave = (target: Element, modifiers: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', {
        key: 'ы',
        code: 'KeyS',
        bubbles: true,
        cancelable: true,
        ...modifiers,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(triggerSave(host, { ctrlKey: true })).toBe(true);
    expect(triggerSave(host, { metaKey: true })).toBe(true);
    expect(triggerSave(host, { ctrlKey: true, repeat: true })).toBe(true);
    expect(triggerSave(host.querySelector('textarea')!, { ctrlKey: true })).toBe(false);
    expect(triggerSave(host, { ctrlKey: true, shiftKey: true })).toBe(false);
    expect(save).toHaveBeenCalledTimes(2);
    for (const control of controls) {
      const event = new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true,
      });
      control.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(play).toHaveBeenCalledTimes(controls.length);
    const release = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
    controls[0]!.dispatchEvent(release);
    expect(release.defaultPrevented).toBe(true);
    expect(openSelector).not.toHaveBeenCalled();
    play.mockClear();
    for (const control of host.querySelectorAll('input[type="range"], [data-custom-slider]')) {
      control.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
      );
    }
    expect(play).toHaveBeenCalledTimes(2);
    play.mockClear();
    host
      .querySelector('textarea')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(play).not.toHaveBeenCalled();
    const overlay = document.createElement('div');
    const shadow = overlay.attachShadow({ mode: 'open' });
    const comment = document.createElement('textarea');
    shadow.append(comment);
    host.append(overlay);
    for (const [key, code] of [
      [' ', 'Space'],
      ['ArrowRight', 'ArrowRight'],
      ['Backspace', 'Backspace'],
    ] as const) {
      const event = new KeyboardEvent('keydown', {
        key,
        code,
        bubbles: true,
        composed: true,
        cancelable: true,
      });
      act(() => comment.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
    }
    expect(play).not.toHaveBeenCalled();
    const sliderEvent = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    });
    host.querySelector('[data-custom-slider]')!.dispatchEvent(sliderEvent);
    expect(sliderEvent.defaultPrevented).toBe(false);
    expect(seek).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', repeat: true }));
    expect(toggleCut).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(play).toHaveBeenCalledTimes(1);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Home', code: 'Home', cancelable: true })
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', code: 'End', cancelable: true })
    );
    expect(seek.mock.calls).toEqual([
      [2, false],
      [8, false],
    ]);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Home', code: 'Home', shiftKey: true })
    );
    host
      .querySelector('textarea')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End', code: 'End' }));
    host
      .querySelector('summary')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home', code: 'Home' }));
    expect(seek).toHaveBeenCalledTimes(2);
    host
      .querySelector('[data-ui="gallery.videoReview.timePlane"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End', code: 'End' }));
    host
      .querySelector('input[type="range"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home', code: 'Home' }));
    expect(seek).toHaveBeenCalledTimes(3);
    host
      .querySelector('textarea')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'я', code: 'KeyZ', ctrlKey: true })
      );
    expect(undo).toHaveBeenCalledTimes(1);
    const historyKey = (target: HTMLElement, shiftKey = false) => {
      const event = new KeyboardEvent('keydown', {
        key: 'я',
        code: 'KeyZ',
        ctrlKey: true,
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const tabs = document.createElement('div');
    tabs.setAttribute('role', 'tablist');
    const tab = document.createElement('button');
    tabs.append(tab);
    host.append(tabs);
    for (const control of [
      tab,
      host.querySelector<HTMLElement>('[data-custom-slider]')!,
      host.querySelector<HTMLInputElement>('input[type="range"]')!,
    ]) {
      control.focus();
      expect(historyKey(control)).toBe(true);
      expect(historyKey(control, true)).toBe(true);
    }
    expect(undo).toHaveBeenCalledTimes(4);
    expect(redo).toHaveBeenCalledTimes(4);
    expect(triggerSave(tab, { ctrlKey: true })).toBe(true);
    expect(save).toHaveBeenCalledTimes(3);
    expect(historyKey(host.querySelector('textarea')!)).toBe(false);
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    host.append(menu);
    expect(historyKey(tab)).toBe(false);
    menu.remove();
    tabs.remove();
    host.focus();
    play.mockClear();
    const preview = document.createElement('section');
    preview.dataset['ui'] = 'gallery.videoReview.previewInspector';
    const choice = document.createElement('button');
    choice.setAttribute('aria-haspopup', 'listbox');
    choice.setAttribute('aria-expanded', 'false');
    preview.append(choice);
    host.append(preview);
    const gear = document.createElement('button');
    gear.dataset['ui'] = 'gallery.videoReview.previewSettings';
    host.append(gear);
    for (const control of [choice, gear]) {
      control.focus();
      const event = new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true,
      });
      control.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(play).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('blocks repeats, IME, outside focus and mutations during busy/export states', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  host.dataset['ui'] = 'gallery.videoReview.dialog';
  host.tabIndex = -1;
  document.body.append(host);
  const root = createRoot(host);
  const add = vi.fn();
  const remove = vi.fn();
  const seek = vi.fn();
  const undo = vi.fn(async () => {});
  const play = vi.fn();
  function Harness({
    busy = false,
    phase = 'idle',
  }: {
    busy?: boolean;
    phase?: 'idle' | 'exporting' | 'publishing';
  }) {
    useReviewEditorShortcuts({
      commands: createReviewCommandFixture(() => ({ duration: 10, time: 5 })),
      time: 5,
      navigation: { start: 0, end: 10 },
      seek,
      play,
      composerAnnotation: null,
      busy,
      exporterPhase: phase,
      exporterAvailable: true,
      boundaries: undefined,
      run: async (action) => action(),
      undo,
      redo: undo,
      cancelDrawing: vi.fn(),
      pointTool: vi.fn(),
      remove,
      addComment: add,
      toggleCut: vi.fn(),
    });
    return null;
  }
  const key = (key: string, options: KeyboardEventInit = {}) =>
    host.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    );
  try {
    act(() => root.render(<Harness />));
    for (const options of [{ repeat: true }, { isComposing: true }]) {
      key(' ', options);
      key('m', options);
      key('Delete', options);
      key('z', { ...options, ctrlKey: true });
    }
    expect(add).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
    expect(add).not.toHaveBeenCalled();
    key('m');
    key('Delete');
    key('z', { ctrlKey: true });
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(undo).toHaveBeenCalledTimes(1);
    for (const props of [
      { busy: true },
      { phase: 'exporting' as const },
      { phase: 'publishing' as const },
    ]) {
      act(() => root.render(<Harness {...props} />));
      key('m');
      key('Delete');
      key('z', { ctrlKey: true });
      key('ArrowRight');
      key('Home');
      key(' ');
    }
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(seek).not.toHaveBeenCalled();
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey', 'shiftKey'])
      key(' ', { [modifier]: true });
    expect(play).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('dispatches focused timeline tools and guards Ctrl/Cmd selection commands', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  host.dataset['ui'] = 'gallery.videoReview.dialog';
  host.tabIndex = -1;
  document.body.append(host);
  const root = createRoot(host);
  const toolOne = vi.fn();
  const toolTwo = vi.fn();
  const toolThree = vi.fn();
  const copy = vi.fn(),
    paste = vi.fn();
  const commands = createReviewCommandFixture(() => ({ duration: 10, time: 2 }));
  clipboardActions.set(commands, { canCopy: true, canPaste: true, copy, paste, menu: vi.fn() });
  const removeLegacy = vi.fn();
  const duplicate = vi.fn();
  const interval = vi.fn();
  const remove = vi.fn();
  function Harness({
    pendingKeyPress = false,
    duplicateAvailable = true,
    duplicateDisabled = false,
    intervalDisabled = false,
    removeAvailable = true,
    drawerOpen = false,
    sequenceSelected = false,
  }: {
    pendingKeyPress?: boolean;
    duplicateAvailable?: boolean;
    duplicateDisabled?: boolean;
    intervalDisabled?: boolean;
    removeAvailable?: boolean;
    drawerOpen?: boolean;
    sequenceSelected?: boolean;
  }) {
    useReviewEditorShortcuts({
      commands,
      time: 2,
      navigation: { start: 0, end: 10 },
      seek: vi.fn(),
      play: vi.fn(),
      composerAnnotation: null,
      pendingKeyPress,
      sequenceSelected,
      busy: false,
      exporterPhase: 'idle',
      exporterAvailable: true,
      boundaries: undefined,
      run: async (action) => action(),
      undo: async () => {},
      redo: async () => {},
      cancelDrawing: vi.fn(),
      pointTool: vi.fn(),
      remove: removeLegacy,
      addComment: vi.fn(),
      toggleCut: vi.fn(),
    });
    return (
      <>
        <section data-ui="gallery.videoReview.timeline">
          <div data-ui="gallery.videoReview.editingTools">
            <button data-review-track-tool="" onClick={toolOne}>
              One
            </button>
            <button data-review-track-tool="" disabled onClick={toolTwo}>
              Two
            </button>
            <button data-review-track-tool="" onClick={toolThree}>
              Three
            </button>
          </div>
          <fieldset data-ui="gallery.videoReview.selectionActions">
            <span data-selection-slot="interval">
              <button disabled={intervalDisabled} onClick={interval}>
                Interval
              </button>
            </span>
            <span data-selection-slot="duplicate">
              <button disabled className="review-selection-action-fallback">
                Fallback
              </button>
              {duplicateAvailable ? (
                <button
                  data-selection-action="duplicate"
                  disabled={duplicateDisabled}
                  onClick={duplicate}
                >
                  Duplicate
                </button>
              ) : null}
            </span>
            <span data-selection-slot="delete">
              {removeAvailable ? (
                <button data-selection-action="delete" onClick={remove}>
                  Delete
                </button>
              ) : null}
            </span>
          </fieldset>
          <div
            role="slider"
            aria-valuenow={2}
            data-ui="gallery.videoReview.timePlane"
            tabIndex={0}
          />
        </section>
        <aside data-ui="gallery.videoReview.inspector">
          <button data-inspector-btn>Inspector</button>
          <textarea />
          {drawerOpen ? <section data-ui="gallery.videoReview.presetDrawer" /> : null}
        </aside>
      </>
    );
  }
  const send = (target: EventTarget, key: string, options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...options,
    });
    target.dispatchEvent(event);
    return event;
  };
  try {
    act(() => root.render(<Harness />));
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const inspectorButton = host.querySelector<HTMLButtonElement>('[data-inspector-btn]')!;
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea')!;

    expect(send(plane, 'с', { code: 'KeyC', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(send(plane, 'м', { code: 'KeyV', metaKey: true }).defaultPrevented).toBe(true);
    expect(send(plane, 'v', { code: 'KeyV', ctrlKey: true, repeat: true }).defaultPrevented).toBe(
      true
    );
    expect(send(textarea, 'v', { code: 'KeyV', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(
      send(plane, 'v', { code: 'KeyV', ctrlKey: true, isComposing: true }).defaultPrevented
    ).toBe(false);
    expect(copy).toHaveBeenCalledTimes(1);
    expect(paste).toHaveBeenCalledTimes(1);
    // Digits work only in timeline, keep disabled slot position, accept AZERTY Shift+digit and Numpad.
    expect(send(plane, '1', { code: 'Digit1' }).defaultPrevented).toBe(true);
    expect(send(plane, '1', { code: 'Numpad1' }).defaultPrevented).toBe(true);
    expect(send(plane, '1', { code: 'Digit1', shiftKey: true }).defaultPrevented).toBe(true);
    expect(toolOne).toHaveBeenCalledTimes(3);
    expect(send(plane, '2', { code: 'Digit2' }).defaultPrevented).toBe(false);
    expect(toolTwo).not.toHaveBeenCalled();
    expect(send(plane, '3', { code: 'Digit3' }).defaultPrevented).toBe(true);
    expect(toolThree).toHaveBeenCalledTimes(1);

    // Shifted punctuation, modifiers, repeat, IME/Process, outside timeline, and open drawer do not fire.
    expect(send(plane, '!', { code: 'Digit1', shiftKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, '1', { code: 'Digit1', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, '1', { code: 'Digit1', metaKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, '1', { code: 'Digit1', altKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, '1', { code: 'Digit1', repeat: true }).defaultPrevented).toBe(false);
    expect(send(plane, '1', { code: 'Digit1', isComposing: true }).defaultPrevented).toBe(false);
    expect(send(plane, 'Process', { code: 'Digit1' }).defaultPrevented).toBe(false);
    expect(send(inspectorButton, '1', { code: 'Digit1' }).defaultPrevented).toBe(false);
    expect(toolOne).toHaveBeenCalledTimes(3);

    // Ctrl/Cmd+D, Ctrl/Cmd+I (including non-Latin physical KeyD/KeyI) and Ctrl/Cmd+Backspace.
    expect(send(inspectorButton, 'в', { code: 'KeyD', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(send(plane, 'd', { code: 'KeyD', metaKey: true, repeat: true }).defaultPrevented).toBe(
      true
    );
    expect(duplicate).toHaveBeenCalledTimes(1);
    expect(send(plane, 'ш', { code: 'KeyI', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(interval).toHaveBeenCalledTimes(1);
    expect(send(plane, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(send(plane, 'Delete', { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(send(textarea, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(send(textarea, 'd', { code: 'KeyD', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(duplicate).toHaveBeenCalledTimes(1);

    // Absent/disabled slots do not consume browser chords.
    act(() =>
      root.render(<Harness duplicateAvailable={false} intervalDisabled removeAvailable={false} />)
    );
    expect(send(plane, 'd', { code: 'KeyD', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, 'i', { code: 'KeyI', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(false);
    act(() => root.render(<Harness duplicateDisabled />));
    expect(send(plane, 'd', { code: 'KeyD', ctrlKey: true }).defaultPrevented).toBe(false);

    // Pending keyboard draft and open preset drawer block new shortcuts without consuming browser Ctrl+D.
    act(() => root.render(<Harness pendingKeyPress />));
    expect(send(plane, '1', { code: 'Digit1' }).defaultPrevented).toBe(false);
    expect(send(plane, 'd', { code: 'KeyD', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, 'i', { code: 'KeyI', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(false);
    act(() => root.render(<Harness drawerOpen />));
    expect(send(plane, '1', { code: 'Digit1' }).defaultPrevented).toBe(false);
    expect(send(plane, 'd', { code: 'KeyD', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, 'i', { code: 'KeyI', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(send(plane, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(toolOne).toHaveBeenCalledTimes(3);
    act(() => root.render(<Harness sequenceSelected />));
    expect(send(plane, 'Delete', {}).defaultPrevented).toBe(true);
    expect(remove).toHaveBeenCalledTimes(2);
    act(() => root.render(<Harness sequenceSelected removeAvailable={false} />));
    send(plane, 'Delete', {});
    expect(remove).toHaveBeenCalledTimes(2);
    expect(removeLegacy).not.toHaveBeenCalled();
    act(() => root.render(<Harness />));
    send(plane, 'Delete', {});
    expect(removeLegacy).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
