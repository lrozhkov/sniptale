import { Info } from 'lucide-react';
import { useRef, useState } from 'react';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { toast } from '@sniptale/ui/product-feedback/toast-service';
import type { CaptureActionType } from '../../../../contracts/settings';
import { translate } from '../../../../platform/i18n';
import { useSettingsStore } from '../../../runtime/store/useSettingsStore';
import { SettingsControlRow, SettingsGroup } from '../../../section-surface';
import { getCaptureActionOptions } from '../saving/state/helpers';

/** Default post-capture action for page preparation mode; quick actions may override it. */
export function QuickActionsAfterCaptureGroup() {
  const { settings, updateSettings, hasLoaded, isLoading } = useSettingsStore();
  const [pendingAction, setPendingAction] = useState<CaptureActionType | null>(null);
  const requestIdRef = useRef(0);
  const storedAction: CaptureActionType = settings.captureAction ?? 'download_default';
  const captureAction = pendingAction ?? storedAction;
  const label = translate('savePresets.section.captureActionLabel');

  const explanation = translate('savePresets.section.captureActionDescription');

  const handleCaptureActionChange = async (nextValue: CaptureActionType) => {
    if (!hasLoaded || captureAction === nextValue) return;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setPendingAction(nextValue);
    try {
      await updateSettings({ captureAction: nextValue });
    } catch {
      toast.error(translate('common.states.error'));
    } finally {
      if (requestIdRef.current === requestId) {
        setPendingAction(null);
      }
    }
  };

  return (
    <SettingsGroup title={translate('savePresets.section.afterCaptureTitle')}>
      <SettingsControlRow
        label={label}
        labelAccessory={
          <span
            role="img"
            tabIndex={0}
            className="inline-flex size-5 cursor-help items-center justify-center"
            aria-label={explanation}
            title={explanation}
          >
            <Info size={13} aria-hidden="true" />
          </span>
        }
      >
        <ProductSelect<CaptureActionType>
          aria-label={label}
          containerClassName="settings-compact-select-shell"
          value={captureAction}
          onChange={(nextValue) => void handleCaptureActionChange(nextValue)}
          options={getCaptureActionOptions()}
          disabled={!hasLoaded || Boolean(isLoading)}
        />
      </SettingsControlRow>
    </SettingsGroup>
  );
}
