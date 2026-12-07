import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { readContentUiScaleCompensation } from '@sniptale/ui/floating-interactions/scale';
import { useAppLocale } from '../../../platform/i18n';
import type { SettingsPopoverContext, SettingsPopoverHeightAction } from './header';
import {
  resolveAnnotationPopoverHeight,
  resolveSafeVerticalBand,
  type AnnotationPopoverHeightMode,
  type AnnotationPopoverViewMode,
  type AnnotationToolId,
  type ResolvedPopoverHeightState,
} from './height-policy';
import { SETTINGS_POPOVER_WIDTH } from './surface';

const POPOVER_HOST_SELECTOR = [
  '.sniptale-frame-settings-popover',
  '.sniptale-callout-settings-popover',
  '.sniptale-step-badge-popover',
  '.sniptale-content-popover',
].join(', ');

const sessionHeightModes = new Map<AnnotationToolId, AnnotationPopoverHeightMode>();

/** Clears session stretch/restore preferences (intended for tests). */
export function resetAnnotationPopoverHeightSession(): void {
  sessionHeightModes.clear();
}

function getAnnotationPopoverHeightLabels(locale: string): {
  expandLabel: string;
  restoreLabel: string;
} {
  if (locale === 'ru') {
    return {
      expandLabel: 'Растянуть панель по высоте',
      restoreLabel: 'Восстановить высоту панели',
    };
  }
  return {
    expandLabel: 'Expand panel height',
    restoreLabel: 'Restore panel height',
  };
}

function readViewportHeight(): number {
  if (typeof window === 'undefined') return 0;
  return Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight);
}

function getPositionerElement(host: HTMLElement | null): HTMLElement | null {
  const parent = host?.parentElement;
  return parent?.classList.contains('sniptale-content-popover-positioner') ? parent : null;
}

