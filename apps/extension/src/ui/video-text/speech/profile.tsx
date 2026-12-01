import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AIModelCatalogPayload } from '../../../contracts/messaging/ai-settings-runtime';
import type { ReviewSpeechProfile } from '../../../features/video/review/speech-transcript';
import { AIModelSelector } from '../../../features/ai/model-selector';
import { useInspectorDisclosure } from '../../../composition/inspector-disclosures/state';
import { translate } from '../../../platform/i18n';
import {
  NumericRow,
  SegmentedRow,
  TextField,
  TextareaField,
} from '../../compact-inspector-controls';
import { InspectorParameterRow } from '../../compact-inspector-controls/layout';
import { InspectorDisclosureView } from '../../compact-inspector-controls/disclosure';
import { DraftNumericRow } from '../../compact-inspector-controls/numeric-preview';

const plainKey = (event: KeyboardEvent) =>
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey &&
  !event.nativeEvent.isComposing;

/** Both editors share synthesis settings; callers retain catalog and profile authority. */
export function SpeechSynthesisProfileFields(props: {
  catalog: AIModelCatalogPayload | null;
  loading?: boolean | undefined;
  profile: ReviewSpeechProfile | undefined;
  preferenceId: string;
  onChange(profile: ReviewSpeechProfile): void;
  onOpenModels?: (() => void) | undefined;
  onSelectModel?: ((id: string | null) => void) | undefined;
  /** Opt-in: Escape from an unchanged voice or speed field leaves the owning inspector. */
  onIdleEscape?: (() => void) | undefined;
  /** Opt-in: exact speed entry with the adjacent take-tempo control; the default keeps the range. */
  speedControl?: 'range' | 'exact' | undefined;
}) {
  const { profile, catalog } = props;
  const [advanced, setAdvanced] = useInspectorDisclosure(props.preferenceId, false);
  const change = (patch: Partial<ReviewSpeechProfile>) => {
    if (profile) props.onChange({ ...profile, ...patch });
  };
  return (
    <div className="sniptale-parameter-stack" data-ui="video.speech.profile">
      <InspectorParameterRow stacked label={translate('gallery.videoReview.speechSynthesisModel')}>
        <AIModelSelector
          loading={props.loading ?? false}
          models={catalog?.models ?? []}
          providers={catalog?.providers ?? []}
          selectedModelId={profile?.modelId ?? null}
          onOpen={props.onOpenModels}
          onSelect={(id) => {
            if (props.onSelectModel) {
              props.onSelectModel(id);
              return;
            }
            const model = catalog?.models.find((entry) => entry.id === id);
            if (model?.audio?.speech) props.onChange({ modelId: model.id, ...model.audio.speech });
          }}
        />
      </InspectorParameterRow>
      {profile ? (
        <>
          <TextField
            label={translate('gallery.videoReview.speechVoice')}
            value={profile.voiceId}
            maxLength={200}
            onChange={(event) => change({ voiceId: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && props.onIdleEscape && plainKey(event)) {
                // The voice is applied on input, so this field never holds a draft to cancel.
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) props.onIdleEscape();
                return;
              }
              if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault();
            }}
          />
          {props.speedControl === 'exact' ? (
            <ExactSpeechSpeedField
              value={profile.speed ?? 1}
              onChange={(speed) => change({ speed })}
              onIdleEscape={props.onIdleEscape}
            />
          ) : (
            <SpeechSpeedField value={profile.speed ?? 1} onChange={(speed) => change({ speed })} />
          )}
          <SegmentedRow
            label={translate('gallery.videoReview.speechFormat')}
            ariaLabel={translate('gallery.videoReview.speechFormat')}
            value={profile.responseFormat}
            options={[
              { value: 'mp3', label: 'MP3' },
              { value: 'wav', label: 'WAV' },
              { value: 'pcm', label: translate('settings.aiProviders.modelAudioPcm') },
            ]}
            onChange={(responseFormat) => change({ responseFormat })}
          />
          <InspectorDisclosureView
            variant="structural"
            label={translate('gallery.videoReview.presentationAdvanced')}
            open={advanced}
            onOpenChange={setAdvanced}
            dataUi="video.speech.profile.advanced"
            bodyClassName="sniptale-parameter-stack px-2 pt-2"
          >
            <TextareaField
              label={translate('gallery.videoReview.speechInstructions')}
              rows={2}
              value={profile.instructions ?? ''}
              maxLength={10000}
              onChange={(instructions) => {
                const { instructions: _instructions, ...rest } = profile;
                props.onChange(instructions ? { ...rest, instructions } : rest);
              }}
            />
          </InspectorDisclosureView>
        </>
      ) : null}
    </div>
  );
}

/**
 * Exact entry shares bounds and draft ownership with take tempo. A typed draft is cancelled by the
 * first Escape without leaving the field; Escape on an unchanged value goes to the opt-in owner.
 */
function ExactSpeechSpeedField(props: {
  value: number;
  onChange(value: number): void;
  onIdleEscape?: (() => void) | undefined;
}) {
  const dirty = useRef(false);
  return (
    <div
      onFocusCapture={() => {
        dirty.current = false;
      }}
      onBlurCapture={() => {
        dirty.current = false;
      }}
      onInputCapture={() => {
        dirty.current = true;
      }}
      onKeyDownCapture={(event) => {
        if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'text') return;
        if (event.key !== 'Escape') {
          // Enter and keyboard steps commit or discard the typed draft.
          if (plainKey(event) && ['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key))
            dirty.current = false;
          return;
        }
        if (dirty.current) {
          dirty.current = false;
          return;
        }
        if (!props.onIdleEscape || !plainKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) props.onIdleEscape();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation();
      }}
    >
      <DraftNumericRow
        label={translate('gallery.videoReview.speechSpeed')}
        unit="x"
        min={0.25}
        max={4}
        step={0.05}
        precision={2}
        enterBehavior="blur"
        value={props.value}
        onChange={props.onChange}
      />
    </div>
  );
}

/** A disposable synthesis draft commits on release and restores its value on Escape. */
function SpeechSpeedField(props: { value: number; onChange(value: number): void }) {
  const [draft, setDraft] = useState(props.value);
  const cancelled = useRef(false);
  useEffect(() => setDraft(props.value), [props.value]);
  const cancel = () => {
    cancelled.current = true;
    setDraft(props.value);
  };
  return (
    <div
      onPointerDownCapture={() => {
        cancelled.current = false;
      }}
      onPointerCancelCapture={cancel}
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape') cancel();
        else cancelled.current = false;
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation();
      }}
    >
      <NumericRow
        appearance="plain"
        label={translate('gallery.videoReview.speechSpeed')}
        unit="x"
        min={0.25}
        max={4}
        step={0.05}
        precision={2}
        enterBehavior="blur"
        value={draft}
        scrub={{ min: 0.5, max: 2, step: 0.05 }}
        onPreviewValue={(value) => {
          if (!cancelled.current) setDraft(value);
        }}
        onCommitValue={(value) => {
          if (cancelled.current) return;
          setDraft(value);
          if (value !== props.value) props.onChange(value);
        }}
      />
    </div>
  );
}
