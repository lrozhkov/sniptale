import { useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CommandPressScope, useCommandPress } from '@sniptale/ui/control-language/press';
import { getColorAlpha, setColorAlpha } from '@sniptale/foundation/color';
import { translate } from '../../platform/i18n';
import {
  COMPACT_INLINE_VALUE_SURFACE_CLASS_NAME,
  COMPACT_INLINE_VALUE_FOCUS_CLASS_NAME,
  COMPACT_INLINE_VALUE_INPUT_CLASS_NAME,
} from '../compact-inspector-controls/interactive-control-style';
import { cx } from '../compact-inspector-controls/shared';
import { useInspectorLayout } from '../compact-inspector-controls/layout';
import { CopyColor, HexValue } from './inspector-color-value';
import { ColorAlphaValue } from './inspector-alpha-value';
import {
  COLOR_SELECTOR_TRANSPARENT,
  hexToHsl,
  hexToRgb,
  resolvePickerColor,
  normalizeColorSelectorValue,
} from '@sniptale/ui/color-selector/helpers';
import type {
  ColorSelectorFormatMode,
  CompactColorSelectorProps,
} from '@sniptale/ui/color-selector/types';

type LocalInputProps = Pick<
  CompactColorSelectorProps,
  'localOnly' | 'initialLocalInput' | 'onLocalInputChange'
>;

function buildTriggerDisplayValue(value: string, formatMode: ColorSelectorFormatMode) {
  if (value.trim().toLowerCase() === COLOR_SELECTOR_TRANSPARENT) {
    return translate('shared.ui.colorSelectorTransparent');
  }

  const resolvedColor = resolvePickerColor(value);
  if (formatMode === 'rgb') {
    const rgbColor = hexToRgb(resolvedColor);
    return rgbColor
      ? `RGB(${rgbColor.red}, ${rgbColor.green}, ${rgbColor.blue})`
      : resolvedColor.toUpperCase();
  }

  if (formatMode === 'hsl') {
    const hslColor = hexToHsl(resolvedColor);
    return hslColor
      ? `HSL(${hslColor.hue}, ${hslColor.saturation}%, ${hslColor.lightness}%)`
      : resolvedColor.toUpperCase();
  }

  return resolvedColor.toUpperCase();
}

/** Inline structured-color editing shared by solid color and paint triggers. */
interface ColorValueProps extends LocalInputProps {
  value: string;
  displayValue: string;
  label: string;
  disabled: boolean;
  allowAlpha: boolean;
  allowTransparent: boolean;
  nativeValuePointerEditing?: boolean | undefined;
  onPreviewColor?: (color: string | null) => void;
  onCommit: (value: string) => void;
}

/** The outer swatch and its value use the same inspector-framing predicate. */
export function resolveFramedColorHex(inspector: boolean, value: string): string | null {
  return inspector ? setColorAlpha(value, 1) : null;
}

export function ColorValue(props: ColorValueProps) {
  const hex = resolveFramedColorHex(useInspectorLayout() || props.localOnly === true, props.value);
  if (!hex) return <ColorValueEdit {...props} />;
  return <FramedColorValue {...props} hex={hex.toUpperCase()} />;
}

