import { useState, type ReactNode } from 'react';
import { createSolidPaint, type Paint } from '@sniptale/foundation/paint';
import { translate, type AppLocale } from '../../../platform/i18n';
import { InspectorLayout } from '../../../ui/compact-inspector-controls/layout';
import { NumericRow, SegmentedRow, ColorField } from '../../../ui/compact-inspector-controls/index';
import { CompactPaintSelector } from '../../../ui/paint-selector';
import { DesignSystemFloatingPreviewFrame } from '../support/provider';

export function LocalPreviewState<T>({
  initialValue,
  children,
}: {
  initialValue: T;
  children: (value: T, setValue: (next: T | ((prev: T) => T)) => void) => ReactNode;
}) {
  const [value, setValue] = useState<T>(initialValue);
  return <>{children(value, setValue)}</>;
}

export function InspectorPreviewFrame({
  minHeight,
  children,
}: {
  minHeight: number;
  children: ReactNode;
}) {
  return (
    <DesignSystemFloatingPreviewFrame minHeight={minHeight} className="justify-start">
      <InspectorLayout>
        <div className="sniptale-compact-workspace sniptale-inspector-surface w-full">
          {children}
        </div>
      </InspectorLayout>
    </DesignSystemFloatingPreviewFrame>
  );
}
function NumericExample({ locale, slider }: { locale: AppLocale; slider: boolean }) {
  const [value, setValue] = useState(slider ? 75 : 12);
  return (
    <InspectorPreviewFrame minHeight={96}>
      <NumericRow
        appearance="plain"
        label={translate(
          slider
            ? 'designSystem.page.compactInspectorPreviewOpacity'
            : 'designSystem.page.compactInspectorPreviewSize',
          locale
        )}
        value={value}
        min={0}
        max={slider ? 100 : 64}
        unit={slider ? '%' : 'px'}
        enterBehavior="blur"
        {...(slider
          ? { rangePresentation: 'field' as const, scrub: { min: 0, max: 100, step: 1 } }
          : { stepperPlacement: 'sides' as const })}
        onPreviewValue={setValue}
        onCommitValue={setValue}
        onCancelValue={(origin) => {
          if (origin !== null) setValue(origin);
        }}
      />
    </InspectorPreviewFrame>
  );
}
function ScaleExample({ locale }: { locale: AppLocale }) {
  const label = translate('designSystem.page.compactInspectorPreviewScale', locale);
  const [value, setValue] = useState('100%');
  return (
    <InspectorPreviewFrame minHeight={96}>
      <SegmentedRow
        ariaLabel={label}
        label={label}
        value={value}
        onChange={setValue}
        options={['50%', '100%', '200%'].map((option) => ({ label: option, value: option }))}
      />
    </InspectorPreviewFrame>
  );
}
function ColorExample({ locale }: { locale: AppLocale }) {
  const label = translate('designSystem.page.compactInspectorPreviewStrokeColor', locale);
  const [value, setValue] = useState('#5985A399');
  return (
    <InspectorPreviewFrame minHeight={96}>
      <ColorField
        label={label}
        title={label}
        triggerVariant="swatch"
        allowAlpha
        value={value}
        onChange={setValue}
      />
    </InspectorPreviewFrame>
  );
}
function PaintExample({ locale }: { locale: AppLocale }) {
  const label = translate('designSystem.page.compactInspectorPreviewFill', locale);
  const [value, setValue] = useState<Paint>(() => createSolidPaint('#5985A3'));
  return (
    <InspectorPreviewFrame minHeight={96}>
      <CompactPaintSelector
        density="compact"
        triggerVariant="swatch"
        label={label}
        title={label}
        value={value}
        onChange={setValue}
        allowedModes={['solid', 'linear', 'radial', 'conic']}
      />
    </InspectorPreviewFrame>
  );
}
export const parameterExamples = [
  ['stepper', (locale: AppLocale) => <NumericExample locale={locale} slider={false} />],
  ['slider-input', (locale: AppLocale) => <NumericExample locale={locale} slider />],
  ['segments', (locale: AppLocale) => <ScaleExample locale={locale} />],
  ['alpha', (locale: AppLocale) => <ColorExample locale={locale} />],
  ['paint', (locale: AppLocale) => <PaintExample locale={locale} />],
] as const;
