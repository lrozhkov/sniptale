import { buildTourPlaybackPlan } from '../../../features/scenario/project/tour-playback-plan';
import { ToggleField } from '../../../ui/compact-inspector-controls/controls';
import { InspectorParameterRow } from '../../../ui/compact-inspector-controls/layout';
import { SelectField, SegmentedRow } from '../../../ui/compact-inspector-controls/controls';
import { TourHintStyle } from './hint-style';
import { GUIDE_LIMITS } from '@sniptale/runtime-contracts/scenario/types/guide';
import {
  TOUR_LIMITS,
  TOUR_HINT_SURFACE,
  resolveTourTextAppearance,
} from '@sniptale/runtime-contracts/scenario/types/tour';
import { useEffect, useState } from 'react';
import type {
  TourAction,
  TourDocument,
  TourPoint,
  TourTextAppearance,
} from '@sniptale/runtime-contracts/scenario/types/tour';
import { GuideVoiceField } from '../voice-field';
import { ScenarioFontField } from '../fonts';
import { TourInspectorNumericRow } from './numeric-row';
import { TextField } from '../../../ui/compact-inspector-controls/text-field';
import type { Translate } from '../../../platform/i18n';

/** Short exclusive choices retain the shared fitting and keyboard owners. */
export function TourChoiceField<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
  layout = 'inline',
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  disabled: boolean;
  onChange: (value: T) => void;
  layout?: 'inline' | 'stacked';
}) {
  const choice = (
    <SegmentedRow
      label={label}
      ariaLabel={label}
      layout={layout}
      value={value}
      columns={options.length === 2 ? 2 : options.length === 4 ? 4 : options.length === 5 ? 5 : 3}
      options={options.map((option) => ({ ...option, disabled }))}
      onChange={onChange}
    />
  );
  return layout === 'stacked' ? <div className="tour-stacked-choice">{choice}</div> : choice;
}

export function TourTextField({
  label,
  value,
  onChange,
  disabled,
  singleLine = false,
  headingOwnsLabel = false,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  singleLine?: boolean;
  headingOwnsLabel?: boolean;
  rows?: number;
}) {
  const field = (
    <GuideVoiceField
      formControl
      clearable
      singleLine={singleLine}
      aria-label={label}
      value={value}
      disabled={disabled}
      rows={rows}
      maxLength={singleLine ? GUIDE_LIMITS.maxLabelLength : TOUR_LIMITS.maxTextLength}
      onValueChange={onChange}
    />
  );
  return headingOwnsLabel ? (
    <div className="tour-heading-text-field">{field}</div>
  ) : (
    <InspectorParameterRow label={label} stacked={!singleLine}>
      {field}
    </InspectorParameterRow>
  );
}

export function TourPointFields({
  point,
  maximum = { x: 1, y: 1 },
  disabled,
  onChange,
}: {
  point: TourPoint;
  maximum?: TourPoint;
  disabled: boolean;
  onChange: (point: TourPoint) => void;
}) {
  return (
    <div className="sniptale-parameter-stack">
      {(['x', 'y'] as const).map((axis) => (
        <TourInspectorNumericRow
          key={axis}
          label={axis.toUpperCase()}
          value={point[axis] * 100}
          min={0}
          max={maximum[axis] * 100}
          unit="%"
          precision={1}
          disabled={disabled}
          onChange={(value) => onChange({ ...point, [axis]: value / 100 })}
        />
      ))}
    </div>
  );
}

