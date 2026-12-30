import { Palette, SlidersHorizontal } from 'lucide-react';
import {
  InspectorColumn,
  InspectorCurve,
  InspectorCurveSlider,
} from '../../../ui/compact-inspector-controls/layout';
import { InspectorPreviewFrame, LocalPreviewState } from './parameters';
import { translate, type AppLocale } from '../../../platform/i18n';
import {
  InspectorGroupReset,
  InspectorDisclosureView,
} from '../../../ui/compact-inspector-controls/disclosure';
import { ColorField, NumericRow, PresetList } from '../../../ui/compact-inspector-controls/index';

function toSentenceCase(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

function PresetLinePreview({ dashed }: { dashed?: boolean }) {
  return (
    <svg width="44" height="14" viewBox="0 0 44 14" fill="none" aria-hidden="true">
      <line
        x1="2"
        y1="7"
        x2="42"
        y2="7"
        stroke="currentColor"
        strokeWidth={dashed ? 2.5 : 1.75}
        strokeLinecap="round"
        strokeDasharray={dashed ? '6 4' : undefined}
      />
    </svg>
  );
}

export function renderCurvePreview(locale: AppLocale) {
  const title = translate('gallery.videoReview.keySpeedGraph', locale);
  const label = translate('gallery.videoReview.rampIn', locale);
  return (
    <InspectorPreviewFrame minHeight={140}>
      <LocalPreviewState<number> initialValue={25}>
        {(value = 25, setValue) => {
          const move = (button: HTMLElement, clientX: number) => {
            const rect = button.parentElement!.getBoundingClientRect();
            if (rect.width)
              setValue(
                Math.max(0, Math.min(100, Math.round((100 * (clientX - rect.left)) / rect.width)))
              );
          };
          return (
            <div className="sniptale-parameter-stack w-full">
              <InspectorCurve label={title} level={4 / 32}>
                <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
                  <path
                    d={`M0 28 C0 28 ${value / 2} 4 ${value} 4 H100`}
                    stroke="currentColor"
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <InspectorCurveSlider
                  label={label}
                  value={value}
                  valueText={value + '%'}
                  step={1}
                  max={100}
                  position={value / 100}
                  onAdjust={setValue}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onPointerMove={(event) => {
                    if (event.currentTarget.hasPointerCapture(event.pointerId))
                      move(event.currentTarget, event.clientX);
                  }}
                />
              </InspectorCurve>
              <NumericRow
                appearance="plain"
                label={label}
                value={value}
                min={0}
                max={100}
                unit="%"
                onPreviewValue={setValue}
                onCancelValue={(origin) => {
                  if (origin !== null) setValue(origin);
                }}
                onCommitValue={setValue}
              />
            </div>
          );
        }}
      </LocalPreviewState>
    </InspectorPreviewFrame>
  );
}

export function renderReferencePanelPreview(locale: AppLocale) {
  const lineSection = toSentenceCase(
    translate('designSystem.page.compactInspectorPreviewLineSection', locale)
  );
  const strokeColorLabel = translate(
    'designSystem.page.compactInspectorPreviewStrokeColor',
    locale
  );
  const strokeWidthLabel = translate(
    'designSystem.page.compactInspectorPreviewStrokeWidth',
    locale
  );
  const opacityLabel = translate('designSystem.page.compactInspectorPreviewOpacity', locale);

  return (
    <InspectorPreviewFrame minHeight={260}>
      <div className="sniptale-inspector-columns w-full">
        <InspectorColumn>
          <LocalPreviewState<boolean> initialValue={true}>
            {(lineOpen = true, setLineOpen) => (
              <LocalPreviewState<number> initialValue={8}>
                {(width = 8, setWidth) => (
                  <InspectorDisclosureView
                    dataUi="gallery.videoReview.disclosure"
                    level="section"
                    variant="structural"
                    icon={SlidersHorizontal}
                    label={lineSection}
                    summary={`${width} px`}
                    summaryLayout="inline"
                    open={lineOpen}
                    onOpenChange={setLineOpen}
                    actions={
                      <InspectorGroupReset
                        label={
                          translate('gallery.videoReview.keyReset', locale) +
                          ' · ' +
                          strokeWidthLabel
                        }
                        disabled={width === 8}
                        onClick={() => setWidth(8)}
                      />
                    }
                    bodyClassName="sniptale-parameter-stack"
                  >
                    <NumericRow
                      appearance="plain"
                      rangePresentation="field"
                      label={strokeWidthLabel}
                      value={width}
                      unit="px"
                      min={0}
                      max={48}
                      onPreviewValue={setWidth}
                      onCommitValue={setWidth}
                      onCancelValue={(origin) => {
                        if (origin !== null) setWidth(origin);
                      }}
                      scrub={{ min: 0, max: 48, step: 1 }}
                    />
                  </InspectorDisclosureView>
                )}
              </LocalPreviewState>
            )}
          </LocalPreviewState>
        </InspectorColumn>
        <InspectorColumn>
          <LocalPreviewState<boolean> initialValue={true}>
            {(colorOpen = true, setColorOpen) => (
              <LocalPreviewState<string> initialValue="#5985A3">
                {(color = '#5985A3', setColor) => (
                  <LocalPreviewState<number> initialValue={100}>
                    {(opacity = 100, setOpacity) => (
                      <InspectorDisclosureView
                        dataUi="gallery.videoReview.disclosure"
                        level="section"
                        variant="structural"
                        icon={Palette}
                        label={strokeColorLabel}
                        summary={`${opacity}%`}
                        summaryLayout="inline"
                        open={colorOpen}
                        onOpenChange={setColorOpen}
                        bodyClassName="sniptale-parameter-stack"
                      >
                        <ColorField
                          triggerVariant="swatch"
                          label={strokeColorLabel}
                          title={strokeColorLabel}
                          value={color}
                          onChange={setColor}
                        />
                        <NumericRow
                          appearance="plain"
                          rangePresentation="field"
                          label={opacityLabel}
                          value={opacity}
                          unit="%"
                          min={0}
                          max={100}
                          onPreviewValue={setOpacity}
                          onCommitValue={setOpacity}
                          onCancelValue={(origin) => {
                            if (origin !== null) setOpacity(origin);
                          }}
                          scrub={{ min: 0, max: 100, step: 1 }}
                        />
                      </InspectorDisclosureView>
                    )}
                  </LocalPreviewState>
                )}
              </LocalPreviewState>
            )}
          </LocalPreviewState>
        </InspectorColumn>
      </div>
    </InspectorPreviewFrame>
  );
}

export function renderPresetListPreview(locale: AppLocale) {
  return (
    <InspectorPreviewFrame minHeight={220}>
      <div className="w-full max-w-[340px]">
        <LocalPreviewState<'line' | 'accent'> initialValue="line">
          {(selectedId = 'line', setSelectedId) => (
            <PresetList
              emptyLabel={translate(
                'designSystem.page.compactInspectorPreviewEmptyTemplates',
                locale
              )}
              groups={[
                {
                  id: 'system',
                  label: toSentenceCase(
                    translate('designSystem.page.compactInspectorPreviewSystemGroup', locale)
                  ),
                  templates: [
                    {
                      id: 'line',
                      label: translate('designSystem.page.compactInspectorPreviewThinLine', locale),
                      preview: <PresetLinePreview />,
                      system: true,
                      selected: selectedId === 'line',
                      onApply: () => setSelectedId('line'),
                    },
                  ],
                },
                {
                  id: 'user',
                  label: toSentenceCase(
                    translate('designSystem.page.compactInspectorPreviewUserGroup', locale)
                  ),
                  templates: [
                    {
                      id: 'accent',
                      label: translate('designSystem.page.compactInspectorPreviewAccent', locale),
                      preview: <PresetLinePreview dashed />,
                      system: false,
                      selected: selectedId === 'accent',
                      onApply: () => setSelectedId('accent'),
                    },
                  ],
                },
              ]}
            />
          )}
        </LocalPreviewState>
      </div>
    </InspectorPreviewFrame>
  );
}
