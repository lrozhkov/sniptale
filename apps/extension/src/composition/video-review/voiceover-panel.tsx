import { useStandaloneNavigationBlock } from './standalone-navigation';
import { RecordingDiscardConfirmation } from '../audio-recording/dialog/dismissal';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, RotateCcw, Save, Square } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useAudioRecordingDialogSession } from '../audio-recording/dialog/controller';
import {
  AudioRecordingDeviceSelect,
  AudioRecordingDownloadButton,
  RecordingSetup,
} from '../audio-recording/dialog/controls';
import {
  RecordingDurationLimit,
  useRecordingDurationLimit,
} from '../audio-recording/dialog/duration-limit';
import { RecordingPlaybackChoice } from '../audio-recording/dialog/playback-choice';
import { RecordingLevelMeter } from '../audio-recording/dialog/level-meter';
import { renderAudioRecordingTrimPanel } from '../audio-recording/dialog/trim';
import { formatDurationLabel } from '../audio-recording/format';
import type { AudioTrimRange } from '../audio-recording/session-types';
import { translate } from '../../platform/i18n';
import { ReviewDetailDrawerFooter } from './preset-drawer';
import type { useReviewVoiceoverRecording } from './voiceover-recording';
import './voiceover-inspector.css';

type RecordingSession = ReturnType<typeof useAudioRecordingDialogSession>;

/** Connect the Gallery recording session to its screen-space presentation. */
export function ReviewVoiceoverLayer(props: {
  voiceover: ReturnType<typeof useReviewVoiceoverRecording>;
}) {
  const { voiceover } = props;
  return (
    <ReviewVoiceoverRecording
      isOpen={voiceover.recording}
      requestCloseRef={voiceover.requestClose}
      opener={voiceover.opener}
      playhead={voiceover.takeStart ?? 0}
      maximumDuration={voiceover.takeDuration}
      onClose={voiceover.close}
      onSyncStart={voiceover.syncStart}
      onSyncStop={voiceover.syncStop}
      onSyncPause={voiceover.syncPause}
      onSyncResume={voiceover.syncResume}
      onSave={voiceover.save}
    />
  );
}

/**
 * Gallery-owned inspector over the shared capture controller; placement and playback stay local.
 */