function readPositionedMaxHeightCssPx(host: HTMLElement | null): number | undefined {
  if (!host) return undefined;
  const positioner = getPositionerElement(host);
  const inlineRaw =
    host.style.getPropertyValue('--sniptale-main-toolbar-popover-max-height') ||
    positioner?.style.getPropertyValue('--sniptale-main-toolbar-popover-max-height') ||
    '';
  const raw =
    inlineRaw ||
    (typeof getComputedStyle === 'function'
      ? getComputedStyle(host).getPropertyValue('--sniptale-main-toolbar-popover-max-height')
      : '');
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

interface HostMeasurement {
  left: number;
  positionedMaxHeightCssPx: number | undefined;
  top: number | undefined;
  uiScale: number;
  viewportHeight: number;
  width: number;
}

function measureHost(host: HTMLElement | null): HostMeasurement {
  const uiScale = host ? readContentUiScaleCompensation(host) : 1;
  const rect = host?.getBoundingClientRect();
  const width = rect && rect.width > 0 ? rect.width : SETTINGS_POPOVER_WIDTH * uiScale;
  return {
    left: rect ? Math.round(rect.left) : 0,
    positionedMaxHeightCssPx: readPositionedMaxHeightCssPx(host),
    top: rect && (rect.height > 0 || rect.top > 0) ? Math.round(rect.top) : undefined,
    uiScale,
    viewportHeight: readViewportHeight(),
    width: Math.round(width),
  };
}

function sameMeasurement(a: HostMeasurement, b: HostMeasurement): boolean {
  return (
    a.left === b.left &&
    a.top === b.top &&
    a.width === b.width &&
    a.uiScale === b.uiScale &&
    a.viewportHeight === b.viewportHeight &&
    a.positionedMaxHeightCssPx === b.positionedMaxHeightCssPx
  );
}

/**
 * Manages per-tool stable manual height and explicit session stretch/restore for annotation popovers.
 * Writes CSS custom properties and data attributes directly to the enclosing popover host element
 * so both toolbar and element popovers share identical height stability and stretch behavior.
 */
export function useAnnotationPopoverHeight(args: {
  contentRef: RefObject<HTMLElement | null>;
  context: SettingsPopoverContext;
  tool: AnnotationToolId;
  viewMode: AnnotationPopoverViewMode;
}): {
  heightAction: SettingsPopoverHeightAction;
  resolved: ResolvedPopoverHeightState;
} {
  const locale = useAppLocale();
  const [mode, setMode] = useState<AnnotationPopoverHeightMode>(
    () => sessionHeightModes.get(args.tool) ?? 'default'
  );
  const [measurement, setMeasurement] = useState<HostMeasurement>(() => measureHost(null));
  const measurementRef = useRef(measurement);
  measurementRef.current = measurement;

  const toggle = useCallback(() => {
    setMode((current) => {
      const next: AnnotationPopoverHeightMode = current === 'stretched' ? 'default' : 'stretched';
      sessionHeightModes.set(args.tool, next);
      return next;
    });
  }, [args.tool]);

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;
    const host = args.contentRef.current?.closest<HTMLElement>(POPOVER_HOST_SELECTOR) ?? null;
    const syncMeasurement = () => {
      const next = measureHost(host);
      if (!sameMeasurement(measurementRef.current, next)) {
        measurementRef.current = next;
        setMeasurement(next);
      }
    };
    syncMeasurement();
    window.addEventListener('resize', syncMeasurement, { passive: true });
    const visualViewport = window.visualViewport;
    visualViewport?.addEventListener('resize', syncMeasurement, { passive: true });
    const positioner = getPositionerElement(host);
    const observer =
      typeof MutationObserver === 'undefined' || !host
        ? null
        : new MutationObserver(syncMeasurement);
    if (observer && host) {
      observer.observe(host, { attributeFilter: ['style'], attributes: true });
      if (positioner) {
        observer.observe(positioner, { attributeFilter: ['style'], attributes: true });
      }
    }
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', syncMeasurement);
      visualViewport?.removeEventListener('resize', syncMeasurement);
    };
  }, [args.contentRef, args.viewMode]);

  const popoverEl = args.contentRef.current?.closest<HTMLElement>(POPOVER_HOST_SELECTOR) ?? null;
  const liveMeasurement = popoverEl ? measureHost(popoverEl) : measurement;
  const queryRoot = popoverEl?.getRootNode();
  const safeBand = resolveSafeVerticalBand({
    ownerDocument: popoverEl?.ownerDocument ?? (typeof document === 'undefined' ? null : document),
    popoverHorizontalSpan: {
      left: liveMeasurement.left,
      right: liveMeasurement.left + liveMeasurement.width,
    },
    popoverTopPx: liveMeasurement.top,
    positionedMaxHeightCssPx: liveMeasurement.positionedMaxHeightCssPx,
    queryRoot: queryRoot instanceof ShadowRoot || queryRoot instanceof Document ? queryRoot : null,
    uiScale: liveMeasurement.uiScale,
    viewportHeight: liveMeasurement.viewportHeight,
  });

  const resolved = resolveAnnotationPopoverHeight({
    mode,
    safeBand,
    tool: args.tool,
    viewMode: args.viewMode,
  });

  useLayoutEffect(() => {
    const host = args.contentRef.current?.closest<HTMLElement>(POPOVER_HOST_SELECTOR);
    if (!host) return;
    host.dataset['popoverViewMode'] = args.viewMode;
    host.dataset['popoverHeightMode'] = resolved.isStretched ? 'stretched' : 'default';
    host.style.setProperty(
      '--sniptale-annotation-popover-max-height',
      `${resolved.maxHeightCssPx}px`
    );
    if (resolved.heightCssPx !== null) {
      host.style.setProperty('--sniptale-annotation-popover-height', `${resolved.heightCssPx}px`);
    } else {
      host.style.removeProperty('--sniptale-annotation-popover-height');
    }
  }, [
    args.contentRef,
    args.viewMode,
    resolved.heightCssPx,
    resolved.isStretched,
    resolved.maxHeightCssPx,
  ]);

  useLayoutEffect(
    () => () => {
      const host = args.contentRef.current?.closest<HTMLElement>(POPOVER_HOST_SELECTOR);
      if (!host) return;
      delete host.dataset['popoverViewMode'];
      delete host.dataset['popoverHeightMode'];
      host.style.removeProperty('--sniptale-annotation-popover-height');
      host.style.removeProperty('--sniptale-annotation-popover-max-height');
    },
    [args.contentRef]
  );

  const labels = getAnnotationPopoverHeightLabels(locale);

  return {
    heightAction: {
      canStretch: resolved.canStretch,
      expandLabel: labels.expandLabel,
      isStretched: resolved.isStretched,
      onToggle: toggle,
      restoreLabel: labels.restoreLabel,
    },
    resolved,
  };
}
