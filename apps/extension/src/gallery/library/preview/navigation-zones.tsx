import { memo } from 'react';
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
  return (
    <NavigationButton
      previous={previous}
      disabled={disabled}
      onNavigate={previous ? navigation.onPrevious : navigation.onNext}
    />
  );
}

const NavigationButton = memo(function NavigationButton({
  previous,
  disabled,
  onNavigate,
}: {
  previous: boolean;
  disabled: boolean;
  onNavigate: () => void;
}) {
  const direction = previous ? 'previous' : 'next';
  const label = translate(previous ? 'gallery.preview.previous' : 'gallery.preview.next');

  const press = useCommandPress({
    disabled,
    onClick: (event) => {
      if (event.detail > 0) event.currentTarget.blur();
      onNavigate();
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
      <span className="gallery-preview-navigation-button">
        {previous ? (
          <ChevronLeft aria-hidden="true" size={26} strokeWidth={1.8} />
        ) : (
          <ChevronRight aria-hidden="true" size={26} strokeWidth={1.8} />
        )}
      </span>
    </button>
  );
});