export function ReviewVoiceoverRecording(props: {
  isOpen: boolean;
  requestCloseRef?: import('react').RefObject<(() => void) | null>;
  opener?: import('react').RefObject<HTMLElement | null>;
  playhead: number;
  maximumDuration?: number | undefined;
  onClose(): void;
  onSyncStart(playVideo: boolean): Promise<void>;
  onSyncStop(): void;
  onSyncPause?: () => void;
  onSyncResume?: (playVideo: boolean) => Promise<void>;
  onSave(
    file: File,
    trim: AudioTrimRange,
    signal: AbortSignal,
    take: Blob,
    onRetained?: () => void
  ): Promise<void>;
}) {
  const availableDuration =
    props.maximumDuration !== undefined && Number.isFinite(props.maximumDuration)
      ? props.maximumDuration
      : undefined;
  const durationLimit = useRecordingDurationLimit(availableDuration);
  useStandaloneNavigationBlock(props.isOpen);
  const [playVideo, setPlayVideo] = useState(true);
  const session = useAudioRecordingDialogSession({
    isOpen: props.isOpen,
    onClose: props.onClose,
    onSave: props.onSave,
    timeline: {
      startTime: props.playhead,
      duration: props.maximumDuration ?? Infinity,
      beforeStart: () => props.onSyncStart(playVideo),
      onStop: props.onSyncStop,
      onPause: props.onSyncPause,
      onResume: async () => {
        await props.onSyncResume?.(playVideo);
      },
    },
    captureLimitSeconds: durationLimit.seconds,
  });
  useLayoutEffect(() => {
    const owner = props.requestCloseRef;
    if (!owner || !props.isOpen) return;
    owner.current = session.requestClose;
    return () => {
      owner.current = null;
    };
  }, [props.requestCloseRef, props.isOpen, session.requestClose]);
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const returnFocus = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!props.isOpen) return;
    returnFocus.current = props.opener?.current ?? document.activeElement;
    panel.current?.focus({ preventScroll: true });
  }, [props.isOpen, props.opener]);
  useEffect(() => {
    if (!props.isOpen) return;
    const opener = returnFocus.current;
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, [props.isOpen, props.opener]);
  const { controller, starting, isSaving, saveError } = session;
  const { transport, trim } = controller;
  const capturing = transport.status === 'recording' || transport.status === 'paused';
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node || session.confirmation.open) return;
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      (node.contains(active) && active.matches(':disabled'))
    )
      (node.querySelector<HTMLElement>('button:not(:disabled)') ?? node).focus({
        preventScroll: true,
      });
  }, [
    props.isOpen,
    session.confirmation.open,
    transport.status,
    trim?.audioUrl,
    starting,
    isSaving,
    session.isDownloading,
    durationLimit.enabled,
    durationLimit.invalid,
  ]);
  if (!props.isOpen) return null;
  return (
    <>
      <section
        ref={panel}
        tabIndex={-1}
        aria-labelledby={titleId}
        data-ui="gallery.videoReview.voiceoverInspector"
        className="review-voiceover-inspector sniptale-inspector-surface
          sniptale-compact-switches min-w-0 outline-none"
        onFocusCapture={(event) => {
          if (event.target instanceof HTMLInputElement && event.target.type === 'number')
            event.target.select();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.defaultPrevented && !session.confirmation.open) {
            event.preventDefault();
            session.requestClose();
          }
          event.stopPropagation();
        }}
      >
        <div className="grid min-w-0 content-start gap-3">
          <header
            style={{
              backgroundColor: 'var(--sniptale-color-surface-canvas)',
              backgroundImage:
                'linear-gradient(var(--sniptale-color-surface-panel), var(--sniptale-color-surface-panel))',
            }}
            className="review-voiceover-header sticky top-0 z-10 flex min-h-9 items-center gap-2"
          >
            <span id={titleId} className="sr-only">
              {translate('gallery.videoReview.recordVoiceover')}
            </span>
            <span className="text-xs text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.position')}
            </span>
            <span className="shrink-0 text-xs tabular-nums">
              {formatDurationLabel(props.playhead)}
            </span>
          </header>
          {trim ? (
            <VoiceoverTakeReview
              session={session}
              durationLimit={durationLimit}
              {...(availableDuration !== undefined ? { maximum: availableDuration } : {})}
            />
          ) : (
            <>
              <VoiceoverCaptureOptions
                session={session}
                capturing={capturing}
                playVideo={playVideo}
                onPlayVideo={setPlayVideo}
                durationLimit={durationLimit}
                {...(availableDuration !== undefined ? { maximum: availableDuration } : {})}
              />
              <VoiceoverTransport
                session={session}
                limit={durationLimit.seconds}
                invalid={durationLimit.invalid}
              />
              <RecordingLevelMeter meter={controller.meter} preparing={starting} />
            </>
          )}
          {starting ? (
            <p role="status">{translate('videoEditor.app.recordAudioPreparing')}</p>
          ) : null}
          {saveError || transport.error ? (
            <p role="alert" className="text-xs text-[var(--sniptale-color-text-danger)]">
              {saveError || transport.error}
            </p>
          ) : null}
        </div>
      </section>
      <RecordingDiscardConfirmation
        dialogClassName="sniptale-compact-workspace"
        value={session.confirmation}
      />
    </>
  );
}

export function VoiceoverCaptureOptions(props: {
  session: RecordingSession;
  capturing: boolean;
  playVideo: boolean;
  onPlayVideo(value: boolean): void;
  durationLimit: ReturnType<typeof useRecordingDurationLimit>;
  maximum?: number;
}) {
  const disabled = props.session.starting || props.capturing;
  return (
    <RecordingSetup
      device={
        <AudioRecordingDeviceSelect
          compact
          value={props.session.deviceId}
          onChange={props.session.setDeviceId}
          disabled={disabled || props.session.isSaving}
        />
      }
      playback={
        <RecordingPlaybackChoice
          checked={props.playVideo}
          disabled={disabled || props.session.isSaving}
          onChange={props.onPlayVideo}
        />
      }
      duration={
        <RecordingDurationLimit
          value={props.durationLimit}
          {...(props.maximum !== undefined ? { maximum: props.maximum } : {})}
          disabled={disabled || props.session.isSaving}
        />
      }
    />
  );
}

