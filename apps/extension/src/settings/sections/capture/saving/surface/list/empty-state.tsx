import { FolderOpen } from 'lucide-react';

import { translate } from '../../../../../../platform/i18n';

export function PresetsListEmptyState() {
  return (
    <div>
      <FolderOpen size={28} className="mx-auto mb-2.5 text-[var(--sniptale-color-text-dim)]" />
      <p className="mb-1 text-sm text-[var(--sniptale-color-text-primary)]">
        {translate('savePresets.section.emptyTitle')}
      </p>
      <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate('savePresets.section.emptyDescription')}
      </p>
    </div>
  );
}
