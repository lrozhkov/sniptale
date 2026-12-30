// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ReviewAnnotation, ReviewEdit } from '../../features/video/review/types';
import { translate } from '../../platform/i18n';
import { InteractionContext } from '../../ui/native-hints/interaction';
import { ReviewCommentMarkers } from './timeline-comment-markers';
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
          <section
            data-ui="gallery.videoReview.timeline"
            title="Timeline"
            data-review-track="text"
            data-review-track-content=""
          >
            <ReviewTimelineHints />
            <button title="Native" aria-describedby="existing" data-review-hint={hint}>
              Text
            </button>
          </section>
        </dialog>
      )
    );
    const button = host.querySelector('button')!;
    button.style.setProperty('anchor-name', '--existing-anchor');
    const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    const over = () =>
      act(() => button.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    over();
    act(() => vi.advanceTimersByTime(499));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    const tooltip = host.querySelector('[role="tooltip"]')!;
    expect(tooltip.textContent).toBe(hint);
    expect(measure).not.toHaveBeenCalled();
    const anchorName = (tooltip as HTMLElement).style.getPropertyValue('position-anchor');
    expect(anchorName).toMatch(/^--review-timeline-hint-/);
    expect(button.style.getPropertyValue('anchor-name')).toBe(`--existing-anchor, ${anchorName}`);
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
    expect(button.style.getPropertyValue('anchor-name')).toBe('--existing-anchor');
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
    vi.restoreAllMocks();
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('uses the active video preferences and first chord without changing the accessible name', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const draw = (keys: boolean, details: boolean) =>
    act(() =>
      root.render(
        <InteractionContext.Provider
          value={{
            preferences: { hand: true, details: !details, keys: !keys, video: { keys, details } },
            readOnly: false,
            status: 'ready',
            change: vi.fn(),
            retry: vi.fn(),
          }}
        >
          <dialog open>
            <section data-ui="gallery.videoReview.timeline">
              <ReviewTimelineHints />
              <button
                aria-label="Duplicate"
                title="Duplicate"
                aria-keyshortcuts="Control+D"
                aria-describedby="existing"
                data-hint-description="Make an independent copy"
              >
                <svg aria-hidden="true" />
              </button>
            </section>
          </dialog>
        </InteractionContext.Provider>
      )
    );
  const keycaps = () => [...host.querySelectorAll('kbd')].map((cap) => cap.textContent);
  try {
    draw(true, false);
    const command = host.querySelector('button')!;
    act(() => command.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    const tip = host.querySelector('[role="tooltip"]')!;
    expect(tip.querySelector('.review-hint-heading > span')?.textContent).toBe('Duplicate');
    expect(keycaps()).toEqual(['Ctrl', 'D']);
    expect(command.getAttribute('aria-describedby')).toBe('existing');
    expect(tip.querySelector('.review-hint-description')).toBeNull();

    draw(false, true);
    expect(keycaps()).toEqual([]);
    const description = tip.querySelector('.review-hint-description')!;
    expect(description.textContent).toBe('Make an independent copy');
    expect(command.getAttribute('aria-describedby')).toBe('existing ' + description.id);
    expect(command.getAttribute('aria-keyshortcuts')).toBe('Control+D');
    draw(true, true);
    await act(async () => command.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown'));
    expect(keycaps()).toEqual(['Alt', '↑']);
    command.setAttribute('aria-describedby', 'other existing ' + description.id);
    draw(false, false);
    expect(tip.textContent).toBe('Duplicate');
    expect(command.getAttribute('aria-describedby')).toBe('other existing');
    draw(true, false);
    await act(async () => {
      command.setAttribute('aria-disabled', 'true');
      command.setAttribute('data-hint-description', 'Select a clip first');
    });
    expect(keycaps()).toEqual([]);
    expect(tip.querySelector('.review-hint-description')?.textContent).toBe('Select a clip first');
    expect(command.getAttribute('aria-label')).toBe('Duplicate');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => command.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(command.getAttribute('aria-describedby')).toBe('other existing');
    expect(command.title).toBe('Duplicate');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('delays commands, warms only shown neighbors and keeps a hovered hint open across the gap', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const tip = () => host.querySelector('[role="tooltip"]');
  const over = (node: Element) =>
    act(() => node.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
  const out = (node: Element) =>
    act(() => node.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  try {
    act(() =>
      root.render(
        <dialog open>
          <section data-ui="gallery.videoReview.timeline">
            <ReviewTimelineHints />
            <div data-ui="gallery.videoReview.toolbar">
              <button
                title="Pointer"
                aria-label="Pointer"
                aria-keyshortcuts="V"
                data-caption-hidden=""
              >
                <span data-review-toolbar-label="">Pointer</span>
              </button>
              <button title="Cut" aria-label="Cut" aria-keyshortcuts="C" />
              <button title="Notes" aria-label="Notes">
                Notes
              </button>
            </div>
          </section>
        </dialog>
      )
    );
    const [pointer, cut, notes] = host.querySelectorAll('button');
    over(pointer!);
    wait(599);
    expect(tip()).toBeNull();
    wait(1);
    expect(tip()?.querySelector('kbd')?.textContent).toBe('V');
    over(cut!);
    wait(249);
    expect(tip()).toBeNull();
    wait(1);
    expect(tip()?.querySelector('kbd')?.textContent).toBe('C');
    out(cut!);
    wait(139);
    over(tip()!);
    wait(501);
    expect(tip()).not.toBeNull();
    out(tip()!);
    wait(139);
    expect(tip()).not.toBeNull();
    wait(1);
    expect(tip()).toBeNull();
    over(pointer!);
    wait(599);
    expect(tip()).toBeNull();
    wait(1);
    expect(tip()?.querySelector('kbd')?.textContent).toBe('V');
    act(() => pointer!.click());
    expect(tip()).toBeNull();
    over(notes!);
    wait(600);
    expect(tip()).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('shows a track name only when clipped or hidden by the compact list', () => {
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
            <button data-review-track-select data-review-hint="Video">
              <span className="review-track-label-slot" style={{ overflowX: 'hidden' }}>
                <span data-track-label>Video</span>
              </span>
            </button>
          </section>
        </dialog>
      )
    );
    const button = host.querySelector('button')!;
    const slot = button.querySelector('span')!;
    Object.defineProperty(slot, 'scrollWidth', { value: 60 });
    let width = 60;
    Object.defineProperty(slot, 'clientWidth', { get: () => width });
    const hover = () => {
      act(() => button.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
      act(() => vi.advanceTimersByTime(500));
      const text = host.querySelector('[role="tooltip"]')?.textContent;
      act(() => button.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
      act(() => vi.advanceTimersByTime(150));
      return text;
    };
    expect(hover()).toBeUndefined();
    width = 25;
    expect(hover()).toBe('Video');
    width = 60;
    button.parentElement!.dataset['reviewTrackListCompact'] = 'true';
    expect(hover()).toBe('Video');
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
              <button
                data-test="toolbar-btn"
                data-caption-hidden=""
                aria-label="Zoom"
                title="Zoom"
                aria-keyshortcuts="1"
              >
                <span data-review-toolbar-label aria-hidden="true">
                  Zoom
                </span>
              </button>
            </div>
            <div data-ui="gallery.videoReview.timePlane" title="Space occupied">
              <div data-review-track="zoom">
                <div data-ui="gallery.videoReview.trackHeader">
                  <button data-test="header-btn" aria-label="Hide Focus" data-review-hint="Hide">
                    <svg aria-hidden="true" />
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
                  <div data-review-clip-target>
                    <button data-test="grip" data-edge="end" title="Shift to stretch" />
                  </div>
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

    const grip = byTest('grip');
    act(() => grip.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Shift to stretch');
    act(() => grip.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));

    // Toolbar tooltip opens, then moving onto a suppressed lane item clears it immediately.
    act(() => toolbarBtn.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('.review-hint-heading > span')?.textContent).toBe('Zoom');
    expect(host.querySelector('[role="tooltip"] kbd')?.textContent).toBe('1');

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
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Hide');
    expect(host.querySelector<HTMLElement>('[role="tooltip"]')?.style.pointerEvents).toBe('none');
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
              <button
                data-test="toolbar-btn"
                data-caption-hidden=""
                aria-label="Zoom"
                title="Zoom"
                aria-keyshortcuts="1"
              >
                <span data-review-toolbar-label aria-hidden="true">
                  Zoom
                </span>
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
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('.review-hint-heading > span')?.textContent).toBe('Zoom');
    expect(host.querySelector('[role="tooltip"] kbd')?.textContent).toBe('1');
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

it('hides redundant toolbar hints and keeps hints for compact, clipped, and status controls', async () => {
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
            <div data-ui="gallery.videoReview.toolbar">
              <button
                data-test="visible-cut"
                aria-label="Cut mode"
                title="Cut from the playhead (C)."
                aria-keyshortcuts="1"
              >
                <span data-review-toolbar-label aria-hidden="true">
                  Cut
                </span>
              </button>
              <button data-test="responsive-notes" aria-label="Notes" title="Notes">
                <span data-review-toolbar-label aria-hidden="true">
                  Notes
                </span>
              </button>
              <button
                data-test="clipped-freeze"
                aria-label="Freeze frame"
                title="Freeze frame"
                aria-keyshortcuts="4"
                style={{ overflowX: 'hidden' }}
              >
                <span>Freeze frame</span>
              </button>
              <button data-test="icon-play" aria-label="Play" title="Play">
                <svg aria-hidden="true" />
              </button>
              <div className="review-timeline-selection-actions">
                <button
                  data-test="selection-duplicate"
                  aria-label="Duplicate"
                  title="Duplicate"
                  aria-keyshortcuts="Control+D"
                >
                  <span style={{ fontSize: '0px' }}>Duplicate</span>
                </button>
              </div>
              <button
                data-test="disabled-reason"
                aria-disabled="true"
                aria-label="Volume"
                title="This range is already occupied on this track."
              >
                <span data-review-toolbar-label aria-hidden="true">
                  Volume
                </span>
              </button>
              <button
                data-test="disabled-redundant"
                aria-disabled="true"
                aria-label="Add point here"
                title="Add point here"
              >
                <span data-review-toolbar-label aria-hidden="true">
                  Add point here
                </span>
              </button>
              <button
                data-test="suppressed-advanced"
                data-suppressed-advanced="true"
                aria-label="Advanced editing"
                title="Some advanced edits are hidden in basic mode."
              >
                <span data-review-toolbar-label aria-hidden="true">
                  Advanced editing
                </span>
              </button>
              <button data-test="speed-select" aria-haspopup="listbox" aria-label="Interval speed">
                2×
              </button>
              <span data-test="toolbar-alert" role="alert" title="Catalog failed to load">
                Catalog failed
              </span>
            </div>
          </section>
        </dialog>
      )
    );

    const byTest = (name: string) => host.querySelector<HTMLElement>(`[data-test="${name}"]`)!;
    const cut = byTest('visible-cut');
    const notes = byTest('responsive-notes');
    const freeze = byTest('clipped-freeze');
    const play = byTest('icon-play');
    const duplicate = byTest('selection-duplicate');
    const disabledReason = byTest('disabled-reason');
    const disabledRedundant = byTest('disabled-redundant');
    const suppressedAdvanced = byTest('suppressed-advanced');
    const speedSelect = byTest('speed-select');
    const toolbarAlert = byTest('toolbar-alert');

    // Full visible label with shortcut badge suppresses both tooltip and native title on hover, click, and focus.
    act(() => cut.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(cut.hasAttribute('title')).toBe(false);
    expect(cut.getAttribute('aria-label')).toBe('Cut mode');
    expect(cut.getAttribute('aria-keyshortcuts')).toBe('1');
    act(() => cut.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    act(() => window.dispatchEvent(new MouseEvent('pointerup')));
    expect(cut.hasAttribute('title')).toBe(false);
    act(() =>
      cut.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: null }))
    );
    expect(cut.getAttribute('title')).toBe('Cut from the playhead (C).');

    act(() => {
      cut.focus();
      cut.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(cut.hasAttribute('title')).toBe(false);
    act(() => {
      cut.blur();
      cut.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    });
    expect(cut.getAttribute('title')).toBe('Cut from the playhead (C).');

    // Same physical button across compaction <-> expansion updates suppression dynamically.
    act(() => notes.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(notes.hasAttribute('title')).toBe(false);
    await act(async () => {
      notes.setAttribute('data-caption-hidden', '');
    });
    expect(notes.getAttribute('title')).toBe('Notes');
    act(() => notes.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Notes');
    await act(async () => {
      notes.removeAttribute('data-caption-hidden');
    });
    expect(host.querySelector('[role="tooltip"]')).toBeNull();

    // Keyboard focus follows same-button compaction in both directions without re-entry.
    act(() => {
      notes.focus();
      notes.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(notes.hasAttribute('title')).toBe(false);
    await act(async () => {
      notes.setAttribute('data-caption-hidden', '');
    });
    expect(notes.hasAttribute('title')).toBe(false);
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Notes');
    await act(async () => {
      notes.removeAttribute('data-caption-hidden');
    });
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(notes.hasAttribute('title')).toBe(false);
    expect(notes.getAttribute('aria-label')).toBe('Notes');
    act(() => {
      notes.blur();
      notes.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    });
    expect(notes.getAttribute('title')).toBe('Notes');

    // A live compacted hint adopts a new disabled reason, then re-suppresses once redundant again.
    notes.setAttribute('data-caption-hidden', '');
    act(() => notes.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Notes');
    await act(async () => {
      notes.setAttribute('title', 'This range is already occupied on this track.');
      notes.setAttribute('aria-disabled', 'true');
    });
    expect(host.querySelector('.review-hint-heading')?.textContent).toBe('Notes');
    expect(host.querySelector('.review-hint-description')?.textContent).toBe(
      'This range is already occupied on this track.'
    );
    expect(notes.hasAttribute('title')).toBe(false);
    await act(async () => {
      notes.setAttribute('title', 'Notes');
      notes.removeAttribute('aria-disabled');
      notes.removeAttribute('data-caption-hidden');
    });
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(notes.getAttribute('title')).toBe('Notes');
    expect(notes.getAttribute('aria-label')).toBe('Notes');

    // Clipped label keeps hint discoverable and suppresses once unclipped.
    let freezeScrollWidth = 120;
    Object.defineProperty(freeze, 'clientWidth', { configurable: true, get: () => 60 });
    Object.defineProperty(freeze, 'scrollWidth', {
      configurable: true,
      get: () => freezeScrollWidth,
    });
    act(() => freeze.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Freeze frame');
    expect(host.querySelector('kbd')).toBeNull();
    act(() =>
      freeze.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: null }))
    );
    act(() => vi.advanceTimersByTime(150));

    freezeScrollWidth = 60;
    act(() => freeze.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(freeze.hasAttribute('title')).toBe(false);
    act(() =>
      freeze.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: null }))
    );

    // Icon-only transport and selection-action buttons keep hints and shortcut formatting.
    act(() => play.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Play');
    act(() =>
      play.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: null }))
    );
    act(() => vi.advanceTimersByTime(150));

    vi.spyOn(duplicate, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 200, 32, 32));
    act(() => duplicate.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('.review-hint-heading > span')?.textContent).toBe('Duplicate');
    expect([...host.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual(['Ctrl', 'D']);
    const actionHint = host.querySelector<HTMLElement>('[role="tooltip"]')!;
    // The test DOM has zero-size hints. Placement must already be set on mount.
    expect(actionHint.style.left).toBe('116px');
    expect(actionHint.style.top).toBe('194px');
    act(() =>
      duplicate.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: null }))
    );
    act(() => vi.advanceTimersByTime(150));

    // Distinct disabled placement reason, suppressed-advanced status, listbox field name, and alerts stay discoverable.
    act(() => disabledReason.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(
      'This range is already occupied on this track.'
    );
    act(() =>
      disabledReason.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: null })
      )
    );
    act(() => vi.advanceTimersByTime(150));

    act(() => disabledRedundant.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(disabledRedundant.hasAttribute('title')).toBe(false);
    act(() =>
      disabledRedundant.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: null })
      )
    );

    act(() => suppressedAdvanced.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Some advanced edits are hidden in basic mode.'
    );
    act(() =>
      suppressedAdvanced.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: null })
      )
    );
    act(() => vi.advanceTimersByTime(150));

    act(() => speedSelect.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Interval speed');
    act(() =>
      speedSelect.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: null })
      )
    );
    act(() => vi.advanceTimersByTime(150));

    act(() => toolbarAlert.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Catalog failed to load');
  } finally {
    vi.restoreAllMocks();
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('keeps a clicked toolbar action dismissed across icon replacement until pointer exit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (playing: boolean) =>
    root.render(
      <dialog open>
        <section data-ui="gallery.videoReview.timeline">
          <ReviewTimelineHints />
          <div data-ui="gallery.videoReview.toolbar">
            <button title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'}>
              <span key={String(playing)} aria-hidden="true" />
            </button>
          </div>
        </section>
      </dialog>
    );
  try {
    act(() => render(false));
    const button = host.querySelector('button')!;
    const icon = button.firstElementChild!;
    act(() => icon.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Play');
    act(() => icon.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    act(() => window.dispatchEvent(new MouseEvent('pointerup')));
    act(() => icon.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
    await act(async () => render(true));
    expect(button.firstElementChild).not.toBe(icon);
    act(() =>
      button.firstElementChild!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    );
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    expect(button.hasAttribute('title')).toBe(false);
    expect(button.getAttribute('aria-label')).toBe('Pause');
    act(() => button.dispatchEvent(new MouseEvent('pointerleave')));
    expect(button.getAttribute('title')).toBe('Pause');
    act(() => button.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Pause');
    act(() => button.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
    act(() => vi.advanceTimersByTime(150));
    act(() => button.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Pause');

    // A keyboard user can leave and return to the action without moving the pointer.
    const originalMatches = button.matches.bind(button);
    let keyboardVisible = false;
    vi.spyOn(button, 'matches').mockImplementation((selector) =>
      selector === ':hover'
        ? true
        : selector === ':focus-visible'
          ? keyboardVisible
          : originalMatches(selector)
    );
    const outside = document.createElement('button');
    host.querySelector('dialog')!.append(outside);
    act(() => button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    act(() => button.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    act(() => window.dispatchEvent(new MouseEvent('pointerup')));
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    act(() =>
      button.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }))
    );
    keyboardVisible = true;
    act(() =>
      button.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: outside }))
    );
    act(() => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="tooltip"]')?.textContent).toBe('Pause');
  } finally {
    vi.restoreAllMocks();
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it(
  'shows multiline timeline hints for point, range, and grouped task markers' +
    ' while keeping other source items suppressed',
  () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('PointerEvent', MouseEvent);
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const annotations: ReviewAnnotation[] = [
      {
        id: 'pt-1',
        text: 'Check header\nVerify spacing',
        anchor: { kind: 'point', time: 2 },
      },
      {
        id: 'rg-1',
        text: 'Trim intro\nKeep audio tail',
        anchor: { kind: 'range', start: 4, end: 8 },
      },
      {
        id: 'grp-1',
        text: 'First note\nLine two',
        anchor: { kind: 'point', time: 12 },
      },
      {
        id: 'grp-2',
        text: 'Second note',
        anchor: { kind: 'point', time: 12 },
      },
    ];
    const edits: ReviewEdit[] = [
      {
        id: 'cut-1',
        kind: 'cut',
        requestedStart: 5,
        requestedEnd: 7,
        start: 5,
        end: 7,
      },
    ];
    const commentLabel = translate('gallery.videoReview.commentText');
    const cutOverlapHint = translate('gallery.videoReview.cutOverlapHint');
    const expectedPointHint = reviewTimelineHint('', 2, undefined, 'Check header\nVerify spacing');
    const expectedRangeHint = reviewTimelineHint(
      '',
      4,
      8,
      `Trim intro\nKeep audio tail\n${cutOverlapHint}`
    );
    const expectedGroupHint = reviewTimelineHint(
      '',
      12,
      undefined,
      '1. First note\nLine two\n2. Second note'
    );
    try {
      act(() =>
        root.render(
          <dialog open>
            <section data-ui="gallery.videoReview.timeline">
              <ReviewTimelineHints />
              <div data-ui="gallery.videoReview.timePlane">
                <div data-review-track="source">
                  <div data-review-track-content>
                    <div data-ui="gallery.videoReview.sourceLane">
                      <div
                        data-test="source-cut"
                        role="button"
                        tabIndex={0}
                        title="Cut · 0:05 – 0:07"
                      >
                        <span data-test="source-cut-label">Cut</span>
                      </div>
                      <ReviewCommentMarkers
                        annotations={annotations}
                        duration={20}
                        edits={edits}
                        onComment={vi.fn()}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </dialog>
        )
      );

      const pointMarker = host.querySelector<HTMLButtonElement>(
        'button[data-review-markers=\'["pt-1"]\']'
      )!;
      const rangeMarker = host.querySelector<HTMLButtonElement>(
        'button[data-review-markers=\'["rg-1"]\']'
      )!;
      const groupMarker = host.querySelector<HTMLButtonElement>(
        'button[data-review-markers=\'["grp-1","grp-2"]\']'
      )!;
      const sourceCut = host.querySelector<HTMLElement>('[data-test="source-cut"]')!;
      const sourceCutLabel = host.querySelector<HTMLElement>('[data-test="source-cut-label"]')!;

      const pointContent = pointMarker.querySelector('.review-task-marker-content')!;
      const pointNativeTitle = pointMarker.getAttribute('title');
      act(() => pointContent.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
      act(() => vi.advanceTimersByTime(499));
      expect(host.querySelector('[role="tooltip"]')).toBeNull();
      act(() => vi.advanceTimersByTime(1));
      const pointTooltip = host.querySelector<HTMLElement>('[role="tooltip"]')!;
      expect(pointTooltip.className).toBe('review-timeline-hint');
      expect(pointTooltip.textContent).toBe(expectedPointHint);
      expect(pointTooltip.textContent).not.toContain(commentLabel);
      expect(pointMarker.getAttribute('aria-label')).toContain(commentLabel);
      expect(pointTooltip.style.getPropertyValue('position-anchor')).toMatch(
        /^--review-timeline-hint-/
      );
      expect(pointMarker.hasAttribute('title')).toBe(false);
      expect(pointMarker.getAttribute('aria-describedby')).toContain(pointTooltip.id);

      act(() =>
        pointContent.dispatchEvent(
          new MouseEvent('pointerout', { bubbles: true, relatedTarget: null })
        )
      );
      act(() => vi.advanceTimersByTime(150));
      expect(host.querySelector('[role="tooltip"]')).toBeNull();
      expect(pointMarker.getAttribute('title')).toBe(pointNativeTitle);

      // Range marker hover shows multiline text and cut overlap hint; moving to a source cut suppresses the cut.
      const rangeHit = rangeMarker.querySelector('.review-task-marker-hit')!;
      const rangeNativeTitle = rangeMarker.getAttribute('title');
      act(() => rangeHit.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
      act(() => vi.advanceTimersByTime(500));
      expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(expectedRangeHint);
      expect(rangeMarker.hasAttribute('title')).toBe(false);

      act(() =>
        rangeHit.dispatchEvent(
          new MouseEvent('pointerout', { bubbles: true, relatedTarget: sourceCutLabel })
        )
      );
      act(() => sourceCutLabel.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
      expect(host.querySelector('[role="tooltip"]')).toBeNull();
      expect(rangeMarker.getAttribute('title')).toBe(rangeNativeTitle);
      expect(sourceCut.hasAttribute('title')).toBe(false);
      expect(sourceCut.getAttribute('aria-label')).toBe('Cut · 0:05 – 0:07');
      act(() => vi.advanceTimersByTime(1000));
      expect(host.querySelector('[role="tooltip"]')).toBeNull();
      act(() =>
        sourceCutLabel.dispatchEvent(
          new MouseEvent('pointerout', { bubbles: true, relatedTarget: null })
        )
      );
      expect(sourceCut.getAttribute('title')).toBe('Cut · 0:05 – 0:07');
      expect(sourceCut.hasAttribute('aria-label')).toBe(false);

      // Grouped marker hover shows numbered multiline items and dismisses on Escape.
      const groupCount = groupMarker.querySelector('.review-task-marker-count')!;
      const groupNativeTitle = groupMarker.getAttribute('title');
      act(() => groupCount.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
      act(() => vi.advanceTimersByTime(500));
      expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(expectedGroupHint);
      expect(groupMarker.hasAttribute('title')).toBe(false);
      act(() =>
        groupMarker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      );
      expect(host.querySelector('[role="tooltip"]')).toBeNull();
      expect(groupMarker.getAttribute('title')).toBe(groupNativeTitle);

      // Keyboard focus on a task marker also uses the shared timeline hint.
      act(() => pointMarker.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
      act(() => vi.advanceTimersByTime(500));
      expect(host.querySelector('[role="tooltip"]')?.textContent).toBe(expectedPointHint);
      act(() =>
        pointMarker.dispatchEvent(
          new FocusEvent('focusout', { bubbles: true, relatedTarget: null })
        )
      );
      act(() => vi.advanceTimersByTime(150));
      expect(host.querySelector('[role="tooltip"]')).toBeNull();
      expect(pointMarker.getAttribute('title')).toBe(pointNativeTitle);

      // Shared subtitle tooltip styles preserve multiline text and wrapping.
      const css = readFileSync(
        resolve(process.cwd(), 'apps/extension/src/composition/video-review/timeline-hints.css'),
        'utf8'
      );
      expect(css).toContain('white-space: pre-wrap;');
      expect(css).toContain('overflow-wrap: anywhere;');
    } finally {
      vi.restoreAllMocks();
      act(() => root.unmount());
      host.remove();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  }
);
