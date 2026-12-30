import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { reviewTextPreferredFont } from '../../features/video/composition/draw/annotation-text-fonts';
import type { ReviewCaptionStyle } from '../../features/video/review/text-types';
import { translate } from '../../platform/i18n';
import { ColorField, SegmentedRow } from '../compact-inspector-controls';
import { CompactSegmentedSelector } from '../compact-inspector-controls/control-renderers';
import { InspectorParameterRow } from '../compact-inspector-controls/layout';
import { FontField } from '../font-field';

const captionPresets = [
  ['face-golos', 'golos'],
  ['face-literata', 'literata'],
  ['face-jetbrains', 'jetbrains-mono'],
] as const;

/** Both editors share appearance fields; each adapter retains numeric gesture publication. */
export function CaptionStyleFields(props: {
  style: ReviewCaptionStyle;
  sampleText?: string | undefined;
  disabled?: boolean;
  dataUi?: string;
  marginControl?: ReactNode;
  sizeControl: ReactNode;
  onChange(style: ReviewCaptionStyle): void;
}) {
  const patch = (value: Partial<ReviewCaptionStyle>) =>
    props.onChange({ ...props.style, ...value });
  const fontLabel = translate('gallery.videoReview.watermarkFont');
  const selected = props.style.font ?? 'face-golos';
  const custom = !captionPresets.some(([value]) => value === selected);
  const [nameSlot, setNameSlot] = useState<HTMLSpanElement | null>(null);
  const choose = (font: LibraryFont) => {
    if (font !== selected) patch({ font });
  };
  return (
    <fieldset
      disabled={props.disabled}
      className="min-w-0 sniptale-parameter-stack"
      data-ui={props.dataUi}
    >
      <SegmentedRow
        ariaLabel={translate('gallery.videoReview.captionPosition')}
        columns={2}
        label={translate('gallery.videoReview.captionPosition')}
        value={props.style.position}
        options={[
          { value: 'bottom' as const, label: translate('gallery.videoReview.captionBottom') },
          { value: 'top' as const, label: translate('gallery.videoReview.captionTop') },
        ]}
        onChange={(position) => patch({ position })}
      />
      {props.marginControl}
      <InspectorParameterRow
        label={fontLabel}
        labelAccessory={custom ? <span ref={setNameSlot} className="inline-flex" /> : null}
      >
        <FontField
          editor="video"
          label={fontLabel}
          value={selected}
          disabled={!!props.disabled}
          text={props.sampleText?.trim() || translate('gallery.videoReview.captions')}
          onChange={choose}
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
                ariaLabel={custom ? `${fontLabel} · ${name}` : fontLabel}
                columns={3}
                showOptionLabels="auto"
                value={selected}
                options={captionPresets.map(([value, family]) => ({
                  value,
                  label: translate(`gallery.videoReview.annotationTextTypeface_${family}`),
                  icon: (
                    <span style={{ fontFamily: reviewTextPreferredFont(family) }}>
                      {translate('fonts.sample')}
                    </span>
                  ),
                }))}
                onChange={choose}
              />
            </>
          )}
        </FontField>
      </InspectorParameterRow>
      {props.sizeControl}
      <ColorField
        className="w-full min-w-0"
        label={translate('gallery.videoReview.captionColor')}
        title={translate('gallery.videoReview.captionColor')}
        value={props.style.color}
        disabled={props.disabled ?? false}
        onChange={(color) => patch({ color })}
      />
      <ColorField
        className="w-full min-w-0"
        label={translate('gallery.videoReview.captionBackground')}
        title={translate('gallery.videoReview.captionBackground')}
        value={props.style.background}
        disabled={props.disabled ?? false}
        onChange={(background) => patch({ background })}
      />
    </fieldset>
  );
}
