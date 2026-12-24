import { Palette, SlidersHorizontal } from 'lucide-react';
import { InspectorPreviewFrame, LocalPreviewState } from './parameters';
import { translate, type AppLocale } from '../../../platform/i18n';
import { InspectorDisclosureView } from '../../../ui/compact-inspector-controls/disclosure';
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
      <div className="sniptale-parameter-stack w-full max-w-[340px]">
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
