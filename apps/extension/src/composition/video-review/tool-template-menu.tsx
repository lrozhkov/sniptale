import type { RefObject } from 'react';
import { ProductDropdownDivider } from '@sniptale/ui/product-menus/dropdown';
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Layers2,
  Library,
  Save,
} from 'lucide-react';
import { translate } from '../../platform/i18n';
import { ReviewInspectorActionMenu } from './inspector-action-menu';
import { countLabel, label, toolLabel, toolTitle } from './tool-template-labels';
import { TemplateSwatch } from './tool-template-library';
import type { TemplateController } from './use-tool-templates';

export function ToolTemplateMenu({
  owner,
  trigger,
}: {
  owner: TemplateController;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const { byTool, selected, single, others } = owner.resolved;
  const { tool, branch, quick, current, copy, open } = owner;
  const title =
    byTool.size === 1 && tool
      ? [toolTitle(tool), current?.name].filter(Boolean).join(' · ')
      : label('templatesForSelection');
  const paste =
    copy && (!tool || copy.snapshot.tool === tool) ? (
      <button role="menuitem" type="button" onClick={() => open('paste', copy)}>
        <ClipboardPaste size={15} aria-hidden />
        <span>
          {byTool.size > 1
            ? label('pasteType').replace('{tool}', toolLabel(copy.snapshot.tool))
            : label('paste')}
        </span>
      </button>
    ) : null;
  const count = tool ? (byTool.get(tool)?.length ?? 0) : 0;
  const children = tool ? (
    <>
      {branch ? (
        <button role="menuitem" type="button" aria-haspopup="menu" onClick={owner.reset}>
          <ChevronLeft size={15} aria-hidden />
          <span>
            {label('back')} · {toolLabel(branch)}
          </span>
        </button>
      ) : count < selected.length ? (
        <p>
          {toolLabel(tool)} · {countLabel('items', count, selected.length)}
        </p>
      ) : null}
      {quick.map((option) => (
        <button
          key={option.id}
          type="button"
          role="menuitemradio"
          aria-checked={option.id === current?.id}
          onClick={() => owner.choose(option)}
        >
          <TemplateSwatch owner={owner} option={option} />
          <span title={option.name}>{option.name}</span>
          {option.id === current?.id && <Check size={15} aria-hidden />}
        </button>
      ))}
      <button role="menuitem" type="button" onClick={() => open('library', current)}>
        <Library size={15} aria-hidden />
        <span>{label('all')}</span>
        <ChevronRight size={15} aria-hidden />
      </button>
      {single || paste ? <ProductDropdownDivider /> : null}
      {single && (
        <>
          <button role="menuitem" type="button" onClick={() => open('save')}>
            <Save size={15} aria-hidden />
            <span>{translate('gallery.videoReview.annotationTextTemplateSave')}…</span>
          </button>
          <button role="menuitem" type="button" onClick={owner.duplicate}>
            <Copy size={15} aria-hidden />
            <span>{label('copy')}</span>
          </button>
        </>
      )}
      {paste}
      {single && others.length > 0 && quick.length > 0 && <ProductDropdownDivider />}
      {single && others.length > 0 && (
        <button role="menuitem" type="button" onClick={() => open('others')}>
          <Layers2 size={15} aria-hidden />
          <span>{label('others')}</span>
        </button>
      )}
    </>
  ) : (
    <>
      {[...byTool].map(([key, targets]) => (
        <button
          role="menuitem"
          key={key}
          type="button"
          aria-haspopup="menu"
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') {
              event.preventDefault();
              event.stopPropagation();
              owner.setBranch(key);
            }
          }}
          onClick={() => owner.setBranch(key)}
        >
          <span>
            {toolLabel(key)} · {targets.length}
          </span>
          <ChevronRight size={15} aria-hidden />
        </button>
      ))}
      {paste ? <ProductDropdownDivider /> : null}
      {paste}
    </>
  );
  return (
    <ReviewInspectorActionMenu
      scope={owner.scope}
      disabled={owner.busy}
      templates={{
        label: title,
        trigger,
        children,
        level: branch ?? '',
        reset: owner.reset,
        icon: <Bookmark size={16} aria-hidden />,
      }}
    />
  );
}
