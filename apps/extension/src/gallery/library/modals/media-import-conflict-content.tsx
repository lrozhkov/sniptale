import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useRef, useState } from 'react';
import { Library, LoaderCircle } from 'lucide-react';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { translate } from '../../../platform/i18n';
import { formatBytes } from '../../../platform/i18n/format-bytes';
import type { MediaFileImportConflict, MediaFileImportConflictStrategy } from '../import-types';
import { GalleryModalFrame } from './frame';

const STRATEGIES: MediaFileImportConflictStrategy[] = ['skip', 'duplicate'];

function getStrategyTitle(strategy: MediaFileImportConflictStrategy): string {
  return translate(
    strategy === 'skip'
      ? 'gallery.importModal.mediaConflictSkip'
      : 'gallery.importModal.mediaConflictKeepBoth'
  );
}

function getStrategyDescription(strategy: MediaFileImportConflictStrategy): string {
  return translate(
    strategy === 'skip'
      ? 'gallery.importModal.mediaConflictSkipDescription'
      : 'gallery.importModal.mediaConflictKeepBothDescription'
  );
}

export function MediaImportConflictModalContent(props: {
  conflicts: MediaFileImportConflict[];
  fileCount: number;
  onClose: () => void;
  onImport: (strategy: MediaFileImportConflictStrategy) => void | Promise<void>;
}) {
  const [strategy, setStrategy] = useState<MediaFileImportConflictStrategy>('skip');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const handleClose = () => {
    if (submittingRef.current) return;
    props.onClose();
  };

  const handleImport = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await props.onImport(strategy);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <GalleryModalFrame
      title={translate('gallery.importModal.mediaConflictTitle')}
      description={translate('gallery.importModal.mediaConflictDescription')}
      maxWidth="32rem"
      closeDisabled={isSubmitting}
      onClose={handleClose}
    >
      <div
        className="mt-3 rounded-[var(--sniptale-control-radius)] border
        border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-muted)] px-3"
      >
        <div className="flex min-h-8 items-center justify-between gap-4 py-1.5 text-[13px] leading-[18px] font-medium">
          <span className="text-[var(--sniptale-color-text-secondary)]">
            {translate('gallery.importModal.mediaFilesSelected')}
          </span>
          <span className="font-medium tabular-nums text-[var(--sniptale-color-text-primary)]">
            {props.fileCount}
          </span>
        </div>
        <div className="border-t border-[var(--sniptale-color-border-soft)] py-2">
          <div className="mb-1.5 text-[12px] leading-4 font-semibold text-[var(--sniptale-color-text-primary)]">
            {translate('gallery.importModal.mediaExactMatches')} · {props.conflicts.length}
          </div>
          <ul className="sniptale-modal-scroll max-h-32 space-y-1 overflow-y-auto pr-1" role="list">
            {props.conflicts.map((conflict, index) => (
              <li
                key={`${conflict.filename}-${conflict.size}-${index}`}
                className="flex items-center justify-between gap-3 text-[13px] leading-[18px]
                  text-[var(--sniptale-color-text-secondary)]"
              >
                <span className="min-w-0 break-words" title={conflict.filename}>
                  {conflict.filename}
                </span>
                <span className="shrink-0 text-[12px] tabular-nums text-[var(--sniptale-color-text-muted)]">
                  {formatBytes(conflict.size)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-3.5">
        <label
          htmlFor="gallery-media-import-conflict-strategy"
          className="mb-1 block text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-secondary)]"
        >
          {translate('gallery.importModal.conflictActionLabel')}
        </label>
        <ProductSelect<MediaFileImportConflictStrategy>
          id="gallery-media-import-conflict-strategy"
          aria-label={translate('gallery.importModal.conflictActionLabel')}
          value={strategy}
          disabled={isSubmitting}
          controlSize="md"
          containerClassName="w-full"
          className="w-full"
          options={STRATEGIES.map((value) => ({ value, label: getStrategyTitle(value) }))}
          onChange={setStrategy}
        />
        <p className="mt-1.5 text-[12px] leading-[18px] font-normal text-[var(--sniptale-color-text-secondary)]">
          {getStrategyDescription(strategy)}
        </p>
      </div>

      <div
        className="sticky bottom-0 z-10 -mx-4 mt-4 flex shrink-0 flex-wrap items-center justify-end gap-2
        bg-[var(--sniptale-color-surface-panel)] px-4 py-3"
      >
        <ProductActionButton
          compact
          type="button"
          disabled={isSubmitting}
          onClick={handleClose}
          tone="secondary"
        >
          {translate('common.actions.cancel')}
        </ProductActionButton>
        <ProductActionButton compact type="button" disabled={isSubmitting} onClick={handleImport}>
          {isSubmitting ? (
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Library className="h-4 w-4" aria-hidden="true" />
          )}
          {translate('gallery.importModal.mediaConflictContinue')}
        </ProductActionButton>
      </div>
    </GalleryModalFrame>
  );
}
