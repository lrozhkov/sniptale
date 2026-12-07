import { Link2, Unlink2 } from 'lucide-react';
import { TextWithOverflowHint } from '../../../../ui/compact-inspector-controls/overflow-hint';
import type { PageStyleProperty } from '@sniptale/runtime-contracts/page-style';
import { translate } from '../../../../platform/i18n';
import type { DesignReviewActions, DesignReviewViewState } from '../types';
import { propertyModified, propertyValue } from '../value-editing/values';
import { FieldResetButton } from './field-shell';
import { AXIS_SIDE_INDEXES, type SideAxis, useSideFieldLinking } from './side-fields-state';
import { resolveSideValueKind, SideValueInput } from './side-value-input';

type Side = 'bottom' | 'left' | 'right' | 'top';

export const SIDE_ORDER: Side[] = ['top', 'right', 'bottom', 'left'];

const SIDE_LABEL_KEYS = [
  'content.designReview.sideTop',
  'content.designReview.sideRight',
  'content.designReview.sideBottom',
  'content.designReview.sideLeft',
] as const;

const COMPACT_VALUES_CLASS_NAME = ['w-full min-w-0'].join(' ');

const AXIS_GROUP_CLASS_NAME = [
  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 rounded-[4px]',
  'border border-[var(--sniptale-color-border-soft)]',
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-input)_38%,transparent)] px-1.5 py-1',
].join(' ');

export function createSideProperty(prefix: 'margin' | 'padding', side: Side): PageStyleProperty {
  return `${prefix}-${side}` as PageStyleProperty;
}

export function createBorderSideProperty(
  side: Side,
  role: 'color' | 'style' | 'width'
): PageStyleProperty {
  return `border-${side}-${role}` as PageStyleProperty;
}

export function createRadiusProperty(side: Side): PageStyleProperty {
  if (side === 'top') {
    return 'border-top-left-radius';
  }
  if (side === 'right') {
    return 'border-top-right-radius';
  }
  if (side === 'bottom') {
    return 'border-bottom-right-radius';
  }
  return 'border-bottom-left-radius';
}

function LinkToggle(props: {
  disabled: boolean;
  linked: boolean;
  name: 'all' | SideAxis;
  onClick: () => void;
}) {
  const title = translate(
    props.linked ? 'content.designReview.unlinkedSides' : 'content.designReview.linkedSides'
  );
  return (
    <button
      type="button"
      aria-label={title}
      aria-pressed={props.linked}
      className={[
        'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border-0 bg-transparent',
        'hover:bg-[var(--sniptale-color-surface-hover)] hover:text-[var(--sniptale-color-text-primary)]',
        'disabled:opacity-45 focus:outline-none',
        'focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-focus-ring)]',
        props.linked
          ? 'text-[var(--sniptale-color-text-primary)]'
          : 'text-[var(--sniptale-color-text-secondary)]',
      ].join(' ')}
      data-side-link={props.name}
      disabled={props.disabled}
      onClick={props.onClick}
      title={title}
    >
      {props.linked ? (
        <Link2 aria-hidden="true" size={14} />
      ) : (
        <Unlink2 aria-hidden="true" size={14} />
      )}
    </button>
  );
}

function SideValueControl(props: {
  compact?: boolean;
  disabled: boolean;
  index: number;
  onChange: (value: string) => void;
  property: PageStyleProperty;
  state: DesignReviewViewState;
}) {
  const label = translate(SIDE_LABEL_KEYS[props.index] ?? SIDE_LABEL_KEYS[0]);
  return (
    <div className="min-w-0" data-side-value={SIDE_ORDER[props.index]}>
      <SideValueInput
        ariaLabel={label}
        compact={props.compact === true}
        disabled={props.disabled}
        target={props.state.selection?.element ?? null}
        fallbackValue={props.state.defaultValues[props.property]}
        kind={resolveSideValueKind(props.property)}
        value={propertyValue(props.state, props.property)}
        onChange={props.onChange}
      />
    </div>
  );
}

function CompactSideValues(props: {
  disabled: boolean;
  onSideChange: (index: number, value: string) => void;
  properties: PageStyleProperty[];
  state: DesignReviewViewState;
}) {
  return (
    <div className={COMPACT_VALUES_CLASS_NAME} data-ui="content.design-review.side-values-compact">
      <SideValueControl
        compact
        disabled={props.disabled}
        index={0}
        property={props.properties[0] as PageStyleProperty}
        state={props.state}
        onChange={(value) => props.onSideChange(0, value)}
      />
    </div>
  );
}

function isColorSideGroup(properties: readonly PageStyleProperty[]): boolean {
  const first = properties[0];
  return first !== undefined && resolveSideValueKind(first) === 'color';
}

