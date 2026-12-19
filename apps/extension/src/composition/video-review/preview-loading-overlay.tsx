import { LoaderCircle } from 'lucide-react';
import { DelayedLoadingFallback } from '@sniptale/ui/loading-delay';

/** Non-interactive delayed spinner overlay for Gallery frame mini-previews. */
export function PreviewLoadingOverlay({ active, label }: { active: boolean; label: string }) {
  if (!active) return null;
  return (
    <DelayedLoadingFallback
      delayMs={250}
      fallback={
        <span
          role="status"
          data-ui="gallery.videoReview.previewLoadingOverlay"
          aria-label={label}
          title={label}
          className={[
            'pointer-events-none absolute inset-0 z-20 flex items-center justify-center',
            'motion-safe:transition-opacity motion-safe:duration-[250ms] motion-safe:ease-out',
            'motion-safe:starting:opacity-0 motion-reduce:transition-none',
          ].join(' ')}
        >
          <span
            className={[
              'inline-flex items-center justify-center rounded',
              'bg-[var(--sniptale-color-surface-panel)] p-1',
              'text-[var(--sniptale-color-text-primary)] shadow-[var(--sniptale-shadow-sm)]',
            ].join(' ')}
          >
            <LoaderCircle size={14} className="motion-safe:animate-spin" aria-hidden="true" />
          </span>
        </span>
      }
    />
  );
}
