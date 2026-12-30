import { useState } from 'react';
import { ProductTextarea } from '@sniptale/ui/product-form-controls';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { SettingsEditorDialog, SettingsStateChoice } from '../../../section-surface';
import { translate } from '../../../../platform/i18n';
import type { FontEntry } from '../../../../workflows/fonts/catalog';
import { FONT_NOTICE_LIMIT } from '../../../../features/fonts/types';

export function FontRights({
  font,
  close,
  save,
  busy,
  failed,
}: {
  font: Extract<FontEntry, { source: 'file' }>;
  close(): void;
  save(value: string): void;
  busy: boolean;
  failed: boolean;
}) {
  const initial = font.license || font.notice;
  const [notice, setNotice] = useState(initial);
  const [confirmed, setConfirmed] = useState(!!font.license);
  return (
    <SettingsEditorDialog
      isOpen
      title={translate('fonts.rights') + ' · ' + font.fullName}
      onClose={close}
      closeDisabled={busy}
      hasUnsavedChanges={notice !== initial || confirmed !== !!font.license}
      footerPlacement="content"
      width="520px"
    >
      {({ requestClose }) => (
        <>
          <ProductModalBody compact>
            <div className="space-y-3">
              <SettingsStateChoice
                label={translate('fonts.confirmRights')}
                value={confirmed}
                onChange={setConfirmed}
                disabled={busy}
              />
              <label className="flex flex-col gap-1">
                {translate('fonts.notice')}
                <ProductTextarea
                  aria-label={translate('fonts.notice')}
                  value={notice}
                  rows={6}
                  disabled={busy}
                  onChange={(event) => setNotice(event.currentTarget.value)}
                  maxLength={FONT_NOTICE_LIMIT}
                />
              </label>
              {!!font.license && !confirmed && <p>{translate('fonts.removeWarning')}</p>}
              {failed && <p role="alert">{translate('fonts.failed')}</p>}
            </div>
          </ProductModalBody>
          <ProductModalFooter compact>
            <ProductActionButton
              compact
              type="button"
              tone="secondary"
              disabled={busy}
              onClick={requestClose}
            >
              {translate('fonts.cancel')}
            </ProductActionButton>
            <ProductActionButton
              compact
              type="button"
              disabled={busy || (confirmed ? !notice.trim() : !font.license)}
              onClick={() => save(confirmed ? notice.trim() : '')}
            >
              {translate(confirmed || !font.license ? 'fonts.save' : 'fonts.revoke')}
            </ProductActionButton>
          </ProductModalFooter>
        </>
      )}
    </SettingsEditorDialog>
  );
}