function ExpandedAxisGroup(props: {
  axis: SideAxis;
  disabled: boolean;
  linked: boolean;
  onLinkToggle: () => void;
  onSideChange: (index: number, value: string) => void;
  properties: PageStyleProperty[];
  state: DesignReviewViewState;
}) {
  const indexes = AXIS_SIDE_INDEXES[props.axis];
  const visibleIndexes = props.linked ? [indexes[0]] : indexes;
  const stackedRow = isColorSideGroup(props.properties);
  return (
    <div className={`${AXIS_GROUP_CLASS_NAME} w-full`} data-side-axis={props.axis}>
      <div className="grid gap-0.5">
        {visibleIndexes.map((index) => {
          const property = props.properties[index] as PageStyleProperty;
          const label = props.linked
            ? indexes
                .map((sideIndex) => translate(SIDE_LABEL_KEYS[sideIndex] ?? SIDE_LABEL_KEYS[0]))
                .join(' / ')
            : translate(SIDE_LABEL_KEYS[index] ?? SIDE_LABEL_KEYS[0]);
          return (
            <div
              className={
                stackedRow
                  ? 'grid grid-cols-1 gap-1'
                  : 'grid grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)] items-center gap-1.5'
              }
              key={property}
            >
              <TextWithOverflowHint
                text={label}
                className={[
                  'truncate text-[13px] leading-[18px] font-normal',
                  'text-[var(--sniptale-color-text-secondary)]',
                ].join(' ')}
              />
              <SideValueControl
                disabled={props.disabled}
                index={index}
                property={property}
                state={props.state}
                onChange={(value) => props.onSideChange(index, value)}
              />
            </div>
          );
        })}
      </div>
      <LinkToggle
        disabled={props.disabled}
        linked={props.linked}
        name={props.axis}
        onClick={props.onLinkToggle}
      />
    </div>
  );
}

function SideFieldLabel(props: { label: string; modifiedCount: number }) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span
        className={[
          'text-[13px] leading-[18px] font-normal',
          props.modifiedCount > 0
            ? 'text-[var(--sniptale-color-accent)]'
            : 'text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
      >
        {props.label}
      </span>
    </div>
  );
}

export function LinkedSideFields(props: {
  disabled: boolean;
  label: string;
  linked?: boolean | undefined;
  properties: PageStyleProperty[];
  state: DesignReviewViewState;
  onChange: DesignReviewActions['updateValue'];
  onChangeMany?: DesignReviewActions['updateValues'];
  onLinkedChange?: ((fieldKey: string, linked: boolean) => void) | undefined;
}) {
  const linking = useSideFieldLinking(props);
  const expanded = !linking.model.linked;
  const stackedCompact = isColorSideGroup(props.properties);
  const headerGridClassName =
    expanded || stackedCompact
      ? 'grid min-w-0 grid-cols-[minmax(0,1fr)_1.75rem] items-center gap-x-1.5 gap-y-1'
      : [
          'grid min-w-0 grid-cols-[minmax(0,min(var(--sniptale-parameter-label-width),42%))_minmax(0,1fr)_1.75rem]',
          'items-center gap-x-1.5 gap-y-1',
        ].join(' ');

  return (
    <div
      className="grid gap-1"
      data-ui="content.design-review.side-field"
      data-side-field-label={props.label}
    >
      <div className={headerGridClassName}>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1">
            <SideFieldLabel label={props.label} modifiedCount={linking.model.modifiedCount} />
            {linking.model.modifiedCount > 0 && !props.disabled ? (
              <FieldResetButton
                label={props.label}
                onReset={() => {
                  for (const property of props.properties) {
                    if (propertyModified(props.state, property))
                      props.onChange(property, props.state.defaultValues[property] ?? '');
                  }
                }}
              />
            ) : null}
          </div>
        </div>
        {!expanded && !stackedCompact ? (
          <div className="min-w-0">
            <CompactSideValues
              disabled={props.disabled}
              properties={props.properties}
              state={props.state}
              onSideChange={linking.updateSide}
            />
          </div>
        ) : null}
        <LinkToggle
          disabled={props.disabled}
          linked={linking.model.linked}
          name="all"
          onClick={linking.toggleAll}
        />
      </div>
      {!expanded && stackedCompact ? (
        <div className="min-w-0">
          <CompactSideValues
            disabled={props.disabled}
            properties={props.properties}
            state={props.state}
            onSideChange={linking.updateSide}
          />
        </div>
      ) : null}
      {expanded ? (
        <div className="grid w-full gap-1.5" data-ui="content.design-review.side-values-expanded">
          <ExpandedAxisGroup
            axis="vertical"
            disabled={props.disabled}
            linked={linking.model.linked || linking.axisLinked.vertical}
            properties={props.properties}
            state={props.state}
            onLinkToggle={() => linking.toggleAxis('vertical')}
            onSideChange={linking.updateSide}
          />
          <ExpandedAxisGroup
            axis="horizontal"
            disabled={props.disabled}
            linked={linking.model.linked || linking.axisLinked.horizontal}
            properties={props.properties}
            state={props.state}
            onLinkToggle={() => linking.toggleAxis('horizontal')}
            onSideChange={linking.updateSide}
          />
        </div>
      ) : null}
    </div>
  );
}