function FramedColorValue(props: ColorValueProps & { hex: string }) {
  const errorTarget = useRef<HTMLDivElement>(null);
  const isTransparent = props.value.trim().toLowerCase() === COLOR_SELECTOR_TRANSPARENT;
  const transparentLabel = props.allowTransparent
    ? translate('shared.ui.colorSelectorTransparent')
    : undefined;
  const alpha = getColorAlpha(props.value) ?? 1;
  const fullHex = setColorAlpha(props.value, props.allowAlpha ? alpha : 1) ?? props.hex;
  const copyValue = (
    props.allowAlpha && fullHex.length === 7 ? `${fullHex}ff` : fullHex
  ).toUpperCase();
  const alphaLabel = `${props.label} · ${translate('shared.ui.colorSelectorAlpha')}`;

  return (
    <div className="sniptale-framed-color-value" data-alpha={props.allowAlpha || undefined}>
      {!isTransparent ? (
        <CopyColor
          value={copyValue}
          label={translate('shared.ui.colorSelectorCopy')}
          copy={{
            copiedHex: translate('shared.ui.colorSelectorCopied'),
            copyHexFailed: translate('shared.ui.colorSelectorCopyFailed'),
          }}
          disabled={props.disabled}
          className="color-copy sniptale-inline-color-copy"
        />
      ) : null}
      <HexValue
        key={props.disabled ? 'hex-locked' : 'hex-ready'}
        value={isTransparent ? (transparentLabel ?? props.displayValue) : props.hex}
        transparentLabel={transparentLabel}
        localOnly={props.localOnly === true}
        initialLocalInput={props.initialLocalInput}
        onLocalInputChange={props.onLocalInputChange}
        disabled={props.disabled}
        invalid={translate('shared.ui.colorSelectorInvalid')}
        errorTarget={errorTarget}
        nativePointerEditing={props.nativeValuePointerEditing}
        label={props.label}
        onCommit={({ color, hasAlpha }) => {
          if (color === COLOR_SELECTOR_TRANSPARENT) {
            if (!isTransparent) props.onCommit(color);
            return;
          }
          if (!hasAlpha && !isTransparent && color.toUpperCase() === props.hex) return;
          const next =
            props.allowAlpha && hasAlpha
              ? color
              : setColorAlpha(color, props.allowAlpha && !isTransparent ? alpha : 1);
          if (next && next !== props.value) props.onCommit(next);
        }}
      />
      {props.allowAlpha ? (
        <ColorAlphaValue
          key={props.disabled ? 'alpha-locked' : 'alpha-ready'}
          copy={{
            alpha: alphaLabel,
            editAlpha: alphaLabel,
            invalid: (max) => `${alphaLabel} (0–${max})`,
          }}
          disabled={props.disabled}
          errorTarget={errorTarget}
          value={Math.round(alpha * 100)}
          onPreview={(value) =>
            props.onPreviewColor?.(value === null ? null : setColorAlpha(props.value, value / 100))
          }
          onChange={(value) => {
            const next = setColorAlpha(props.value, value / 100);
            if (next && next !== props.value) props.onCommit(next);
          }}
        />
      ) : null}
      <div className="sniptale-framed-color-errors" ref={errorTarget} />
    </div>
  );
}

function ColorValueEdit(props: ColorValueProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(props.value);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  const completed = useRef(false);
  const scoped = useContext(CommandPressScope);
  const press = useCommandPress({
    disabled: props.disabled,
    enabled: scoped,
    onClick: () => {
      completed.current = false;
      setDraft(props.value);
      setEditing(true);
    },
  });
  useEffect(() => {
    setEditing(false);
    setInvalid(false);
  }, [props.value, props.disabled]);
  const focusInput = useCallback((input: HTMLInputElement | null) => {
    if (input) {
      input.focus();
      input.select();
    }
  }, []);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const finish = (cancel: boolean, restoreFocus: boolean) => {
    if (completed.current) return;
    const normalized = normalizeColorSelectorValue(draft);
    const valid =
      normalized !== null &&
      (props.allowTransparent || normalized !== COLOR_SELECTOR_TRANSPARENT) &&
      (props.allowAlpha ||
        normalized === COLOR_SELECTOR_TRANSPARENT ||
        getColorAlpha(normalized) === 1);
    if (!cancel && !valid) {
      setInvalid(true);
      return;
    }
    completed.current = true;
    setEditing(false);
    setInvalid(false);
    if (!cancel && normalized && normalized !== props.value) props.onCommit(normalized);
    if (restoreFocus) queueMicrotask(() => buttonRef.current?.focus({ preventScroll: true }));
  };
  if (editing)
    return (
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          data-ui="shared.ui.color-selector.value-editor"
          className={cx(
            'flex min-w-0 flex-col justify-center',
            COMPACT_INLINE_VALUE_SURFACE_CLASS_NAME,
            COMPACT_INLINE_VALUE_FOCUS_CLASS_NAME
          )}
        >
          <input
            ref={focusInput}
            aria-label={props.label}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            title={invalid ? translate('shared.ui.colorSelectorInvalid') : props.label}
            disabled={props.disabled}
            spellCheck={false}
            className={cx(COMPACT_INLINE_VALUE_INPUT_CLASS_NAME, 'w-full min-h-0')}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setInvalid(false);
            }}
            onBlur={() => finish(false, false)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              event.stopPropagation();
              if (event.key === 'Enter' || event.key === 'Escape') {
                event.preventDefault();
                finish(event.key === 'Escape', true);
              }
            }}
          />
          {invalid ? (
            <span
              id={errorId}
              role="alert"
              className="block w-full shrink-0 truncate text-right text-[10px] leading-3"
            >
              {translate('shared.ui.colorSelectorInvalid')}
            </span>
          ) : null}
        </span>
      </span>
    );
  return (
    <button
      {...press.props}
      ref={buttonRef}
      type="button"
      disabled={props.disabled}
      aria-label={props.label}
      title={props.displayValue}
      data-ui="shared.ui.color-selector.value-trigger"
      data-command-press={scoped ? '' : undefined}
      className={[
        COMPACT_INLINE_VALUE_SURFACE_CLASS_NAME,
        COMPACT_INLINE_VALUE_FOCUS_CLASS_NAME,
        'min-w-0 flex-1 truncate text-right text-[length:var(--sniptale-compact-font-size,12px)] font-semibold',
        'focus-visible:outline focus-visible:outline-1',
      ].join(' ')}
    >
      {props.displayValue}
    </button>
  );
}

