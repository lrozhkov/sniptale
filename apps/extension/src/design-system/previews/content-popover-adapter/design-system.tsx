import '../../../ui/compact-inspector-controls/inspector-surface.css';
import { useId, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import type { AppLocale } from '../../../platform/i18n';
import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../support/provider';
import { ContentPopoverAdapter, ContentPopoverSection } from '@sniptale/ui/content-popover-adapter';
import { ContentToolbarButton, ContentToolbarShell } from '@sniptale/ui/content-toolbar';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { InspectorLayout } from '../../../ui/compact-inspector-controls/layout';
import {
  NumericRow,
  SegmentedRow,
  ToggleField,
} from '../../../ui/compact-inspector-controls/index';

type CaptureMode = 'screen' | 'window' | 'region';

const DEFAULT_MODE: CaptureMode = 'region';
const DEFAULT_MIC = true;
const DEFAULT_COUNTDOWN = 3;

const POPOVER_CLASS_NAME = [
  'sniptale-compact-workspace',
  'sniptale-inspector-surface',
  'sniptale-content-appearance-surface',
  'sniptale-content-popover--compact',
  'sniptale-content-popover--toolbar-menu',
  '!rounded-[var(--sniptale-radius-lg)]',
].join(' ');

function getRecordingMenuCopy(locale: AppLocale) {
  const ru = locale === 'ru';
  return {
    title: ru ? 'Меню записи' : 'Recording menu',
    triggerLabel: ru ? 'Параметры записи' : 'Recording settings',
    closeLabel: ru ? 'Закрыть' : 'Close',
    captureSection: ru ? 'Параметры захвата' : 'Capture settings',
    modeLabel: ru ? 'Область' : 'Area',
    modeScreen: ru ? 'Экран' : 'Screen',
    modeWindow: ru ? 'Окно' : 'Window',
    modeRegion: ru ? 'Фрагмент' : 'Region',
    microphoneLabel: ru ? 'Микрофон' : 'Microphone',
    countdownLabel: ru ? 'Отсчёт' : 'Countdown',
    reset: ru ? 'Сбросить' : 'Reset',
    start: ru ? 'Начать запись' : 'Start recording',
    stop: ru ? 'Остановить' : 'Stop recording',
    recordingActive: ru ? 'Идёт запись' : 'Recording active',
    recordingReady: ru ? 'Готово к записи' : 'Ready to record',
  };
}

function RecordingMenuPopoverPreview({ locale }: { locale: AppLocale }) {
  const copy = getRecordingMenuCopy(locale);
  const popoverId = useId();
  const titleId = useId();
  const [open, setOpen] = useState(true);
  const [anchorEl, setAnchorEl] = useState<HTMLButtonElement | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<CaptureMode>(DEFAULT_MODE);
  const [microphone, setMicrophone] = useState(DEFAULT_MIC);
  const [countdown, setCountdown] = useState(DEFAULT_COUNTDOWN);
  const [recording, setRecording] = useState(false);

  const isDefault =
    mode === DEFAULT_MODE && microphone === DEFAULT_MIC && countdown === DEFAULT_COUNTDOWN;

  const closeAndRestoreFocus = () => {
    setOpen(false);
    anchorEl?.focus();
  };

  const resetSettings = () => {
    setMode(DEFAULT_MODE);
    setMicrophone(DEFAULT_MIC);
    setCountdown(DEFAULT_COUNTDOWN);
  };

  return (
    <DesignSystemFloatingPreviewFrame minHeight={320}>
      <InspectorLayout>
        <div className="flex w-full max-w-[360px] flex-col items-center gap-2">
          <ContentToolbarShell
            data-display-mode="horizontal"
            className="sniptale-content-toolbar-adopted"
            style={{ position: 'relative', top: 'auto', left: 'auto', width: 'fit-content' }}
          >
            <ContentToolbarButton
              ref={setAnchorEl}
              type="button"
              title={copy.triggerLabel}
              aria-label={copy.triggerLabel}
              aria-expanded={open}
              aria-haspopup="dialog"
              aria-controls={open ? popoverId : undefined}
              aria-pressed={open}
              onClick={() => setOpen((current) => !current)}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
            </ContentToolbarButton>
          </ContentToolbarShell>

          <div ref={setPortalTarget} className="flex w-full justify-center" />

          <ContentPopoverAdapter
            isOpen={open && portalTarget !== null}
            anchorEl={anchorEl}
            portalTarget={portalTarget}
            className={POPOVER_CLASS_NAME}
            style={{
              position: 'relative',
              width: 340,
              maxWidth: '100%',
            }}
          >
            <div
              id={popoverId}
              role="dialog"
              aria-labelledby={titleId}
              className="flex min-w-0 flex-col"
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  closeAndRestoreFocus();
                }
              }}
            >
              <div className="flex min-h-[32px] items-center justify-between gap-2 pb-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    id={titleId}
                    className="truncate text-[13px] leading-[18px] font-medium
                      text-[var(--sniptale-color-text-primary)]"
                  >
                    {copy.title}
                  </span>
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex h-5 shrink-0 items-center rounded-[var(--sniptale-control-radius)] border
                      border-[var(--sniptale-control-edge)]
                      bg-[var(--sniptale-color-field)] px-1.5 text-[11px]
                      leading-[14px] text-[var(--sniptale-color-text-secondary)]"
                  >
                    {recording ? copy.recordingActive : copy.recordingReady}
                  </span>
                </div>
                <ContentToolbarButton
                  type="button"
                  tone="close"
                  size="compact"
                  title={copy.closeLabel}
                  aria-label={copy.closeLabel}
                  onClick={closeAndRestoreFocus}
                >
                  <X size={15} aria-hidden="true" />
                </ContentToolbarButton>
              </div>

              <ContentPopoverSection title={copy.captureSection}>
                <div className="sniptale-parameter-stack">
                  <SegmentedRow
                    ariaLabel={copy.modeLabel}
                    label={copy.modeLabel}
                    value={mode}
                    onChange={setMode}
                    options={[
                      { value: 'screen', label: copy.modeScreen },
                      { value: 'window', label: copy.modeWindow },
                      { value: 'region', label: copy.modeRegion },
                    ]}
                  />
                  <ToggleField
                    label={copy.microphoneLabel}
                    value={microphone}
                    onChange={setMicrophone}
                  />
                  <NumericRow
                    appearance="plain"
                    stepperPlacement="sides"
                    keyboardStep
                    label={copy.countdownLabel}
                    value={countdown}
                    min={0}
                    max={10}
                    unit="s"
                    onPreviewValue={setCountdown}
                    onCommitValue={setCountdown}
                  />
                </div>
              </ContentPopoverSection>

              <ContentPopoverSection>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <ProductActionButton
                    compact
                    tone="secondary"
                    disabled={isDefault}
                    onClick={resetSettings}
                  >
                    {copy.reset}
                  </ProductActionButton>
                  <ProductActionButton
                    compact
                    tone={recording ? 'danger' : 'primary'}
                    aria-pressed={recording}
                    onClick={() => setRecording((current) => !current)}
                  >
                    {recording ? copy.stop : copy.start}
                  </ProductActionButton>
                </div>
              </ContentPopoverSection>
            </div>
          </ContentPopoverAdapter>
        </div>
      </InspectorLayout>
    </DesignSystemFloatingPreviewFrame>
  );
}

export function buildContentPopoverSharedPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'shared.ui.content-popover',
      'popover',
      <RecordingMenuPopoverPreview locale={locale} />
    ),
  ];
}
