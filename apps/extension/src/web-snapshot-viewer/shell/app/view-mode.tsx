import { Files, Globe, Image } from 'lucide-react';
import { useState } from 'react';
import { WorkspaceSectionTabs } from '../../../ui/workspace-inspector-categories';
import { OverflowHintScope } from '../../../ui/compact-inspector-controls/overflow-hint';
import type { WebSnapshotViewport } from '@sniptale/runtime-contracts/web-snapshot';
import type { PagePackageScreenshotCoverage } from '@sniptale/runtime-contracts/page-package';
import { translate, type AppLocale } from '../../../platform/i18n';

export type WebSnapshotViewerMode = 'assets' | 'static-document' | 'visual';

const WEB_SNAPSHOT_VIEWER_MODES: readonly WebSnapshotViewerMode[] = [
  'static-document',
  'assets',
  'visual',
];

/** Return the localized name shared by a mode tab and its content panel. */
export function getViewerModeLabel(mode: WebSnapshotViewerMode, locale: AppLocale): string {
  const key =
    mode === 'assets'
      ? 'webSnapshotViewer.app.assetsMode'
      : mode === 'visual'
        ? 'webSnapshotViewer.app.visualMode'
        : 'webSnapshotViewer.app.staticDocumentMode';
  return translate(key, locale);
}

export function getViewerModeTabId(mode: WebSnapshotViewerMode): string {
  return `web-snapshot-mode-${mode}-tab`;
}

export function getViewerModePanelId(mode: WebSnapshotViewerMode): string {
  return `web-snapshot-mode-${mode}`;
}

/** Keep inactive panel relationships available without mounting saved document consumers. */
export function InactiveViewerModePanels(props: { mode: WebSnapshotViewerMode }) {
  return WEB_SNAPSHOT_VIEWER_MODES.filter((mode) => mode !== props.mode).map((mode) => (
    <section
      key={mode}
      role="tabpanel"
      id={getViewerModePanelId(mode)}
      aria-labelledby={getViewerModeTabId(mode)}
      hidden
    />
  ));
}

const partialNoticeStyle = {
  background: [
    'color-mix(in srgb, var(--sniptale-color-warning-soft) 28%,',
    'var(--sniptale-color-surface-panel) 72%)',
  ].join(' '),
  borderColor: [
    'color-mix(in srgb, var(--sniptale-color-warning) 34%,',
    'var(--sniptale-color-border-soft) 66%)',
  ].join(' '),
} as const;

const modeIcons = { 'static-document': Globe, assets: Files, visual: Image };

export function WebSnapshotViewerModeSwitch(props: {
  locale: AppLocale;
  mode: WebSnapshotViewerMode;
  onModeChange: (mode: WebSnapshotViewerMode) => void;
}) {
  return (
    <div className="sniptale-workspace-inspector-tabs w-[336px] max-w-full">
      <OverflowHintScope>
        <WorkspaceSectionTabs
          dataUi="web-snapshot-viewer.mode-tabs"
          id="web-snapshot-mode"
          variant="track"
          label={translate('webSnapshotViewer.app.modeLabel', props.locale)}
          items={WEB_SNAPSHOT_VIEWER_MODES.map((id) => ({
            id,
            label: getViewerModeLabel(id, props.locale),
            icon: modeIcons[id],
          }))}
          value={props.mode}
          onChange={(value) => {
            const mode = WEB_SNAPSHOT_VIEWER_MODES.find((id) => id === value);
            if (mode) props.onModeChange(mode);
          }}
        />
      </OverflowHintScope>
    </div>
  );
}

export function WebSnapshotVisualSurface(props: {
  locale: AppLocale;
  screenshotUrl: string;
  screenshotCoverage: PagePackageScreenshotCoverage;
  sourceTitle: string | null;
  viewport?: WebSnapshotViewport | undefined;
  zoom: number;
}) {
  const [decodedScreenshot, setDecodedScreenshot] = useState<{
    naturalWidth: number;
    url: string;
  } | null>(null);
  const capturedWidth = props.viewport?.width;
  const naturalWidth =
    decodedScreenshot?.url === props.screenshotUrl ? decodedScreenshot.naturalWidth : null;
  const logicalWidth =
    capturedWidth === undefined || naturalWidth === null
      ? capturedWidth
      : Math.min(capturedWidth, naturalWidth);
  const style =
    logicalWidth === undefined ? undefined : { width: `${logicalWidth * props.zoom}px` };
  const sourceTitle = props.sourceTitle?.trim();
  const alt = sourceTitle
    ? `${translate('webSnapshotViewer.app.visualAlt', props.locale)}: ${sourceTitle}`
    : translate('webSnapshotViewer.app.visualAlt', props.locale);

  return (
    <div className="relative min-h-full min-w-max bg-[var(--sniptale-color-surface-canvas)]">
      {props.screenshotCoverage === 'viewport' ? (
        <div
          className={[
            'absolute left-3 top-3 z-10 w-fit max-w-[min(32rem,calc(100vw-1.5rem))]',
            'rounded-[4px] border px-3 py-2 text-[14px] leading-5 font-normal shadow-sm',
            'text-[var(--sniptale-color-text-primary)]',
          ].join(' ')}
          role="status"
          style={partialNoticeStyle}
        >
          {translate('webSnapshotViewer.app.partialScreenshotNotice', props.locale)}
        </div>
      ) : null}
      <img
        alt={alt}
        className="mx-auto block h-auto max-w-none bg-white"
        data-testid="snapshot-visual-image"
        draggable={false}
        onLoad={(event) =>
          setDecodedScreenshot({
            naturalWidth: event.currentTarget.naturalWidth,
            url: props.screenshotUrl,
          })
        }
        src={props.screenshotUrl}
        style={style}
      />
    </div>
  );
}