export function VoiceoverTransport(props: {
  session: RecordingSession;
  limit: number | undefined;
  invalid: boolean;
  drawerFooter?: boolean | undefined;
}) {
  const { transport } = props.session.controller;
  const capturing = transport.status === 'recording' || transport.status === 'paused';
  const duration = (
    <span className="mr-auto inline-flex items-baseline gap-1 tabular-nums">
      {translate(
        capturing && props.limit !== undefined
          ? 'videoEditor.app.recordAudioRemaining'
          : 'videoEditor.app.recordAudioDurationLabel'
      )}{' '}
      <strong>
        {formatDurationLabel(
          capturing && props.limit !== undefined
            ? Math.max(0, props.limit - transport.elapsedSeconds)
            : transport.elapsedSeconds
        )}
      </strong>
    </span>
  );
  const buttons = (
    <>
      {transport.status === 'recording' ? (
        <ProductActionButton tone="secondary" onClick={transport.pauseRecording}>
          <Pause size={16} aria-hidden="true" />
          {translate('videoEditor.app.recordAudioPause')}
        </ProductActionButton>
      ) : transport.status === 'paused' ? (
        <ProductActionButton tone="secondary" onClick={() => void transport.resumeRecording()}>
          <Play size={16} aria-hidden="true" />
          {translate('videoEditor.app.recordAudioResume')}
        </ProductActionButton>
      ) : null}
      {capturing ? (
        <ProductActionButton tone="secondary" onClick={transport.stopRecording}>
          <Square size={16} aria-hidden="true" />
          {translate('videoEditor.app.recordAudioStop')}
        </ProductActionButton>
      ) : (
        <ProductActionButton
          tone="primary"
          disabled={props.session.starting || props.invalid}
          onClick={props.session.startRecording}
        >
          <Mic size={16} aria-hidden="true" />
          {translate('videoEditor.app.recordAudioStart')}
        </ProductActionButton>
      )}
    </>
  );
  if (props.drawerFooter) {
    return (
      <>
        <div
          className="review-voiceover-transport flex flex-wrap items-center gap-2 text-xs"
          role="status"
        >
          {duration}
        </div>
        <ReviewDetailDrawerFooter>{buttons}</ReviewDetailDrawerFooter>
      </>
    );
  }
  return (
    <div
      className="review-voiceover-transport flex flex-wrap items-center gap-2 text-xs"
      role="status"
    >
      {duration}
      {buttons}
    </div>
  );
}

export function VoiceoverTakeReview({
  session,
  durationLimit,
  maximum,
  saveLabel,
  drawerFooter,
}: {
  session: RecordingSession;
  durationLimit: ReturnType<typeof useRecordingDurationLimit>;
  maximum?: number;
  saveLabel?: string;
  drawerFooter?: boolean | undefined;
}) {
  const fullSaveLabel = saveLabel ?? translate('videoEditor.app.recordAudioSave');
  return (
    <>
      {durationLimit.invalid ? (
        <RecordingDurationLimit
          value={durationLimit}
          {...(maximum !== undefined ? { maximum } : {})}
          disabled={session.isSaving || session.starting}
        />
      ) : null}
      {renderAudioRecordingTrimPanel(
        session.controller.trim,
        session.isSaving || session.starting,
        true
      )}
      {drawerFooter ? (
        <ReviewDetailDrawerFooter>
          <span className="review-voiceover-footer-download">
            <AudioRecordingDownloadButton
              iconOnly
              disabled={session.isSaving || session.isDownloading}
              onDownload={session.downloadTake}
            />
          </span>
          <ProductActionButton
            tone="secondary"
            title={translate('videoEditor.app.recordAudioAgain')}
            aria-label={translate('videoEditor.app.recordAudioAgain')}
            disabled={session.isSaving || session.starting || durationLimit.invalid}
            onClick={session.startRecording}
          >
            <RotateCcw size={16} aria-hidden="true" />
            {translate('gallery.videoReview.textVoiceRecordAgainShort')}
          </ProductActionButton>
          <ProductActionButton
            tone="primary"
            title={fullSaveLabel}
            aria-label={fullSaveLabel}
            disabled={session.isSaving}
            onClick={() => void session.saveRecording()}
          >
            <Save size={16} aria-hidden="true" />
            {translate('gallery.videoReview.textVoiceApplyShort')}
          </ProductActionButton>
        </ReviewDetailDrawerFooter>
      ) : (
        <footer className="flex flex-wrap justify-end gap-2 border-t border-[var(--sniptale-color-border-soft)] pt-3">
          <AudioRecordingDownloadButton
            disabled={session.isSaving || session.isDownloading}
            onDownload={session.downloadTake}
          />
          <ProductActionButton
            tone="secondary"
            disabled={session.isSaving || session.starting || durationLimit.invalid}
            onClick={session.startRecording}
          >
            <RotateCcw size={16} aria-hidden="true" />
            {translate('videoEditor.app.recordAudioAgain')}
          </ProductActionButton>
          <ProductActionButton
            tone="primary"
            disabled={session.isSaving}
            onClick={() => void session.saveRecording()}
          >
            <Save size={16} aria-hidden="true" />
            {fullSaveLabel}
          </ProductActionButton>
        </footer>
      )}
    </>
  );
}
