import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftRight, RotateCcw, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { InspectorDisclosureView } from '../../../../ui/compact-inspector-controls/disclosure';
import { translate, type TranslationKey } from '../../../../platform/i18n';
import {
  createDesignReviewMeasureState,
  type DesignReviewMeasureState,
} from '../../../selection/design-review/measure';
import {
  beginDesignReviewMeasureSelection,
  acceptDesignReviewMeasureSelection,
  swapDesignReviewMeasureTargets,
  clearDesignReviewMeasure,
  clearDesignReviewMeasureB,
} from '../../../selection/design-review';
import { formatMeasureNumber, measureTargetLabel, readMeasurePair } from './measure-model';
import { observeMeasureTargets } from './measure-observer';

export type MeasureModel = ReturnType<typeof readMeasurePair>;

function rectsEqual(left: MeasureModel['rectA'], right: MeasureModel['rectA']): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  );
}

export function measureModelsEqual(left: MeasureModel, right: MeasureModel): boolean {
  if (left === right) return true;
  if (
    left.kind !== right.kind ||
    left.a !== right.a ||
    left.b !== right.b ||
    !rectsEqual(left.rectA, right.rectA) ||
    !rectsEqual(left.rectB, right.rectB)
  ) {
    return false;
  }
  if (left.kind !== 'ready' || right.kind !== 'ready') return true;
  if (left.differences.length !== right.differences.length) return false;
  for (let i = 0; i < left.differences.length; i += 1) {
    const groupA = left.differences[i]!;
    const groupB = right.differences[i]!;
    if (groupA.group !== groupB.group || groupA.values.length !== groupB.values.length) {
      return false;
    }
    for (let j = 0; j < groupA.values.length; j += 1) {
      const valueA = groupA.values[j]!;
      const valueB = groupB.values[j]!;
      if (valueA.property !== valueB.property || valueA.a !== valueB.a || valueA.b !== valueB.b) {
        return false;
      }
    }
  }
  return true;
}

/** Event-driven geometry sampler with bounded host-animation tracking; 0 rAF/sec at rest. */
export function useDesignReviewMeasureModel(
  state: DesignReviewMeasureState | undefined,
  active: boolean
) {
  const [model, setModel] = useState<MeasureModel>(() =>
    readMeasurePair(state ?? createDesignReviewMeasureState())
  );
  const modelRef = useRef(model);
  modelRef.current = model;

  useLayoutEffect(() => {
    if (!active || !state) return;

    const activeA = state.slot === 'a' && state.preview ? state.preview : state.a;
    const activeB = state.slot === 'b' && state.preview ? state.preview : state.b;
    const targets = [activeA, activeB].filter((element): element is Element =>
      Boolean(element?.isConnected)
    );
    let lastViewportWidth = window.innerWidth;
    let lastViewportHeight = window.innerHeight;

    const sample = (): boolean => {
      const next = readMeasurePair(state);
      const viewportChanged =
        window.innerWidth !== lastViewportWidth || window.innerHeight !== lastViewportHeight;
      const changed = viewportChanged || !measureModelsEqual(modelRef.current, next);
      if (changed) {
        lastViewportWidth = window.innerWidth;
        lastViewportHeight = window.innerHeight;
        modelRef.current = next;
        setModel(next);
      }
      return changed;
    };

    return observeMeasureTargets(targets, sample);
  }, [state, active]);

  return model;
}

const GROUP_LABELS: Record<string, TranslationKey> = {
  text: 'content.designReview.sectionText',
  size: 'content.designReview.measureSizes',
  fill: 'content.designReview.backgroundColor',
  border: 'content.designReview.sectionBorder',
};

const PROPERTY_LABELS: Record<string, TranslationKey> = {
  'text-align': 'content.designReview.textAlign',
  'font-family': 'content.designReview.fontFamily',
  'font-size': 'content.designReview.fontSize',
  'font-weight': 'content.designReview.fontWeight',
  'line-height': 'content.designReview.lineHeight',
  'letter-spacing': 'content.designReview.letterSpacing',
  color: 'content.designReview.color',
  width: 'content.designReview.width',
  height: 'content.designReview.height',
  'background-color': 'content.designReview.backgroundColor',
  'border-radius': 'content.designReview.borderRadius',
};

