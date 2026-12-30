import { ArrowDown, ArrowUp, Eye, EyeOff, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { EditorIconButton } from '@sniptale/ui/editor-chrome';
import {
  createSourceImageFilter,
  parseSourceImageFilterStack,
  type SourceImageFilterStack,
  type SourceImageFilter,
} from '../features/image-filters/contract';
import { translate, type TranslationKey } from '../platform/i18n';
import { CompactSelect } from './compact-inspector-controls';
import { InspectorDisclosureView } from './compact-inspector-controls/disclosure';
import { DraftNumericRow } from './compact-inspector-controls/numeric-preview';

export const MAX_SOURCE_IMAGE_FILTERS = 16;
const kinds = [
  'color',
  'monochrome',
  'sepia',
  'blur',
  'sharpen',
  'pixelate',
  'vignette',
  'grain',
  'bloom',
] as const;
const names: Record<SourceImageFilter['kind'], TranslationKey> = {
  color: 'videoEditor.sidebar.sourceFiltersColor',
  monochrome: 'videoEditor.sidebar.sourceFiltersMonochrome',
  sepia: 'videoEditor.sidebar.sourceFiltersSepia',
  sharpen: 'videoEditor.sidebar.sourceFiltersSharpen',
  pixelate: 'videoEditor.sidebar.sourceFiltersPixelate',
  vignette: 'videoEditor.sidebar.sourceFiltersVignette',
  grain: 'videoEditor.sidebar.sourceFiltersGrain',
  blur: 'videoEditor.sidebar.sourceFiltersBlur',
  bloom: 'videoEditor.sidebar.sourceFiltersBloom',
};
const addNames: Record<SourceImageFilter['kind'], TranslationKey> = {
  color: 'videoEditor.sidebar.sourceFiltersAddColor',
  monochrome: 'videoEditor.sidebar.sourceFiltersAddMonochrome',
  sepia: 'videoEditor.sidebar.sourceFiltersAddSepia',
  sharpen: 'videoEditor.sidebar.sourceFiltersAddSharpen',
  pixelate: 'videoEditor.sidebar.sourceFiltersAddPixelate',
  vignette: 'videoEditor.sidebar.sourceFiltersAddVignette',
  grain: 'videoEditor.sidebar.sourceFiltersAddGrain',
  blur: 'videoEditor.sidebar.sourceFiltersAddBlur',
  bloom: 'videoEditor.sidebar.sourceFiltersAddBloom',
};
const ranges: Record<
  string,
  { min: number; max: number; step: number; labelKey: TranslationKey } | undefined
> = {
  strength: { min: 0, max: 4, step: 0.01, labelKey: 'videoEditor.sidebar.sourceFiltersStrength' },
  size: { min: 0, max: 128, step: 1, labelKey: 'videoEditor.sidebar.sourceFiltersPixelSize' },
  amount: { min: 0, max: 1, step: 0.01, labelKey: 'videoEditor.sidebar.sourceFiltersAmount' },
  softness: { min: 0, max: 2, step: 0.01, labelKey: 'videoEditor.sidebar.sourceFiltersSoftness' },
  seed: { min: 0, max: 4294967295, step: 1, labelKey: 'videoEditor.sidebar.sourceFiltersSeed' },
  brightness: {
    min: 0,
    max: 4,
    step: 0.01,
    labelKey: 'videoEditor.sidebar.sourceFiltersBrightness',
  },
  exposure: { min: -4, max: 4, step: 0.01, labelKey: 'videoEditor.sidebar.sourceFiltersExposure' },
  contrast: { min: 0, max: 4, step: 0.01, labelKey: 'videoEditor.sidebar.sourceFiltersContrast' },
  saturation: {
    min: 0,
    max: 4,
    step: 0.01,
    labelKey: 'videoEditor.sidebar.sourceFiltersSaturation',
  },
  temperature: {
    min: -1,
    max: 1,
    step: 0.01,
    labelKey: 'videoEditor.sidebar.sourceFiltersTemperature',
  },
  tint: { min: -1, max: 1, step: 0.01, labelKey: 'videoEditor.sidebar.sourceFiltersTint' },
  radius: { min: 0, max: 64, step: 0.1, labelKey: 'videoEditor.sidebar.sourceFiltersRadius' },
  threshold: { min: 0, max: 1, step: 0.01, labelKey: 'videoEditor.sidebar.sourceFiltersThreshold' },
  gain: { min: 0, max: 4, step: 0.01, labelKey: 'videoEditor.sidebar.sourceFiltersGain' },
};
/** Controlled fields only. Each editor retains command, history, preview and persistence authority. */
type FilterProps = {
  value: SourceImageFilterStack | undefined;
  disabled?: boolean | undefined;
  onChange(value: SourceImageFilterStack | undefined): void;
  renderAdd?(props: {
    options: readonly { value: SourceImageFilter['kind']; label: string }[];
    disabled: boolean;
    add(kind: SourceImageFilter['kind']): void;
  }): ReactNode;
};

function appendSourceFilter(
  value: SourceImageFilterStack | undefined,
  kind: SourceImageFilter['kind']
) {
  const filters = value?.filters ?? [];
  if (filters.length >= MAX_SOURCE_IMAGE_FILTERS) return null;
  const entry = createSourceImageFilter(kind, crypto.randomUUID());
  return parseSourceImageFilterStack({ version: 1, filters: [...filters, entry] });
}

function SourceImageFilterPicker(props: FilterProps) {
  const filters = props.value?.filters ?? [];
  const options = kinds.map((kind) => ({ value: kind, label: translate(addNames[kind]) }));
  const disabled = !!props.disabled || filters.length >= MAX_SOURCE_IMAGE_FILTERS;
  const add = (kind: SourceImageFilter['kind']) => {
    if (disabled) return;
    const stack = appendSourceFilter(props.value, kind);
    if (stack) props.onChange(stack);
  };
  if (props.renderAdd) return props.renderAdd({ options, disabled, add });
  return (
    <CompactSelect
      aria-label={translate('videoEditor.sidebar.sourceFiltersAdd')}
      placeholder={translate('videoEditor.sidebar.sourceFiltersAdd')}
      value=""
      disabled={disabled}
      options={options}
      onChange={add}
    />
  );
}

export function SourceImageFilterFields(props: FilterProps & { revealId?: string | undefined }) {
  const filters = props.value?.filters ?? [];
  const publish = (next: unknown) => {
    if (props.disabled) return;
    const parsed = parseSourceImageFilterStack({ version: 1, filters: next });
    if (parsed) props.onChange(parsed.filters.length ? parsed : undefined);
  };
  const change = (id: string, patch: Partial<SourceImageFilter>) =>
    publish(filters.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  const move = (index: number, delta: number) => {
    const next = [...filters],
      from = next[index],
      target = next[index + delta];
    if (!from || !target) return;
    next[index] = target;
    next[index + delta] = from;
    publish(next);
  };
  return (
    <fieldset
      className="m-0 min-w-0 border-0 p-0 sniptale-parameter-stack"
      data-ui="shared.ui.source-image-filter-fields"
    >
      <SourceImageFilterPicker {...props} />
      {filters.length === 0 && !props.renderAdd ? (
        <p className="m-0 text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('videoEditor.sidebar.sourceFiltersEmpty')}
        </p>
      ) : null}
      {filters.map((entry, index) => (
        <SourceFilterStage
          key={entry.id}
          filter={entry}
          reveal={props.revealId === entry.id}
          disabled={!!props.disabled}
          first={index === 0}
          last={index === filters.length - 1}
          onToggle={() => change(entry.id, { enabled: !entry.enabled })}
          onMove={(delta) => move(index, delta)}
          onRemove={() => publish(filters.filter((item) => item.id !== entry.id))}
        >
          <fieldset
            disabled={!!props.disabled || !entry.enabled}
            className="m-0 min-w-0 border-0 p-0 sniptale-parameter-stack sniptale-parameter-dependents"
          >
            <DraftNumericRow
              label={translate('videoEditor.sidebar.sourceFiltersIntensity')}
              rangePresentation="field"
              enterBehavior="blur"
              value={entry.intensity * 100}
              min={0}
              max={100}
              step={1}
              precision={0}
              unit="%"
              disabled={!!props.disabled || !entry.enabled}
              onChange={(value) => change(entry.id, { intensity: value / 100 })}
            />
            {Object.entries(entry.parameters).map(([key, value]) => {
              const range =
                entry.kind === 'vignette' && key === 'radius'
                  ? {
                      min: 0,
                      max: 2,
                      step: 0.01,
                      labelKey: 'videoEditor.sidebar.sourceFiltersVignetteRadius' as const,
                    }
                  : ranges[key];
              if (!range) return null;
              return (
                <DraftNumericRow
                  key={key}
                  label={translate(range.labelKey)}
                  enterBehavior="blur"
                  {...(key === 'seed'
                    ? { stepperPlacement: 'none' }
                    : { rangePresentation: 'field' })}
                  unit=""
                  value={value}
                  min={range.min}
                  max={range.max}
                  step={range.step}
                  precision={key === 'seed' ? 0 : 2}
                  disabled={!!props.disabled || !entry.enabled}
                  onChange={(value) =>
                    publish(
                      filters.map((item) =>
                        item.id === entry.id
                          ? { ...item, parameters: { ...item.parameters, [key]: value } }
                          : item
                      )
                    )
                  }
                />
              );
            })}
          </fieldset>
        </SourceFilterStage>
      ))}
    </fieldset>
  );
}

function SourceFilterStage(props: {
  filter: SourceImageFilter;
  reveal: boolean;
  disabled: boolean;
  first: boolean;
  last: boolean;
  onToggle(): void;
  onMove(delta: number): void;
  onRemove(): void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(props.reveal);
  const stage = useRef<HTMLElement>(null);
  useEffect(() => {
    if (props.reveal) {
      setOpen(true);
      stage.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [props.reveal]);
  const { filter, disabled } = props;
  const label = translate(names[filter.kind]);
  return (
    <section
      className="min-w-0 border-t border-[var(--sniptale-color-border-soft)] pt-1.5"
      ref={stage}
      data-source-filter-id={filter.id}
    >
      <InspectorDisclosureView
        dataUi="shared.ui.source-image-filter-stage"
        variant="structural"
        label={label}
        collapsedChevron="right"
        localSpaceActivation
        open={open}
        onOpenChange={setOpen}
        bodyClassName="sniptale-parameter-stack"
        actions={
          <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label={label}>
            <EditorIconButton
              title={translate('videoEditor.sidebar.sourceFiltersEnabled')}
              variant="utility"
              aria-pressed={filter.enabled}
              disabled={disabled}
              onClick={props.onToggle}
              className={
                filter.enabled
                  ? 'text-[var(--sniptale-color-accent)] enabled:hover:text-[var(--sniptale-color-accent-emphasis)]'
                  : 'opacity-45'
              }
            >
              {filter.enabled ? (
                <Eye size={15} aria-hidden="true" />
              ) : (
                <EyeOff size={15} aria-hidden="true" />
              )}
            </EditorIconButton>
            <EditorIconButton
              title={translate('videoEditor.sidebar.sourceFiltersUp')}
              variant="utility"
              disabled={disabled || props.first}
              onClick={() => props.onMove(-1)}
            >
              <ArrowUp size={15} aria-hidden="true" />
            </EditorIconButton>
            <EditorIconButton
              title={translate('videoEditor.sidebar.sourceFiltersDown')}
              variant="utility"
              disabled={disabled || props.last}
              onClick={() => props.onMove(1)}
            >
              <ArrowDown size={15} aria-hidden="true" />
            </EditorIconButton>
            <EditorIconButton
              title={translate('common.actions.delete')}
              variant="utility"
              danger
              disabled={disabled}
              onClick={props.onRemove}
            >
              <Trash2 size={15} aria-hidden="true" />
            </EditorIconButton>
          </div>
        }
      >
        {props.children}
      </InspectorDisclosureView>
    </section>
  );
}
