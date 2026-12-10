import { useCallback, useEffect, useRef } from 'react';
import { CompactColorSelector } from '../color-selector';
import { CompactSelect, type CompactSelectOption } from '../compact-inspector-controls/select';
import { HighlighterPresetPropertyField } from './inspector-field';

interface BoundColorSourceOption<TSource extends string = string> {
  label: string;
  value: TSource;
}

interface BoundColorSourceFieldProps<TSource extends string = string> {
  compactLabel?: boolean;
  /** Editable color value used when `source === customSource`. */
  customColor: string;
  /** Source value that enables direct color editing. Defaults to `'custom'`. */
  customSource?: TSource;
  /** Optional role identifier exposed via `data-color-role` for diagnostics and tests. */
  dataRole?: string | undefined;
  disabled?: boolean | undefined;
  label: string;
  /**
   * Compact single-line layout by default (adapts to 2 rows via flex-wrap only when the container
   * is too narrow to show both controls without truncation). Pass `'stacked'` to force 2 rows.
   */
  layout?: 'inline' | 'stacked';
  onColorChange: (value: string) => void;
  /** Notifies parent popovers when either the source menu or color picker floating layer opens. */
  onOpenChange?: ((open: boolean) => void) | undefined;
  onSourceChange: (value: TSource) => void;
  options: readonly BoundColorSourceOption<TSource>[];
  palette: readonly string[];
  /** Computed color rendered in the read-only swatch when `source !== customSource`. */
  resolvedColor: string;
  source: TSource;
  sourceAriaLabel?: string | undefined;
}

const CHECKERBOARD_BACKGROUND = [
  'linear-gradient(45deg, rgba(128, 128, 128, 0.22) 25%, transparent 25%,',
  'transparent 75%, rgba(128, 128, 128, 0.22) 75%) 0 0 / 8px 8px,',
  'linear-gradient(45deg, rgba(128, 128, 128, 0.22) 25%, transparent 25%,',
  'transparent 75%, rgba(128, 128, 128, 0.22) 75%) 4px 4px / 8px 8px',
].join(' ');

/** Direct color-source selector with editable picker for custom values and read-only preview swatch. */
export function BoundColorSourceField<TSource extends string = string>(
  props: BoundColorSourceFieldProps<TSource>
) {
  const customSource = props.customSource ?? ('custom' as TSource);
  const isCustom = props.source === customSource;
  const openStateRef = useRef({ picker: false, select: false });
  const lastReportedOpenRef = useRef(false);
  const onOpenChangeRef = useRef(props.onOpenChange);
  onOpenChangeRef.current = props.onOpenChange;

  const emitOpenChange = useCallback(() => {
    const nextOpen = openStateRef.current.select || openStateRef.current.picker;
    if (nextOpen === lastReportedOpenRef.current) return;
    lastReportedOpenRef.current = nextOpen;
    onOpenChangeRef.current?.(nextOpen);
  }, []);

  const handleSelectOpenChange = useCallback(
    (open: boolean) => {
      openStateRef.current.select = open;
      emitOpenChange();
    },
    [emitOpenChange]
  );

  const handlePickerOpenChange = useCallback(
    (open: boolean) => {
      openStateRef.current.picker = open;
      emitOpenChange();
    },
    [emitOpenChange]
  );

  useEffect(() => {
    if (!isCustom && openStateRef.current.picker) {
      openStateRef.current.picker = false;
      emitOpenChange();
    }
  }, [emitOpenChange, isCustom]);

  useEffect(
    () => () => {
      if (lastReportedOpenRef.current) {
        lastReportedOpenRef.current = false;
        onOpenChangeRef.current?.(false);
      }
    },
    []
  );

  const selectOptions: readonly CompactSelectOption<TSource>[] = props.options.map((option) => ({
    label: option.label,
    value: option.value,
  }));
  const sourceAriaLabel = props.sourceAriaLabel ?? props.label;
  const isStacked = isCustom && props.layout === 'stacked';
  const colorSelector = (
    <CompactColorSelector
      className={isStacked ? 'w-full min-w-0' : 'min-w-[136px] flex-[1.4_1_136px]'}
      disabled={props.disabled === true}
      label={props.label}
      onChange={props.onColorChange}
      onOpenChange={handlePickerOpenChange}
      palette={props.palette}
      title={props.label}
      value={props.customColor}
    />
  );
  const sourceSelect = (
    <CompactSelect
      aria-label={sourceAriaLabel}
      containerClassName={
        isStacked ? 'w-full min-w-0' : isCustom ? 'min-w-[92px] flex-[1_0_92px]' : 'min-w-0 flex-1'
      }
      dataUi="shared.highlighter-preset-editor.bound-color-source-select"
      disabled={props.disabled === true}
      onChange={props.onSourceChange}
      onOpenChange={handleSelectOpenChange}
      options={selectOptions}
      value={props.source}
    />
  );

  return (
    <HighlighterPresetPropertyField
      label={props.label}
      {...(props.compactLabel ? { compactLabel: true } : {})}
    >
      <div
        className={
          isStacked
            ? 'flex min-w-0 w-full flex-col gap-1.5'
            : isCustom
              ? 'flex min-w-0 w-full flex-wrap items-center gap-1.5'
              : 'flex min-w-0 w-full items-center gap-1.5'
        }
        data-color-role={props.dataRole}
        data-color-source={props.source}
        data-layout={isStacked ? 'stacked' : 'inline'}
        data-ui="shared.highlighter-preset-editor.bound-color-source-field"
      >
        {isCustom && !isStacked ? (
          <>
            {colorSelector}
            {sourceSelect}
          </>
        ) : (
          <>
            {sourceSelect}
            {isCustom ? (
              colorSelector
            ) : (
              <span
                aria-label={`${props.label}: ${props.resolvedColor}`}
                className={[
                  'relative inline-flex h-7 w-7 shrink-0 overflow-hidden rounded-[4px]',
                  'border border-solid border-[color:var(--sniptale-color-field-border)]',
                ].join(' ')}
                data-resolved-color={props.resolvedColor}
                data-ui="shared.highlighter-preset-editor.bound-color-preview"
                role="img"
                style={{ background: CHECKERBOARD_BACKGROUND }}
                title={props.resolvedColor}
              >
                <span
                  aria-hidden="true"
                  className="h-full w-full"
                  style={{ backgroundColor: props.resolvedColor }}
                />
              </span>
            )}
          </>
        )}
      </div>
    </HighlighterPresetPropertyField>
  );
}