function TargetSlot(props: { slot: 'a' | 'b'; state: DesignReviewMeasureState }) {
  const target = props.state[props.slot];
  const choosing = props.state.slot === props.slot;
  const previewTarget = choosing ? props.state.preview : null;
  const displayedTarget = previewTarget ?? target;
  const disabled = props.slot === 'b' && !props.state.a;
  const labelText = displayedTarget
    ? [
        measureTargetLabel(displayedTarget),
        previewTarget
          ? translate('content.designReview.measurePreview')
          : !displayedTarget.isConnected
            ? translate('content.designReview.measureUnavailable')
            : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : translate('content.designReview.measureNotChosen');

  return (
    <div
      className={[
        'flex min-w-0 items-center gap-2 rounded-[6px] border px-2 py-1.5 transition-colors',
        choosing
          ? 'border-[var(--sniptale-color-accent)] bg-[var(--sniptale-color-surface-input)]/70'
          : 'border-[var(--sniptale-color-border-soft)] bg-transparent',
      ].join(' ')}
      data-ui={`content.design-review.measure-target.${props.slot}`}
      data-active={choosing ? 'true' : undefined}
    >
      <span
        className={[
          'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[11px] font-medium',
          props.slot === 'a'
            ? 'bg-[var(--sniptale-color-text-primary)] text-[var(--sniptale-color-surface-panel)]'
            : [
                'border border-dashed border-[var(--sniptale-color-text-secondary)]',
                'text-[var(--sniptale-color-text-primary)]',
              ].join(' '),
        ].join(' ')}
      >
        {props.slot.toUpperCase()}
      </span>
      <span
        className={[
          'min-w-0 flex-1 truncate text-[12px] leading-[17px] font-normal',
          displayedTarget
            ? 'text-[var(--sniptale-color-text-primary)]'
            : 'text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
        title={measureTargetLabel(displayedTarget)}
      >
        {labelText}
      </span>
      <ProductActionButton
        compact
        tone="secondary"
        aria-pressed={choosing}
        disabled={disabled}
        aria-label={translate(
          props.slot === 'a'
            ? 'content.designReview.measureChooseA'
            : 'content.designReview.measureChooseB'
        )}
        onClick={() => beginDesignReviewMeasureSelection(props.slot)}
      >
        {translate(
          target ? 'content.designReview.measureReplace' : 'content.designReview.measureChoose'
        )}
      </ProductActionButton>
      {props.slot === 'b' && target ? (
        <ContentToolbarButton
          tone="utility"
          className="!size-6 !min-h-6 !min-w-6 !p-0"
          aria-label={translate('content.designReview.measureClearB')}
          title={translate('content.designReview.measureClearB')}
          onClick={clearDesignReviewMeasureB}
        >
          <X size={13} />
        </ContentToolbarButton>
      ) : null}
    </div>
  );
}

export function DesignReviewMeasureSection(props: {
  state: DesignReviewMeasureState;
  model: MeasureModel;
  current: Element | null;
}) {
  const [group, setGroup] = useState<string | null>('text');
  const { state, model } = props;

  return (
    <div
      className="grid min-w-0 gap-2.5 pt-2.5 text-[12px] leading-[18px] font-normal"
      data-ui="content.design-review.measure-controls"
    >
      <div className="grid gap-1.5">
        <TargetSlot slot="a" state={state} />
        <TargetSlot slot="b" state={state} />
        <div className="flex items-center justify-end gap-1">
          <ContentToolbarButton
            tone="utility"
            className="!size-6 !min-h-6 !min-w-6 !p-0"
            disabled={!state.a || !state.b}
            aria-label={translate('content.designReview.measureSwap')}
            title={translate('content.designReview.measureSwap')}
            onClick={swapDesignReviewMeasureTargets}
          >
            <ArrowLeftRight size={14} />
          </ContentToolbarButton>
          <ContentToolbarButton
            tone="utility"
            className="!size-6 !min-h-6 !min-w-6 !p-0"
            disabled={!state.a && !state.b}
            aria-label={translate('content.designReview.measureClear')}
            title={translate('content.designReview.measureClear')}
            onClick={clearDesignReviewMeasure}
          >
            <RotateCcw size={14} />
          </ContentToolbarButton>
        </div>
      </div>

      <MeasureSelectionPrompt state={state} current={props.current} />

      {model.kind === 'unavailable' ? (
        <p
          role="status"
          className={[
            'rounded-[6px] border border-[var(--sniptale-color-border-soft)]',
            'px-2.5 py-2 text-[var(--sniptale-color-text-secondary)]',
          ].join(' ')}
        >
          {translate('content.designReview.measureUnavailableHint')}
        </p>
      ) : null}

      {model.kind === 'ready' ? (
        <>
          <MeasureGeometry model={model} previewSlot={state.preview ? state.slot : null} />
          <MeasureDifferences model={model} group={group} setGroup={setGroup} />
        </>
      ) : null}
    </div>
  );
}

function MeasureSelectionPrompt({
  state,
  current,
}: {
  state: DesignReviewMeasureState;
  current: Element | null;
}) {
  const choosing = state.slot;
  const canAccept = Boolean(
    choosing && current?.isConnected && current !== (choosing === 'a' ? state.b : state.a)
  );
  if (!choosing) return null;
  return (
    <div
      className={[
        'grid gap-2 rounded-[6px] border border-[var(--sniptale-color-border-soft)]',
        'bg-[var(--sniptale-color-surface-input)]/45 px-2.5 py-2',
      ].join(' ')}
    >
      <p
        role="status"
        className="text-[12px] leading-[17px] text-[var(--sniptale-color-text-secondary)]"
      >
        {translate(
          choosing === 'a'
            ? 'content.designReview.measurePickA'
            : 'content.designReview.measurePickB'
        )}
      </p>
      {canAccept ? (
        <div>
          <ProductActionButton
            compact
            tone="secondary"
            onClick={acceptDesignReviewMeasureSelection}
          >
            {translate('content.designReview.measureUseCurrent').replace(
              '{slot}',
              choosing.toUpperCase()
            )}
          </ProductActionButton>
        </div>
      ) : null}
    </div>
  );
}

function MeasureGeometry({
  model,
  previewSlot,
}: {
  model: Extract<MeasureModel, { kind: 'ready' }>;
  previewSlot: 'a' | 'b' | null;
}) {
  const px = translate('content.callout.unitPxSuffix');
  return (
    <div className="grid gap-1.5">
      <dl
        className={[
          'grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 rounded-[6px] border',
          'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-input)]/35',
          'px-2.5 py-2 text-[12px] leading-[17px] font-normal tabular-nums',
        ].join(' ')}
        data-ui="content.design-review.measure-geometry"
      >
        <dt className="text-[var(--sniptale-color-text-secondary)]">
          A{previewSlot === 'a' ? ` · ${translate('content.designReview.measurePreview')}` : ''}
        </dt>
        <dd className="text-right">
          {formatMeasureNumber(model.rectA.width)} × {formatMeasureNumber(model.rectA.height)} {px}
        </dd>
        <dt className="text-[var(--sniptale-color-text-secondary)]">
          B{previewSlot === 'b' ? ` · ${translate('content.designReview.measurePreview')}` : ''}
        </dt>
        <dd className="text-right">
          {formatMeasureNumber(model.rectB.width)} × {formatMeasureNumber(model.rectB.height)} {px}
        </dd>
        <dt
          className={[
            'border-t border-[var(--sniptale-color-border-soft)] pt-1.5',
            'text-[var(--sniptale-color-text-secondary)]',
          ].join(' ')}
        >
          {translate(
            model.geometry.overlapX > 0
              ? 'content.designReview.measureOverlapX'
              : 'content.designReview.measureGapX'
          )}
        </dt>
        <dd className="border-t border-[var(--sniptale-color-border-soft)] pt-1.5 text-right">
          {formatMeasureNumber(model.geometry.overlapX || model.geometry.gapX)} {px}
        </dd>
        <dt className="text-[var(--sniptale-color-text-secondary)]">
          {translate(
            model.geometry.overlapY > 0
              ? 'content.designReview.measureOverlapY'
              : 'content.designReview.measureGapY'
          )}
        </dt>
        <dd className="text-right">
          {formatMeasureNumber(model.geometry.overlapY || model.geometry.gapY)} {px}
        </dd>
      </dl>
      {model.geometry.insets ? (
        <p
          className={[
            'rounded-[6px] border border-[var(--sniptale-color-border-soft)]',
            'px-2.5 py-1.5 text-[12px] leading-[17px] tabular-nums',
          ].join(' ')}
        >
          <span className="text-[var(--sniptale-color-text-secondary)]">
            {translate('content.designReview.measureInsets')
              .replace('{outer}', model.geometry.contains === 'a' ? 'A' : 'B')
              .replace('{inner}', model.geometry.contains === 'a' ? 'B' : 'A')}
          </span>
          <br />
          {translate('content.designReview.measureInsetValues')
            .replace('{left}', formatMeasureNumber(model.geometry.insets.left))
            .replace('{top}', formatMeasureNumber(model.geometry.insets.top))
            .replace('{right}', formatMeasureNumber(model.geometry.insets.right))
            .replace('{bottom}', formatMeasureNumber(model.geometry.insets.bottom))}
        </p>
      ) : null}
      <p className="text-[12px] leading-[16px] text-[var(--sniptale-color-text-secondary)]">
        {translate('content.designReview.measureGeometryHint')}
      </p>
    </div>
  );
}

function MeasureDifferences({
  model,
  group,
  setGroup,
}: {
  model: Extract<MeasureModel, { kind: 'ready' }>;
  group: string | null;
  setGroup(value: string | null): void;
}) {
  const nonEmpty = model.differences.filter((item) => item.values.length > 0);
  const activeGroup =
    group === null
      ? null
      : nonEmpty.some((item) => item.group === group)
        ? group
        : (nonEmpty[0]?.group ?? null);

  if (!nonEmpty.length) {
    return (
      <p
        role="status"
        className={[
          'border-t border-[var(--sniptale-color-border-soft)] pt-2',
          'text-[12px] leading-[17px] text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
      >
        {translate('content.designReview.measureNoDifferences')}
      </p>
    );
  }

  return (
    <div className="grid gap-0.5 border-t border-[var(--sniptale-color-border-soft)] pt-1.5">
      {nonEmpty.map((item) => (
        <InspectorDisclosureView
          key={item.group}
          dataUi={`content.design-review.measure-difference.${item.group}`}
          variant="structural"
          level="group"
          label={translate(GROUP_LABELS[item.group] ?? 'content.designReview.inspectStyles')}
          summary={String(item.values.length)}
          open={activeGroup === item.group}
          onOpenChange={(open) => setGroup(open ? item.group : null)}
          bodyClassName="grid gap-2 px-1.5 pb-2 pt-1"
        >
          {item.values.map((value) => (
            <div key={value.property} className="min-w-0">
              <p className="mb-0.5 text-[12px] leading-[16px] text-[var(--sniptale-color-text-secondary)]">
                {PROPERTY_LABELS[value.property]
                  ? translate(PROPERTY_LABELS[value.property]!)
                  : value.property}
              </p>
              <div className="grid grid-cols-2 gap-2 text-[12px] leading-[17px] tabular-nums">
                <div className="min-w-0 break-words">{`A · ${value.a || '—'}`}</div>
                <div className="min-w-0 break-words">{`B · ${value.b || '—'}`}</div>
              </div>
            </div>
          ))}
        </InspectorDisclosureView>
      ))}
    </div>
  );
}
