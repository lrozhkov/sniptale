import { translate } from '../../../../../platform/i18n';
import { Bot } from 'lucide-react';
import type { AIModalProps } from './types';

export function AIModalHeaderTitle({ treeData }: Pick<AIModalProps, 'treeData'>) {
  const contextLabel = treeData
    ? [treeData.context, treeData.title].filter(Boolean).join(' · ')
    : '';

  return (
    <div className="sniptale-ai-modal-header-content">
      <div className="sniptale-ai-icon-badge">
        <Bot aria-hidden="true" className="sniptale-ai-modal-header-icon" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="sniptale-ai-drawer-title">{translate('aiModal.title')}</div>
        {treeData && contextLabel ? (
          <div className="sniptale-ai-modal-context-info" title={contextLabel}>
            <span>{treeData.context}</span>
            {treeData.title ? (
              <span className="sniptale-ai-modal-context-title"> · {treeData.title}</span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
