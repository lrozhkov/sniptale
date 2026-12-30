import { useId, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Eraser, RotateCcw, Trash2 } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { EditorIconButton } from '@sniptale/ui/editor-chrome';
import {
  AUDIO_PROCESSING_MAX_EFFECTS,
  parseAudioProcessing,
  type AudioProcessing,
  type AudioEffectInstance,
  type AudioEffectSettings,
} from '@sniptale/runtime-contracts/audio-effects';
import {
  AUDIO_DSP_ASSETS,
  audioEffectKinds,
  createAudioEffectInstance,
  getAudioEffectDefinition,
  unavailableAudioProcessor,
} from '../../features/video/audio/effects/catalog';
import { translate, useAppLocale, type TranslationKey } from '../../platform/i18n';
import { useInspectorDisclosure } from '../../composition/inspector-disclosures/state';
import { CompactStateButton, ToggleField, SelectField } from '../compact-inspector-controls';
import { InspectorParameterRow } from '../compact-inspector-controls/layout';
import { DraftNumericRow } from '../compact-inspector-controls/numeric-preview';
import '../compact-inspector-controls/disclosure.css';
import type { CompactInspectorUnit } from '../compact-inspector-controls/shared';

const names: Record<AudioEffectSettings['kind'], TranslationKey> = {
  eq: 'audioProcessing.effects.eq',
  highpass: 'audioProcessing.effects.highpass',
  lowpass: 'audioProcessing.effects.lowpass',
  compressor: 'audioProcessing.effects.compressor',
  limiter: 'audioProcessing.effects.limiter',
  delay: 'audioProcessing.effects.delay',
  reverb: 'audioProcessing.effects.reverb',
  saturation: 'audioProcessing.effects.saturation',
};
const parameters: Record<string, { labelKey: TranslationKey; unit: CompactInspectorUnit }> = {
  frequency: { labelKey: 'audioProcessing.controls.frequency', unit: 'hz' },
  gain: { labelKey: 'audioProcessing.controls.gain', unit: 'db' },
  q: { labelKey: 'audioProcessing.controls.q', unit: '' },
  attack: { labelKey: 'audioProcessing.controls.attack', unit: 'ms' },
  release: { labelKey: 'audioProcessing.controls.release', unit: 'ms' },
  threshold: { labelKey: 'audioProcessing.controls.threshold', unit: 'db' },
  ratio: { labelKey: 'audioProcessing.controls.ratio', unit: 'ratio' },
  ceiling: { labelKey: 'audioProcessing.controls.ceiling', unit: 'db' },
  duration: { labelKey: 'audioProcessing.controls.duration', unit: 'ms' },
  feedback: { labelKey: 'audioProcessing.controls.feedback', unit: '%' },
  damping: { labelKey: 'audioProcessing.controls.damping', unit: '%' },
  drive: { labelKey: 'audioProcessing.controls.drive', unit: '%' },
};

