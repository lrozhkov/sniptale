import { useState, type ReactNode } from 'react';
import { createSolidPaint, type Paint } from '@sniptale/foundation/paint';
import { translate, type AppLocale } from '../../../platform/i18n';
import { SearchableSelect } from '../../../ui/compact-inspector-controls/searchable-select';
import { LinkedDimensions } from '../../../ui/compact-inspector-controls/linked-dimensions';
import { NumericValueField } from '../../../ui/compact-inspector-controls/numeric';
import { CompactColorSelector } from '../../../ui/color-selector';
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
function DimensionsExample({ locale }: { locale: AppLocale }) {
  const [width, setWidth] = useState(1280);
  const [height, setHeight] = useState(720);
  const [ratio, setRatio] = useState<number | null>(width / height);
  return (
    <InspectorPreviewFrame minHeight={112}>
      <LinkedDimensions
        width={width}
        height={height}
        locked={ratio !== null}
        widthLabel={translate('editor.compact.widthDimension', locale)}
        heightLabel={translate('editor.compact.heightDimension', locale)}
        lockLabel={translate('editor.compact.keepAspectRatio', locale)}
        onToggleLock={() => setRatio(ratio === null ? width / height : null)}
        onWidthChange={(value) => {
          setWidth(value);
          if (ratio) setHeight(Math.max(1, Math.round(value / ratio)));
        }}
        onHeightChange={(value) => {
          setHeight(value);
          if (ratio) setWidth(Math.max(1, Math.round(value * ratio)));
        }}
      />
    </InspectorPreviewFrame>
  );
}
function ToolbarExample({ locale }: { locale: AppLocale }) {
  const [value, setValue] = useState(12);
  const [color, setColor] = useState('#5985A3');
  const label = translate('designSystem.page.compactInspectorPreviewStrokeColor', locale);
  return (
    <InspectorPreviewFrame minHeight={80}>
      <div className="flex items-center gap-2">
        <NumericValueField
          density="compact"
          min={1}
          max={100}
          unit="px"
          label={translate('designSystem.page.compactInspectorPreviewSize', locale)}
          value={value}
          onCommitValue={setValue}
          onPreviewValue={setValue}
        />
        <CompactColorSelector
          pickerOnly
          triggerVariant="swatch"
          label={label}
          title={label}
          value={color}
          onChange={setColor}
        />
      </div>
    </InspectorPreviewFrame>
  );
}
function SearchExample({ locale }: { locale: AppLocale }) {
  const [value, setValue] = useState('lucide');
  return (
    <InspectorPreviewFrame minHeight={96}>
      <SearchableSelect
        labels={{
          label: translate('editor.elements.collectionFilter', locale),
          searchLabel: translate('editor.elements.searchCollections', locale),
          emptyLabel: translate('editor.elements.emptySearch', locale),
        }}
        value={value}
        onChange={setValue}
        options={[
          { value: 'lucide', label: 'Lucide' },
          { value: 'tabler', label: 'Tabler Icons' },
          { value: 'mdi', label: 'Material Design Icons', keywords: 'mdi' },
        ]}
      />
    </InspectorPreviewFrame>
  );
}
export const parameterExamples = [
  ['searchable-select', (locale: AppLocale) => <SearchExample locale={locale} />],
  ['dimensions', (locale: AppLocale) => <DimensionsExample locale={locale} />],
  ['toolbar-values', (locale: AppLocale) => <ToolbarExample locale={locale} />],
  ['stepper', (locale: AppLocale) => <NumericExample locale={locale} slider={false} />],
  ['slider-input', (locale: AppLocale) => <NumericExample locale={locale} slider />],
  ['segments', (locale: AppLocale) => <ScaleExample locale={locale} />],
  ['alpha', (locale: AppLocale) => <ColorExample locale={locale} />],
  ['paint', (locale: AppLocale) => <PaintExample locale={locale} />],
] as const;
