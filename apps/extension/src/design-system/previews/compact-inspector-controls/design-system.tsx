import { BarChart2, Grid2x2, SlidersHorizontal } from 'lucide-react';
import { LocalPreviewState, InspectorPreviewFrame, parameterExamples } from './parameters';

import '../../../ui/compact-inspector-controls/inspector-surface.css';
import { translate, type AppLocale } from '../../../platform/i18n';
import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../support/provider';
import {
  CompactInput,
  CompactSelect,
  NumericRow,
  OptionRow,
  ToggleField,
  SelectField,
  TextField,
} from '../../../ui/compact-inspector-controls/index';
import { InspectorDisclosureView } from '../../../ui/compact-inspector-controls/disclosure';
import {
  renderCurvePreview,
  renderPresetListPreview,
  renderReferencePanelPreview,
} from './design-system-examples';
import { renderToggleGridPreview } from './toggle-grid.preview.tsx';

/** Render migrated parameter families through the same surface and layout owner as the editor. */

function renderCompactInputPreview(locale: AppLocale) {
  const title = translate('designSystem.page.compactInspectorPreviewSceneTitle', locale);
  return (
    <DesignSystemFloatingPreviewFrame minHeight={128} className="justify-start">
      <div className="w-full max-w-[320px]">
        <LocalPreviewState<string> key={locale} initialValue={title}>
          {(value = title, setValue) => (
            <CompactInput
              value={value}
              onChange={(event) => setValue(event.currentTarget.value)}
              aria-label={title}
            />
          )}
        </LocalPreviewState>
      </div>
    </DesignSystemFloatingPreviewFrame>
  );
}

function renderCompactSelectPreview(locale: AppLocale) {
  const themeLabel = translate('designSystem.page.compactInspectorPreviewTheme', locale);
  return (
    <DesignSystemFloatingPreviewFrame minHeight={132} className="justify-start">
      <div className="w-full max-w-[320px]">
        <LocalPreviewState<'light' | 'dark'> initialValue="dark">
          {(value = 'dark', setValue) => (
            <CompactSelect
              aria-label={themeLabel}
              value={value}
              onChange={setValue}
              options={[
                {
                  value: 'light',
                  label: translate('designSystem.page.compactInspectorPreviewThemeLight', locale),
                },
                {
                  value: 'dark',
                  label: translate('designSystem.page.compactInspectorPreviewThemeDark', locale),
                },
              ]}
            />
          )}
        </LocalPreviewState>
      </div>
    </DesignSystemFloatingPreviewFrame>
  );
}

function renderTextFieldPreview(locale: AppLocale) {
  const title = translate('designSystem.page.compactInspectorPreviewSceneTitle', locale);
  return (
    <InspectorPreviewFrame minHeight={132}>
      <div className="w-full max-w-[320px]">
        <LocalPreviewState<string> key={locale} initialValue={title}>
          {(value = title, setValue) => (
            <TextField
              label={translate('designSystem.page.compactInspectorPreviewTitleLabel', locale)}
              value={value}
              onChange={(event) => setValue(event.currentTarget.value)}
            />
          )}
        </LocalPreviewState>
      </div>
    </InspectorPreviewFrame>
  );
}

function renderSelectFieldPreview(locale: AppLocale) {
  return (
    <InspectorPreviewFrame minHeight={132}>
      <div className="w-full max-w-[320px]">
        <LocalPreviewState<'solid' | 'dash'> initialValue="dash">
          {(value = 'dash', setValue) => (
            <SelectField
              label={translate('designSystem.page.compactInspectorPreviewStyleLabel', locale)}
              value={value}
              onChange={setValue}
              options={[
                {
                  value: 'solid',
                  label: translate('designSystem.page.compactInspectorPreviewSolid', locale),
                },
                {
                  value: 'dash',
                  label: translate('designSystem.page.compactInspectorPreviewDash', locale),
                },
              ]}
            />
          )}
        </LocalPreviewState>
      </div>
    </InspectorPreviewFrame>
  );
}

function renderPanelHeaderPreview(locale: AppLocale) {
  const label = translate('designSystem.page.compactInspectorPreviewStyleLabel', locale);
  const solid = translate('designSystem.page.compactInspectorPreviewSolid', locale);
  const dash = translate('designSystem.page.compactInspectorPreviewDash', locale);
  return (
    <InspectorPreviewFrame minHeight={128}>
      <div className="sniptale-parameter-stack w-full max-w-[340px]">
        <LocalPreviewState<boolean> initialValue={false}>
          {(open = false, setOpen) => (
            <LocalPreviewState<'solid' | 'dash'> initialValue="dash">
              {(style = 'dash', setStyle) => (
                <InspectorDisclosureView
                  dataUi="gallery.videoReview.disclosure"
                  level="section"
                  variant="structural"
                  icon={SlidersHorizontal}
                  label={label}
                  summary={style === 'dash' ? dash : solid}
                  summaryLayout="inline"
                  open={open}
                  onOpenChange={setOpen}
                  bodyClassName="sniptale-parameter-stack"
                >
                  <SelectField
                    label={label}
                    value={style}
                    onChange={setStyle}
                    options={[
                      { value: 'solid', label: solid },
                      { value: 'dash', label: dash },
                    ]}
                  />
                </InspectorDisclosureView>
              )}
            </LocalPreviewState>
          )}
        </LocalPreviewState>
      </div>
    </InspectorPreviewFrame>
  );
}

