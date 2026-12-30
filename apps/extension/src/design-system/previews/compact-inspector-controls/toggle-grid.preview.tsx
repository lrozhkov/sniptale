import { Bold, Italic, Underline, Strikethrough } from 'lucide-react';
import { translate, type AppLocale } from '../../../platform/i18n';
import { InspectorPreviewFrame, LocalPreviewState } from './parameters';
import { ToggleGrid } from '../../../ui/compact-inspector-controls/toggle-grid';

type ToggleGridPreviewKey = 'bold' | 'italic' | 'strike' | 'underline';

const INITIAL_ACTIVE_TOGGLES: Record<ToggleGridPreviewKey, boolean> = {
  bold: true,
  italic: false,
  underline: false,
  strike: false,
};

export function renderToggleGridPreview(locale: AppLocale) {
  return (
    <InspectorPreviewFrame minHeight={96}>
      <div className="w-full max-w-[340px]">
        <LocalPreviewState<Record<ToggleGridPreviewKey, boolean>>
          initialValue={INITIAL_ACTIVE_TOGGLES}
        >
          {(active = INITIAL_ACTIVE_TOGGLES, setActive) => {
            const toggle = (key: ToggleGridPreviewKey) => () =>
              setActive((prev) => ({ ...prev, [key]: !prev[key] }));
            return (
              <ToggleGrid
                appearance="segments"
                ariaLabel={translate('designSystem.page.previewFormatting', locale)}
                options={[
                  {
                    label: translate('designSystem.page.previewBold', locale),
                    icon: <Bold size={15} strokeWidth={1.75} />,
                    active: active.bold,
                    onToggle: toggle('bold'),
                  },
                  {
                    label: translate('designSystem.page.previewItalic', locale),
                    icon: <Italic size={15} strokeWidth={1.75} />,
                    active: active.italic,
                    onToggle: toggle('italic'),
                  },
                  {
                    label: translate('designSystem.page.previewUnderline', locale),
                    icon: <Underline size={15} strokeWidth={1.75} />,
                    active: active.underline,
                    onToggle: toggle('underline'),
                  },
                  {
                    label: translate('designSystem.page.previewStrike', locale),
                    icon: <Strikethrough size={15} strokeWidth={1.75} />,
                    active: active.strike,
                    onToggle: toggle('strike'),
                  },
                ]}
              />
            );
          }}
        </LocalPreviewState>
      </div>
    </InspectorPreviewFrame>
  );
}
