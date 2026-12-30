import type { ComponentType } from 'react';
import type {
  CompactInspectorUnit,
  InspectorDisclosureProps,
} from '../compact-inspector-controls/shared';
import { AlignLeft, AlignCenter, AlignRight, Bold, Italic, Strikethrough } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import {
  ColorField,
  TextareaField,
  SegmentedRow,
  ToggleField,
} from '../compact-inspector-controls';
import {
  parseQuickEditWatermark,
  watermarkFontFamily,
  type QuickEditWatermarkSettings,
} from '../../features/video/project/scene/watermark';
import { translate } from '../../platform/i18n';
import { ToggleGrid } from '../compact-inspector-controls/toggle-grid';
import { FontField } from '../font-field';
import { selectedFontEmphasis } from '../font-field/emphasis';
import { CompactSegmentedSelector } from '../compact-inspector-controls/control-renderers';
import { InspectorParameterRow } from '../compact-inspector-controls/layout';
import { PreviewNumericRow as ReviewPreviewNumberRow } from '../compact-inspector-controls/numeric-preview';

type TextDraft = {
  projectId: string | undefined;
  accepted: string | undefined;
  invalid?: { value: string } | undefined;
  onReset?: ((value: string) => void) | undefined;
};

/** The settings owner stays mounted even while the text control is absent. */
export function useWatermarkTextDraft(projectId: string | undefined, accepted: string | undefined) {
  return useMemo<TextDraft>(() => ({ projectId, accepted }), [projectId, accepted]);
}

export type WatermarkBinding = {
  Disclosure: ComponentType<InspectorDisclosureProps>;
  settings: QuickEditWatermarkSettings;
  textDraft?: TextDraft | undefined;
  onChange(settings: QuickEditWatermarkSettings): Promise<boolean>;
  onPreview(settings: QuickEditWatermarkSettings | null): void;
};
type Binding = WatermarkBinding;

function WatermarkTextDraft({ settings, textDraft, onChange, onPreview }: Binding) {
  const memory = textDraft?.accepted === settings.text.value ? textDraft : undefined;
  const [draft, setDraft] = useState(() => memory?.invalid?.value ?? settings.text.value);
  const accepted = useRef(settings.text.value);
  const composing = useRef(false);
  const saving = useRef<symbol | null>(null);
  const preview = useRef(onPreview);
  preview.current = onPreview;
  const errorId = useId();
  useEffect(() => {
    setDraft(memory?.invalid?.value ?? settings.text.value);
    accepted.current = settings.text.value;
    saving.current = null;
    if (!memory) return;
    memory.onReset = (value) => {
      saving.current = null;
      accepted.current = value;
      setDraft(value);
    };
    return () => {
      memory.onReset = undefined;
    };
  }, [memory, settings.text.value]);
  useEffect(
    () => () => {
      saving.current = null;
      preview.current(null);
    },
    []
  );
  const proposed = { ...settings, text: { ...settings.text, value: draft } };
  const valid = parseQuickEditWatermark(proposed) !== null;
  const commit = () => {
    if (saving.current || composing.current || !valid || draft === accepted.current) return;
    const attempt = Symbol('text-save');
    saving.current = attempt;
    onPreview(null);
    void onChange(proposed)
      .then((saved) => {
        if (saving.current !== attempt) return;
        if (saved) accepted.current = draft;
      })
      .catch(() => undefined)
      .finally(() => {
        if (saving.current === attempt) saving.current = null;
      });
  };
  return (
    <div className="space-y-1">
      <TextareaField
        value={draft}
        rows={Math.min(3, Math.max(2, draft.split('\n').length))}
        style={{
          textAlign: settings.text.align,
          textDecoration: settings.text.strike ? 'line-through' : 'none',
          fontFamily: watermarkFontFamily(settings.text.font),
          fontStyle: settings.text.italic ? 'italic' : 'normal',
          fontWeight: settings.text.weight === 'bold' ? 700 : 400,
        }}
        label={translate('gallery.videoReview.watermarkText')}
        aria-label={translate('gallery.videoReview.watermarkText')}
        aria-invalid={!valid}
        aria-describedby={valid ? undefined : errorId}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onChange={(value) => {
          setDraft(value);
          const next = { ...settings, text: { ...settings.text, value } };
          const parsed = parseQuickEditWatermark(next);
          if (memory) memory.invalid = parsed ? undefined : { value };
          onPreview(parsed ? next : null);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || composing.current) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            saving.current = null;
            if (memory) memory.invalid = undefined;
            accepted.current = settings.text.value;
            setDraft(settings.text.value);
            onPreview(null);
          } else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            commit();
          }
        }}
      />
      {!valid && (
        <p id={errorId} role="alert" className="text-xs">
          {translate('gallery.videoReview.watermarkTextInvalid')}
        </p>
      )}
    </div>
  );
}

