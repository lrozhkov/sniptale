import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { PreviewFrameRateReadout } from '../frame-rate';
import { PreviewDisplaySettings } from './display-settings';
import { translate } from '../../../../platform/i18n';
import type {
  VideoEditorPreviewFrameRate,
  VideoPreviewRenderer,
  VideoEditorPreviewRasterPreset,
  VideoEditorPreviewZoom,
} from '../../../contracts/preview-runtime';

interface PreviewStageControlsProps {
  renderer: VideoPreviewRenderer;
  onRendererChange: (renderer: VideoPreviewRenderer) => void;
  frameRate?: VideoEditorPreviewFrameRate;
  onFrameRateChange?: (frameRate: VideoEditorPreviewFrameRate) => void;
  onPreferencesRetry: () => void;
  onRasterPresetChange: (preset: VideoEditorPreviewRasterPreset) => void;
  onZoomChange: (zoom: VideoEditorPreviewZoom) => void;
  rasterPreset: VideoEditorPreviewRasterPreset;
  preferencesSaveFailed: boolean;
  zoom: VideoEditorPreviewZoom;
}

export function PreviewStageControls(props: PreviewStageControlsProps) {
  return (
    <div
      className="pointer-events-auto flex h-8 shrink-0 items-center gap-2"
      data-ui="video.preview.controls"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div
        className="flex h-8 shrink-0 items-center gap-2 empty:hidden"
        data-ui="video.preview.feedback"
      >
        <PreviewFrameRateReadout />
        <PreviewPreferencesRetry {...props} />
      </div>
      <PreviewDisplaySettings {...props} />
    </div>
  );
}

function PreviewPreferencesRetry(props: PreviewStageControlsProps) {
  return props.preferencesSaveFailed ? (
    <ProductActionButton type="button" compact tone="secondary" onClick={props.onPreferencesRetry}>
      {translate('videoEditor.stage.previewPreferencesRetry')}
    </ProductActionButton>
  ) : null;
}