/** Shared controlled presentation. Runtime adapters retain selection, commands, history and DSP preparation. */
export function AudioProcessingFields(props: {
  value: AudioProcessing | undefined;
  disabled?: boolean;
  mixed?: boolean;
  sourceScope?: boolean;
  createDefaultProcessing?: (() => AudioProcessing | null | undefined) | undefined;
  onChange(value: AudioProcessing | undefined): void;
  renderGroup?(actions: ReactNode, fields: ReactNode): ReactNode;
  renderAdd?(controls: {
    options: { value: AudioEffectSettings['kind']; label: string }[];
    disabled: boolean;
    add(kind: AudioEffectSettings['kind']): void;
  }): ReactNode;
}) {
  useAppLocale();
  const [invalid, setInvalid] = useState(false);
  const master = useRef<HTMLButtonElement>(null);
  const value: AudioProcessing = props.value ?? { version: 1, bypassed: false, effects: [] };
  const commit = (next: unknown) => {
    if (props.disabled) return;
    const accepted = parseAudioProcessing(next);
    if (!accepted) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    props.onChange(accepted);
  };
  const patchEffect = (id: string, patch: Partial<AudioEffectInstance>) =>
    commit({
      ...value,
      ...(patch.enabled ? { bypassed: false } : {}),
      effects: value.effects.map((effect) => (effect.id === id ? { ...effect, ...patch } : effect)),
    });
  const move = (index: number, delta: number) => {
    const effects = [...value.effects],
      target = index + delta;
    if (target < 0 || target >= effects.length) return;
    [effects[index], effects[target]] = [effects[target]!, effects[index]!];
    commit({ ...value, effects });
  };
  const options = audioEffectKinds.map((kind) => ({ value: kind, label: translate(names[kind]) }));
  const addDisabled = !!props.disabled || value.effects.length >= AUDIO_PROCESSING_MAX_EFFECTS;
  const add = (kind: AudioEffectSettings['kind']) => {
    if (addDisabled) return;
    commit({
      ...value,
      bypassed: false,
      effects: [...value.effects, createAudioEffectInstance(kind, crypto.randomUUID())],
    });
  };
  const cleared =
    !props.value ||
    (value.bypassed && value.effects.length === 0 && !value.denoise && !value.pitch);
  const label = translate('audioProcessing.title');
  const actions = (
    <>
      <ContentToolbarButton
        type="button"
        tone="utility"
        size="compact"
        title={translate('audioProcessing.resetAll')}
        data-local-space-activation="true"
        disabled={props.disabled || cleared}
        onClick={(event) => {
          if (props.disabled || cleared) return;
          if (event.currentTarget.ownerDocument.activeElement === event.currentTarget)
            master.current?.focus({ preventScroll: true });
          setInvalid(false);
          props.onChange(undefined);
        }}
      >
        <Eraser size={16} aria-hidden="true" />
      </ContentToolbarButton>
      <CompactStateButton
        ref={master}
        aria-label={label}
        value={!!props.value && !value.bypassed}
        disabled={props.disabled ?? false}
        onChange={(enabled) => {
          if (enabled && cleared && props.createDefaultProcessing) {
            const initial = props.createDefaultProcessing();
            if (initial === null) {
              setInvalid(true);
              return;
            }
            commit(initial ?? { ...value, bypassed: false });
          } else commit({ ...value, bypassed: !enabled });
        }}
      />
    </>
  );
  const fields = (
    <div className="sniptale-parameter-stack min-w-0" data-ui="audio.processing-fields">
      {!props.renderGroup && (
        <InspectorParameterRow
          label={label}
          className="sniptale-boolean-parameter"
          onActivate={() => master.current?.click()}
        >
          <div className="flex items-center justify-end gap-1">{actions}</div>
        </InspectorParameterRow>
      )}
      {props.mixed || props.sourceScope ? (
        <p role="status" className="text-xs text-[var(--sniptale-color-text-muted)]">
          {translate(props.mixed ? 'audioProcessing.mixed' : 'audioProcessing.sourceScope')}
        </p>
      ) : null}
      {unavailableAudioProcessor(value) ? (
        <p role="status" className="text-xs text-[var(--sniptale-color-danger)]">
          {translate('audioProcessing.unavailable')}
        </p>
      ) : null}
      <ToggleField
        label={translate('audioProcessing.denoise')}
        value={value.denoise?.enabled ?? false}
        disabled={props.disabled ?? false}
        onChange={(enabled) =>
          commit({
            ...value,
            ...(enabled ? { bypassed: false } : {}),
            denoise: {
              processor: { ...AUDIO_DSP_ASSETS.denoise.processor },
              ...value.denoise,
              enabled,
            },
          })
        }
      />
      <ToggleField
        label={translate('audioProcessing.pitchEnabled')}
        value={value.pitch?.enabled ?? false}
        disabled={props.disabled ?? false}
        onChange={(enabled) =>
          commit({
            ...value,
            ...(enabled ? { bypassed: false } : {}),
            pitch: {
              processor: { ...AUDIO_DSP_ASSETS.pitch.processor },
              semitones: 0,
              ...value.pitch,
              enabled,
            },
          })
        }
      />
      {value.pitch?.enabled ? (
        <DraftNumericRow
          label={translate('audioProcessing.pitch')}
          rangePresentation="field"
          unit="semitones"
          min={-12}
          max={12}
          step={0.1}
          precision={1}
          value={value.pitch.semitones}
          disabled={props.disabled ?? false}
          onChange={(semitones) => commit({ ...value, pitch: { ...value.pitch, semitones } })}
        />
      ) : null}
      {props.renderAdd ? (
        props.renderAdd({ options, disabled: addDisabled, add })
      ) : (
        <SelectField<AudioEffectSettings['kind']>
          label={translate('audioProcessing.addEffect')}
          placeholder={translate('audioProcessing.chooseEffect')}
          value=""
          options={options}
          disabled={addDisabled}
          onChange={add}
        />
      )}
      {value.effects.map((effect, index) => (
        <AudioEffectFields
          key={effect.id}
          effect={effect}
          occurrence={
            value.effects.slice(0, index).filter((item) => item.kind === effect.kind).length
          }
          disabled={props.disabled ?? false}
          first={index === 0}
          last={index === value.effects.length - 1}
          onChange={(patch) => patchEffect(effect.id, patch)}
          onParameterChange={(key, next) =>
            commit({
              ...value,
              effects: value.effects.map((item) =>
                item.id === effect.id
                  ? { ...item, parameters: { ...item.parameters, [key]: next } }
                  : item
              ),
            })
          }
          onMove={(delta) => move(index, delta)}
          onRemove={() =>
            commit({ ...value, effects: value.effects.filter((item) => item.id !== effect.id) })
          }
        />
      ))}
    </div>
  );
  return (
    <>
      {props.renderGroup ? props.renderGroup(actions, fields) : fields}
      {invalid && (
        <p role="alert" className="text-xs text-[var(--sniptale-color-danger)]">
          {translate('audioProcessing.invalid')}
        </p>
      )}
    </>
  );
}
function AudioEffectFields(props: {
  effect: AudioEffectInstance;
  occurrence: number;
  disabled: boolean;
  first: boolean;
  last: boolean;
  onChange(patch: Partial<AudioEffectInstance>): void;
  onParameterChange(key: string, value: number): void;
  onMove(delta: number): void;
  onRemove(): void;
}) {
  const bodyId = useId();
  const { effect } = props;
  const [open, setOpen] = useInspectorDisclosure(
    `audio:effect:${effect.kind}:${props.occurrence}`,
    false
  );
  const label = translate(names[effect.kind]);
  const definition = getAudioEffectDefinition(effect.kind);
  return (
    <section
      className="min-w-0 border-t border-[var(--sniptale-color-border-subtle)] pt-2"
      data-audio-effect={effect.id}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <button
          type="button"
          className="sniptale-disclosure-trigger min-w-0 max-w-full flex-[1_1_max-content]"
          data-local-space-activation="true"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <span>{label}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <CompactStateButton
            aria-label={label}
            value={effect.enabled}
            disabled={props.disabled}
            onChange={(enabled) => props.onChange({ enabled })}
          />
          <EditorIconButton
            title={translate('audioProcessing.moveUp')}
            variant="utility"
            disabled={props.disabled || props.first}
            onClick={() => props.onMove(-1)}
          >
            <ArrowUp size={16} aria-hidden="true" />
          </EditorIconButton>
          <EditorIconButton
            title={translate('audioProcessing.moveDown')}
            variant="utility"
            disabled={props.disabled || props.last}
            onClick={() => props.onMove(1)}
          >
            <ArrowDown size={16} aria-hidden="true" />
          </EditorIconButton>
          <EditorIconButton
            title={translate('audioProcessing.reset')}
            variant="utility"
            disabled={props.disabled ?? false}
            onClick={() => props.onChange(createAudioEffectInstance(effect.kind, effect.id))}
          >
            <RotateCcw size={16} aria-hidden="true" />
          </EditorIconButton>
          <EditorIconButton
            title={translate('audioProcessing.remove')}
            variant="utility"
            danger
            disabled={props.disabled ?? false}
            onClick={props.onRemove}
          >
            <Trash2 size={16} aria-hidden="true" />
          </EditorIconButton>
        </div>
      </div>
      <div id={bodyId} className="pt-2" data-ui="audio.effect-parameters" hidden={!open}>
        <div className="sniptale-parameter-stack min-w-0">
          <DraftNumericRow
            label={translate('audioProcessing.wet')}
            rangePresentation="field"
            value={effect.wet * 100}
            min={0}
            max={100}
            step={1}
            unit="%"
            disabled={props.disabled ?? false}
            onChange={(wet) => props.onChange({ wet: wet / 100 })}
          />
          {definition.parameters.map((parameter) => {
            const presentation = parameters[parameter.key];
            if (!presentation)
              throw new Error('Fixed audio parameter presentation is unavailable.');
            const raw = Object.entries(effect.parameters).find(
              ([key]) => key === parameter.key
            )?.[1];
            if (raw === undefined) throw new Error('Fixed audio parameter value is unavailable.');
            const scale = presentation.unit === '%' ? 100 : presentation.unit === 'ms' ? 1000 : 1;
            return (
              <DraftNumericRow
                key={parameter.key}
                scrubEnabled={parameter.key === 'gain'}
                label={translate(presentation.labelKey)}
                unit={presentation.unit}
                value={raw * scale}
                min={parameter.min * scale}
                max={parameter.max * scale}
                step={parameter.step * scale}
                precision={scale > 1 ? 0 : parameter.step < 0.01 ? 3 : parameter.step < 1 ? 2 : 0}
                disabled={props.disabled ?? false}
                onChange={(next) => props.onParameterChange(parameter.key, next / scale)}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
}