export function WatermarkTextFields(
  props: Binding & { output: { width: number; height: number }; disabled: boolean }
) {
  const { settings, onChange, onPreview } = props;
  const text = settings.text;
  const patch = (value: Partial<QuickEditWatermarkSettings['text']>) => ({
    ...settings,
    text: { ...text, ...value },
  });
  const shortSide = Math.min(props.output.width, props.output.height);
  const fontLabel = translate('gallery.videoReview.watermarkFont');
  const styleLabel = translate('gallery.videoReview.watermarkStyle');
  const alignLabel = translate('gallery.videoReview.watermarkAlign');
  const styles = [
    {
      label: translate('gallery.videoReview.watermarkBold'),
      Icon: Bold,
      active: text.weight === 'bold',
      change: { weight: text.weight === 'bold' ? 'normal' : 'bold' },
    },
    {
      label: translate('gallery.videoReview.watermarkItalic'),
      Icon: Italic,
      active: text.italic === true,
      change: { italic: !text.italic },
    },
    {
      label: translate('gallery.videoReview.watermarkStrike'),
      Icon: Strikethrough,
      active: text.strike === true,
      change: { strike: !text.strike },
    },
  ] as const;
  const selected = text.font === 'face-golos' ? 'sans' : text.font;
  const custom = isLibraryFont(selected);
  const [nameSlot, setNameSlot] = useState<HTMLSpanElement | null>(null);
  return (
    <>
      <WatermarkTextDraft key={props.textDraft?.projectId} {...props} />
      <InspectorParameterRow
        label={fontLabel}
        labelAccessory={custom ? <span ref={setNameSlot} className="inline-flex" /> : null}
      >
        <FontField
          editor="video"
          label={fontLabel}
          value={text.font}
          text={text.value}
          weight={text.weight}
          italic={!!text.italic}
          disabled={props.disabled}
          onChange={(font, info) => {
            const emphasis = selectedFontEmphasis(
              { fontWeight: text.weight, fontStyle: text.italic ? 'italic' : 'normal' },
              info
            );
            void onChange(
              patch({
                font,
                ...(emphasis.fontWeight ? { weight: emphasis.fontWeight } : {}),
                ...(emphasis.fontStyle ? { italic: emphasis.fontStyle === 'italic' } : {}),
              })
            );
          }}
        >
          {(name) => (
            <>
              {custom &&
                nameSlot &&
                createPortal(
                  <span className="max-w-14 truncate" title={name}>
                    {name}
                  </span>,
                  nameSlot
                )}
              <CompactSegmentedSelector
                columns={3}
                ariaLabel={custom ? `${fontLabel} · ${name}` : fontLabel}
                value={selected}
                options={[
                  { value: 'sans', label: translate('gallery.videoReview.watermarkFontSans') },
                  { value: 'serif', label: translate('gallery.videoReview.watermarkFontSerif') },
                  { value: 'mono', label: translate('gallery.videoReview.watermarkFontMono') },
                ]}
                onChange={(font: typeof text.font) => onChange(patch({ font }))}
              />
            </>
          )}
        </FontField>
      </InspectorParameterRow>
      <WatermarkNumber
        {...props}
        label={translate('gallery.videoReview.watermarkSize')}
        unit="px"
        value={text.size * shortSide}
        min={Math.ceil(shortSide / 1080)}
        max={Math.max(1, Math.floor(shortSide * 0.25))}
        step={1}
        precision={0}
        change={(value) =>
          patch({ size: Math.max(1 / 1080, Math.min(0.25, Math.round(value) / shortSide)) })
        }
      />
      <ColorField
        className="w-full min-w-0"
        label={translate('gallery.videoReview.watermarkColor')}
        title={translate('gallery.videoReview.watermarkColor')}
        value={text.color}
        onChange={(color) => onChange(patch({ color }))}
        onPreviewChange={(color) => onPreview(patch({ color }))}
        onPreviewReset={() => onPreview(null)}
      />
      <InspectorParameterRow label={styleLabel}>
        <ToggleGrid
          ariaLabel={styleLabel}
          columns={3}
          appearance="segments"
          options={styles.map(({ label, Icon, active, change }) => ({
            label,
            active,
            icon: <Icon size={15} aria-hidden="true" />,
            onToggle: () => void onChange(patch(change)),
          }))}
        />
      </InspectorParameterRow>
      <SegmentedRow
        columns={3}
        label={alignLabel}
        ariaLabel={alignLabel}
        value={text.align}
        options={[
          {
            value: 'left',
            label: translate('gallery.videoReview.watermarkAlignLeft'),
            icon: <AlignLeft size={15} aria-hidden="true" />,
          },
          {
            value: 'center',
            label: translate('gallery.videoReview.watermarkAlignCenter'),
            icon: <AlignCenter size={15} aria-hidden="true" />,
          },
          {
            value: 'right',
            label: translate('gallery.videoReview.watermarkAlignRight'),
            icon: <AlignRight size={15} aria-hidden="true" />,
          },
        ]}
        onChange={(align: typeof text.align) => onChange(patch({ align }))}
      />
      <props.Disclosure
        label={translate('gallery.videoReview.watermarkAdvanced')}
        preferenceId="watermark.text.advanced"
      >
        <WatermarkNumber
          {...props}
          label={translate('gallery.videoReview.watermarkWrap')}
          rangePresentation="field"
          unit="%"
          value={text.wrapWidth * 100}
          min={5}
          max={100}
          step={1}
          change={(value) => patch({ wrapWidth: value / 100 })}
        />
        <ToggleField
          value={text.shadow}
          label={translate('gallery.videoReview.watermarkShadow')}
          onChange={(shadow) => onChange(patch({ shadow }))}
        />
      </props.Disclosure>
    </>
  );
}

/** Numeric conversion and accepted gestures share one full-settings preview/commit contract. */
export function WatermarkNumber(
  props: Binding & {
    label: string;
    unit?: CompactInspectorUnit;
    value: number;
    min: number;
    max: number;
    step: number;
    precision?: number;
    rangePresentation?: 'field';
    change(value: number): QuickEditWatermarkSettings;
  }
) {
  return (
    <ReviewPreviewNumberRow
      enterBehavior="blur"
      label={props.label}
      {...(props.unit ? { unit: props.unit } : {})}
      value={props.value}
      min={props.min}
      max={props.max}
      step={props.step}
      precision={props.precision ?? 1}
      rangePresentation={props.rangePresentation}
      onPreview={(value) => props.onPreview(value === null ? null : props.change(value))}
      onChange={(value) => props.onChange(props.change(value))}
    />
  );
}