export function ColorSelectorTrigger(
  props: LocalInputProps & {
    active?: boolean;
    variant?: 'value' | 'swatch';
    disabled?: boolean;
    formatMode: ColorSelectorFormatMode;
    label: string;
    pickerOnly?: boolean;
    nativeValuePointerEditing?: boolean | undefined;
    value: string;
    allowAlpha?: boolean;
    allowTransparent?: boolean;
    onCommit: (value: string) => void;
    onOpenPicker: () => void;
  }
) {
  const inspector = useInspectorLayout();
  const compactSwatch = props.pickerOnly === true && props.variant === 'swatch';
  const framed =
    !props.pickerOnly &&
    resolveFramedColorHex(inspector || props.localOnly === true, props.value) !== null;
  const displayValue = buildTriggerDisplayValue(props.value, props.formatMode);
  const descriptionId = useId();
  const [preview, setPreview] = useState<string | null>(null);
  const swatchColor =
    preview ??
    (props.value === COLOR_SELECTOR_TRANSPARENT ? 'transparent' : resolvePickerColor(props.value));
  return (
    <div
      className={cx(
        'relative flex items-center text-[var(--sniptale-color-text-primary)]',
        compactSwatch ? 'w-auto shrink-0 gap-0' : 'w-full min-w-0 max-w-full gap-1',
        props.disabled && 'cursor-not-allowed opacity-55'
      )}
      aria-disabled={props.disabled || undefined}
      data-ui="shared.ui.color-selector.trigger"
      data-variant={props.variant ?? 'value'}
      data-picker-only={props.pickerOnly ? 'true' : undefined}
      data-framed-color={framed || undefined}
    >
      <button
        type="button"
        disabled={props.disabled}
        aria-label={translate('shared.ui.colorSelectorChooseColor')}
        aria-expanded={props.active === true}
        // In the palette editor the adjacent field already shows the HEX value.
        // A duplicate focus hint would consume Escape after the picker restores focus.
        data-own-hints={props.localOnly ? 'true' : undefined}
        aria-describedby={props.localOnly ? descriptionId : undefined}
        title={props.localOnly ? undefined : displayValue}
        onMouseDown={(event) => {
          const input = event.currentTarget.parentElement?.querySelector('input');
          if (input) flushSync(() => input.blur());
        }}
        onClick={(event) => {
          if (props.localOnly) {
            const invalid = event.currentTarget.parentElement?.querySelector<HTMLInputElement>(
              'input[aria-invalid="true"]'
            );
            if (invalid) {
              invalid.focus();
              return;
            }
          }
          props.onOpenPicker();
        }}
        className={[
          'inline-flex h-[var(--sniptale-compact-control-height,32px)] w-6 shrink-0',
          'items-center justify-center rounded-[7px] bg-transparent',
          'focus-visible:outline focus-visible:outline-1',
        ].join(' ')}
        data-ui="shared.ui.color-selector.picker-trigger"
      >
        <span
          aria-hidden="true"
          className="h-4 w-4 rounded-[6px] border border-[var(--sniptale-color-border-soft)]"
          style={{
            backgroundImage: [
              `linear-gradient(${swatchColor}, ${swatchColor})`,
              'var(--sniptale-swatch-checkerboard)',
            ].join(', '),
            backgroundSize: '100% 100%, 8px 8px',
          }}
        />
      </button>
      {props.localOnly ? (
        <span id={descriptionId} hidden>
          {displayValue}
        </span>
      ) : null}
      {props.pickerOnly ? null : (
        <ColorValue
          key={String(props.active === true)}
          value={props.value}
          displayValue={displayValue}
          label={props.label}
          disabled={props.disabled === true || props.active === true}
          allowAlpha={props.allowAlpha !== false}
          allowTransparent={props.allowTransparent !== false}
          localOnly={props.localOnly === true}
          initialLocalInput={props.initialLocalInput}
          onLocalInputChange={props.onLocalInputChange}
          nativeValuePointerEditing={props.nativeValuePointerEditing}
          onPreviewColor={setPreview}
          onCommit={props.onCommit}
        />
      )}
    </div>
  );
}
