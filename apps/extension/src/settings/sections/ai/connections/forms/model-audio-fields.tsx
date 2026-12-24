import { useRef } from 'react';
import { ProductField, ProductInput, ProductSelect } from '@sniptale/ui/product-form-controls';
import type {
  AIModelAudioParameters,
  AIModelOperation,
  AISpeechModelParameters,
  AITranscriptionModelParameters,
} from '../../../../../contracts/settings/model-operation';
import { translate } from '../../../../../platform/i18n';
import { AI_MODEL_OPERATIONS } from '../../../../../contracts/settings/ai-catalog';
import { SettingsDraftTextarea } from '../../../../section-surface/draft-textarea';
import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';

type Props = {
  availableOperations?: readonly AIModelOperation[];
  operation: AIModelOperation;
  audio: AIModelAudioParameters | undefined;
  onOperationChange: ((operation: AIModelOperation) => void) | undefined;
  onAudioChange: ((audio: AIModelAudioParameters) => void) | undefined;
  error: string | undefined;
};

function ChatCompatibilityFields({
  parameters,
  change,
}: {
  parameters: AITranscriptionModelParameters;
  change(next: AITranscriptionModelParameters): void;
}) {
  return (
    <>
      <ProductField label={translate('settings.aiProviders.modelAudioChatProtocol')}>
        <ProductSelect
          aria-label={translate('settings.aiProviders.modelAudioChatProtocol')}
          value={parameters.chatProtocol ?? 'openai'}
          options={[
            {
              value: 'openai',
              label: translate('settings.aiProviders.modelAudioProtocolOpenai'),
            },
            {
              value: 'bothub',
              label: translate('settings.aiProviders.modelAudioProtocolBothub'),
            },
          ]}
          onChange={(value) => {
            if (value === 'openai' || value === 'bothub')
              change({ ...parameters, chatProtocol: value });
          }}
        />
      </ProductField>
      <ProductField label={translate('settings.aiProviders.modelAudioStructuredOutput')}>
        <ProductSelect
          aria-label={translate('settings.aiProviders.modelAudioStructuredOutput')}
          value={parameters.structuredOutput ?? 'json_schema'}
          options={[
            {
              value: 'json_schema',
              label: translate('settings.aiProviders.modelAudioJsonSchema'),
            },
            {
              value: 'json_object',
              label: translate('settings.aiProviders.modelAudioJsonObject'),
            },
          ]}
          onChange={(value) => {
            if (value === 'json_schema' || value === 'json_object')
              change({ ...parameters, structuredOutput: value });
          }}
        />
      </ProductField>
    </>
  );
}

function TranscriptionFields(props: Props) {
  const languageRef = useRef<HTMLInputElement>(null);
  const parameters: AITranscriptionModelParameters = props.audio?.transcription ?? {
    responseFormat: 'verbose_json',
    timestampGranularity: 'word',
  };
  const change = (next: AITranscriptionModelParameters) =>
    props.onAudioChange?.({ transcription: next });
  return (
    <>
      <ProductField label={translate('settings.aiProviders.modelAudioTransport')}>
        <ProductSelect
          aria-label={translate('settings.aiProviders.modelAudioTransport')}
          value={parameters.transport ?? 'audio-api'}
          options={[
            { value: 'audio-api', label: translate('settings.aiProviders.modelAudioSpeechApi') },
            { value: 'audio-chat', label: translate('settings.aiProviders.modelAudioMultimodal') },
          ]}
          onChange={(value) => {
            if (value === 'audio-chat')
              change({
                ...parameters,
                transport: value,
                chatProtocol: 'openai',
                structuredOutput: 'json_schema',
                responseFormat: 'json',
                timestampGranularity: 'none',
              });
            if (value === 'audio-api') {
              const { chatProtocol: _protocol, structuredOutput: _output, ...rest } = parameters;
              change({
                ...rest,
                transport: value,
                responseFormat: 'verbose_json',
                timestampGranularity: 'word',
              });
            }
          }}
        />
      </ProductField>
      {parameters.transport === 'audio-chat' && (
        <ChatCompatibilityFields parameters={parameters} change={change} />
      )}
      <ProductField label={translate('settings.aiProviders.modelAudioLanguage')}>
        <div className="sniptale-text-value">
          <ProductInput
            ref={languageRef}
            aria-label={translate('settings.aiProviders.modelAudioLanguage')}
            value={parameters.language ?? ''}
            placeholder={translate('settings.aiProviders.modelAudioAuto')}
            onChange={(event) => {
              const { language: _language, ...rest } = parameters;
              change(event.target.value ? { ...rest, language: event.target.value } : rest);
            }}
          />
          {parameters.language ? (
            <InspectorFieldClear
              label={translate('settings.aiProviders.modelAudioLanguage')}
              target={languageRef}
            />
          ) : null}
        </div>
      </ProductField>
      {parameters.transport !== 'audio-chat' && (
        <>
          <ProductField label={translate('settings.aiProviders.modelAudioFormat')}>
            <ProductSelect
              aria-label={translate('settings.aiProviders.modelAudioFormat')}
              value={parameters.responseFormat}
              options={[
                { value: 'json', label: 'JSON' },
                {
                  value: 'verbose_json',
                  label: translate('settings.aiProviders.modelAudioVerboseJson'),
                },
              ]}
              onChange={(value) => {
                if (value === 'json' || value === 'verbose_json')
                  change({
                    ...parameters,
                    responseFormat: value,
                    timestampGranularity:
                      value === 'json' ? 'none' : parameters.timestampGranularity,
                  });
              }}
            />
          </ProductField>
          <ProductField label={translate('settings.aiProviders.modelAudioTimestamps')}>
            <ProductSelect
              aria-label={translate('settings.aiProviders.modelAudioTimestamps')}
              value={parameters.timestampGranularity}
              options={[
                {
                  value: 'none',
                  label: translate('settings.aiProviders.modelAudioTimestampsNone'),
                },
                ...(parameters.responseFormat === 'verbose_json'
                  ? [
                      {
                        value: 'segment',
                        label: translate('settings.aiProviders.modelAudioTimestampsSegment'),
                      },
                      {
                        value: 'word',
                        label: translate('settings.aiProviders.modelAudioTimestampsWord'),
                      },
                    ]
                  : []),
              ]}
              onChange={(value) => {
                if (value === 'none' || value === 'segment' || value === 'word')
                  change({ ...parameters, timestampGranularity: value });
              }}
            />
          </ProductField>
        </>
      )}
      <ProductField label={translate('settings.aiProviders.modelAudioPrompt')}>
        <SettingsDraftTextarea
          label={translate('settings.aiProviders.modelAudioPrompt')}
          rows={2}
          value={parameters.prompt ?? ''}
          onChange={(event) => change({ ...parameters, prompt: event.target.value })}
        />
      </ProductField>
    </>
  );
}

