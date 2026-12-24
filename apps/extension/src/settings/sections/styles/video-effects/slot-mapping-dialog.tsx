import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductField, ProductInput, ProductSelect } from '@sniptale/ui/product-form-controls';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import {
  listAnimationTemplateSlots,
  type AnimationTemplateSlot,
  type AnimationTemplate,
} from '@sniptale/runtime-contracts/animation-template';
import { translate, useAppLocale } from '../../../../platform/i18n';
import {
  SettingsControlRow,
  SettingsEditorDialog,
  settingsEmptyStateClassName,
} from '../../../section-surface';
import { settingsErrorClassName } from '../../../section-surface/classes';
import type { SettingsEditorDialogControls } from '../../../section-surface/editor-dialog';
import { restoreFocusIfAvailable } from '../../../section-surface/focus-trap';
import { SettingsSwitch } from '../../../section-surface/panel-controls';
import {
  createSlotMappingDrafts,
  prepareSlotMappedAnimation,
  type SlotMappingDraft,
  type SlotMappingUnit,
} from './slot-mapping-model';

const keys = {
  text: 'videoEditor.effectsLibrary.mapping.text',
  color: 'videoEditor.effectsLibrary.mapping.color',
  scalar: 'videoEditor.effectsLibrary.mapping.scalar',
  vector: 'videoEditor.effectsLibrary.mapping.vector',
  animated: 'videoEditor.effectsLibrary.mapping.animated',
  unsupported: 'videoEditor.effectsLibrary.mapping.unsupported',
  bound: 'videoEditor.effectsLibrary.mapping.bound',
  layout: 'videoEditor.effectsLibrary.mapping.layout',
} as const;
const unitKeys = {
  identity: 'videoEditor.effectsLibrary.mapping.identity',
  'percent-to-ratio': 'videoEditor.effectsLibrary.mapping.percent',
  'degrees-to-radians': 'videoEditor.effectsLibrary.mapping.degrees',
  'normalized-to-pixels': 'videoEditor.effectsLibrary.mapping.normalized',
} as const;
function stepBound(value: string, direction: 1 | -1): string {
  if (!value.trim()) return value;
  const number = Number(value);
  const next = number + direction;
  return Number.isFinite(number) && Number.isFinite(next) ? String(next) : value;
}
function resolveSlotNumericBoundsInvalid(
  slot: AnimationTemplateSlot,
  draft: SlotMappingDraft,
  animation: AnimationTemplate['animation']
): { minInvalid: boolean; maxInvalid: boolean } {
  const numeric = slot.kind === 'scalar' || slot.kind === 'vector';
  if (!draft.enabled || !numeric) return { minInvalid: false, maxInvalid: false };
  const minVal = draft.minimum.trim() ? Number(draft.minimum) : Number.NaN;
  const maxVal = draft.maximum.trim() ? Number(draft.maximum) : Number.NaN;
  const rangeInverted = Number.isFinite(minVal) && Number.isFinite(maxVal) && minVal >= maxVal;
  let convertedValues: number[] = [];
  if (slot.kind === 'scalar' && typeof slot.value === 'number') {
    const scale =
      draft.unit === 'percent-to-ratio'
        ? 100
        : draft.unit === 'degrees-to-radians'
          ? 180 / Math.PI
          : 1;
    convertedValues = [slot.value * scale];
  } else if (slot.kind === 'vector' && Array.isArray(slot.value)) {
    const vectorValue: readonly unknown[] = slot.value;
    const dimensions = [animation['w'], animation['h']];
    convertedValues = [0, 1].flatMap((axis) => {
      const raw = vectorValue[axis];
      const dim = dimensions[axis];
      if (typeof raw !== 'number') return [];
      if (draft.unit === 'normalized-to-pixels') {
        return typeof dim === 'number' && dim > 0 ? [raw / dim] : [];
      }
      return [raw];
    });
  }
  const belowMin = Number.isFinite(minVal) && convertedValues.some((value) => value < minVal);
  const aboveMax = Number.isFinite(maxVal) && convertedValues.some((value) => value > maxVal);
  return {
    minInvalid: !Number.isFinite(minVal) || rangeInverted || belowMin,
    maxInvalid: !Number.isFinite(maxVal) || rangeInverted || aboveMax,
  };
}
function SlotFields(props: {
  slot: AnimationTemplateSlot;
  draft: SlotMappingDraft;
  animation: AnimationTemplate['animation'];
  busy: boolean;
  change(patch: Partial<SlotMappingDraft>): void;
}) {
  const { slot, draft } = props;
  const switchId = useId();
  const unavailable = slot.unavailable !== null;
  const unavailableReason = slot.unavailable ? translate(keys[slot.unavailable]) : undefined;
  const numeric = slot.kind === 'scalar' || slot.kind === 'vector';
  const labelInvalid = draft.enabled && !draft.label.trim();
  const { minInvalid, maxInvalid } = resolveSlotNumericBoundsInvalid(slot, draft, props.animation);
  const units: SlotMappingUnit[] =
    slot.kind === 'scalar'
      ? ['identity', 'percent-to-ratio', 'degrees-to-radians']
      : ['identity', 'normalized-to-pixels'];
  return (
    <section className="space-y-2 py-2.5 first:pt-0 last:pb-0" data-mapping-slot={slot.id}>
      <div className="flex min-w-0 items-center gap-2">
        <SettingsSwitch
          id={switchId}
          size="sm"
          type="button"
          aria-label={slot.id}
          title={unavailableReason}
          checked={draft.enabled}
          disabled={props.busy || unavailable}
          onClick={() => props.change({ enabled: !draft.enabled })}
        />
        <label
          htmlFor={switchId}
          className={[
            'min-w-0 flex-1 break-words text-[13px] font-medium',
            unavailable
              ? 'text-[var(--sniptale-color-text-secondary)]'
              : props.busy
                ? ''
                : 'cursor-pointer',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {slot.id}
        </label>
        <span className="text-xs text-[var(--sniptale-color-text-secondary)]">
          {slot.kind ? translate(keys[slot.kind]) : null}
        </span>
      </div>
      {unavailableReason ? (
        <p className="text-xs text-[var(--sniptale-color-text-secondary)]">{unavailableReason}</p>
      ) : null}
      {draft.enabled ? (
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
          <ProductField label={translate('videoEditor.effectsLibrary.mapping.parameterName')}>
            <ProductInput
              aria-label={
                translate('videoEditor.effectsLibrary.mapping.parameterName') + ' ' + slot.id
              }
              invalid={labelInvalid}
              aria-invalid={labelInvalid || undefined}
              value={draft.label}
              maxLength={128}
              disabled={props.busy}
              onChange={(event) => props.change({ label: event.target.value })}
            />
          </ProductField>
          {numeric ? (
            <>
              <ProductField label={translate('videoEditor.effectsLibrary.mapping.unit')}>
                <ProductSelect<SlotMappingUnit>
                  value={draft.unit}
                  disabled={props.busy}
                  controlSize="sm"
                  aria-label={translate('videoEditor.effectsLibrary.mapping.unit') + ' ' + slot.id}
                  options={units.map((value) => ({ value, label: translate(unitKeys[value]) }))}
                  onChange={(unit) => props.change({ unit })}
                />
              </ProductField>
              <ProductField label={translate('videoEditor.effectsLibrary.mapping.minimum')}>
                <ProductInput
                  inputMode="decimal"
                  invalid={minInvalid}
                  aria-invalid={minInvalid || undefined}
                  value={draft.minimum}
                  onNumericStep={(direction) =>
                    props.change({ minimum: stepBound(draft.minimum, direction) })
                  }
                  disabled={props.busy}
                  aria-label={
                    translate('videoEditor.effectsLibrary.mapping.minimum') + ' ' + slot.id
                  }
                  onChange={(event) => props.change({ minimum: event.target.value })}
                />
              </ProductField>
              <ProductField label={translate('videoEditor.effectsLibrary.mapping.maximum')}>
                <ProductInput
                  inputMode="decimal"
                  invalid={maxInvalid}
                  aria-invalid={maxInvalid || undefined}
                  value={draft.maximum}
                  onNumericStep={(direction) =>
                    props.change({ maximum: stepBound(draft.maximum, direction) })
                  }
                  disabled={props.busy}
                  aria-label={
                    translate('videoEditor.effectsLibrary.mapping.maximum') + ' ' + slot.id
                  }
                  onChange={(event) => props.change({ maximum: event.target.value })}
                />
              </ProductField>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
export function AnimationSlotMappingDialog(props: {
  template: AnimationTemplate;
  copyId: string;
  anchor: HTMLElement | null;
  busy: boolean;
  error: string | null;
  onCancel(): void;
  onSave(template: AnimationTemplate): Promise<boolean>;
}) {
  const locale = useAppLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogControlsRef = useRef<SettingsEditorDialogControls | null>(null);
  const heading = useId();
  const theme = useResolvedPortalTheme(props.anchor);
  const [initialLabel] = useState(() =>
    translate('videoEditor.effectsLibrary.mapping.copyName').replace(
      '{name}',
      props.template.label[locale] ?? props.template.label.en
    )
  );
  const [label, setLabel] = useState(initialLabel);
  const [initialDrafts] = useState(() => createSlotMappingDrafts(props.template));
  const [drafts, setDrafts] = useState(() => structuredClone(initialDrafts));
  const hasUnsavedChanges =
    label !== initialLabel || JSON.stringify(drafts) !== JSON.stringify(initialDrafts);
  const slots = useMemo(() => listAnimationTemplateSlots(props.template), [props.template]);
  const selected = drafts.some((draft) => draft.enabled);
  const prepared = useMemo(() => {
    try {
      return prepareSlotMappedAnimation({
        template: props.template,
        id: props.copyId,
        label,
        drafts,
      });
    } catch {
      return null;
    }
  }, [props.template, props.copyId, label, drafts]);
  useLayoutEffect(() => {
    const element = dialog.current;
    const trigger = props.anchor ?? document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      restoreFocusIfAvailable(trigger instanceof HTMLElement ? trigger : null);
    };
  }, [props.anchor]);
  const close = () => {
    if (!props.busy) props.onCancel();
  };
  return createPortal(
    <dialog
      ref={dialog}
      data-theme={theme ?? undefined}
      aria-labelledby={heading}
      data-ui="settings.animation-slot-mapping"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) dialogControlsRef.current?.handleEscape();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
      className={[
        'm-0 h-screen max-h-none w-screen max-w-none border-0 bg-transparent p-0',
        'backdrop:bg-transparent text-[var(--sniptale-color-text-primary)]',
      ].join(' ')}
    >
      <SettingsEditorDialog
        role="presentation"
        width="min(680px, calc(100vw - 32px))"
        onClose={close}
        closeDisabled={props.busy}
        hasUnsavedChanges={hasUnsavedChanges}
        controlsRef={dialogControlsRef}
        restoreFocus={false}
        title={<span id={heading}>{translate('videoEditor.effectsLibrary.mapping.title')}</span>}
        closeTitle={translate('common.actions.close')}
      >
        {({ requestClose }) => (
          <>
            <ProductModalBody compact className="space-y-3">
              <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
                {translate('videoEditor.effectsLibrary.mapping.help')}
              </p>
              <SettingsControlRow
                className="max-w-none"
                label={translate('videoEditor.effectsLibrary.mapping.copyLabel')}
              >
                <ProductInput
                  autoFocus
                  value={label}
                  maxLength={128}
                  disabled={props.busy}
                  invalid={!label.trim()}
                  aria-invalid={!label.trim() || undefined}
                  aria-label={translate('videoEditor.effectsLibrary.mapping.copyLabel')}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </SettingsControlRow>
              {slots.length ? (
                <div className="divide-y divide-[var(--sniptale-color-border-soft)]">
                  {slots.map((slot, index) => (
                    <SlotFields
                      key={slot.id}
                      slot={slot}
                      draft={drafts[index]!}
                      animation={props.template.animation}
                      busy={props.busy}
                      change={(patch) =>
                        setDrafts((current) =>
                          current.map((draft, i) => (i === index ? { ...draft, ...patch } : draft))
                        )
                      }
                    />
                  ))}
                </div>
              ) : (
                <p
                  className={[
                    settingsEmptyStateClassName,
                    'text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]',
                  ].join(' ')}
                >
                  {translate('videoEditor.effectsLibrary.mapping.empty')}
                </p>
              )}
            </ProductModalBody>
            {props.error || (selected && !prepared) ? (
              <div className="px-4 pb-2">
                <p role="alert" className={`m-0 ${settingsErrorClassName}`}>
                  {props.error ?? translate('videoEditor.effectsLibrary.mapping.invalid')}
                </p>
              </div>
            ) : null}
            <ProductModalFooter compact>
              <ProductActionButton
                compact
                tone="secondary"
                onClick={requestClose}
                disabled={props.busy}
              >
                {translate('common.actions.cancel')}
              </ProductActionButton>
              <ProductActionButton
                compact
                disabled={props.busy || prepared === null}
                onClick={() => {
                  if (prepared) void props.onSave(prepared);
                }}
              >
                {translate(
                  props.busy
                    ? 'videoEditor.effectsLibrary.mapping.saving'
                    : 'videoEditor.effectsLibrary.mapping.save'
                )}
              </ProductActionButton>
            </ProductModalFooter>
          </>
        )}
      </SettingsEditorDialog>
    </dialog>,
    resolveThemeSafePortalTarget(props.anchor)
  );
}