export function TourTextPresentation({
  inherit = true,
  text,
  kind,
  value,
  defaults,
  disabled,
  onChange,
  t,
}: {
  inherit?: boolean;
  text: string;
  kind?: 'hotspot' | 'annotation';
  value: TourTextAppearance | null;
  defaults: TourTextAppearance;
  disabled: boolean;
  onChange: (value: TourTextAppearance | null) => void;
  t: Translate;
}) {
  const effective = kind ? resolveTourTextAppearance(kind, value, defaults) : (value ?? defaults);
  const presentationLabel = t(
    kind === 'annotation'
      ? 'scenario.editor.tourSlidePlacement'
      : kind === 'hotspot'
        ? 'scenario.editor.tourHotspotHint'
        : 'scenario.editor.tourTextPresentation'
  );
  return (
    <div className="tour-text-field">
      {inherit && (
        <ToggleField
          presentation="segments"
          disabled={disabled}
          label={t('scenario.editor.tourUseCentralStyle')}
          value={value !== null}
          choiceLabels={[t('scenario.editor.fromTour'), t('scenario.editor.customStyle')]}
          onChange={(custom) =>
            onChange(
              custom ? { ...effective, surface: effective.surface ?? TOUR_HINT_SURFACE } : null
            )
          }
        />
      )}
      {kind !== 'hotspot' && (
        <TourChoiceField
          label={presentationLabel}
          disabled={disabled}
          value={effective.presentation}
          options={[
            { value: 'caption-top', label: t('scenario.editor.tourCaptionTop') },
            { value: 'caption-bottom', label: t('scenario.editor.tourCaptionBottom') },
          ]}
          onChange={(presentation) =>
            onChange({
              ...effective,
              surface: effective.surface ?? TOUR_HINT_SURFACE,
              presentation,
            })
          }
        />
      )}
      {value && (
        <>
          <ScenarioFontField
            editor="tour"
            value={effective.font ?? 'sans'}
            text={text}
            disabled={disabled}
            t={t}
            onChange={(font) => onChange({ ...effective, font })}
          />
          <TourChoiceField
            label={t('scenario.editor.tourTextAlignment')}
            value={value.alignment}
            disabled={disabled}
            options={[
              { value: 'start', label: t('scenario.editor.tourAlignStart') },
              { value: 'center', label: t('scenario.editor.tourAlignCenter') },
              { value: 'end', label: t('scenario.editor.tourAlignEnd') },
            ]}
            onChange={(alignment) =>
              onChange({ ...effective, surface: effective.surface ?? TOUR_HINT_SURFACE, alignment })
            }
          />
          {effective.presentation === 'callout' && (
            <>
              {kind === 'hotspot' && (
                <div title={t('scenario.editor.tourCalloutGapHint')}>
                  <TourInspectorNumericRow
                    label={t('scenario.editor.tourCalloutGap')}
                    value={effective.calloutGap ?? 30}
                    min={0}
                    max={120}
                    unit="px"
                    disabled={disabled}
                    onChange={(calloutGap) => onChange({ ...effective, calloutGap })}
                  />
                </div>
              )}
              <TourChoiceField
                label={t('scenario.editor.tourTextPlacement')}
                layout="stacked"
                value={value.placement}
                disabled={disabled}
                options={[
                  { value: 'auto', label: t('scenario.editor.tourPlacementAuto') },
                  { value: 'top', label: t('scenario.editor.tourPlacementTop') },
                  { value: 'bottom', label: t('scenario.editor.tourPlacementBottom') },
                  { value: 'left', label: t('scenario.editor.tourPlacementLeft') },
                  { value: 'right', label: t('scenario.editor.tourPlacementRight') },
                ]}
                onChange={(placement) =>
                  onChange({
                    ...effective,
                    surface: effective.surface ?? TOUR_HINT_SURFACE,
                    placement,
                  })
                }
              />
            </>
          )}
        </>
      )}
      <TourHintStyle value={effective} disabled={disabled} onChange={onChange} t={t} />
    </div>
  );
}

/** URL actions keep an editable draft until a canonical command accepts a complete destination. */
export function TourActionField({
  value,
  tour,
  disabled,
  onChange,
  t,
}: {
  value: TourAction;
  tour: TourDocument;
  disabled: boolean;
  onChange: (action: TourAction) => boolean;
  t: Translate;
}) {
  const [kind, setKind] = useState<TourAction['kind']>(value.kind);
  const storedUrl = value.kind === 'url' ? value.url : '';
  const [url, setUrl] = useState(storedUrl);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setKind(value.kind);
    setInvalid(false);
  }, [value.kind]);
  useEffect(() => setUrl(storedUrl), [storedUrl]);
  const options: { value: TourAction['kind']; label: string }[] = [
    { value: 'none', label: t('scenario.editor.tourActionNone') },
    { value: 'next', label: t('scenario.editor.tourActionNext') },
    { value: 'previous', label: t('scenario.editor.tourActionPrevious') },
    { value: 'action', label: t('scenario.editor.tourActionStep') },
    { value: 'url', label: t('scenario.editor.tourActionUrl') },
    { value: 'restart', label: t('scenario.editor.tourRestart') },
    ...(tour.endScreen.enabled
      ? [{ value: 'end' as const, label: t('scenario.editor.tourEnd') }]
      : []),
  ];
  const commitUrl = () => {
    if (kind === 'url' && (value.kind !== 'url' || url !== storedUrl))
      setInvalid(!onChange({ kind: 'url', url }));
  };
  return (
    <div className="tour-text-field tour-action-field">
      <SelectField
        label={t('scenario.editor.tourAction')}
        value={kind}
        options={options}
        disabled={disabled}
        onChange={(next) => {
          setKind(next);
          setInvalid(false);
          if (next === 'url') return;
          if (next === 'action') {
            const first = buildTourPlaybackPlan(tour).entries.find((entry) => entry.actionId);
            if (first?.actionId) onChange({ kind: 'action', actionId: first.actionId });
          } else if (next !== 'slide') onChange({ kind: next });
        }}
      />
      {kind === 'action' && (
        <SelectField
          label={t('scenario.editor.tourActionStep')}
          disabled={disabled}
          value={value.kind === 'action' ? value.actionId : ''}
          options={buildTourPlaybackPlan(tour).entries.flatMap((entry) =>
            entry.actionId
              ? [
                  {
                    value: entry.actionId,
                    label: `${entry.ordinal}. ${entry.slide.title || t('scenario.editor.tourHotspot')}`,
                  },
                ]
              : []
          )}
          onChange={(actionId) => onChange({ kind: 'action', actionId })}
        />
      )}
      {kind === 'url' && (
        <TextField
          label={t('scenario.editor.tourActionUrl')}
          value={url}
          disabled={disabled}
          invalid={invalid}
          placeholder="https://"
          maxLength={4000}
          onChange={(event) => {
            setUrl(event.target.value);
            setInvalid(false);
          }}
          onBlur={commitUrl}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setInvalid(false);
              setUrl(storedUrl);
              setKind(value.kind);
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              commitUrl();
            }
          }}
        />
      )}
      {invalid && <span role="alert">{t('scenario.editor.tourInvalidUrl')}</span>}
    </div>
  );
}
