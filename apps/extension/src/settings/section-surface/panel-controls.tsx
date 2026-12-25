import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { GripVertical } from 'lucide-react';
import { ProductGlassSwitch } from '@sniptale/ui/product-glass-controls';
import { translate } from '../../platform/i18n';
import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { ToggleField } from '../../ui/compact-inspector-controls';

import { ProductRange, type ProductRangeProps } from '@sniptale/ui/product-form-controls';
import {
  settingsAddButtonClassName,
  settingsEditorDialogClassName,
  settingsEmptyStateClassName,
  settingsModalClassName,
  settingsModalFieldSurfaceClassName,
  settingsNeutralBadgeClassName,
  settingsPanelClassName,
  settingsSuccessBadgeClassName,
} from './classes';

export {
  settingsAddButtonClassName,
  settingsEditorDialogClassName,
  settingsEmptyStateClassName,
  settingsModalClassName,
  settingsModalFieldSurfaceClassName,
  settingsNeutralBadgeClassName,
  settingsSuccessBadgeClassName,
};

export function SettingsSwitch({
  checked,
  className = '',
  size = 'md',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  checked: boolean;
  size?: 'sm' | 'md';
}) {
  return (
    <CommandPressScope value={false}>
      <ProductGlassSwitch
        {...props}
        on={checked}
        role="switch"
        aria-checked={checked}
        className={className}
        data-density={size}
        data-state-label={translate(
          checked ? 'shared.ui.stateChoice.shortOn' : 'shared.ui.stateChoice.shortOff'
        )}
        data-full-state-label={translate(
          checked ? 'shared.ui.stateChoice.on' : 'shared.ui.stateChoice.off'
        )}
      />
    </CommandPressScope>
  );
}

export function SettingsRange({ className = '', ...props }: ProductRangeProps) {
  return <ProductRange {...props} className={className} />;
}

/** Textual On/Off choice from the compact inspector, falling back to a switch when space is tight. */
export function SettingsStateChoice(props: {
  className?: string;
  description?: string | undefined;
  disabled?: boolean | undefined;
  hideLabel?: boolean | undefined;
  hint?: ReactNode;
  labelAccessory?: ReactNode;
  indented?: boolean | undefined;
  label: string;
  onChange: (value: boolean) => void;
  value: boolean;
}) {
  return (
    <div
      data-ui="settings.control-row"
      data-indented={props.indented ? 'true' : undefined}
      className={['w-full max-w-[560px] min-w-0', props.className ?? ''].filter(Boolean).join(' ')}
    >
      <ToggleField
        presentation="segments"
        labelAccessory={props.labelAccessory}
        label={props.label}
        value={props.value}
        disabled={props.disabled}
        hideLabel={props.hideLabel}
        description={props.description}
        onChange={props.onChange}
      />
      {props.hint ? <div className="settings-control-description">{props.hint}</div> : null}
    </div>
  );
}

export function SettingsControlRow(props: {
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  indented?: boolean | undefined;
  label: ReactNode;
  labelAccessory?: ReactNode;
  valueClassName?: string;
}) {
  const control = (
    <div
      data-ui="settings.control-row.value"
      className={['settings-control-value', props.valueClassName ?? ''].join(' ')}
    >
      {props.children}
    </div>
  );
  return (
    <div
      data-ui="settings.control-row"
      data-indented={props.indented ? 'true' : undefined}
      className={['w-full max-w-[560px] min-w-0', props.className ?? ''].filter(Boolean).join(' ')}
    >
      {typeof props.label === 'string' ? (
        <InspectorParameterRow label={props.label} labelAccessory={props.labelAccessory}>
          {control}
        </InspectorParameterRow>
      ) : (
        <div className="sniptale-parameter-row" data-layout="inline">
          <span className="sniptale-parameter-name">{props.label}</span>
          <div className="sniptale-parameter-value">{control}</div>
        </div>
      )}
      {props.description ? (
        <div className="settings-control-description">{props.description}</div>
      ) : null}
    </div>
  );
}

export function SettingsGroup(props: {
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  title?: string | undefined;
}) {
  const [open, setOpen] = useState(true);
  const description = props.description ? (
    <p className="text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
      {props.description}
    </p>
  ) : null;
  return (
    <section
      data-ui="settings.group"
      className={[settingsPanelClassName, props.className].filter(Boolean).join(' ')}
    >
      {props.title ? (
        <InspectorDisclosureView
          dataUi="settings.group.disclosure"
          label={props.title}
          level="section"
          actions={props.actions}
          open={open}
          onOpenChange={setOpen}
          animated
          bodyClassName="sniptale-parameter-stack"
        >
          {description}
          {props.children}
        </InspectorDisclosureView>
      ) : (
        <div className="sniptale-panel-section sniptale-parameter-stack">
          {description}
          {props.actions}
          {props.children}
        </div>
      )}
    </section>
  );
}

export function SettingsDragHandle(props: { className?: string }) {
  return (
    <div
      className={[
        'flex-shrink-0 cursor-grab text-[var(--sniptale-color-text-dim)] transition-colors',
        'hover:text-[var(--sniptale-color-text-muted)] active:cursor-grabbing',
        props.className ?? '',
      ].join(' ')}
    >
      <GripVertical size={16} />
    </div>
  );
}
