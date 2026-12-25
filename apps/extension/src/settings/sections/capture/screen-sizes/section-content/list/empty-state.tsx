import { Monitor } from 'lucide-react';

import { translate } from '../../../../../../platform/i18n';

export function PresetsListEmptyState() {
  return (
    <div>
      <Monitor
        size={28}
        aria-hidden="true"
        className="mx-auto mb-2.5 text-[var(--sniptale-color-text-dim)]"
      />
      <p className="mb-1 text-sm text-[var(--sniptale-color-text-primary)]">
        {translate('viewportPresets.section.emptyTitle')}
      </p>
      <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate('viewportPresets.section.emptyDescription')}
      </p>
    </div>
  );
}
