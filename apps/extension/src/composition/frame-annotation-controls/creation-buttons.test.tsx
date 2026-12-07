// @vitest-environment jsdom
import { AnnotationCreationPlacement } from './creation-placement';

import { act, createRef } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createDefaultFrameCallout,
  createDefaultFrameStepBadge,
} from '../../features/highlighter/frame-annotation/defaults';
import { createDefaultHighlighterSettings } from '../../features/highlighter/style/defaults';
import { AnnotationCreationButtons, FrameStyleCreationButton } from './creation-buttons';
import { FrameAnnotationCreationControls } from './creation-controls';
import type { FrameAnnotationCreationSettings } from './contracts';

let host: HTMLDivElement;
let root: Root;

it('selects effects directly without opening properties and keeps the arrow independent', () => {
  const onChange = vi.fn();
  const onMenuChange = vi.fn();
  act(() =>
    root.render(
      <FrameAnnotationCreationControls
        activeMenu={null}
        context="content"
        settings={createSettings()}
        onChange={onChange}
        onMenuChange={onMenuChange}
      />
    )
  );
  const blur = host.querySelector<HTMLButtonElement>('[data-frame-effect="blur"]');
  expect(blur).not.toBeNull();
  act(() => blur!.click());
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ effectMode: 'blur' }));
  expect(onMenuChange).not.toHaveBeenCalled();
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[data-ui="content.toolbar.future-frame-style.menu"]')!
      .click()
  );
  expect(onMenuChange).toHaveBeenCalledWith('frame');
});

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

it('updates content creation chevrons from their popover resolver after viewport changes', () => {
  let side: 'right' | 'left' = 'right';
  const resolveMenuDirection = vi.fn(() => side);
  const settings = createSettings();
  act(() =>
    root.render(
      <FrameAnnotationCreationControls
        context="content"
        onChange={vi.fn()}
        settings={settings}
        {...{ resolveMenuDirection }}
      />
    )
  );
  const triggers = () => host.querySelectorAll('.sniptale-full-page-chevron');
  expect(triggers()).toHaveLength(3);
  for (const trigger of triggers()) expect(trigger.getAttribute('data-menu-side')).toBe('right');
  side = 'left';
  act(() => window.dispatchEvent(new Event('resize')));
  for (const trigger of triggers()) expect(trigger.getAttribute('data-menu-side')).toBe('left');
  expect(resolveMenuDirection.mock.calls.length).toBeGreaterThanOrEqual(6);
});

it('keeps creation menu observers attached across rerenders and rebinds a replaced trigger', () => {
  const observers: CreationMenuResizeObserver[] = [];
  class CreationMenuResizeObserver {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();

    constructor(private callback: ResizeObserverCallback) {
      observers.push(this);
    }

    notify() {
      this.callback([], this);
    }
  }
  vi.stubGlobal('ResizeObserver', CreationMenuResizeObserver);
  const animation = vi.spyOn(window, 'requestAnimationFrame');
  animation.mockReturnValueOnce(101).mockReturnValueOnce(102);
  const cancel = vi.spyOn(window, 'cancelAnimationFrame');
  const frameRef = createRef<HTMLButtonElement>();
  let side: 'right' | 'left' = 'right';
  const resolveMenuDirection = vi.fn(() => side);
  const renderControl = (key: string) => (control: React.ReactNode) => (
    <div key={key} className="sniptale-toolbar">
      {control}
    </div>
  );
  const settings = createSettings();
  const renderFrame = (key: string, frameActive: boolean) => (
    <FrameStyleCreationButton
      activeMenu={null}
      contentContext
      frameActive={frameActive}
      frameRef={frameRef}
      onToggleFrame={vi.fn()}
      renderControl={renderControl(key)}
      resolveMenuDirection={resolveMenuDirection}
      settings={settings}
      toggle={vi.fn()}
    />
  );

  act(() => root.render(renderFrame('first', true)));
  const first = frameRef.current!;
  expect(observers).toHaveLength(1);
  expect(observers[0]?.observe.mock.calls).toEqual([[first], [first.closest('.sniptale-toolbar')]]);

  side = 'left';
  act(() => root.render(renderFrame('first', false)));
  expect(frameRef.current).toBe(first);
  expect(first.getAttribute('data-menu-side')).toBe('left');
  expect(observers).toHaveLength(1);
  expect(observers[0]?.disconnect).not.toHaveBeenCalled();

  side = 'right';
  act(() => {
    observers[0]?.notify();
    observers[0]?.notify();
  });
  expect(animation).toHaveBeenCalledOnce();
  expect(first.getAttribute('data-menu-side')).toBe('left');
  act(() => animation.mock.calls[0]![0](0));
  expect(first.getAttribute('data-menu-side')).toBe('right');

  act(() => observers[0]?.notify());
  act(() => root.render(renderFrame('second', false)));
  const second = frameRef.current!;
  expect(second).not.toBe(first);
  expect(observers).toHaveLength(2);
  expect(observers[0]?.disconnect).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledExactlyOnceWith(102);
  expect(observers[1]?.observe.mock.calls).toEqual([
    [second],
    [second.closest('.sniptale-toolbar')],
  ]);
});

