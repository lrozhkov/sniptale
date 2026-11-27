// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewTimelineHints, reviewTimelineHint } from './timeline-hints';

it('updates open hints, dismisses gestures and restores native descriptions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const text = 'First line\nSecond line with complete text';
  const hint = reviewTimelineHint('Text', 2, 5, text);
  try {
    act(() =>
      root.render(
        <dialog open>
          <section data-ui="gallery.videoReview.timeline" title="Timeline">
            <ReviewTimelineHints />
            <button title="Native" aria-describedby="existing" data-review-hint={hint}>
              Text
            </button>
          </section>
        </dialog>
      )
    );
    const button = host.querySelector('button')!;
    const over = () =>
      act(() => button.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    over();
    act(() => vi.advanceTimersByTime(499));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    const tooltip = host.querySelector('[role="tooltip"]')!;
    expect(tooltip.textContent).toBe(hint);
    expect(tooltip.closest('dialog')).not.toBeNull();
    expect(button.getAttribute('aria-describedby')).toContain(tooltip.id);
    expect(button.hasAttribute('title')).toBe(false);
    await act(async () => {
      button.dataset['reviewHint'] = 'Updated action';
    });
    expect(tooltip.textContent).toBe('Updated action');
    await act(async () => {
      button.dataset['reviewHint'] = hint;
    });
    act(() => button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(button.getAttribute('title')).toBe('Native');
    expect(button.getAttribute('aria-describedby')).toBe('existing');
    expect(button.closest('section')?.getAttribute('title')).toBe('Timeline');
    over();
    act(() => button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    over();
    act(() => vi.advanceTimersByTime(1000));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    act(() => window.dispatchEvent(new MouseEvent('pointerup')));
    over();
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(hint);
    act(() => document.dispatchEvent(new Event('scroll')));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    over();
    await act(async () => {
      button.dataset['reviewHint'] = 'Changed before the delay';
    });
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Changed before the delay');
    await act(async () => {
      button.removeAttribute('data-review-hint');
    });
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBe('existing');
    over();
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Native');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('shows formatted shortcut hints on hover and keyboard focus without altering accessible labels', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <dialog open>
          <section data-ui="gallery.videoReview.timeline">
            <ReviewTimelineHints />
            <button aria-label="Cut" title="Cut" aria-keyshortcuts="1">
              Cut
            </button>
            <button aria-label="Duplicate" title="Duplicate" aria-keyshortcuts="Control+D">
              Duplicate
            </button>
          </section>
        </dialog>
      )
    );
    const [cut, duplicate] = host.querySelectorAll('button');
    act(() => cut!.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Cut (1)');
    expect(cut!.getAttribute('aria-label')).toBe('Cut');
    await act(async () => {
      cut!.setAttribute('aria-keyshortcuts', '2');
    });
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Cut (2)');
    act(() => cut!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(cut!.getAttribute('title')).toBe('Cut');

    act(() => duplicate!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Duplicate (Ctrl+D)');
    expect(duplicate!.getAttribute('aria-label')).toBe('Duplicate');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('suppresses non-text lane item hints while keeping headers, toolbar, and text hints', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const textHint = reviewTimelineHint('Subtitle', 1, 3, 'Caption line');
  const zoomHint = reviewTimelineHint('Zoom', 1, 3, '1.5×');
  try {
    act(() =>
      root.render(
        <dialog open>
          <section data-ui="gallery.videoReview.timeline">
            <ReviewTimelineHints />
            <div data-ui="gallery.videoReview.toolbar">
              <button data-test="toolbar-btn" aria-label="Zoom" title="Zoom" aria-keyshortcuts="1">
                Zoom
              </button>
            </div>
            <div data-ui="gallery.videoReview.timePlane" title="Space occupied">
              <div data-review-track="zoom">
                <div data-ui="gallery.videoReview.trackHeader">
                  <button data-test="header-btn" aria-label="Hide Focus" data-review-hint="Hide">
                    Hide
                  </button>
                </div>
                <div data-review-track-content>
                  <div data-test="zoom-empty" />
                  <div
                    data-test="zoom-item"
                    role="button"
                    tabIndex={0}
                    aria-label="Zoom 0:01 – 0:03"
                    aria-describedby="zoom-extra"
                    title="Zoom · 1.5×"
                    data-review-hint={zoomHint}
                  >
                    <span data-test="zoom-child">Zoom</span>
                  </div>
                </div>
              </div>
              <div data-review-track="source">
                <div data-review-track-content>
                  <div data-test="source-group" title="Source group">
                    <div
                      data-test="source-native"
                      role="button"
                      tabIndex={0}
                      title="Cut · 0:01 – 0:02"
                    >
                      <span data-test="source-child-a">Cut</span>
                      <span data-test="source-child-b">0:01</span>
                    </div>
                  </div>
                </div>
              </div>
              <div data-review-track="text">
                <div data-review-track-content>
                  <div
                    data-test="text-item"
                    role="button"
                    tabIndex={0}
                    aria-label="Caption line · 0:01–0:03"
                    data-review-hint={textHint}
                  >
                    <span data-test="text-child">Caption line</span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </dialog>
      )
    );

    const byTest = (name: string) => host.querySelector<HTMLElement>(`[data-test="${name}"]`)!;
    const toolbarBtn = byTest('toolbar-btn');
    const headerBtn = byTest('header-btn');
    const zoomEmpty = byTest('zoom-empty');
    const zoomItem = byTest('zoom-item');
    const zoomChild = byTest('zoom-child');
    const sourceGroup = byTest('source-group');
    const sourceNative = byTest('source-native');
    const sourceChildA = byTest('source-child-a');
    const sourceChildB = byTest('source-child-b');
    const textItem = byTest('text-item');
    const textChild = byTest('text-child');

    // Toolbar tooltip opens, then moving onto a suppressed lane item clears it immediately.
    act(() => toolbarBtn.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Zoom (1)');

    act(() =>
      toolbarBtn.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: zoomChild })
      )
    );
    act(() => zoomChild.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(zoomItem.hasAttribute('title')).toBe(false);
    expect(zoomItem.getAttribute('aria-label')).toBe('Zoom 0:01 – 0:03');
    expect(zoomItem.getAttribute('aria-describedby')).toBe('zoom-extra');
    act(() => vi.advanceTimersByTime(1000));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();

    // Clicking, dragging, and repeating gestures on the clip keeps native title suppressed.
    act(() => zoomChild.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    act(() => zoomItem.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    expect(zoomItem.hasAttribute('title')).toBe(false);
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    act(() => zoomChild.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })));
    expect(zoomItem.hasAttribute('title')).toBe(false);
    act(() => vi.advanceTimersByTime(1000));
    expect(zoomItem.hasAttribute('title')).toBe(false);
    expect(host.querySelector('[role="tooltip"]')).toBeNull();

    // Dynamic title updates during drag stay suppressed and restore the latest title on leave.
    act(() => zoomItem.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    await act(async () => {
      zoomItem.setAttribute('title', 'Zoom · 2.0×');
    });
    expect(zoomItem.hasAttribute('title')).toBe(false);
    act(() => window.dispatchEvent(new MouseEvent('pointerup')));
    expect(zoomItem.hasAttribute('title')).toBe(false);
    expect(host.querySelector('[role="tooltip"]')).toBeNull();

    // Leaving the suppressed lane item restores native title without mutating ARIA attributes.
    act(() =>
      zoomChild.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: zoomEmpty })
      )
    );
    expect(zoomItem.getAttribute('title')).toBe('Zoom · 2.0×');
    expect(zoomItem.getAttribute('aria-label')).toBe('Zoom 0:01 – 0:03');
    expect(zoomItem.getAttribute('aria-describedby')).toBe('zoom-extra');

    // Keyboard focus on a suppressed lane item also shows no tooltip and restores title on blur.
    act(() => zoomItem.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(zoomItem.hasAttribute('title')).toBe(false);
    expect(zoomItem.getAttribute('aria-describedby')).toBe('zoom-extra');
    act(() =>
      zoomItem.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    );
    expect(zoomItem.getAttribute('title')).toBe('Zoom · 2.0×');

    // Native-title-only items suppress own and ancestor titles across child transitions and gestures,
    // preserving an accessible label only on nameable controls and never on generic containers.
    act(() => sourceChildA.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    expect(sourceNative.hasAttribute('title')).toBe(false);
    expect(sourceNative.getAttribute('aria-label')).toBe('Cut · 0:01 – 0:02');
    expect(sourceGroup.hasAttribute('title')).toBe(false);
    expect(sourceGroup.hasAttribute('aria-label')).toBe(false);
    act(() => sourceChildA.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    act(() =>
      sourceChildA.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: sourceChildB })
      )
    );
    act(() => sourceChildB.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => sourceChildB.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })));
    expect(sourceNative.hasAttribute('title')).toBe(false);
    expect(sourceNative.getAttribute('aria-label')).toBe('Cut · 0:01 – 0:02');
    expect(sourceGroup.hasAttribute('title')).toBe(false);
    expect(sourceGroup.hasAttribute('aria-label')).toBe(false);
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    act(() =>
      sourceChildB.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: null })
      )
    );
    expect(sourceNative.getAttribute('title')).toBe('Cut · 0:01 – 0:02');
    expect(sourceNative.hasAttribute('aria-label')).toBe(false);
    expect(sourceGroup.getAttribute('title')).toBe('Source group');
    expect(sourceGroup.hasAttribute('aria-label')).toBe(false);

    // Keyboard focus on a native-title-only control keeps its label without naming generic ancestors.
    act(() => sourceNative.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(sourceNative.hasAttribute('title')).toBe(false);
    expect(sourceNative.getAttribute('aria-label')).toBe('Cut · 0:01 – 0:02');
    expect(sourceGroup.hasAttribute('title')).toBe(false);
    expect(sourceGroup.hasAttribute('aria-label')).toBe(false);
    act(() =>
      sourceNative.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    );
    expect(sourceNative.getAttribute('title')).toBe('Cut · 0:01 – 0:02');
    expect(sourceNative.hasAttribute('aria-label')).toBe(false);
    expect(sourceGroup.getAttribute('title')).toBe('Source group');
    expect(sourceGroup.hasAttribute('aria-label')).toBe(false);

    // Track header hints remain active.
    act(() => headerBtn.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Hide');
    act(() =>
      headerBtn.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: null }))
    );
    act(() => vi.advanceTimersByTime(150));

    // Text/subtitle track items keep hover and focus hints.
    act(() => textChild.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(textHint);
    act(() =>
      textChild.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: null }))
    );
    act(() => vi.advanceTimersByTime(150));
    act(() => textItem.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(textHint);
    act(() =>
      textItem.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    );
    act(() => vi.advanceTimersByTime(150));

    // Placement/error feedback on the timePlane ancestor remains active over empty lane space.
    act(() => zoomEmpty.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Space occupied');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('keeps non-text hints hidden during Escape, scroll, and resize while active', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const shadowHost = document.createElement('div');
  document.body.append(shadowHost);
  const shadow = shadowHost.attachShadow({ mode: 'open' });
  const shadowMount = document.createElement('div');
  shadow.append(shadowMount);
  const shadowRoot = createRoot(shadowMount);
  const textHint = reviewTimelineHint('Subtitle', 1, 3, 'Caption line');
  const originalMatches = Element.prototype.matches;
  try {
    act(() =>
      root.render(
        <dialog open>
          <section data-ui="gallery.videoReview.timeline">
            <ReviewTimelineHints />
            <div data-ui="gallery.videoReview.toolbar">
              <button data-test="toolbar-btn" aria-label="Zoom" title="Zoom" aria-keyshortcuts="1">
                Zoom
              </button>
            </div>
            <div data-ui="gallery.videoReview.timePlane">
              <div data-review-track="zoom">
                <div data-review-track-content>
                  <div
                    data-test="zoom-item"
                    role="button"
                    tabIndex={0}
                    aria-label="Zoom 0:01 – 0:03"
                    aria-describedby="zoom-extra"
                    title="Zoom · 1.5×"
                  >
                    <span data-test="zoom-child">Zoom</span>
                  </div>
                </div>
              </div>
              <div data-review-track="source">
                <div data-review-track-content>
                  <div data-test="source-group" title="Source group">
                    <div
                      data-test="source-native"
                      role="button"
                      tabIndex={0}
                      title="Cut · 0:01 – 0:02"
                    >
                      <span>Cut</span>
                    </div>
                  </div>
                </div>
              </div>
              <div data-review-track="text">
                <div data-review-track-content>
                  <div
                    data-test="text-item"
                    role="button"
                    tabIndex={0}
                    aria-label="Caption line · 0:01–0:03"
                    title="Caption native"
                    data-review-hint={textHint}
                  >
                    <span data-test="text-child">Caption line</span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </dialog>
      )
    );

    const byTest = (name: string) => host.querySelector<HTMLElement>(`[data-test="${name}"]`)!;
    const toolbarBtn = byTest('toolbar-btn');
    const zoomItem = byTest('zoom-item');
    const zoomChild = byTest('zoom-child');
    const sourceGroup = byTest('source-group');
    const sourceNative = byTest('source-native');
    const textItem = byTest('text-item');
    const textChild = byTest('text-child');

    let zoomHovered = false;
    vi.spyOn(zoomItem, 'matches').mockImplementation((selector) => {
      if (selector === ':hover') return zoomHovered;
      return originalMatches.call(zoomItem, selector);
    });

    // Stationary Escape, scroll, and resize keep hovered Focus clip suppressed and preserve dynamic title tracking.
    zoomHovered = true;
    act(() => zoomChild.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    expect(zoomItem.hasAttribute('title')).toBe(false);
    act(() =>
      zoomItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    act(() => document.dispatchEvent(new Event('scroll')));
    act(() => window.dispatchEvent(new Event('resize')));
    expect(zoomItem.hasAttribute('title')).toBe(false);
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    await act(async () => {
      zoomItem.setAttribute('title', 'Zoom · 2.0×');
    });
    expect(zoomItem.hasAttribute('title')).toBe(false);

    // Leaving restores the latest title without mutating ARIA attributes.
    zoomHovered = false;
    act(() =>
      zoomChild.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: null }))
    );
    expect(zoomItem.getAttribute('title')).toBe('Zoom · 2.0×');
    expect(zoomItem.getAttribute('aria-label')).toBe('Zoom 0:01 – 0:03');
    expect(zoomItem.getAttribute('aria-describedby')).toBe('zoom-extra');

    // Focused non-text lane item keeps suppression and temporary aria-label across Escape, scroll, and resize.
    act(() => {
      sourceNative.focus();
      sourceNative.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(sourceNative.hasAttribute('title')).toBe(false);
    expect(sourceNative.getAttribute('aria-label')).toBe('Cut · 0:01 – 0:02');
    expect(sourceGroup.hasAttribute('title')).toBe(false);
    act(() =>
      sourceNative.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    act(() => document.dispatchEvent(new Event('scroll')));
    act(() => window.dispatchEvent(new Event('resize')));
    expect(sourceNative.hasAttribute('title')).toBe(false);
    expect(sourceNative.getAttribute('aria-label')).toBe('Cut · 0:01 – 0:02');
    expect(sourceGroup.hasAttribute('title')).toBe(false);
    act(() => {
      sourceNative.blur();
      sourceNative.dispatchEvent(
        new FocusEvent('focusout', { bubbles: true, relatedTarget: null })
      );
    });
    expect(sourceNative.getAttribute('title')).toBe('Cut · 0:01 – 0:02');
    expect(sourceNative.hasAttribute('aria-label')).toBe(false);
    expect(sourceGroup.getAttribute('title')).toBe('Source group');

    // Scroll/Escape clears suppression when the target is no longer hovered or focused.
    zoomHovered = false;
    act(() => zoomChild.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    expect(zoomItem.hasAttribute('title')).toBe(false);
    act(() => document.dispatchEvent(new Event('scroll')));
    expect(zoomItem.getAttribute('title')).toBe('Zoom · 2.0×');

    // ShadowRoot focus keeps suppression across Escape, scroll, and resize until blur.
    act(() =>
      shadowRoot.render(
        <section data-ui="gallery.videoReview.timeline">
          <ReviewTimelineHints />
          <div data-review-track="zoom">
            <div data-review-track-content>
              <div data-test="shadow-zoom" role="button" tabIndex={0} title="Shadow Zoom">
                Shadow Zoom
              </div>
            </div>
          </div>
        </section>
      )
    );
    const shadowZoom = shadow.querySelector<HTMLElement>('[data-test="shadow-zoom"]')!;
    act(() => {
      shadowZoom.focus();
      shadowZoom.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(shadow.activeElement).toBe(shadowZoom);
    expect(shadowZoom.hasAttribute('title')).toBe(false);
    expect(shadowZoom.getAttribute('aria-label')).toBe('Shadow Zoom');
    act(() =>
      shadowZoom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    act(() => document.dispatchEvent(new Event('scroll')));
    act(() => window.dispatchEvent(new Event('resize')));
    expect(shadowZoom.hasAttribute('title')).toBe(false);
    expect(shadowZoom.getAttribute('aria-label')).toBe('Shadow Zoom');
    act(() => {
      shadowZoom.blur();
      shadowZoom.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    });
    expect(shadowZoom.getAttribute('title')).toBe('Shadow Zoom');
    expect(shadowZoom.hasAttribute('aria-label')).toBe(false);

    // Normal toolbar and text lane tooltips still dismiss on Escape, scroll, and resize.
    act(() => toolbarBtn.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Zoom (1)');
    act(() =>
      toolbarBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(toolbarBtn.getAttribute('title')).toBe('Zoom');

    act(() => textChild.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(textHint);
    act(() => document.dispatchEvent(new Event('scroll')));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(textItem.getAttribute('title')).toBe('Caption native');

    act(() => textChild.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(textHint);
    act(() => window.dispatchEvent(new Event('resize')));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(textItem.getAttribute('title')).toBe('Caption native');

    // Disconnecting a hovered suppressed target clears suppression on transient dismissal.
    zoomHovered = true;
    act(() => zoomChild.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    expect(zoomItem.hasAttribute('title')).toBe(false);
    zoomItem.remove();
    act(() => window.dispatchEvent(new Event('resize')));
    expect(zoomItem.getAttribute('title')).toBe('Zoom · 2.0×');

    // Unmounting clears active suppression and restores native title and accessibility state.
    act(() => {
      shadowZoom.focus();
      shadowZoom.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(shadowZoom.hasAttribute('title')).toBe(false);
    act(() => shadowRoot.render(null));
    expect(shadowZoom.getAttribute('title')).toBe('Shadow Zoom');
    expect(shadowZoom.hasAttribute('aria-label')).toBe(false);
  } finally {
    vi.restoreAllMocks();
    act(() => shadowRoot.unmount());
    shadowHost.remove();
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