function SpeechFields(props: Props) {
  const voiceRef = useRef<HTMLInputElement>(null);
  const parameters: AISpeechModelParameters = props.audio?.speech ?? {
    voiceId: '',
    responseFormat: 'mp3',
  };
  const change = (next: AISpeechModelParameters) => props.onAudioChange?.({ speech: next });
  return (
    <>
      <ProductField label={translate('settings.aiProviders.modelAudioVoice')}>
        <div className="sniptale-text-value">
          <ProductInput
            ref={voiceRef}
            aria-label={translate('settings.aiProviders.modelAudioVoice')}
            value={parameters.voiceId}
            onChange={(event) => change({ ...parameters, voiceId: event.target.value })}
          />
          {parameters.voiceId ? (
            <InspectorFieldClear
              label={translate('settings.aiProviders.modelAudioVoice')}
              target={voiceRef}
            />
          ) : null}
        </div>
      </ProductField>
      <ProductField label={translate('settings.aiProviders.modelAudioFormat')}>
        <ProductSelect
          aria-label={translate('settings.aiProviders.modelAudioFormat')}
          value={parameters.responseFormat}
          options={[
            { value: 'mp3', label: 'MP3' },
            { value: 'wav', label: 'WAV' },
            { value: 'pcm', label: translate('settings.aiProviders.modelAudioPcm') },
          ]}
          onChange={(value) => {
            if (value === 'mp3' || value === 'wav' || value === 'pcm')
              change({ ...parameters, responseFormat: value });
          }}
        />
      </ProductField>
      <ProductField label={translate('settings.aiProviders.modelAudioSpeed')}>
        <div className="relative flex items-center">
          <ProductInput
            aria-label={translate('settings.aiProviders.modelAudioSpeed')}
            type="number"
            min={0.25}
            max={4}
            step={0.05}
            className="pr-7 tabular-nums"
            value={parameters.speed ?? ''}
            onChange={(event) => {
              const { speed: _speed, ...rest } = parameters;
              const number = event.target.valueAsNumber;
              if (event.target.value === '') change(rest);
              else if (Number.isFinite(number)) change({ ...rest, speed: number });
            }}
          />
          <span
            aria-hidden="true"
            className={[
              'pointer-events-none absolute right-2.5 text-xs tabular-nums',
              'text-[var(--sniptale-color-text-muted)]',
            ].join(' ')}
          >
            ×
          </span>
        </div>
      </ProductField>
      <ProductField label={translate('settings.aiProviders.modelAudioInstructions')}>
        <SettingsDraftTextarea
          label={translate('settings.aiProviders.modelAudioInstructions')}
          rows={2}
          value={parameters.instructions ?? ''}
          onChange={(event) => {
            const { instructions: _instructions, ...rest } = parameters;
            change(event.target.value ? { ...rest, instructions: event.target.value } : rest);
          }}
        />
      </ProductField>
    </>
  );
}

export function ModelAudioFields(props: Props) {
  return (
    <>
      <ProductField
        label={translate('settings.aiProviders.modelOperationLabel')}
        error={props.error}
      >
        <ProductSelect
          aria-label={translate('settings.aiProviders.modelOperationLabel')}
          value={props.operation}
          options={[
            { value: 'text', label: translate('settings.aiProviders.modelOperationText') },
            {
              value: 'transcription',
              label: translate('settings.aiProviders.modelOperationTranscription'),
            },
            { value: 'speech', label: translate('settings.aiProviders.modelOperationSpeech') },
            {
              value: 'image-generation',
              label: translate('settings.aiProviders.modelOperationImageGeneration'),
            },
            {
              value: 'image-editing',
              label: translate('settings.aiProviders.modelOperationImageEditing'),
            },
          ].filter(
            (option) =>
              props.availableOperations === undefined ||
              props.availableOperations.some((operation) => operation === option.value)
          )}
          onChange={(value) => {
            const operation = AI_MODEL_OPERATIONS.find((operation) => operation === value);
            if (operation) props.onOperationChange?.(operation);
          }}
        />
      </ProductField>
      {props.operation === 'transcription' ? <TranscriptionFields {...props} /> : null}
      {props.operation === 'speech' ? <SpeechFields {...props} /> : null}
    </>
  );
}
