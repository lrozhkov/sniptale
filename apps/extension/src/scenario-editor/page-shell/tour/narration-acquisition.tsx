import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GuideActionMenu } from '../action-menu';
import { FolderOpen, Mic, Upload, Plus } from 'lucide-react';
import type { importScenarioNarration } from '../../../composition/persistence/scenario/store/public';
import type { Translate } from '../../../platform/i18n';
import { ScenarioInspectorActionButton } from '../inspector-actions';
import { TourNarrationPlacement, TourNarrationRecording } from './narration-recording';
import { TourAudioPicker } from './audio-materials';
import type { TourAudioResource } from '@sniptale/runtime-contracts/scenario/types/tour';

type ImportInput = Omit<Parameters<typeof importScenarioNarration>[0], 'project' | 'baseUpdatedAt'>;
type NarrationDestination = Pick<
  ImportInput,
  'slideId' | 'objectId' | 'expectedNarration' | 'destination'
>;

export type TourNarrationSource = 'ai' | 'microphone' | 'file';

type AudioCatalog = {
  resources: TourAudioResource[];
  disabled: boolean;
  selectedAssetId?: string | null | undefined;
  parentTitle?: string | undefined;
  onChoose: (resource: TourAudioResource) => boolean;
};

/** Shared acquisition UI captures one immutable destination; persistence stays with the page. */
export function TourNarrationAcquisition({
  menu = false,
  uploadOnly = false,
  source,
  destination,
  disabled,
  onImport,
  t,
  children,
  catalog,
}: {
  menu?: boolean;
  uploadOnly?: boolean;
  source?: TourNarrationSource;
  destination: NarrationDestination;
  disabled: boolean;
  onImport: (input: ImportInput) => Promise<boolean>;
  t: Translate;
  children?: ReactNode;
  catalog?: AudioCatalog;
}) {
  const placement = useContext(TourNarrationPlacement);
  const placementRef = useRef(placement);
  placementRef.current = placement;
  const placementActive = useRef(false);
  const chooseOpener = useRef<HTMLButtonElement | null>(null);
  const restoreChooseFocus = useRef(false);
  const [choosing, setChoosing] = useState(false);
  const [recording, setRecording] = useState<NarrationDestination | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const upload = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const setPlacementActive = useCallback((active: boolean) => {
    if (placementActive.current === active) return;
    placementActive.current = active;
    placementRef.current?.setActive(active);
  }, []);
  const choosingVisible = Boolean(
    choosing && catalog && source !== 'microphone' && source !== 'ai'
  );
  const closeChoosing = (restoreFocus: boolean) => {
    restoreChooseFocus.current = restoreFocus;
    setChoosing(false);
    if (!recording) setPlacementActive(false);
  };
  useEffect(() => {
    if (choosing && !choosingVisible) {
      restoreChooseFocus.current = false;
      setChoosing(false);
      if (!recording) setPlacementActive(false);
    }
  }, [choosing, choosingVisible, recording, setPlacementActive]);
  useEffect(() => {
    if (!choosing && restoreChooseFocus.current) {
      restoreChooseFocus.current = false;
      const button = chooseOpener.current;
      if (button?.isConnected && !button.disabled) button.focus({ preventScroll: true });
    }
  }, [choosing]);
  useEffect(
    () => () => {
      upload.current?.abort();
      if (placementActive.current) {
        placementActive.current = false;
        placementRef.current?.setActive(false);
      }
    },
    []
  );
  const apply = async (blob: Blob, signal: AbortSignal, target: NarrationDestination) => {
    if (busy.current || disabled || signal.aborted) return false;
    busy.current = true;
    setPending(true);
    setFailed(false);
    try {
      const accepted = await onImport({ ...target, blob, signal });
      if (!signal.aborted) setFailed(!accepted);
      return accepted;
    } catch {
      if (!signal.aborted) setFailed(true);
      return false;
    } finally {
      busy.current = false;
      if (!signal.aborted) setPending(false);
    }
  };
  const picker =
    choosingVisible && catalog ? (
      <TourAudioPicker
        resources={catalog.resources}
        disabled={catalog.disabled}
        selectedAssetId={catalog.selectedAssetId}
        parentTitle={catalog.parentTitle}
        t={t}
        onClose={() => closeChoosing(true)}
        restoreFocus={() => chooseOpener.current}
        onChoose={(resource) => {
          if (catalog.onChoose(resource)) closeChoosing(true);
        }}
      />
    ) : null;
  return (
    <>
      <fieldset
        disabled={disabled || pending}
        hidden={source === 'ai'}
        className="tour-audio-acquisition"
        data-acquisition-menu={menu || undefined}
      >
        <AcquisitionButtons
          menu={menu}
          uploadOnly={uploadOnly}
          source={source}
          disabled={disabled || pending}
          onRecord={() => {
            setChoosing(false);
            setRecording(structuredClone(destination));
            setPlacementActive(true);
          }}
          onUpload={() => input.current?.click()}
          t={t}
        />
        {catalog && source !== 'microphone' && (
          <ScenarioInspectorActionButton
            disabled={catalog.disabled || !catalog.resources.length}
            aria-expanded={choosingVisible}
            onClick={(event) => {
              if (choosingVisible) {
                closeChoosing(true);
                return;
              }
              chooseOpener.current = event.currentTarget;
              setChoosing(true);
              setPlacementActive(true);
            }}
          >
            <FolderOpen size={15} aria-hidden="true" />
            {t('scenario.editor.tourAudioChoose')}
          </ScenarioInspectorActionButton>
        )}
        {children}
        <input
          ref={input}
          type="file"
          hidden
          accept="audio/webm,audio/ogg,audio/mp4,audio/mpeg,audio/wav,audio/x-wav"
          aria-label={t('scenario.editor.tourAudioUpload')}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            upload.current?.abort();
            const operation = new AbortController();
            upload.current = operation;
            void apply(file, operation.signal, structuredClone(destination));
          }}
        />
      </fieldset>
      {pending && (
        <p role="status" className="guide-inspector-hint">
          {t('scenario.editor.tourAudioLoading')}
        </p>
      )}
      {failed && (
        <p role="alert" className="guide-inspector-hint">
          {t('scenario.editor.tourAudioImportFailed')}
        </p>
      )}
      {recording && (
        <TourNarrationRecording
          t={t}
          saveLabel={
            destination.slideId === null
              ? t('scenario.editor.tourAudioSaveResource')
              : t('scenario.editor.tourAudioApply')
          }
          onClose={() => {
            setRecording(null);
            setPlacementActive(false);
          }}
          onApply={(blob, signal) => apply(blob, signal, recording)}
        />
      )}
      {picker &&
        (placement?.host ? (
          createPortal(
            <div className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
              <div className="review-preset-host">{picker}</div>
            </div>,
            placement.host
          )
        ) : (
          <div className="review-preset-host" data-inline="true">
            {picker}
          </div>
        ))}
    </>
  );
}