function renderNumericRowPreview(locale: AppLocale) {
  return (
    <InspectorPreviewFrame minHeight={172}>
      <div className="w-full max-w-[340px] sniptale-parameter-stack">
        <LocalPreviewState<number> initialValue={64}>
          {(value = 64, setValue) => (
            <NumericRow
              appearance="plain"
              rangePresentation="field"
              label={translate('designSystem.page.compactInspectorPreviewSize', locale)}
              value={value}
              unit="px"
              min={0}
              max={120}
              onPreviewValue={setValue}
              onCommitValue={setValue}
              onCancelValue={(origin) => {
                if (origin !== null) setValue(origin);
              }}
              scrub={{ min: 0, max: 120 }}
            />
          )}
        </LocalPreviewState>
        <LocalPreviewState<number> initialValue={48}>
          {(value = 48, setValue) => (
            <NumericRow
              appearance="plain"
              stepperPlacement="sides"
              keyboardStep
              label={translate('designSystem.page.compactInspectorPreviewScale', locale)}
              value={value}
              unit="%"
              min={0}
              max={100}
              onPreviewValue={setValue}
              onCommitValue={setValue}
            />
          )}
        </LocalPreviewState>
        <NumericRow
          label={translate('designSystem.page.compactInspectorPreviewOpacity', locale)}
          value={90}
          unit="%"
          min={0}
          max={100}
          disabled
          onPreviewValue={() => undefined}
          onCommitValue={() => undefined}
        />
      </div>
    </InspectorPreviewFrame>
  );
}

function renderCheckedRowPreview(locale: AppLocale) {
  return (
    <InspectorPreviewFrame minHeight={112}>
      <div className="sniptale-parameter-stack w-full">
        <LocalPreviewState<boolean> initialValue={true}>
          {(value = true, setValue) => (
            <OptionRow
              appearance="field"
              icon={<BarChart2 size={15} />}
              label={translate('gallery.videoReview.previewShowFrameRate', locale)}
              active={value}
              onToggle={() => setValue(!value)}
            />
          )}
        </LocalPreviewState>
        <LocalPreviewState<boolean> initialValue={false}>
          {(value = false, setValue) => (
            <OptionRow
              icon={<Grid2x2 size={15} />}
              label={translate('videoEditor.app.gridVisibleToggle', locale)}
              active={value}
              onToggle={() => setValue(!value)}
            />
          )}
        </LocalPreviewState>
      </div>
    </InspectorPreviewFrame>
  );
}

function renderToggleRowsPreview(locale: AppLocale) {
  return (
    <InspectorPreviewFrame minHeight={128}>
      <LocalPreviewState<boolean> initialValue={true}>
        {(value = true, setValue) => (
          <div className="sniptale-parameter-stack w-full">
            <ToggleField
              presentation="segments"
              value={value}
              label={translate('designSystem.page.compactInspectorPreviewSmoothing', locale)}
              onChange={setValue}
            />
            <div className="w-full max-w-[228px]">
              <ToggleField
                presentation="segments"
                value={value}
                label={translate('designSystem.page.compactInspectorPreviewSmoothing', locale)}
                onChange={setValue}
              />
            </div>
          </div>
        )}
      </LocalPreviewState>
    </InspectorPreviewFrame>
  );
}

const COMPACT_INSPECTOR_PREVIEW_FACTORIES = [
  ...parameterExamples,
  ['input', renderCompactInputPreview],
  ['text-field', renderTextFieldPreview],
  ['select', renderCompactSelectPreview],
  ['select-field', renderSelectFieldPreview],
  ['panel-header', renderPanelHeaderPreview],
  ['numeric-row', renderNumericRowPreview],
  ['check-row', renderCheckedRowPreview],
  ['toggle-row', renderToggleRowsPreview],
  ['toggle-grid', renderToggleGridPreview],
  ['preset-list', renderPresetListPreview],
  ['curve', renderCurvePreview],
  ['reference-panel', renderReferencePanelPreview],
] as const;

export function buildCompactInspectorControlsSharedPreviews(
  locale: AppLocale
): DesignSystemVariantPreview[] {
  return COMPACT_INSPECTOR_PREVIEW_FACTORIES.map(([variant, renderPreview]) =>
    designSystemPreview('shared.ui.compact-inspector-controls', variant, renderPreview(locale))
  );
}
