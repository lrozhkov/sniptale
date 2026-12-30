import { useState } from 'react';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../../../platform/i18n';
import {
  useInteractionMode,
  type InteractionMode,
} from '../../../../../ui/native-hints/interaction';
import { InteractionMessage } from '../../../../../ui/native-hints/preferences';
import {
  SettingsControlRow,
  SettingsGroup,
  SettingsStateChoice,
} from '../../../../section-surface';

export function InteractionSettings() {
  const [mode, setMode] = useState<InteractionMode>('all');
  const { value, disabled, overrides, status, change, setFlag } = useInteractionMode(mode);
  const scope = translate('common.interaction.scope');
  const options = [
    { value: 'all', label: translate('common.interaction.all') },
    { value: 'image', label: translate('common.interaction.image') },
    { value: 'video', label: translate('common.interaction.video') },
    { value: 'scenario', label: translate('common.interaction.scenario') },
  ] as const;
  return (
    <SettingsGroup title={translate('common.interaction.title')}>
      <div className="space-y-1" aria-busy={status === 'saving'} data-ui="settings.interaction">
        <SettingsStateChoice
          label={translate('common.interaction.hand')}
          value={value.hand}
          disabled={disabled}
          onChange={(hand) => change({ hand })}
        />
        <SettingsControlRow label={scope}>
          <ProductSelect
            id="settings-interaction-mode"
            containerClassName="settings-compact-select-shell"
            aria-label={scope}
            options={[...options]}
            value={mode}
            disabled={status === 'saving'}
            onChange={(next) => {
              const chosen = options.find((option) => option.value === next);
              if (chosen) setMode(chosen.value);
            }}
          />
        </SettingsControlRow>
        {(['details', 'keys'] as const).map((flag) => {
          const source =
            mode === 'all'
              ? undefined
              : overrides?.[flag] === undefined
                ? translate('common.interaction.inherited')
                : translate('common.interaction.custom');
          return (
            <SettingsStateChoice
              key={flag}
              indented
              label={
                flag === 'details'
                  ? translate('common.interaction.details')
                  : translate('common.interaction.keys')
              }
              value={value[flag]}
              disabled={disabled}
              onChange={(enabled) => setFlag(flag, enabled)}
              description={source}
              hint={source && <span aria-hidden="true">{source}</span>}
            />
          );
        })}
        {mode !== 'all' && overrides ? (
          <ProductActionButton
            compact
            tone="secondary"
            disabled={disabled}
            onClick={() => change({ [mode]: null })}
          >
            {translate('common.interaction.reset')}
          </ProductActionButton>
        ) : null}
        <InteractionMessage mode={mode} />
      </div>
    </SettingsGroup>
  );
}
