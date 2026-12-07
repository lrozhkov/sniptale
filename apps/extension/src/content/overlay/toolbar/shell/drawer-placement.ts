import { useLayoutEffect, useState, type RefObject } from 'react';
import { queryContentUiElement } from '../../../platform/dom-host';

const DRAWER_SELECTOR = '[data-ui="content.ai-drawer"]';
const GAP = 8;

type DrawerGeometry = { left: number; toolbarWidth: number };

export function resolveToolbarDrawerPlacement(left: number, geometry: DrawerGeometry | null) {
  if (!geometry) return { left, maxWidth: undefined };
  const available = Math.max(0, geometry.left - GAP);
  return {
    left: Math.max(0, Math.min(left, available - geometry.toolbarWidth)),
    maxWidth: geometry.toolbarWidth > available ? available : undefined,
  };
}

/** Presentation-only accommodation: never updates toolbar preferences or drag coordinates. */
export function useToolbarDrawerGeometry(toolbarRef: RefObject<HTMLDivElement | null>) {
  const [geometry, setGeometry] = useState<DrawerGeometry | null>(null);
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    let drawer: HTMLElement | null = null;
    const measure = () => {
      const bounds = drawer?.getBoundingClientRect();
      const toolbarWidth = toolbar.getBoundingClientRect().width;
      const next =
        bounds && bounds.width > 0 && bounds.height > 0
          ? { left: bounds.left, toolbarWidth }
          : null;
      setGeometry((previous) =>
        previous?.left === next?.left && previous?.toolbarWidth === next?.toolbarWidth
          ? previous
          : next
      );
    };
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resize?.observe(toolbar);
    const refresh = () => {
      const next = queryContentUiElement<HTMLElement>(DRAWER_SELECTOR);
      if (next === drawer) return;
      if (drawer) resize?.unobserve(drawer);
      drawer = next;
      if (drawer) resize?.observe(drawer);
      measure();
    };
    const root = toolbar.getRootNode();
    const mutations = new MutationObserver(refresh);
    mutations.observe(root, { childList: true, subtree: true });
    window.addEventListener('resize', measure);
    refresh();
    return () => {
      mutations.disconnect();
      resize?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [toolbarRef]);
  return geometry;
}
