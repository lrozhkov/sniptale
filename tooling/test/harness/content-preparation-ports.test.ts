// @vitest-environment jsdom
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  browserAnnotationSession,
  createBrowserAnnotationTargetEvidence,
} from '../../../apps/extension/src/content/parser/page-preparation/annotations';
import { PREPARATION_SURFACE_RESIZE } from '../../../apps/extension/src/workflows/page-preparation';
import {
  createContentPreparationPorts,
  parseInitialWorkingMode,
  seedFixtureAnnotations,
} from './content-preparation-ports';

afterEach(() => {
  browserAnnotationSession.resetForDocument();
  document.body.innerHTML = '';
  Reflect.deleteProperty(window, '__sniptaleContentSandbox');
});

describe('content-preparation-ports', () => {
  it('parses valid initial working modes and ignores unknown values', () => {
    expect(parseInitialWorkingMode('?mode=highlighter')).toBe('highlighter');
    expect(parseInitialWorkingMode('?mode=drawing')).toBe('drawing');
    expect(parseInitialWorkingMode('?mode=quick-edit')).toBe('quick-edit');
    expect(parseInitialWorkingMode('?mode=design-review')).toBe('design-review');
    expect(parseInitialWorkingMode('?mode=unknown')).toBeNull();
    expect(parseInitialWorkingMode('')).toBeNull();
  });

  it('accepts only elements inside the fixture container and mutates fixture viewport', async () => {
    const fixture = document.createElement('div');
    const inside = document.createElement('button');
    fixture.append(inside);
    const outside = document.createElement('div');
    document.body.append(fixture, outside);

    const onViewportMutated = vi.fn();
    const { ports, dispose } = createContentPreparationPorts({
      getFixtureRoot: () => fixture,
      initialMode: 'highlighter',
      onViewportMutated,
    });

    expect(ports.acceptsElement(inside)).toBe(true);
    expect(ports.acceptsElement(outside)).toBe(false);

    await ports.mutateViewport?.({ presetId: 'tablet', width: 768, height: 1024 });
    expect(fixture.style.width).toBe('768px');
    expect(fixture.style.minHeight).toBe('1024px');
    expect(onViewportMutated).toHaveBeenCalledWith({
      presetId: 'tablet',
      width: 768,
      height: 1024,
    });

    await ports.mutateViewport?.(null);
    expect(fixture.style.width).toBe('');

    const aiSource = ports.resolveAiPickSource();
    expect(aiSource?.snapshotSource.root).toBe(fixture);
    expect(aiSource?.targetIframe).toBeUndefined();
    expect(aiSource?.acceptsTarget?.(inside)).toBe(true);
    expect(aiSource?.acceptsTarget?.(outside)).toBe(false);

    const pointerDownHandler = vi.fn();
    const pointerMoveHandler = vi.fn();
    const pointerUpHandler = vi.fn();
    const clickReplayHandler = vi.fn();
    const keyboardCaptureHandler = vi.fn();
    const unregister = ports.createScenarioAutoClickListenerRegistry()({
      clickReplayHandler,
      keyboardCaptureHandler,
      pointerDownHandler,
      pointerMoveHandler,
      pointerUpHandler,
    });
    inside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    inside.dispatchEvent(new Event('pointermove', { bubbles: true }));
    inside.dispatchEvent(new Event('pointerup', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    expect(pointerDownHandler).toHaveBeenCalledWith(expect.any(Event));
    expect(pointerMoveHandler).toHaveBeenCalledWith(expect.any(Event));
    expect(pointerUpHandler).toHaveBeenCalledWith(expect.any(Event));
    expect(keyboardCaptureHandler).toHaveBeenCalledWith(expect.any(KeyboardEvent));
    unregister();

    dispose();
  });

  it('connects an in-memory command port, auto-enables screenshot mode, and exposes sandbox bridge', async () => {
    const fixture = document.createElement('div');
    document.body.append(fixture);
    const { ports, dispose } = createContentPreparationPorts({
      getFixtureRoot: () => fixture,
      initialMode: 'highlighter',
    });

    const onCommand = vi.fn();
    const disconnect = ports.connectPort(onCommand);

    await vi.waitFor(() => {
      expect(onCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          type: MessageType.ENABLE_SCREENSHOT_MODE,
          toolbarVisible: true,
          workingMode: 'highlighter',
        })
      );
    });

    expect(window.__sniptaleContentSandbox).toBeDefined();
    await window.__sniptaleContentSandbox?.selectMode('drawing');
    expect(onCommand).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: MessageType.ENABLE_SCREENSHOT_MODE,
        workingMode: 'drawing',
      })
    );

    await window.__sniptaleContentSandbox?.setViewport({
      presetId: 'tablet',
      width: 768,
      height: 1024,
    });
    expect(onCommand).toHaveBeenLastCalledWith({
      type: PREPARATION_SURFACE_RESIZE,
      viewport: {
        presetId: 'tablet',
        target: 'window',
        width: 768,
        height: 1024,
      },
    });

    disconnect();
    expect(window.__sniptaleContentSandbox).toBeUndefined();
    dispose();
  });

  it('seeds frame, callout, and step-badge annotations sequentially via real toolbar toggles', () => {
    vi.useFakeTimers();
    try {
      const fixture = document.createElement('div');
      const heroCard = document.createElement('section');
      heroCard.setAttribute('data-fixture-target', 'hero-card');
      fixture.append(heroCard);

      const shadowHost = document.createElement('div');
      const calloutButton = document.createElement('button');
      calloutButton.setAttribute('data-ui', 'content.toolbar.future-frame-callout');
      calloutButton.setAttribute('aria-pressed', 'false');
      const stepBadgeButton = document.createElement('button');
      stepBadgeButton.setAttribute('data-ui', 'content.toolbar.future-frame-step-badge');
      stepBadgeButton.setAttribute('aria-pressed', 'false');
      shadowHost.append(calloutButton, stepBadgeButton);
      document.body.append(fixture, shadowHost);

      const events: string[] = [];
      calloutButton.addEventListener('click', () => {
        calloutButton.setAttribute('aria-pressed', 'true');
        events.push('callout');
      });
      stepBadgeButton.addEventListener('click', () => {
        stepBadgeButton.setAttribute('aria-pressed', 'true');
        events.push('step-badge');
      });
      heroCard.addEventListener('click', () => {
        events.push('hero-click');
      });

      const dispose = seedFixtureAnnotations(fixture, shadowHost);
      vi.advanceTimersByTime(120);
      expect(events).toEqual(['callout']);

      vi.advanceTimersByTime(40);
      expect(events).toEqual(['callout', 'step-badge']);

      vi.advanceTimersByTime(60);
      expect(events).toEqual(['callout', 'step-badge', 'hero-click']);
      expect(calloutButton.getAttribute('aria-pressed')).toBe('true');
      expect(stepBadgeButton.getAttribute('aria-pressed')).toBe('true');

      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports real browserAnnotationSession state via sandbox bridge and resets annotations', async () => {
    const fixture = document.createElement('div');
    const target = document.createElement('button');
    target.id = 'design-review-target-01';
    target.textContent = 'Target 1';
    fixture.append(target);
    document.body.append(fixture);

    const { ports, dispose } = createContentPreparationPorts({
      getFixtureRoot: () => fixture,
      initialMode: 'design-review',
    });
    const disconnect = ports.connectPort(vi.fn());

    expect(window.__sniptaleContentSandbox?.getDesignReviewState()).toEqual({
      annotationCount: 0,
      markerNumbers: [],
      nextMarkerNumber: 1,
      session: null,
    });

    browserAnnotationSession.setComment({
      target,
      comment: 'Check spacing on target 1',
      evidence: createBrowserAnnotationTargetEvidence(target),
    });

    expect(window.__sniptaleContentSandbox?.getDesignReviewState()).toEqual({
      annotationCount: 1,
      markerNumbers: [1],
      nextMarkerNumber: 2,
      session: null,
    });

    await window.__sniptaleContentSandbox?.reset();
    expect(window.__sniptaleContentSandbox?.getDesignReviewState()).toEqual({
      annotationCount: 0,
      markerNumbers: [],
      nextMarkerNumber: 1,
      session: null,
    });

    disconnect();
    dispose();
  });
  it('reloads the mounted design-review fixture instead of resetting its session in place', async () => {
    const reloadReviewFixture = vi.fn();
    const { ports, dispose } = createContentPreparationPorts({
      getFixtureRoot: () => null,
      initialMode: 'design-review',
      reloadReviewFixture,
    });
    const onCommand = vi.fn();
    const disconnect = ports.connectPort(onCommand);
    await window.__sniptaleContentSandbox?.reset();
    expect(reloadReviewFixture).toHaveBeenCalledOnce();
    expect(onCommand).not.toHaveBeenCalled();
    disconnect();
    dispose();
  });
});
