import { Code2 } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../../../platform/i18n';
import { InspectorDisclosureView } from '../../../../../ui/compact-inspector-controls/disclosure';
import { CheckIcon, CopyIcon } from '../preview/icons';
import type { JsonPreviewProps } from '../preview/types';
import { JsonPreviewBody } from './body';

export function JsonPreview({
  copied,
  copyFormattedJson,
  formattedJSON,
  isLoading,
  jsonPreviewRef,
  setShowDataPreview,
  showDataPreview,
}: JsonPreviewProps) {
  return (
    <div className="sniptale-ai-json-disclosure-wrap">
      <InspectorDisclosureView
        dataUi="ai-modal.json-disclosure"
        variant="information"
        icon={Code2}
        label={translate(showDataPreview ? 'aiModal.hideJsonButton' : 'aiModal.showJsonButton')}
        open={showDataPreview}
        onOpenChange={(nextOpen) => {
          if (!isLoading) setShowDataPreview(nextOpen);
        }}
        bodyClassName="sniptale-ai-json-disclosure-body"
      >
        {showDataPreview && formattedJSON ? (
          <>
            <div className="sniptale-ai-json-disclosure-toolbar">
              <ProductActionButton
                tone="secondary"
                type="button"
                compact
                disabled={isLoading}
                onClick={copyFormattedJson}
                className={`sniptale-copy-btn ${copied ? 'copied' : ''}`}
                title={translate(copied ? 'aiModal.copied' : 'aiModal.copyButton')}
              >
                {copied ? (
                  <>
                    <CheckIcon />
                    {translate('aiModal.copied')}
                  </>
                ) : (
                  <>
                    <CopyIcon />
                    {translate('aiModal.copyButton')}
                  </>
                )}
              </ProductActionButton>
            </div>
            <JsonPreviewBody formattedJSON={formattedJSON} jsonPreviewRef={jsonPreviewRef} />
          </>
        ) : null}
      </InspectorDisclosureView>
    </div>
  );
}
