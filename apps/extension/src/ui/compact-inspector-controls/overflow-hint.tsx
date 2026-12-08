import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ProductGlassPresetName } from '@sniptale/ui/product-glass-controls';

const OverflowHintScopeContext = createContext(false);

/** Opts a subtree of shared inspector primitives into overflow-only native tooltips. */
export function OverflowHintScope(props: { children: ReactNode; enabled?: boolean }) {
  return (
    <OverflowHintScopeContext.Provider value={props.enabled ?? true}>
      {props.children}
    </OverflowHintScopeContext.Provider>
  );
}

export function useOverflowHintScope(): boolean {
  return useContext(OverflowHintScopeContext);
}

function isElementClipped(
  element: HTMLElement,
  matchDescendantsSelector?: string,
  includeVertical?: boolean
): boolean {
  const clipped = (node: HTMLElement) =>
    node.scrollWidth > node.clientWidth ||
    (includeVertical && node.scrollHeight > node.clientHeight);
  if (clipped(element)) return true;
  if (!matchDescendantsSelector) return false;
  for (const child of element.querySelectorAll<HTMLElement>(matchDescendantsSelector)) {
    if (clipped(child)) return true;
  }
  return false;
}

export function useOverflowTitle<TElement extends HTMLElement>(
  text: string | undefined,
  options?: {
    enabled?: boolean | undefined;
    matchDescendantsSelector?: string | undefined;
    includeVertical?: boolean | undefined;
  }
) {
  const enabled = options?.enabled !== false && Boolean(text);
  const matchDescendantsSelector = options?.matchDescendantsSelector;
  const includeVertical = options?.includeVertical;
  const ref = useRef<TElement>(null);
  const measurementKey = `${text ?? ''}\0${matchDescendantsSelector ?? ''}\0${includeVertical ? 1 : 0}`;
  const [clippedKey, setClippedKey] = useState<string | null>(null);
  const measure = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const next = isElementClipped(element, matchDescendantsSelector, includeVertical)
      ? measurementKey
      : null;
    setClippedKey((current) => (current === next ? current : next));
  }, [matchDescendantsSelector, includeVertical, measurementKey]);

  useLayoutEffect(() => {
    if (!enabled) {
      setClippedKey(null);
      return;
    }
    const element = ref.current;
    if (!element) return;
    if (typeof ResizeObserver === 'undefined') {
      measure();
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (matchDescendantsSelector) {
      for (const child of element.querySelectorAll<HTMLElement>(matchDescendantsSelector)) {
        observer.observe(child);
      }
    }
    return () => observer.disconnect();
  }, [enabled, matchDescendantsSelector, measure]);

  return { ref, title: enabled && clippedKey === measurementKey ? text : undefined };
}

export function PresetNameWithOverflowHint({ name }: { name: string }) {
  const overflow = useOverflowTitle<HTMLSpanElement>(name);
  return (
    <ProductGlassPresetName ref={overflow.ref} title={overflow.title}>
      {name}
    </ProductGlassPresetName>
  );
}

export function TextWithOverflowHint(props: {
  className?: string | undefined;
  id?: string | undefined;
  includeVertical?: boolean | undefined;
  text: string;
}) {
  const overflow = useOverflowTitle<HTMLSpanElement>(props.text, {
    includeVertical: props.includeVertical,
  });
  return (
    <span className={props.className} id={props.id} ref={overflow.ref} title={overflow.title}>
      {props.text}
    </span>
  );
}