it('binds frame activity independently from its menu and covers optional annotation buttons', () => {
  const toggle = vi.fn();
  const enableCallout = vi.fn();
  const enableStepBadge = vi.fn();
  const toggleFrame = vi.fn();
  const frameRef = createRef<HTMLButtonElement>();
  const calloutRef = createRef<HTMLButtonElement>();
  const stepBadgeRef = createRef<HTMLButtonElement>();
  const settings = createSettings();

  act(() =>
    root.render(
      <>
        <FrameStyleCreationButton
          activeMenu={null}
          contentContext={false}
          dataUi="editor.frame-group"
          frameActive={false}
          frameRef={frameRef}
          onToggleFrame={toggleFrame}
          settings={{ ...settings, effectMode: 'blur' }}
          toggle={toggle}
        />
        <AnnotationCreationButtons
          activeMenu={null}
          calloutRef={calloutRef}
          contentContext={false}
          onCalloutMenu={() => toggle('callout')}
          onStepBadgeMenu={() => toggle('step-badge')}
          onToggleCallout={enableCallout}
          onToggleStepBadge={enableStepBadge}
          settings={settings}
          showCallout={false}
          showStepBadge={false}
          stepBadgeRef={stepBadgeRef}
        />
      </>
    )
  );

  expect(
    host.querySelector('[data-ui="frame-annotation.creation.frame"]')?.getAttribute('aria-pressed')
  ).toBe('false');
  expect(host.querySelector('[data-ui="editor.frame-group"]')).not.toBeNull();
  expect(calloutRef.current).toBeNull();
  expect(stepBadgeRef.current).toBeNull();

  act(() =>
    root.render(
      <>
        <FrameStyleCreationButton
          activeMenu="frame"
          contentContext={false}
          frameActive
          frameRef={frameRef}
          onToggleFrame={toggleFrame}
          settings={{ ...settings, effectMode: 'focus' }}
          toggle={toggle}
        />
        <AnnotationCreationButtons
          activeMenu="callout"
          calloutRef={calloutRef}
          contentContext={false}
          onCalloutMenu={() => toggle('callout')}
          onStepBadgeMenu={() => toggle('step-badge')}
          onToggleCallout={enableCallout}
          onToggleStepBadge={enableStepBadge}
          settings={{
            ...settings,
            callout: createDefaultFrameCallout(),
            stepBadge: createDefaultFrameStepBadge(),
          }}
          showCallout
          showStepBadge
          stepBadgeRef={stepBadgeRef}
        />
      </>
    )
  );

  expect(
    host.querySelector('[data-ui="frame-annotation.creation.frame"]')?.getAttribute('aria-pressed')
  ).toBe('true');
  act(() => {
    host.querySelector<HTMLButtonElement>('[data-ui="frame-annotation.creation.frame"]')?.click();
    host.querySelector<HTMLButtonElement>('[data-ui="frame-annotation.creation.callout"]')?.click();
    host
      .querySelector<HTMLButtonElement>('[data-ui="frame-annotation.creation.step-badge"]')
      ?.click();
    frameRef.current?.click();
    calloutRef.current?.click();
    stepBadgeRef.current?.click();
  });
  expect(toggleFrame).toHaveBeenCalledOnce();
  expect(enableCallout).toHaveBeenCalledOnce();
  expect(enableStepBadge).toHaveBeenCalledOnce();
  expect(toggle).toHaveBeenCalledWith('frame');
  expect(toggle).toHaveBeenCalledWith('callout');
  expect(toggle).toHaveBeenCalledWith('step-badge');
});

