import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftRight, RotateCcw, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useOverflowTitle } from '../../../../ui/compact-inspector-controls/overflow-hint';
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
import { observeTargetGeometry } from '../../target-geometry-observer';

const MAX_MEASURE_HOST_ANIMATION_MS = 1200;
const MAX_MEASURE_UNCHANGED_ANIMATION_FRAMES = 3;

function isTransientOverlayNode(node: Node): boolean {
  const element =
    node.nodeType === 1
      ? (node as Element)
      : node.parentElement?.nodeType === 1
        ? node.parentElement
        : null;
  if (!element) return false;
  try {
    return (
      typeof element.closest === 'function' &&
      Boolean(element.closest('[data-floating-ui-capture-transient="true"]'))
    );
  } catch {
    return false;
  }
}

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

    return observeTargetGeometry({
      targets,
      sample,
      isExtraOwnNode: isTransientOverlayNode,
      motion: {
        kind: 'direct-bounded',
        maxDurationMs: MAX_MEASURE_HOST_ANIMATION_MS,
        maxUnchangedFrames: MAX_MEASURE_UNCHANGED_ANIMATION_FRAMES,
      },
    });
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
  const targetHint = useOverflowTitle<HTMLSpanElement>(labelText);

  return (
    <div
      className={[
        'flex min-w-0 items-center gap-2 px-2 py-1.5 transition-colors',
        choosing ? 'bg-[var(--sniptale-color-surface-hover)]/70' : 'bg-transparent',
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
        ref={targetHint.ref}
        title={targetHint.title}
      >
        {labelText}
      </span>
      <ProductActionButton
        compact
        tone="secondary"
        className="!h-6 !min-h-6 !rounded-[5px] !px-2 text-[11px]"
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
      <div
        className={[
          'divide-y divide-[var(--sniptale-color-border-soft)] overflow-hidden',
          'rounded-[6px] border border-[var(--sniptale-color-border-soft)]',
          'bg-[var(--sniptale-color-surface-input)]/20',
        ].join(' ')}
        data-ui="content.design-review.measure-pair"
      >
        <TargetSlot slot="a" state={state} />
        <TargetSlot slot="b" state={state} />
        <div
          className={[
            'flex flex-wrap items-center justify-between gap-1',
            'bg-[var(--sniptale-color-surface-input)]/35 px-1.5 py-1',
          ].join(' ')}
          data-ui="content.design-review.measure-pair-actions"
        >
          <ProductActionButton
            compact
            tone="secondary"
            className={[
              '!h-auto !min-h-6 max-w-full !whitespace-normal !gap-1.5 !rounded-[5px] !px-2',
              '!py-0.5 text-left text-[11px] leading-[14px]',
            ].join(' ')}
            disabled={!state.a || !state.b}
            aria-label={translate('content.designReview.measureSwap')}
            onClick={swapDesignReviewMeasureTargets}
          >
            <ArrowLeftRight size={12} aria-hidden="true" className="shrink-0" />
            {translate('content.designReview.measureSwap')}
          </ProductActionButton>
          <ProductActionButton
            compact
            tone="secondary"
            className={[
              '!h-auto !min-h-6 max-w-full !whitespace-normal !gap-1.5 !rounded-[5px] !px-2',
              '!py-0.5 text-left text-[11px] leading-[14px]',
            ].join(' ')}
            disabled={!state.a && !state.b}
            aria-label={translate('content.designReview.measureClear')}
            onClick={clearDesignReviewMeasure}
          >
            <RotateCcw size={12} aria-hidden="true" className="shrink-0" />
            {translate('content.designReview.measureClear')}
          </ProductActionButton>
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

function formatMeasureDelta(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}`;
}

function MeasureGeometry({
  model,
  previewSlot,
}: {
  model: Extract<MeasureModel, { kind: 'ready' }>;
  previewSlot: 'a' | 'b' | null;
}) {
  const px = translate('content.callout.unitPxSuffix');
  const dw = model.rectB.width - model.rectA.width;
  const dh = model.rectB.height - model.rectA.height;
  return (
    <div className="grid gap-1.5">
      <div
        className={[
          'divide-y divide-[var(--sniptale-color-border-soft)] overflow-hidden rounded-[6px]',
          'border border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-input)]/25',
          'text-[12px] leading-[17px] font-normal tabular-nums',
        ].join(' ')}
        data-ui="content.design-review.measure-geometry"
      >
        <div className="grid grid-cols-2 divide-x divide-[var(--sniptale-color-border-soft)]">
          <div className="grid gap-0.5 px-2.5 py-1.5">
            <span className="text-[11px] leading-[14px] text-[var(--sniptale-color-text-secondary)]">
              A{previewSlot === 'a' ? ` · ${translate('content.designReview.measurePreview')}` : ''}
            </span>
            <span className="font-medium">
              {formatMeasureNumber(model.rectA.width)} × {formatMeasureNumber(model.rectA.height)}{' '}
              {px}
            </span>
          </div>
          <div className="grid gap-0.5 px-2.5 py-1.5">
            <span className="text-[11px] leading-[14px] text-[var(--sniptale-color-text-secondary)]">
              B{previewSlot === 'b' ? ` · ${translate('content.designReview.measurePreview')}` : ''}
            </span>
            <span className="font-medium">
              {formatMeasureNumber(model.rectB.width)} × {formatMeasureNumber(model.rectB.height)}{' '}
              {px}
            </span>
          </div>
        </div>
        {dw !== 0 || dh !== 0 ? (
          <div
            className={[
              'flex items-center justify-between px-2.5 py-1 text-[11px] leading-[15px]',
              'text-[var(--sniptale-color-text-secondary)]',
            ].join(' ')}
          >
            <span>{translate('content.designReview.measureDelta')}</span>
            <span>
              {formatMeasureDelta(dw)} × {formatMeasureDelta(dh)} {px}
            </span>
          </div>
        ) : null}
        <dl className="grid grid-cols-2 divide-x divide-[var(--sniptale-color-border-soft)]">
          <div className="grid gap-0.5 px-2.5 py-1.5">
            <dt className="text-[11px] leading-[14px] text-[var(--sniptale-color-text-secondary)]">
              {translate(
                model.geometry.overlapX > 0
                  ? 'content.designReview.measureOverlapX'
                  : 'content.designReview.measureGapX'
              )}
            </dt>
            <dd className="font-medium">
              {formatMeasureNumber(model.geometry.overlapX || model.geometry.gapX)} {px}
            </dd>
          </div>
          <div className="grid gap-0.5 px-2.5 py-1.5">
            <dt className="text-[11px] leading-[14px] text-[var(--sniptale-color-text-secondary)]">
              {translate(
                model.geometry.overlapY > 0
                  ? 'content.designReview.measureOverlapY'
                  : 'content.designReview.measureGapY'
              )}
            </dt>
            <dd className="font-medium">
              {formatMeasureNumber(model.geometry.overlapY || model.geometry.gapY)} {px}
            </dd>
          </div>
        </dl>
      </div>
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
          summaryLayout="inline"
          atomicToggle
          label={translate(GROUP_LABELS[item.group] ?? 'content.designReview.inspectStyles')}
          summary={String(item.values.length)}
          open={activeGroup === item.group}
          onOpenChange={(open) => setGroup(open ? item.group : null)}
          bodyClassName="px-1 pb-2 pt-1"
        >
          <table
            aria-label={translate(GROUP_LABELS[item.group] ?? 'content.designReview.inspectStyles')}
            className="w-full table-fixed border-collapse text-left text-[11px] leading-[15px] tabular-nums"
            data-ui={`content.design-review.measure-diff-table.${item.group}`}
          >
            <colgroup>
              <col className="w-[32%]" />
              <col className="w-[34%]" />
              <col className="w-[34%]" />
            </colgroup>
            <thead>
              <tr
                className={[
                  'border-b border-[var(--sniptale-color-border-soft)]/70 font-medium',
                  'text-[var(--sniptale-color-text-secondary)]',
                ].join(' ')}
              >
                <th scope="col" className="px-1 pb-1 text-left font-medium">
                  {translate('content.designReview.reportProperty')}
                </th>
                <th scope="col" className="px-1 pb-1 text-left font-medium">
                  A
                </th>
                <th scope="col" className="px-1 pb-1 text-left font-medium">
                  B
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sniptale-color-border-soft)]/70">
              {item.values.map((value) => (
                <tr key={value.property} className="align-top">
                  <th
                    scope="row"
                    className={[
                      'break-words px-1 py-1.5 text-left font-normal',
                      'text-[var(--sniptale-color-text-secondary)]',
                    ].join(' ')}
                  >
                    {PROPERTY_LABELS[value.property]
                      ? translate(PROPERTY_LABELS[value.property]!)
                      : value.property}
                  </th>
                  <td className="break-words px-1 py-1.5 text-[var(--sniptale-color-text-primary)]">
                    {value.a || '—'}
                  </td>
                  <td className="break-words px-1 py-1.5 text-[var(--sniptale-color-text-primary)]">
                    {value.b || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </InspectorDisclosureView>
      ))}
    </div>
  );
}
