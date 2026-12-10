import { Link2, Unlink2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ProductGlassIconButton } from '@sniptale/ui/product-glass-controls';
import type { BorderPadding } from '../../../features/highlighter/contracts';
import { translate } from '../../../platform/i18n';
import { NumericValueField } from '../../compact-inspector-controls';
import { CompactMetricPair } from '../compact-metric-pair';
import { CompactInlineSpoiler } from '../compact-spoiler';

type PaddingSide = keyof BorderPadding;

const PADDING_SIDES: readonly PaddingSide[] = ['top', 'right', 'bottom', 'left'];

function areAllSidesEqual(padding: BorderPadding): boolean {
  return (
    padding.top === padding.right &&
    padding.right === padding.bottom &&
    padding.bottom === padding.left
  );
}

function arePaddingsEqual(left: BorderPadding, right: BorderPadding): boolean {
  return PADDING_SIDES.every((side) => left[side] === right[side]);
}

export function formatBorderPaddingSummary(padding: BorderPadding): string {
  if (areAllSidesEqual(padding)) return `${padding.top} px`;
  if (padding.top === padding.bottom && padding.left === padding.right) {
    return `${padding.top}/${padding.left} px`;
  }
  return `${padding.top}/${padding.right}/${padding.bottom}/${padding.left} px`;
}

function PaddingNumericInput(props: {
  label: string;
  onChange: (value: number) => void;
  side: PaddingSide;
  value: number;
}) {
  return (
    <div className="min-w-0" data-padding-side={props.side}>
      <NumericValueField
        className="!w-full"
        label={props.label}
        max={50}
        min={0}
        onCommitValue={props.onChange}
        onPreviewValue={props.onChange}
        unit="px"
        value={props.value}
      />
    </div>
  );
}

export function CompactBorderPaddingSpoiler(props: {
  onChange: (padding: BorderPadding) => void;
  padding: BorderPadding;
  separated?: boolean;
}) {
  const [allLinked, setAllLinked] = useState(() => areAllSidesEqual(props.padding));
  const lastEmittedRef = useRef<BorderPadding | null>(null);
  const lastObservedRef = useRef<BorderPadding>({ ...props.padding });

  useEffect(() => {
    if (arePaddingsEqual(lastObservedRef.current, props.padding)) return;
    lastObservedRef.current = { ...props.padding };
    if (lastEmittedRef.current && arePaddingsEqual(lastEmittedRef.current, props.padding)) {
      lastEmittedRef.current = null;
      return;
    }
    lastEmittedRef.current = null;
    setAllLinked(areAllSidesEqual(props.padding));
  }, [props.padding]);

  const emitChange = (next: BorderPadding) => {
    lastEmittedRef.current = next;
    props.onChange(next);
  };

  const updateUniform = (value: number) => {
    const clamped = Math.max(0, Math.min(50, value));
    emitChange({ top: clamped, right: clamped, bottom: clamped, left: clamped });
  };

  const updateSide = (side: PaddingSide, value: number) => {
    const clamped = Math.max(0, Math.min(50, value));
    emitChange({ ...props.padding, [side]: clamped });
  };

  const toggleLinkAll = () => {
    if (!allLinked) {
      updateUniform(props.padding.top);
    }
    setAllLinked((current) => !current);
  };

  const paddingLabel = translate('highlighter.editor.paddingLabel');
  const linkLabel = allLinked
    ? translate('highlighter.editor.paddingSeparate')
    : translate('highlighter.editor.paddingLinked');
  const linkToggle = (
    <ProductGlassIconButton
      active={allLinked}
      aria-label={linkLabel}
      aria-pressed={allLinked}
      className="h-7 w-7 shrink-0"
      data-padding-link="all"
      onClick={toggleLinkAll}
      title={linkLabel}
    >
      {allLinked ? (
        <Link2 aria-hidden="true" size={14} />
      ) : (
        <Unlink2 aria-hidden="true" size={14} />
      )}
    </ProductGlassIconButton>
  );

  return (
    <CompactInlineSpoiler
      dataUi="highlighter.editor.padding-spoiler"
      label={paddingLabel}
      {...(props.separated ? { separated: true } : {})}
      summary={formatBorderPaddingSummary(props.padding)}
    >
      <div className="flex flex-col gap-1.5" data-ui="shared.linked-padding-fields">
        {allLinked ? (
          <div className="sniptale-parameter-row" data-layout="inline" data-padding-hover="all">
            <span className="sniptale-parameter-name">
              {translate('highlighter.editor.paddingLinked')}
            </span>
            <div className="sniptale-parameter-value grid min-w-0 grid-cols-[minmax(0,1fr)_28px] items-center gap-1.5">
              <PaddingNumericInput
                label={translate('highlighter.editor.paddingTop')}
                onChange={updateUniform}
                side="top"
                value={props.padding.top}
              />
              <div className="justify-self-end">{linkToggle}</div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5" data-ui="shared.linked-padding-expanded">
            <div className="flex items-center justify-between gap-2 px-2">
              <span className="text-[12px] leading-4 font-medium text-[var(--sniptale-color-text-secondary)]">
                {translate('highlighter.editor.paddingSeparate')}
              </span>
              {linkToggle}
            </div>
            <div data-padding-axis="vertical">
              <CompactMetricPair
                first={{
                  control: (
                    <PaddingNumericInput
                      label={translate('highlighter.editor.paddingTop')}
                      onChange={(value) => updateSide('top', value)}
                      side="top"
                      value={props.padding.top}
                    />
                  ),
                  label: translate('highlighter.editor.paddingTop'),
                }}
                second={{
                  control: (
                    <PaddingNumericInput
                      label={translate('highlighter.editor.paddingBottom')}
                      onChange={(value) => updateSide('bottom', value)}
                      side="bottom"
                      value={props.padding.bottom}
                    />
                  ),
                  label: translate('highlighter.editor.paddingBottom'),
                }}
              />
            </div>
            <div data-padding-axis="horizontal">
              <CompactMetricPair
                first={{
                  control: (
                    <PaddingNumericInput
                      label={translate('highlighter.editor.paddingLeft')}
                      onChange={(value) => updateSide('left', value)}
                      side="left"
                      value={props.padding.left}
                    />
                  ),
                  label: translate('highlighter.editor.paddingLeft'),
                }}
                second={{
                  control: (
                    <PaddingNumericInput
                      label={translate('highlighter.editor.paddingRight')}
                      onChange={(value) => updateSide('right', value)}
                      side="right"
                      value={props.padding.right}
                    />
                  ),
                  label: translate('highlighter.editor.paddingRight'),
                }}
              />
            </div>
          </div>
        )}
      </div>
    </CompactInlineSpoiler>
  );
}
