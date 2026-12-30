import { Check } from 'lucide-react';
import { ProductToggle } from '@sniptale/ui/product-form-controls';
import { translate } from '../../platform/i18n';
import { useInteractionMode, type InteractionMode } from './interaction';

export function InteractionMessage({ mode }: { mode: InteractionMode }) {
  const { status, readOnly, retry } = useInteractionMode(mode);
  if (status === 'failed' || status === 'unavailable') {
    return (
      <div role="alert" className="px-2 py-1 text-xs text-status-danger">
        {status === 'failed' ? (
          translate('common.interaction.failed')
        ) : (
          <>
            {translate('common.interaction.unavailable')}{' '}
            <button type="button" className="underline" onClick={retry}>
              {translate('common.actions.retry')}
            </button>
          </>
        )}
      </div>
    );
  }
  return readOnly ? (
    <p className="px-2 py-1 text-xs text-text-secondary">
      {translate('common.interaction.readOnly')}
    </p>
  ) : null;
}

export function InteractionSwitches({
  mode,
  menu = false,
}: {
  mode: InteractionMode;
  menu?: boolean;
}) {
  const { value, setFlag, disabled, status } = useInteractionMode(mode);
  const rows = (['details', 'keys'] as const).map((flag) => {
    const label =
      flag === 'details'
        ? translate('common.interaction.details')
        : translate('common.interaction.keys');
    const toggle = () => setFlag(flag, !value[flag]);
    if (menu) {
      return (
        <button
          key={flag}
          type="button"
          role="menuitemcheckbox"
          aria-checked={value[flag]}
          aria-disabled={disabled}
          data-ui={`interaction.${flag}`}
          className={[
            'flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left min-h-8 text-xs',
            'aria-[disabled=false]:hover:bg-surface-hover aria-disabled:opacity-60',
          ].join(' ')}
          onClick={(event) => {
            event.stopPropagation();
            if (!disabled) toggle();
          }}
        >
          {label}
          <Check
            aria-hidden="true"
            size={14}
            className={value[flag] ? 'shrink-0' : 'invisible shrink-0'}
          />
        </button>
      );
    }
    return (
      <label
        key={flag}
        className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs"
      >
        {label}
        <ProductToggle
          data-ui={`interaction.${flag}`}
          size="sm"
          checked={value[flag]}
          disabled={disabled}
          aria-label={label}
          onClick={toggle}
        />
      </label>
    );
  });
  return (
    <div
      role="group"
      aria-label={translate('common.interaction.scope')}
      aria-busy={status === 'saving'}
      className="border-t border-border-subtle pt-1"
    >
      {rows}
      <InteractionMessage mode={mode} />
    </div>
  );
}
