import { InspectorParameterRow } from '../../../ui/compact-inspector-controls/layout';
import { CompactIconRadioGroup } from '../../../ui/compact-inspector-controls/control-renderers';
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  ArrowUp,
  Minus,
  ArrowDown,
  LayoutPanelTop,
} from 'lucide-react';
import {
  TOUR_NAVIGATION_LAYOUT,
  type TourNavigationSlide,
} from '@sniptale/runtime-contracts/scenario/types/tour';
import { TourInspectorNumericRow } from './numeric-row';
import { GuideInspectorGroup } from '../inspector';
import type { Translate } from '../../../platform/i18n';

/** Compact authored composition settings affect only this navigation slide. */
export function TourNavigationLayoutSettings({
  slide,
  disabled,
  onChange,
  t,
}: {
  slide: TourNavigationSlide;
  disabled: boolean;
  onChange: (slide: TourNavigationSlide) => boolean;
  t: Translate;
}) {
  const layout = slide.layout ?? TOUR_NAVIGATION_LAYOUT;
  const alignments = [
    { value: 'start', Icon: AlignLeft, label: t('scenario.editor.tourNavigationAlignStart') },
    { value: 'center', Icon: AlignCenter, label: t('scenario.editor.tourNavigationAlignCenter') },
    { value: 'end', Icon: AlignRight, label: t('scenario.editor.tourNavigationAlignEnd') },
  ] as const;
  const verticals = [
    { value: 'start', Icon: ArrowUp, label: t('scenario.editor.tourPositionTop') },
    { value: 'center', Icon: Minus, label: t('scenario.editor.tourPositionMiddle') },
    { value: 'end', Icon: ArrowDown, label: t('scenario.editor.tourPositionBottom') },
  ] as const;
  return (
    <GuideInspectorGroup
      id="composition"
      icon={LayoutPanelTop}
      title={t('scenario.editor.tourComposition')}
    >
      {(
        [
          { key: 'align', label: t('scenario.editor.tourAlignment'), values: alignments },
          {
            key: 'vertical',
            label: t('scenario.editor.tourNavigationPosition'),
            values: verticals,
          },
        ] as const
      ).map(({ key, label, values }) => (
        <InspectorParameterRow key={key} label={label}>
          <CompactIconRadioGroup
            ariaLabel={label}
            value={layout[key]}
            disabled={disabled}
            options={values.map(({ value, Icon, label: title }) => ({
              value,
              label: title,
              content: <Icon size={15} aria-hidden="true" />,
            }))}
            onChange={(value) => {
              onChange({ ...slide, layout: { ...layout, [key]: value } });
            }}
          />
        </InspectorParameterRow>
      ))}
      {(
        [
          {
            key: 'width',
            label: t('scenario.editor.tourContentWidth'),
            min: 30,
            max: 100,
            unit: '%',
          },
          {
            key: 'padding',
            label: t('scenario.editor.tourContentPadding'),
            min: 0,
            max: 12,
            unit: '%',
          },
          { key: 'gap', label: t('scenario.editor.tourContentGap'), min: 0, max: 32, unit: 'px' },
        ] as const
      ).map(({ key, ...props }) => (
        <TourInspectorNumericRow
          key={key}
          {...props}
          value={layout[key]}
          disabled={disabled}
          onChange={(value) => onChange({ ...slide, layout: { ...layout, [key]: value } })}
        />
      ))}
      <InspectorParameterRow label={t('scenario.editor.tourButtonColumns')}>
        <CompactIconRadioGroup
          ariaLabel={t('scenario.editor.tourButtonColumns')}
          iconOnly={false}
          value={layout.columns}
          disabled={disabled}
          options={([1, 2, 3] as const).map((columns) => ({
            value: columns,
            label: `${t('scenario.editor.tourButtonColumns')}: ${columns}`,
            content: <span className="sniptale-interface-label">{columns}</span>,
          }))}
          onChange={(columns) => {
            onChange({ ...slide, layout: { ...layout, columns } });
          }}
        />
      </InspectorParameterRow>
    </GuideInspectorGroup>
  );
}
