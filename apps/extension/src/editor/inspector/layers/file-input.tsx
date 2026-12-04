import { useRef } from 'react';
import { ImagePlus } from 'lucide-react';
import { translate } from '../../../platform/i18n';
import { useEditorController } from '../../application/controller-context';
import { fireAndReportEditorAction } from '../../runtime/async-actions';
import { insertEditorImageFromFile } from '../../document/file-actions';
import { EditorIconButton } from '../../chrome/ui';

export function LayerInsertImageControl({
  withLabel = false,
  label = translate('editor.toolbar.insertImage'),
  onFile,
  disabled,
}: {
  withLabel?: boolean;
  label?: string;
  onFile?: (file: File) => void;
  disabled?: boolean;
}) {
  const controller = useEditorController();
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file && onFile) {
            onFile(file);
            return;
          }
          fireAndReportEditorAction('layers-insert-image-upload', async () => {
            await insertEditorImageFromFile(controller, file);
          });
        }}
      />
      <EditorIconButton
        title={label}
        disabled={disabled ?? false}
        className={
          withLabel
            ? '!h-8 !w-auto shrink-0 gap-1.5 px-2 text-[13px] font-medium leading-[18px]'
            : 'h-8 w-8 shrink-0'
        }
        onClick={() => inputRef.current?.click()}
      >
        <ImagePlus size={15} strokeWidth={2} />
        {withLabel ? <span>{label}</span> : null}
      </EditorIconButton>
    </>
  );
}
