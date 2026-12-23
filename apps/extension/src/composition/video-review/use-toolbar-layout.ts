import { useLayoutEffect, useRef } from 'react';

type ReviewToolbarLayoutOptions = {
  onViewportFoldedChange?: ((folded: boolean) => void) | undefined;
  onInlineClockHiddenChange?: ((hidden: boolean) => void) | undefined;
};

type ToolbarTransportMode = 'full' | 'compact' | 'minimal';

const OCCUPIED_ITEM_SELECTOR = [
  'button',
  'input',
  'select',
  'output',
  '[role="status"]',
  '[role="alert"]',
  '[data-ui="gallery.videoReview.toolbar.separator"]',
  '[data-ui="gallery.videoReview.trackToolHint"]',
  '.review-timeline-selection-actions',
  '.review-playback-clock',
  '.review-result-duration',
  '[data-ui="gallery.videoReview.loopSummary"]',
].join(',');

type OccupiedBounds = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

function getOccupiedBounds(region: HTMLElement): OccupiedBounds | null {
  const items = region.querySelectorAll<HTMLElement>(OCCUPIED_ITEM_SELECTOR);
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  let count = 0;

  for (const item of items) {
    if (item.hidden || item.closest('[hidden]')) continue;
    const rect = item.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.left < left) left = rect.left;
    if (rect.right > right) right = rect.right;
    if (rect.top < top) top = rect.top;
    if (rect.bottom > bottom) bottom = rect.bottom;
    count += 1;
  }

  return count > 0 ? { left, right, top, bottom } : null;
}

function effectivePriority(button: HTMLElement): number {
  const raw = Number(button.dataset['toolbarPriority']);
  // Secondary destination toggles in utilities compact alongside Notes (3), before Export (4) and track tools (5-6).
  if (button.closest('[data-toolbar-utilities]') && raw > 4) return 3;
  return raw;
}

function getActiveElement(node: Node): Element | null {
  const root = node.getRootNode();
  return root instanceof Document || root instanceof ShadowRoot ? root.activeElement : null;
}

