import type { MouseEventHandler, ReactNode } from 'react';
import { Check } from 'lucide-react';

function getGallerySelectionButtonClassName(selected: boolean, alwaysVisible = false) {
  return [
    'relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full',
    'border border-transparent bg-transparent',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sniptale-color-focus-ring)]',
    selected || alwaysVisible
      ? 'opacity-100'
      : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
  ].join(' ');
}

/** Neutral selection mark inside a stable 32px collection hit target. */
function getGallerySelectionMarkClassName(selected: boolean) {
  return [
    'flex h-5 w-5 items-center justify-center rounded-full border transition-[colors,opacity] duration-150',
    selected
      ? [
          'border-[var(--sniptale-color-text-primary)] bg-[var(--sniptale-color-text-primary)]',
          'text-[var(--sniptale-color-surface-panel)]',
        ].join(' ')
      : [
          'border-[var(--sniptale-color-text-secondary)] bg-[var(--sniptale-color-surface-input)]',
          'hover:border-[var(--sniptale-color-text-primary)]',
        ].join(' '),
  ].join(' ');
}

/** Collection selection keeps its neutral mark inside a stable native button target. */
export function GallerySelectionButton(props: {
  selected: boolean;
  alwaysVisible?: boolean;
  disabled?: boolean;
  idleIcon?: ReactNode;
  label: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      aria-pressed={props.selected}
      aria-disabled={props.disabled || undefined}
      onClick={props.disabled ? undefined : props.onClick}
      className={
        props.idleIcon
          ? 'absolute inset-0 z-10 flex cursor-pointer items-center justify-start pl-1 ' +
            'focus-visible:outline-2 focus-visible:outline-offset-[-2px] ' +
            'focus-visible:outline-[var(--sniptale-color-focus-ring)]'
          : getGallerySelectionButtonClassName(props.selected, props.alwaysVisible)
      }
      data-ui={props.idleIcon ? 'gallery.selection.caption' : undefined}
    >
      <span className="relative flex size-8 shrink-0 items-center justify-center">
        {props.idleIcon && !props.selected ? (
          <span
            data-ui="gallery.selection.idle"
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center transition-opacity duration-150
            group-hover/gallery-caption:opacity-0 group-focus-within/gallery-caption:opacity-0"
          >
            {props.idleIcon}
          </span>
        ) : null}
        <span
          data-ui="gallery.selection.mark"
          className={[
            getGallerySelectionMarkClassName(props.selected),
            props.idleIcon && !props.selected
              ? 'opacity-0 group-hover/gallery-caption:opacity-100 group-focus-within/gallery-caption:opacity-100'
              : 'opacity-100',
          ].join(' ')}
          aria-hidden="true"
        >
          {props.selected ? <Check className="h-3 w-3" strokeWidth={2.5} /> : null}
        </span>
      </span>
    </button>
  );
}
