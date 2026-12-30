import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { settingsModalClassName } from '../../../section-surface';
import { translate } from '../../../../platform/i18n';
import { changeFile, type FontEntry } from '../../../../workflows/fonts/catalog';
import { FontSample } from '../../../../ui/font-field/sample';
import { FontRights } from './rights';

export function FontFileRow({
  file,
  reload,
}: {
  file: Extract<FontEntry, { source: 'file' }>;
  reload: () => Promise<void>;
}) {
  const [dialog, setDialog] = useState<'remove' | 'rights'>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const close = () => {
    setDialog(undefined);
    setFailed(false);
  };
  const save = async (change: { retired: true } | { license: string }) => {
    setBusy(true);
    try {
      await changeFile(file, change);
      close();
      await reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="settings-font-item" data-ui="font-file">
      <FontSample font={file} label={file.fullName} text={translate('fonts.preview')} />
      <ProductActionButton
        type="button"
        tone="secondary"
        compact
        data-ui="font-rights"
        title={translate(file.embedding ? 'fonts.rights' : 'fonts.restricted')}
        disabled={!file.embedding || busy}
        onClick={() => setDialog('rights')}
      >
        {translate(file.license ? 'fonts.portable' : 'fonts.raster')}
      </ProductActionButton>
      <ProductActionButton
        type="button"
        compact
        tone="secondary"
        disabled={busy}
        title={translate('fonts.remove')}
        aria-label={translate('fonts.remove') + ' · ' + file.fullName}
        onClick={() => setDialog('remove')}
      >
        <Trash2 size={15} aria-hidden />
      </ProductActionButton>
      {dialog === 'rights' && (
        <FontRights
          font={file}
          failed={failed}
          busy={busy}
          close={close}
          save={(license) => void save({ license })}
        />
      )}
      <ProductConfirmDialog
        isOpen={dialog === 'remove'}
        dialogClassName={settingsModalClassName}
        isLoading={busy}
        title={translate('fonts.remove') + ' · ' + file.fullName}
        confirmText={translate('fonts.remove')}
        cancelText={translate('fonts.cancel')}
        message={translate(failed ? 'fonts.failed' : 'fonts.confirmRemove')}
        onCancel={close}
        onConfirm={() => save({ retired: true })}
      />
    </div>
  );
}
