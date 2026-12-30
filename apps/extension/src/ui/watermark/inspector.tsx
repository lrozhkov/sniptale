import type { BackgroundImageSource } from '../../composition/background-resources/picker';
import { InspectorParameterRow } from '../compact-inspector-controls/layout';
import { InspectorGroupReset } from '../compact-inspector-controls/disclosure';
import { CompactSegmentedSelector } from '../compact-inspector-controls/control-renderers';
import { RefreshCw } from 'lucide-react';
import type { ComponentType } from 'react';
import type { InspectorDisclosureProps } from '../compact-inspector-controls/shared';
import './inspector.css';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { SegmentedRow } from '../compact-inspector-controls';
import { AnchorGridField, ANCHOR_GRID_OPTIONS } from '../compact-inspector-controls/controls';
import { BackgroundImagePicker } from '../../composition/background-resources/picker';
import { prepareStaticLogo, StaticLogoError } from '../../workflows/background-images/static-logo';
import {
  createQuickEditWatermark,
  resetQuickEditWatermark,
  setQuickEditWatermarkAnchor,
  setQuickEditWatermarkMode,
  type QuickEditWatermarkSettings,
} from '../../features/video/project/scene/watermark';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  useWatermarkTextDraft,
  WatermarkTextFields,
  WatermarkNumber,
  type WatermarkBinding as Binding,
} from './controls';

/** Controlled scene settings; acquisition, preview resources and history remain with the scene owner. */
export interface WatermarkInspectorProps {
  Disclosure: ComponentType<InspectorDisclosureProps>;
  dataUi?: string;
  settings: QuickEditWatermarkSettings | undefined;
  textDraft?: Binding['textDraft'];
  output: { width: number; height: number };
  onChange(settings: QuickEditWatermarkSettings): Promise<boolean>;
  onPreview(settings: QuickEditWatermarkSettings | null): void;
  onImage(file: BackgroundImageSource, originMediaId?: string, signal?: AbortSignal): Promise<void>;
  pending: boolean;
  error: string | null;
  onError(message: string | null): void;
  imagePreviewUrl?: string | undefined;
  onRetry?: (() => Promise<void>) | undefined;
}

const modes = [
  { value: 'none', label: 'gallery.videoReview.watermarkNone' },
  { value: 'text', label: 'gallery.videoReview.watermarkText' },
  { value: 'image', label: 'gallery.videoReview.watermarkImage' },
] as const;

/** Each local text or numeric gesture proposes one authored change only at acceptance. */
export function WatermarkInspector(props: WatermarkInspectorProps) {
  useAppLocale();
  const settings =
    props.settings ?? createQuickEditWatermark(translate('gallery.videoReview.watermarkSeed'));
  const localDraft = useWatermarkTextDraft(undefined, settings.text.value);
  const textDraft = props.textDraft ?? localDraft;
  const reset = async () => {
    const invalid = settings.mode === 'text' ? textDraft.invalid : undefined;
    const next = resetQuickEditWatermark(settings, translate('gallery.videoReview.watermarkSeed'));
    props.onPreview(null);
    const saved = await props.onChange(next).catch(() => false);
    if (!saved || !invalid || textDraft.invalid !== invalid) return;
    textDraft.invalid = undefined;
    textDraft.onReset?.(next.text.value);
  };
  const binding = {
    settings,
    textDraft,
    onChange: props.onChange,
    onPreview: props.onPreview,
    Disclosure: props.Disclosure,
  };
  return (
    <fieldset
      disabled={props.pending}
      aria-busy={props.pending}
      className="sniptale-parameter-stack"
      data-ui={props.dataUi ?? 'watermark.inspector'}
    >
      <div className="sniptale-watermark-columns" data-inspector-layout="workspace">
        <div className="sniptale-parameter-stack">
          <InspectorParameterRow
            label={translate('gallery.videoReview.watermarkType')}
            labelAccessory={
              settings.mode !== 'none' && (
                <InspectorGroupReset
                  label={translate('gallery.videoReview.watermarkReset')}
                  disabled={props.pending}
                  onClick={() => void reset()}
                />
              )
            }
          >
            <CompactSegmentedSelector
              columns={3}
              ariaLabel={translate('gallery.videoReview.watermark')}
              value={settings.mode}
              options={modes.map((mode) => ({ ...mode, label: translate(mode.label) }))}
              onChange={(mode) => {
                props.onPreview(null);
                void props.onChange(
                  setQuickEditWatermarkMode(
                    props.settings,
                    mode,
                    translate('gallery.videoReview.watermarkSeed')
                  )
                );
              }}
            />
          </InspectorParameterRow>
          {props.error && (
            <div role="alert" className="space-y-1 text-xs">
              <p>{props.error}</p>
              {props.onRetry && (
                <ContentToolbarButton
                  tone="outline"
                  aria-label={translate('gallery.videoReview.watermarkRetry')}
                  onClick={() =>
                    void props
                      .onRetry?.()
                      .catch(() =>
                        props.onError(translate('gallery.videoReview.watermarkImageFailed'))
                      )
                  }
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  {translate('gallery.videoReview.watermarkRetry')}
                </ContentToolbarButton>
              )}
            </div>
          )}

          {settings.mode === 'text' && (
            <WatermarkTextFields {...binding} output={props.output} disabled={props.pending} />
          )}
          {settings.mode === 'image' && <WatermarkImageFields {...props} {...binding} />}
        </div>
        {settings.mode !== 'none' && <WatermarkPlacementFields {...binding} />}
      </div>
    </fieldset>
  );
}

