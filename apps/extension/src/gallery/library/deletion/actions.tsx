import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Check, Shredder, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { translate } from '../../../platform/i18n';
import type { GalleryDeletionOpening, InlineDeletion } from './types';

interface Props {
  toolbar?: boolean;
  emptyTrash?: boolean;
  sidebar?: boolean;
  disabled?: boolean;
  trashMode?: boolean;
  onDelete: (opening: GalleryDeletionOpening) => void;
}

function Action({ permanent, ...props }: Props & { permanent: boolean }) {
  const [inline, setInline] = useState<InlineDeletion | null>(null);
  const armed = inline?.ready;
  const Icon = armed ? Check : permanent ? Shredder : Trash2;
  const label = props.emptyTrash
    ? translate('gallery.app.emptyTrash')
    : translate(permanent ? 'gallery.app.permanentDelete' : 'gallery.app.trashAction');
  return (
    <ProductActionButton
      compact
      tone="secondary"
      disabled={props.disabled && !inline}
      aria-label={armed ? translate('gallery.app.confirmPermanentDelete') : label}
      aria-describedby={inline?.description}
      aria-disabled={inline && !inline.unlocked ? true : undefined}
      title={props.toolbar && !inline ? label : undefined}
      data-confirming={armed ? 'true' : undefined}
      className={[
        'gallery-trash-danger',
        props.toolbar
          ? '!h-8 !min-h-8 !px-2.5 !text-xs'
          : props.sidebar
            ? 'w-full !justify-start text-left'
            : 'gallery-preview-action',
      ].join(' ')}
      onKeyDown={(event) => {
        if (event.repeat && ['Enter', ' '].includes(event.key)) event.preventDefault();
      }}
      onClick={(event) => {
        if (event.detail > 1 || props.disabled) return;
        if (inline) {
          if (inline.unlocked) inline.confirm();
          return;
        }
        props.onDelete({
          intent: props.emptyTrash ? 'empty-trash' : permanent ? 'permanent' : 'trash',
          ...(permanent ? { inline: setInline } : {}),
          anchor: event.currentTarget,
          keyboard: event.detail === 0,
        });
      }}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className={props.toolbar ? 'hidden @[980px]:inline' : undefined}>
        <span className="grid">
          <span className={armed ? 'invisible col-start-1 row-start-1' : 'col-start-1 row-start-1'}>
            {label}
          </span>
          {armed && (
            <span className="col-start-1 row-start-1">
              {props.emptyTrash
                ? translate('gallery.app.emptyTrashQuestion')
                : translate('common.actions.delete') + '?'}
            </span>
          )}
        </span>
      </span>
    </ProductActionButton>
  );
}

export function GalleryDeletionActions(props: Props) {
  const commands = (
    <>
      {!props.trashMode && <Action {...props} permanent={false} />}
      <Action {...props} permanent />
    </>
  );
  return props.toolbar || props.sidebar ? (
    commands
  ) : (
    <div className="gallery-delete-actions">{commands}</div>
  );
}