it('closes the frame menu when the frame tool becomes inactive', () => {
  const settings = createSettings();
  const renderControls = (frameActive: boolean) => (
    <FrameAnnotationCreationControls
      frameActive={frameActive}
      onChange={vi.fn()}
      renderFramePopover={({ isOpen }) => (isOpen ? <div data-ui="mock.frame-popover" /> : null)}
      settings={settings}
      showCallout={false}
      showStepBadge={false}
    />
  );

  act(() => root.render(renderControls(true)));
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[data-ui="frame-annotation.creation.frame.menu"]')
      ?.click()
  );
  expect(host.querySelector('[data-ui="mock.frame-popover"]')).not.toBeNull();

  act(() => root.render(renderControls(false)));
  expect(host.querySelector('[data-ui="mock.frame-popover"]')).toBeNull();
  expect(
    host
      .querySelector<HTMLButtonElement>('[data-ui="frame-annotation.creation.frame.menu"]')
      ?.getAttribute('aria-expanded')
  ).toBe('false');
});

it('opens an inactive annotation menu without enabling its value', () => {
  const onChange = vi.fn();
  const settings = createSettings();

  act(() =>
    root.render(
      <FrameAnnotationCreationControls
        enableCallout={createDefaultFrameCallout}
        enableStepBadge={createDefaultFrameStepBadge}
        onChange={onChange}
        settings={settings}
      />
    )
  );

  act(() =>
    host
      .querySelector<HTMLButtonElement>('[data-ui="frame-annotation.creation.callout.menu"]')
      ?.click()
  );

  expect(onChange).toHaveBeenCalledWith({
    ...settings,
    callout: expect.objectContaining({ enabled: false }),
  });
  expect(
    host
      .querySelector('[data-ui="frame-annotation.creation.callout"]')
      ?.getAttribute('aria-pressed')
  ).toBe('false');
});

function createSettings(): FrameAnnotationCreationSettings {
  const defaults = createDefaultHighlighterSettings();
  return {
    blurSettings: defaults.defaultBlurSettings,
    borderSettings: defaults.borderPresets[0]!,
    callout: null,
    effectMode: 'border',
    focusSettings: defaults.defaultFocusSettings,
    stepBadge: null,
  };
}

it('places page controls independently and retains editor grouping by default', () => {
  act(() =>
    root.render(
      <FrameAnnotationCreationControls
        context="content"
        activeMenu={null}
        settings={createSettings()}
        onChange={vi.fn()}
        groupAnnotations={false}
        renderFrameControl={(control) => <div data-frame-slot>{control}</div>}
      />
    )
  );
  expect(
    host.querySelector('[data-frame-slot] [data-ui="content.toolbar.future-frame-style"]')
  ).not.toBeNull();
  expect(host.querySelector('.sniptale-toolbar-annotation-group')).toBeNull();
  expect(host.querySelector('[data-ui="content.toolbar.future-frame-callout"]')).not.toBeNull();
  expect(host.querySelector('[data-ui="content.toolbar.future-frame-step-badge"]')).not.toBeNull();
  act(() =>
    root.render(<FrameAnnotationCreationControls settings={createSettings()} onChange={vi.fn()} />)
  );
  expect(host.querySelector('.sniptale-toolbar-annotation-group')).not.toBeNull();
});

