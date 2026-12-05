import type {
  CalloutColorSource,
  CalloutSettings,
  CalloutSettingsPatch,
} from '@sniptale/runtime-contracts/highlighter/callout';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  loadHighlighterAdditionalSettingsOpen,
  saveHighlighterAdditionalSettingsOpen,
  type HighlighterAdditionalSettingsSection,
} from '../../../composition/persistence/highlighter/additional-settings';
import { CompactColorSelector } from '../../color-selector';
import { NumericRow, NumericValueField, SegmentedRow } from '../../compact-inspector-controls';
import { InspectorDisclosureView } from '../../compact-inspector-controls/disclosure';
import { BoundColorSourceField } from '../bound-color-source-field';
import { HighlighterPresetPropertyField as PropertyField } from '../inspector-field';
import { useSpoilerRevealOnOpen } from '../spoiler-scroll';
import {
  resolveCalloutBoundColor,
  type CalloutFrameColors,
} from '../../../features/highlighter/callout-color-bindings';
import { translate } from '../../../platform/i18n';

export type ManualContentProps = {
  frameColors?: CalloutFrameColors | undefined;
  manageSurfaceStyles?: boolean | undefined;
  onNestedLayerChange?: ((open: boolean) => void) | undefined;
  onChange: (patch: CalloutSettingsPatch) => void;
  settings: CalloutSettings;
};

export { PropertyField };

export function ColorField(props: {
  control?: ReactNode;
  disabled?: boolean;
  label: string;
  onChange: (value: string) => void;
  onOpenChange?: ((open: boolean) => void) | undefined;
  palette: readonly string[];
  value: string;
}) {
  return (
    <PropertyField label={props.label} trailing={props.control}>
      <fieldset
        className={
          props.disabled
            ? 'm-0 min-w-0 w-full border-0 p-0 opacity-55'
            : 'm-0 min-w-0 w-full border-0 p-0'
        }
        disabled={props.disabled}
      >
        <CompactColorSelector
          disabled={props.disabled === true}
          label={props.label}
          title={props.label}
          value={props.value}
          palette={props.palette}
          onChange={props.onChange}
          {...(props.onOpenChange ? { onOpenChange: props.onOpenChange } : {})}
        />
      </fieldset>
    </PropertyField>
  );
}

const COLOR_SOURCES: readonly CalloutColorSource[] = ['custom', 'frame-border', 'frame-fill'];

export function BoundColorField(props: {
  customColor: string;
  dataRole?: string;
  frameColors?: CalloutFrameColors | undefined;
  label: string;
  onColorChange: (value: string) => void;
  onOpenChange?: ((open: boolean) => void) | undefined;
  onSourceChange: (value: CalloutColorSource) => void;
  palette: readonly string[];
  source: CalloutColorSource;
}) {
  const frameColors = props.frameColors ?? {};
  const resolvedColor = resolveCalloutBoundColor(props.source, props.customColor, frameColors);
  const options = COLOR_SOURCES.map((value) => ({
    label: translate(
      value === 'custom'
        ? 'content.callout.shadowColorSource.custom'
        : `content.callout.colorSource.${value}`
    ),
    value,
  }));
  return (
    <BoundColorSourceField<CalloutColorSource>
      customColor={props.customColor}
      {...(props.dataRole ? { dataRole: props.dataRole } : {})}
      label={props.label}
      onColorChange={props.onColorChange}
      {...(props.onOpenChange ? { onOpenChange: props.onOpenChange } : {})}
      onSourceChange={props.onSourceChange}
      options={options}
      palette={props.palette}
      resolvedColor={resolvedColor}
      source={props.source}
      sourceAriaLabel={`${props.label} — ${translate('content.callout.colorSourceLabel')}`}
    />
  );
}

export function NumericProperty(props: {
  label: string;
  min: number;
  max?: number;
  scale?: boolean;
  step?: number;
  unit?: '' | '%' | 'deg' | 'px';
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <NumericRow
      appearance="plain"
      label={props.label}
      min={props.min}
      {...(props.max === undefined ? {} : { max: props.max })}
      step={props.step ?? 1}
      unit={props.unit ?? 'px'}
      value={props.value}
      {...(props.scale && props.max !== undefined
        ? {
            rangePresentation: 'field',
            scrub: { min: props.min, max: props.max, step: props.step ?? 1 },
          }
        : {})}
      onPreviewValue={props.onChange}
      onCommitValue={props.onChange}
    />
  );
}

export function CompactNumericControl(props: {
  ariaLabel: string;
  min: number;
  max?: number;
  step?: number;
  unit?: '' | '%' | 'deg' | 'px';
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <NumericValueField
      label={props.ariaLabel}
      min={props.min}
      {...(props.max === undefined ? {} : { max: props.max })}
      step={props.step ?? 1}
      unit={props.unit ?? 'px'}
      value={props.value}
      onPreviewValue={props.onChange}
      onCommitValue={props.onChange}
    />
  );
}

export function SettingsStack(props: { children: ReactNode }) {
  return <div className="sniptale-parameter-stack">{props.children}</div>;
}

const knownAdditionalSettingsState = new Map<HighlighterAdditionalSettingsSection, boolean>();

export function AdditionalSettings(props: {
  children: ReactNode;
  label?: string;
  section: HighlighterAdditionalSettingsSection;
  separated?: boolean;
  summary?: string;
}) {
  const [isOpen, setIsOpen] = useState(
    () => knownAdditionalSettingsState.get(props.section) ?? false
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const changedByUser = useRef(false);

  useSpoilerRevealOnOpen({
    animated: false,
    containerRef,
    enabled: changedByUser.current,
    open: isOpen,
  });

  useEffect(() => {
    if (knownAdditionalSettingsState.has(props.section)) return;
    let active = true;
    void loadHighlighterAdditionalSettingsOpen(props.section).then((storedOpen) => {
      if (!active || changedByUser.current) return;
      knownAdditionalSettingsState.set(props.section, storedOpen);
      setIsOpen(storedOpen);
    });
    return () => {
      active = false;
    };
  }, [props.section]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen === isOpen) return;
    changedByUser.current = true;
    knownAdditionalSettingsState.set(props.section, nextOpen);
    setIsOpen(nextOpen);
    void saveHighlighterAdditionalSettingsOpen(props.section, nextOpen);
  };

  return (
    <div
      ref={containerRef}
      className={
        props.separated
          ? [
              'sniptale-compact-spoiler mt-1.5 min-w-0',
              'border-t border-solid border-[var(--sniptale-color-border-soft)] pt-1.5',
            ].join(' ')
          : 'sniptale-compact-spoiler min-w-0'
      }
    >
      <InspectorDisclosureView
        bodyClassName="sniptale-parameter-stack"
        collapsedChevron="down"
        dataUi={`shared.callout-additional-settings.${props.section}`}
        label={props.label ?? translate('content.callout.additionalSettings')}
        level="group"
        onOpenChange={handleOpenChange}
        open={isOpen}
        {...(props.summary ? { summary: props.summary } : {})}
        summaryLayout="inline"
        variant="structural"
      >
        {props.children}
      </InspectorDisclosureView>
    </div>
  );
}

export function ChoiceField<T extends string>(props: {
  getLabel: (value: T) => string;
  label: string;
  onChange: (value: T) => void;
  options: readonly T[];
  value: T;
}) {
  return (
    <SegmentedRow
      label={props.label}
      ariaLabel={props.label}
      options={props.options.map((value) => ({ value, label: props.getLabel(value) }))}
      value={props.value}
      onChange={props.onChange}
    />
  );
}