/** Keeps transport centered, compacting it before relaxing centering or breaking rows. */
export function useReviewToolbarLayout(options?: ReviewToolbarLayoutOptions) {
  const ref = useRef<HTMLDivElement>(null);
  const onViewportFoldedChangeRef = useRef(options?.onViewportFoldedChange);
  onViewportFoldedChangeRef.current = options?.onViewportFoldedChange;
  const onInlineClockHiddenChangeRef = useRef(options?.onInlineClockHiddenChange);
  onInlineClockHiddenChangeRef.current = options?.onInlineClockHiddenChange;

  useLayoutEffect(() => {
    const toolbar = ref.current;
    if (!toolbar) return;
    const timeline = toolbar.closest<HTMLElement>('[data-ui="gallery.videoReview.timeline"]');
    let mounted = true;
    let lastReportedFolded: boolean | undefined;
    let lastReportedInlineClockHidden: boolean | undefined;

    const getRegions = () =>
      Array.from(
        toolbar.querySelectorAll<HTMLElement>('[data-toolbar-side], [data-toolbar-transport]')
      );

    const syncLabelGhosts = () => {
      for (const span of toolbar.querySelectorAll<HTMLElement>(
        '[data-review-toolbar-label], button.review-command > .review-command-content > span:not([aria-hidden="true"])'
      )) {
        const text = span.textContent ?? '';
        if (span.dataset['labelText'] !== text) span.dataset['labelText'] = text;
      }
    };

    const fits = () => {
      if (toolbar.scrollWidth > toolbar.clientWidth + 1) return false;
      const regions = getRegions();
      const toolbarRect = toolbar.getBoundingClientRect();
      const hasLayoutGeometry = toolbarRect.width > 0;
      const occupiedRegions: Array<OccupiedBounds & { isTransport: boolean }> = [];

      for (const region of regions) {
        if (region.scrollWidth > region.clientWidth + 1) return false;
        if (!hasLayoutGeometry) continue;

        const occupied = getOccupiedBounds(region);
        if (!occupied) continue;

        const box = region.getBoundingClientRect();
        // Catch descendants spilling left (justify-content: center / flex-end) or right out of their cell.
        if (occupied.left < box.left - 0.5 || occupied.right > box.right + 0.5) return false;
        if (occupied.left < toolbarRect.left - 0.5 || occupied.right > toolbarRect.right + 0.5)
          return false;

        occupiedRegions.push({
          isTransport: region.hasAttribute('data-toolbar-transport'),
          ...occupied,
        });
      }

      // Check same-row horizontal clearance between visible sides and transport.
      for (let i = 0; i < occupiedRegions.length; i += 1) {
        for (let j = i + 1; j < occupiedRegions.length; j += 1) {
          const a = occupiedRegions[i]!;
          const b = occupiedRegions[j]!;
          const verticalOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (verticalOverlap <= 4) continue;
          const minGutter = a.isTransport || b.isTransport ? 4 : 3.5;
          const horizontalGap = Math.max(b.left - a.right, a.left - b.right);
          if (horizontalGap < minGutter - 0.5) return false;
        }
      }

      return true;
    };

    const updateAutosaveDivider = () => {
      // Measure without the divider so its own width cannot oscillate the spacing decision.
      delete toolbar.dataset['autosaveDivider'];
      const autosave = toolbar.querySelector<HTMLElement>('[data-ui="autosave-control"]');
      if (!autosave) return;
      const autosaveRect = autosave.getBoundingClientRect();
      if (autosaveRect.width <= 0) return;
      const folded = toolbar.dataset['viewportFolded'] === 'true';
      if (folded) return;
      const nextTarget =
        toolbar.querySelector<HTMLElement>(
          '[data-toolbar-viewport] button, [data-toolbar-viewport] input[type="range"]'
        ) ??
        toolbar.querySelector<HTMLElement>('[data-toolbar-side="trailing"] input[type="range"]');
      if (!nextTarget) return;
      const nextRect = nextTarget.getBoundingClientRect();
      if (nextRect.left - autosaveRect.right < 24 && nextRect.left >= autosaveRect.right - 2) {
        toolbar.dataset['autosaveDivider'] = 'shown';
      }
    };

    const setViewportFolded = (folded: boolean) => {
      if (folded) toolbar.dataset['viewportFolded'] = 'true';
      else delete toolbar.dataset['viewportFolded'];
    };

    const setTransportMode = (mode: ToolbarTransportMode) => {
      if (mode === 'full') delete toolbar.dataset['transport'];
      else toolbar.dataset['transport'] = mode;
    };

    const measure = () => {
      if (!mounted) return;
      // Preserve representation while the viewport popover is open; re-evaluate after dismissal.
      if (toolbar.dataset['viewportMenuOpen'] === 'true') return;

      const previousFolded = toolbar.dataset['viewportFolded'] === 'true';
      const inlineViewport = toolbar.querySelector<HTMLElement>('[data-toolbar-viewport]');
      const viewportTrigger = toolbar.querySelector<HTMLElement>('[data-toolbar-viewport-trigger]');
      const playToggle = toolbar.querySelector<HTMLElement>('[data-play-toggle]');
      const activeBefore = getActiveElement(toolbar);
      const focusedInline = !!(activeBefore && inlineViewport?.contains(activeBefore));
      const focusedTrigger = !!(activeBefore && viewportTrigger?.contains(activeBefore));
      const focusedTransportNav = !!(
        activeBefore instanceof Element && activeBefore.closest('[data-transport-nav]')
      );

      syncLabelGhosts();

      const buttons = Array.from(toolbar.querySelectorAll<HTMLElement>('[data-toolbar-priority]'));
      const priorities = [...new Set(buttons.map(effectivePriority))].sort((a, b) => a - b);
      const canFoldViewport = !!toolbar.querySelector('[data-toolbar-viewport-trigger]');
      const hasTrackTools = !!toolbar.querySelector('[data-review-track-tool]');
      const hasTransportNav = !!toolbar.querySelector('[data-transport-nav]');
      const hasTransportClock = !!toolbar.querySelector('[data-transport-clock]');
      const hasLoop = !!toolbar.querySelector('[data-ui="gallery.videoReview.loopSummary"]');

      const resetCaptions = () => {
        buttons.forEach((button) => delete button.dataset['captionHidden']);
      };

      const compactCaptions = (minPriority: number, maxPriority: number): boolean => {
        if (fits()) return true;
        const range = priorities.filter((p) => p >= minPriority && p <= maxPriority);
        for (const priority of range) {
          buttons
            .filter((button) => effectivePriority(button) === priority)
            .forEach((button) => {
              button.dataset['captionHidden'] = '';
            });
          if (fits()) return true;
        }
        return false;
      };

      const fitWithFold = (folded: boolean, allowToolCaptionCollapse: boolean): boolean => {
        setViewportFolded(folded);
        delete toolbar.dataset['compactTools'];
        resetCaptions();
        updateAutosaveDivider();
        // 1. Full captions, then compact destination captions (Notes=3, Export=4).
        if (compactCaptions(-Infinity, 4)) return true;
        // 2. Tighten track tool chrome before hiding track tool captions.
        if (hasTrackTools) {
          toolbar.dataset['compactTools'] = '';
          if (fits()) return true;
        }
        // 3. Only strip remaining tool captions (5, 6+) when allowed for this pass.
        return allowToolCaptionCollapse ? compactCaptions(5, Infinity) : false;
      };

      const fitLayout = (): boolean => {
        if (!canFoldViewport) return fitWithFold(false, true);
        // Fold viewport before stripping track tool captions whenever folding creates sufficient room.
        if (fitWithFold(false, false)) return true;
        if (fitWithFold(true, false)) return true;
        if (fitWithFold(false, true)) return true;
        return fitWithFold(true, true);
      };

      // Stage 1: balanced (centered full transport).
      toolbar.dataset['layout'] = 'balanced';
      setTransportMode('full');
      let fitted = fitLayout();

      // Keep time beside Play. Give the actions a second row before dropping controls.
      if (!fitted && (hasTransportClock || hasLoop)) {
        toolbar.dataset['layout'] = 'two-row';
        fitted = fitLayout();
        if (!fitted) toolbar.dataset['layout'] = 'balanced';
      }

      if (!fitted && hasTransportClock) {
        setTransportMode('compact');
        fitted = fitLayout();
      }
      if (!fitted && hasTransportNav && !hasLoop) {
        setTransportMode('minimal');
        fitted = fitLayout();
      }

      // Relax exact centering only if the balanced row still cannot fit.
      // A loop readout stays beside Play in every mode. A compact transport
      // would center the pair instead of Play, so keep the full transport.
      if (!fitted && !hasLoop) {
        toolbar.dataset['layout'] = 'single-row';
        fitted = fitLayout();
      }

      // Stage 3: two-row (centered full transport on row 1, leading + trailing on row 2).
      if (!fitted && !hasTransportClock && !hasLoop) {
        toolbar.dataset['layout'] = 'two-row';
        setTransportMode('full');
        fitted = fitLayout();
      }

      // Stage 4: stacked narrow fallback when two-row still overflows.
      if (!fitted) {
        toolbar.dataset['layout'] = 'stacked';
        setTransportMode('full');
        setViewportFolded(false);
        delete toolbar.dataset['compactTools'];
        updateAutosaveDivider();
      }

      // Publish only the settled mode. Measuring intermediate layouts must not resize the lanes.
      if (timeline && timeline.dataset['toolbarLayout'] !== toolbar.dataset['layout'])
        timeline.dataset['toolbarLayout'] = toolbar.dataset['layout'];
      const hidden = buttons.filter(
        (button) => button.dataset['captionHidden'] !== undefined
      ).length;
      toolbar.dataset['labels'] =
        hidden === 0 ? 'shown' : hidden === buttons.length ? 'hidden' : 'partial';

      const finalTransport = toolbar.dataset['transport'];
      if (
        focusedTransportNav &&
        finalTransport === 'minimal' &&
        playToggle &&
        !playToggle.hasAttribute('disabled')
      ) {
        playToggle.focus({ preventScroll: true });
      }

      const finalFolded = toolbar.dataset['viewportFolded'] === 'true';
      if (finalFolded !== previousFolded) {
        if (finalFolded && focusedInline) {
          viewportTrigger
            ?.querySelector<HTMLElement>('button:not(:disabled)')
            ?.focus({ preventScroll: true });
        } else if (!finalFolded && focusedTrigger) {
          const inlineTarget =
            inlineViewport?.querySelector<HTMLElement>('input[type="range"]:not(:disabled)') ??
            inlineViewport?.querySelector<HTMLElement>('button:not(:disabled)');
          inlineTarget?.focus({ preventScroll: true });
        }
      } else if (
        (focusedInline || focusedTrigger) &&
        activeBefore instanceof HTMLElement &&
        activeBefore.isConnected &&
        getActiveElement(toolbar) !== activeBefore
      ) {
        activeBefore.focus({ preventScroll: true });
      }
      if (finalFolded !== lastReportedFolded) {
        lastReportedFolded = finalFolded;
        onViewportFoldedChangeRef.current?.(finalFolded);
      }
      const finalInlineClockHidden = finalTransport !== undefined && hasTransportClock;
      if (finalInlineClockHidden !== lastReportedInlineClockHidden) {
        lastReportedInlineClockHidden = finalInlineClockHidden;
        onInlineClockHiddenChangeRef.current?.(finalInlineClockHidden);
      }
    };

    let frame = 0;
    const schedule = () => {
      if (frame || !mounted) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };

    measure();

    const observedWidths = new Map<Element, number>();
    const resize = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const width = entry.contentRect.width;
        if (width === observedWidths.get(entry.target)) continue;
        observedWidths.set(entry.target, width);
        changed = true;
      }
      if (changed) schedule();
    });
    // Side widths are measured output; available width and transport content are independent inputs.
    resize.observe(toolbar);
    const transport = toolbar.querySelector('[data-toolbar-transport]');
    if (transport) resize.observe(transport);

    const content = new MutationObserver((changes) => {
      if (
        changes.some((change) => {
          const target =
            change.target instanceof Element ? change.target : change.target.parentElement;
          // Switching in either direction changes the width of the selection area.
          if (change.type === 'attributes') return true;
          // Contextual commands and the selection count change the intrinsic width.
          if (target?.closest('.review-timeline-selection-actions') && !target.closest('svg'))
            return (
              change.type === 'childList' ||
              !!target.closest('[data-review-toolbar-label], .review-selection-count')
            );
          if (
            !target ||
            target.closest(
              [
                'svg,.review-timeline-selection-actions',
                '[data-ui="gallery.videoReview.noteHistoryTools"]',
              ].join(',')
            )
          )
            return false;
          if (target.closest('[data-toolbar-transport]')) {
            if (change.type === 'characterData')
              return !!target.closest(
                '[data-ui="gallery.videoReview.loopSummary"],.review-result-duration'
              );
            return [...change.addedNodes, ...change.removedNodes].some(
              (node) =>
                node instanceof Element &&
                (node.matches(OCCUPIED_ITEM_SELECTOR) ||
                  !!node.querySelector(OCCUPIED_ITEM_SELECTOR))
            );
          }
          if (change.type === 'characterData')
            return !!target.closest('[data-review-toolbar-label]');
          return [...change.addedNodes, ...change.removedNodes].some(
            (node) =>
              node instanceof Element &&
              (node.matches('button,[data-review-toolbar-label]') ||
                !!node.querySelector('button,[data-review-toolbar-label]'))
          );
        })
      )
        schedule();
    });
    content.observe(toolbar, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-video-context'],
    });

    const menuState = new MutationObserver(() => {
      if (toolbar.dataset['viewportMenuOpen'] !== 'true') schedule();
    });
    menuState.observe(toolbar, { attributes: true, attributeFilter: ['data-viewport-menu-open'] });

    void document.fonts?.ready.then(schedule);
    return () => {
      mounted = false;
      if (timeline) delete timeline.dataset['toolbarLayout'];
      cancelAnimationFrame(frame);
      resize.disconnect();
      content.disconnect();
      menuState.disconnect();
    };
  }, []);

  return ref;
}