it('keeps standalone tools visible and mutually exclusive when the frame is off', () => {
  const onStandaloneCreationChange = vi.fn();
  const onChange = vi.fn();
  const settings = {
    ...createSettings(),
    callout: createDefaultFrameCallout(),
    stepBadge: createDefaultFrameStepBadge(),
  };
  act(() =>
    root.render(
      <FrameAnnotationCreationControls
        context="content"
        frameActive={false}
        settings={settings}
        onChange={onChange}
        onStandaloneCreationChange={onStandaloneCreationChange}
      />
    )
  );
  const callout = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.future-frame-callout"]'
  )!;
  const badge = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.future-frame-step-badge"]'
  )!;
  expect(callout).not.toBeNull();
  expect(badge).not.toBeNull();
  expect(callout.getAttribute('aria-pressed')).toBe('false');
  expect(badge.getAttribute('aria-pressed')).toBe('false');
  act(() => callout.click());
  expect(callout.getAttribute('aria-pressed')).toBe('true');
  expect(onStandaloneCreationChange).toHaveBeenLastCalledWith({
    annotationKind: 'callout',
    placement: 'free',
  });
  act(() => badge.click());
  expect(callout.getAttribute('aria-pressed')).toBe('false');
  expect(badge.getAttribute('aria-pressed')).toBe('true');
  expect(onStandaloneCreationChange).toHaveBeenLastCalledWith({
    annotationKind: 'step-badge',
    placement: 'free',
  });
  act(() => badge.click());
  expect(badge.getAttribute('aria-pressed')).toBe('false');
  expect(onStandaloneCreationChange).toHaveBeenLastCalledWith(null);
  expect(onChange).not.toHaveBeenCalled();
});

it('offers element and free placement through the shared property segments', () => {
  const onChange = vi.fn();
  act(() => root.render(<AnnotationCreationPlacement value="element" onChange={onChange} />));
  const group = host.querySelector('[data-property-segments]');
  const buttons = group?.querySelectorAll<HTMLButtonElement>('button[data-segment-face]');
  expect(buttons).toBeDefined();
  if (!buttons) throw new Error('Missing placement segments');
  expect(buttons).toHaveLength(2);
  expect(buttons[0]!.getAttribute('aria-pressed')).toBe('true');
  expect(buttons[1]!.getAttribute('aria-pressed')).toBe('false');
  const pointer = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
  act(() => buttons[1]!.dispatchEvent(pointer));
  expect(pointer.defaultPrevented).toBe(true);
  act(() => buttons[1]!.click());
  expect(onChange).toHaveBeenCalledWith('free');
  act(() =>
    root.render(
      <AnnotationCreationPlacement value="free" onChange={onChange} allowElementPlacement={false} />
    )
  );
  expect(host.querySelector('button')).toBeNull();
});

it('focuses first portal control on keyboard open, Tabs in, stays ring-free on pointer', () => {
  const portalTarget = document.createElement('div');
  document.body.append(portalTarget);
  const renderControls = () => (
    <FrameAnnotationCreationControls
      allowInactiveFrameMenu
      context="content"
      portalTarget={portalTarget}
      renderFramePopover={({ isOpen }) =>
        isOpen
          ? createPortal(
              <div className="sniptale-main-toolbar-popover">
                <button disabled>Disabled</button>
                <button data-ui="test.creation-portal-first">First Control</button>
              </div>,
              portalTarget
            )
          : null
      }
      settings={createSettings()}
      onChange={vi.fn()}
    />
  );

  try {
    act(() => root.render(renderControls()));
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.future-frame-style.menu"]'
    )!;

    // Pointer open does not steal focus into the portal; Tab from trigger enters the portal.
    document.documentElement.setAttribute('data-sniptale-input-modality', 'pointer');
    trigger.focus();
    act(() => trigger.click());
    const portalFirst = portalTarget.querySelector<HTMLButtonElement>(
      '[data-ui="test.creation-portal-first"]'
    )!;
    expect(document.activeElement).toBe(trigger);

    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => trigger.dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(portalFirst);

    // Close and re-open under keyboard modality: portal immediately focuses its first control.
    act(() => trigger.click());
    document.documentElement.setAttribute('data-sniptale-input-modality', 'keyboard');
    trigger.focus();
    act(() => trigger.click());
    const reopenedFirst = portalTarget.querySelector<HTMLButtonElement>(
      '[data-ui="test.creation-portal-first"]'
    )!;
    expect(document.activeElement).toBe(reopenedFirst);
  } finally {
    document.documentElement.removeAttribute('data-sniptale-input-modality');
    portalTarget.remove();
  }
});
