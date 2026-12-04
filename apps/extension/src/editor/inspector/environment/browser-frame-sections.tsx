import React from 'react';
import { translate } from '../../../platform/i18n';
import { fireAndReportEditorAction } from '../../runtime/async-actions';
import { SelectField, type CompactSelectOption } from '../../../ui/compact-inspector-controls';
import type { BrowserFrameState } from '../../../features/editor/document/types';
import { WindowHeaderScaleField } from '../../../workflows/browser-frame/scale-field';

export const BrowserFrameBehaviorSections: React.FC<{
  browserCanvasModeOptions: CompactSelectOption<'resize' | 'keep-size'>[];
  browserFrame: Pick<BrowserFrameState, 'canvasMode' | 'contentMode' | 'scaleMode'>;
  syncBrowserFrame: (updates: Partial<BrowserFrameState>) => Promise<void> | void;
}> = ({ browserCanvasModeOptions, browserFrame, syncBrowserFrame }) => (
  <>
    <SelectField
      label={translate('windowHeader.placement')}
      options={browserCanvasModeOptions}
      value={browserFrame.canvasMode}
      onChange={(value) =>
        fireAndReportEditorAction('browser-frame-composition', () =>
          syncBrowserFrame({
            canvasMode: value,
            contentMode: value === 'resize' ? 'push-down' : 'fit-content',
          })
        )
      }
    />
    <WindowHeaderScaleField
      value={browserFrame.scaleMode}
      onChange={(scaleMode) =>
        fireAndReportEditorAction('browser-frame-scale', () => syncBrowserFrame({ scaleMode }))
      }
    />
  </>
);