/** Upload and recording entry controls share one presentation while acquisition owns their lifetime. */
function AcquisitionButtons({
  menu,
  uploadOnly,
  source,
  disabled,
  onRecord,
  onUpload,
  t,
}: {
  menu: boolean;
  uploadOnly: boolean;
  source: TourNarrationSource | undefined;
  disabled: boolean;
  onRecord: () => void;
  onUpload: () => void;
  t: Translate;
}) {
  return menu ? (
    <GuideActionMenu
      label={t('scenario.editor.tourAudioResources')}
      icon={<Plus size={16} aria-hidden="true" />}
      disabled={disabled}
      items={[
        ...(!uploadOnly
          ? [
              {
                label: t('scenario.editor.tourRecord'),
                icon: <Mic size={15} />,
                onSelect: onRecord,
              },
            ]
          : []),
        {
          label: t('scenario.editor.tourAudioUpload'),
          icon: <Upload size={15} />,
          onSelect: onUpload,
        },
      ]}
    />
  ) : (
    <>
      {!uploadOnly && source !== 'file' && (
        <ScenarioInspectorActionButton disabled={disabled} onClick={onRecord}>
          <Mic size={15} />
          {t('scenario.editor.tourRecord')}
        </ScenarioInspectorActionButton>
      )}
      {source !== 'microphone' && (
        <ScenarioInspectorActionButton disabled={disabled} onClick={onUpload}>
          <Upload size={15} />
          {t('scenario.editor.tourAudioUpload')}
        </ScenarioInspectorActionButton>
      )}
    </>
  );
}