function logoError(error: unknown): string {
  if (error instanceof StaticLogoError) {
    if (error.code === 'animated') return translate('gallery.videoReview.watermarkImageAnimated');
    if (error.code === 'size' || error.code === 'dimensions')
      return translate('gallery.videoReview.watermarkImageSize');
  }
  return translate('gallery.videoReview.watermarkImageFailed');
}

function WatermarkImageFields(props: WatermarkInspectorProps & Binding) {
  const { settings } = props;
  const image = settings.image;
  return (
    <>
      {props.imagePreviewUrl && (
        <div className="px-2">
          <img
            src={props.imagePreviewUrl}
            alt={translate('gallery.videoReview.watermarkImage')}
            className="h-20 w-full rounded-md border border-[var(--sniptale-color-border-subtle)] object-contain"
          />
        </div>
      )}
      <BackgroundImagePicker
        showPresets={false}
        prepareImage={prepareStaticLogo}
        pending={props.pending}
        onRemoteSelect={(libraryId, signal) => {
          props.onError(null);
          return props.onImage({ libraryId }, undefined, signal);
        }}
        onSelect={({ file, originMediaId }, signal) => {
          props.onError(null);
          return props.onImage(file, originMediaId, signal);
        }}
        onError={(error) => props.onError(logoError(error))}
      />
      {image && (
        <>
          <WatermarkNumber
            {...props}
            label={translate('gallery.videoReview.watermarkSize')}
            rangePresentation="field"
            unit="%"
            value={image.size * 100}
            min={1}
            max={100}
            step={1}
            change={(value) => ({ ...settings, image: { ...image, size: value / 100 } })}
          />
          <WatermarkNumber
            {...props}
            label={translate('gallery.videoReview.watermarkOpacity')}
            rangePresentation="field"
            unit="%"
            value={image.opacity * 100}
            min={0}
            max={100}
            step={1}
            precision={2}
            change={(value) => ({ ...settings, image: { ...image, opacity: value / 100 } })}
          />
        </>
      )}
    </>
  );
}

function WatermarkPlacementFields(props: Binding) {
  const { settings, onChange } = props;
  return (
    <div className="sniptale-parameter-stack">
      <SegmentedRow
        columns={2}
        ariaLabel={translate('gallery.videoReview.watermarkLayout')}
        label={translate('gallery.videoReview.watermarkLayout')}
        value={settings.layout}
        options={[
          { value: 'single', label: translate('gallery.videoReview.watermarkSingle') },
          { value: 'tiled', label: translate('gallery.videoReview.watermarkTiled') },
        ]}
        onChange={(layout: typeof settings.layout) => onChange({ ...settings, layout })}
      />
      {settings.layout === 'single' ? (
        <WatermarkSinglePlacement {...props} />
      ) : (
        <>
          <WatermarkNumber
            {...props}
            label={translate('gallery.videoReview.watermarkSpacing')}
            rangePresentation="field"
            unit="%"
            value={settings.tile.spacing * 100}
            min={0}
            max={100}
            step={1}
            change={(value) => ({ ...settings, tile: { ...settings.tile, spacing: value / 100 } })}
          />
          <WatermarkNumber
            {...props}
            label={translate('gallery.videoReview.watermarkRotation')}
            rangePresentation="field"
            unit="deg"
            value={settings.tile.rotation}
            min={-180}
            max={180}
            step={1}
            change={(rotation) => ({ ...settings, tile: { ...settings.tile, rotation } })}
          />
        </>
      )}
    </div>
  );
}

function WatermarkSinglePlacement(props: Binding) {
  const { settings, onChange } = props;
  const index = ANCHOR_GRID_OPTIONS.findIndex(([anchor]) => anchor === settings.placement.anchor);
  const position = settings.placement.position ?? {
    x: (index % 3) / 2,
    y: Math.floor(index / 3) / 2,
  };
  return (
    <>
      <AnchorGridField
        label={translate('gallery.videoReview.watermarkAnchor')}
        dataUi="watermark.anchors"
        value={settings.placement.position ? null : settings.placement.anchor}
        onChange={(anchor) => onChange(setQuickEditWatermarkAnchor(settings, anchor))}
      />
      <props.Disclosure
        label={translate('gallery.videoReview.watermarkPositionExact')}
        preferenceId="watermark.position"
      >
        <WatermarkNumber
          {...props}
          label={translate('gallery.videoReview.watermarkMargin')}
          unit="%"
          value={settings.placement.margin * 100}
          min={0}
          max={25}
          step={0.1}
          change={(value) => ({
            ...settings,
            placement: { ...settings.placement, margin: value / 100 },
          })}
        />
        {(['x', 'y'] as const).map((axis) => (
          <WatermarkNumber
            key={axis}
            {...props}
            label={translate(
              axis === 'x' ? 'gallery.videoReview.watermarkX' : 'gallery.videoReview.watermarkY'
            )}
            unit="%"
            value={position[axis] * 100}
            min={0}
            max={100}
            step={0.1}
            change={(value) => ({
              ...settings,
              placement: { ...settings.placement, position: { ...position, [axis]: value / 100 } },
            })}
          />
        ))}
      </props.Disclosure>
    </>
  );
}
