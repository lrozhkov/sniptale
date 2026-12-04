import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

const pageSize = 12;

/** Keeps keyboard focus across paged preset and audio grids with the same card layout. */
export function useReviewPresetDrawerGrid<T>(
  results: readonly T[],
  getId: (item: T) => string,
  isDisabled: (item: T) => boolean
) {
  const scroll = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const [limit, setLimit] = useState(pageSize);
  const total = results.length;
  const visible = results.slice(0, limit);
  const hasMore = visible.length < total;
  const choices = () => [
    ...(scroll.current?.querySelectorAll<HTMLButtonElement>('.review-preset-card') ?? []),
  ];
  const reset = () => {
    pendingFocus.current = null;
    setLimit(pageSize);
    if (scroll.current) scroll.current.scrollTop = 0;
  };
  useEffect(() => {
    if (!hasMore || !scroll.current || !tail.current || typeof IntersectionObserver === 'undefined')
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          setLimit((old) => Math.min(total, old + pageSize));
      },
      { root: scroll.current, rootMargin: '0px 0px 80px' }
    );
    observer.observe(tail.current);
    return () => observer.disconnect();
  }, [hasMore, total, visible.length]);
  useLayoutEffect(() => {
    const index = visible.findIndex((option) => getId(option) === pendingFocus.current);
    if (index < 0) return;
    pendingFocus.current = null;
    choices()[index]?.focus();
  }, [getId, visible]);

  const navigate = (
    event: KeyboardEvent<HTMLElement>,
    search: HTMLElement | null,
    stopSearchArrow = false
  ) => {
    const buttons = choices();
    if (event.target === search && event.key === 'ArrowDown') {
      event.preventDefault();
      if (stopSearchArrow) event.stopPropagation();
      buttons.find((button) => !button.disabled)?.focus();
      return;
    }
    const index = buttons.findIndex((button) => button === event.target);
    if (index < 0) return;
    const grid = buttons[index]?.closest('.review-preset-grid');
    const columns = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
    };
    const step = steps[event.key];
    if (step === undefined) return;
    let next = index + step;
    while (next >= 0 && next < total && isDisabled(results[next]!)) next += Math.sign(step);
    const option = results[next];
    if (!option) return;
    event.preventDefault();
    event.stopPropagation();
    const button = buttons[next];
    if (button) button.focus();
    else {
      pendingFocus.current = getId(option);
      setLimit(Math.min(total, Math.max(limit + pageSize, next + 1)));
    }
  };
  return { scroll, tail, total, visible, hasMore, reset, navigate };
}
