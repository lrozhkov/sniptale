import { useCommandPress } from '@sniptale/ui/control-language/press';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { translate } from '../../../platform/i18n';
import type { PreviewPanelProps } from './types';

export function PreviewNavigationZone({
  direction,
  navigation,
}: {
  direction: 'previous' | 'next';
  navigation: NonNullable<PreviewPanelProps['navigation']>;
}) {
  const previous = direction === 'previous';
  const disabled = previous ? !navigation.hasPrevious : !navigation.hasNext;
  const label = translate(previous ? 'gallery.preview.previous' : 'gallery.preview.next');

  const press = useCommandPress({
    disabled,
    onClick: (event) => {
      if (event.detail > 0) event.currentTarget.blur();
      (previous ? navigation.onPrevious : navigation.onNext)();
    },
  });

  return (
    <button
      type="button"
      data-ui={`gallery.preview.navigationZone.${direction}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      {...press.props}
      data-command-press=""
      data-pressing={press.pressed ? 'true' : undefined}
      className={`gallery-preview-navigation-zone gallery-preview-navigation-${direction}
        relative z-10 row-start-2 flex self-stretch shrink-0 cursor-pointer items-center justify-center
        border-0 bg-transparent p-0 focus-visible:z-30 focus-visible:outline-none
        disabled:cursor-default`}
    >
      <span className="sniptale-command-content">
        <span className="gallery-preview-navigation-button">
          {previous ? (
            <ChevronLeft aria-hidden="true" size={26} strokeWidth={1.8} />
          ) : (
            <ChevronRight aria-hidden="true" size={26} strokeWidth={1.8} />
          )}
        </span>
      </span>
    </button>
  );
}
