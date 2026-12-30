import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { TriangleAlert, Type } from 'lucide-react';
import { FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE } from '@sniptale/ui/floating-interactions/ownership';
import { isLibraryFont, libraryFontFamily } from '@sniptale/runtime-contracts/validation/text';
import { translate } from '../../platform/i18n';
import { fontName, type FontEditor } from '../../workflows/fonts/catalog';
import {
  prepareLibraryFonts,
  firstMissingGlyph,
  fontCoverage,
} from '../../workflows/fonts/prepare';
import { FontMenu, type FontChange } from './menu';
import type { FontWeightChoice } from './emphasis';
import { quickName, previewPhrase } from './model';
import { useFontMode } from './use-mode';
import { CompactSelectTrigger } from '../compact-inspector-controls/select-trigger';
import '../compact-inspector-controls/inspector-select.css';
import '../compact-inspector-controls/inspector-text-fields.css';
import './styles.css';

export interface FontFieldProps {
  editor: FontEditor;
  value?: string | undefined;
  text?: string | undefined;
  weight?: FontWeightChoice | undefined;
  italic?: boolean | undefined;
  label?: string | undefined;
  disabled?: boolean | undefined;
  toolbar?: boolean | undefined;
  callout?: boolean | undefined;
  vertical?: boolean | undefined;
  children: ReactNode | ((name: string) => ReactNode);
  onChange: FontChange;
  onOpenChange?: ((open: boolean) => void) | undefined;
}

export function useFontLabel(value: string | undefined, portable: boolean) {
  const [current, setCurrent] = useState<{ value: string; name: string; missing: boolean }>();
  useEffect(() => {
    if (!isLibraryFont(value) || !/^face-(file|system)-/u.test(value)) return;
    let active = true;
    const refresh = () => {
      void Promise.all([
        fontName(value).catch(() => undefined),
        prepareLibraryFonts([value], { strict: true, portable }).then(
          () => false,
          () => true
        ),
      ]).then(([name, missing]) => {
        if (active) setCurrent({ value, name: name ?? translate('fonts.missing'), missing });
      });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [value, portable]);
  return current && current.value === value ? current : { name: quickName(value), missing: false };
}

function useFallbackWarning(value: string | undefined, text: string, portable: boolean) {
  const [coverage, setCoverage] = useState<{
    id: string;
    primary: (code: number) => boolean;
    fallback: (code: number) => boolean;
  }>();
  const enabled = !!text && isLibraryFont(value);
  useEffect(() => {
    if (!enabled || typeof FontFace === 'undefined') return;
    let active = true;
    const primary = fontCoverage(value, portable);
    void Promise.all([primary, value === 'face-golos' ? primary : fontCoverage('face-golos', true)])
      .then(([source, fallback]) => {
        if (active) setCoverage({ id: value, primary: source, fallback });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [value, portable, enabled]);
  if (!coverage || coverage.id !== value || !text) return '';
  const glyph = firstMissingGlyph(text, coverage.primary);
  if (!glyph) return '';
  const missing = firstMissingGlyph(
    text,
    (code) => coverage.primary(code) || coverage.fallback(code)
  );
  return translate(missing ? 'fonts.unsupported' : 'fonts.fallback') + ' · ' + (missing || glyph);
}

export function FontField(props: FontFieldProps) {
  const { editor, value, disabled, toolbar, vertical } = props;
  const [library, setMode] = useFontMode(editor);
  const menuId = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const portable = editor === 'guide' || editor === 'tour';
  const { name, missing } = useFontLabel(value, portable);
  const selected =
    value === 'handwritten' || (value === 'cursive' && props.callout)
      ? 'face-marck'
      : value === 'sans'
        ? 'face-golos'
        : value;
  const switchLabel = translate(library ? 'fonts.quick' : 'fonts.toggle');
  const label = props.label ?? translate('fonts.title');
  const show = (next: boolean) => {
    setOpen(next);
    props.onOpenChange?.(next);
  };
  const close = (focus = true) => {
    show(false);
    if (focus) (trigger.current ?? toggle.current)?.focus({ preventScroll: true });
  };
  const glyphWarning = useFallbackWarning(selected, props.text ?? '', portable);
  const warning = missing ? translate('fonts.unavailable') : glyphWarning;
  const alert = warning && (
    <span className="sniptale-font-warning" role="status" title={warning} aria-label={warning}>
      <TriangleAlert size={14} aria-hidden />
    </span>
  );
  return (
    <div
      ref={anchor}
      className="sniptale-font-field"
      data-toolbar={!!toolbar}
      data-vertical={!!vertical}
      data-library={library}
      data-open={open}
      data-missing={missing}
      {...{ [FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE]: menuId }}
      title={warning || undefined}
    >
      <button
        type="button"
        ref={toggle}
        data-ui="font-toggle"
        className="sniptale-font-toggle sniptale-focus-ring"
        title={switchLabel + (value && isLibraryFont(value) ? ' · ' + name : '')}
        aria-label={switchLabel}
        disabled={disabled}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          setMode(!library);
          show(!library);
        }}
      >
        {toolbar && isLibraryFont(value) ? (
          <span style={{ fontFamily: libraryFontFamily(value) }}>{translate('fonts.sample')}</span>
        ) : (
          <Type size={toolbar ? 16 : 14} aria-hidden />
        )}
      </button>
      {library ? (
        <CompactSelectTrigger
          triggerRef={trigger}
          menuId={menuId}
          data-ui="font-trigger"
          className="sniptale-inspector-select sniptale-font-trigger"
          disabled={disabled}
          aria-haspopup="grid"
          open={open && !disabled}
          selectedOption={{
            value: selected ?? '',
            label: vertical ? translate('fonts.sample') : name,
            icon: alert,
          }}
          aria-label={[label, name, warning].filter(Boolean).join(' · ')}
          title={warning || name}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => show(!open)}
        />
      ) : typeof props.children === 'function' ? (
        props.children(name)
      ) : (
        props.children
      )}
      {!library && alert}
      {library && open && !disabled && anchor.current && (
        <FontMenu
          key={editor + ':' + value + ':' + previewPhrase(props.text ?? '')}
          anchor={anchor.current}
          id={menuId}
          portable={portable}
          vertical={!!vertical}
          value={selected ?? ''}
          text={previewPhrase(props.text ?? '')}
          weight={props.weight ?? 400}
          italic={!!props.italic}
          onChange={props.onChange}
          close={close}
        />
      )}
    </div>
  );
}
