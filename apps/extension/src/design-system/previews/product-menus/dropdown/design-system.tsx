import { useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Check, Copy, Ellipsis, Flag, Share, Trash2 } from 'lucide-react';
import type { AppLocale } from '../../../../platform/i18n';
import { getProductPreviewCopy } from '../../support/product';
import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  FLOATING_PREVIEW_STYLE,
  type DesignSystemVariantPreview,
} from '../../support/provider';
import {
  ProductDropdownDivider,
  ProductDropdownItem,
  ProductDropdownMenu,
  ProductDropdownSectionLabel,
} from '@sniptale/ui/product-menus/dropdown';

function ItemMenu({ locale }: { locale: AppLocale }) {
  const copy = getProductPreviewCopy(locale);
  const [open, setOpen] = useState(true);
  const [count, setCount] = useState(1);
  const ru = locale === 'ru';
  function change(delta: number) {
    setCount(count + delta);
    setOpen(false);
  }
  if (count === 0)
    return (
      <ProductActionButton compact tone="secondary" onClick={() => setCount(1)}>
        {ru ? 'Восстановить' : 'Restore'}
      </ProductActionButton>
    );
  return (
    <div
      className="w-full max-w-[240px]"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false);
      }}
    >
      <div className="flex items-center justify-between mb-1">
        <span>
          {ru ? 'Клип' : 'Clip'} {count}
        </span>
        <ProductActionButton
          compact
          tone="secondary"
          aria-label={ru ? 'Действия' : 'Actions'}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Ellipsis size={16} />
        </ProductActionButton>
      </div>
      {open && (
        <ProductDropdownMenu
          variant="commands"
          className="block w-full"
          style={FLOATING_PREVIEW_STYLE}
        >
          <ProductDropdownItem onClick={() => change(1)}>
            <Copy size={16} />
            {copy.duplicate}
          </ProductDropdownItem>
          <ProductDropdownDivider />
          <ProductDropdownItem danger onClick={() => change(-1)}>
            <Trash2 size={16} />
            {copy.delete}
          </ProductDropdownItem>
        </ProductDropdownMenu>
      )}
    </div>
  );
}

function CommandMenu({ locale }: { locale: AppLocale }) {
  const ru = locale === 'ru';
  const [markers, setMarkers] = useState(true);
  const [opened, setOpened] = useState(false);
  const label = ru ? 'Экспорт' : 'Export';
  if (opened)
    return (
      <ProductActionButton compact tone="secondary" onClick={() => setOpened(false)}>
        {ru ? 'Вернуться в меню' : 'Back to menu'}
      </ProductActionButton>
    );
  return (
    <ProductDropdownMenu
      variant="commands"
      role="menu"
      aria-label={ru ? 'Команды' : 'Commands'}
      className="block w-full max-w-[240px]"
      style={FLOATING_PREVIEW_STYLE}
    >
      <ProductDropdownSectionLabel>{ru ? 'Вид' : 'View'}</ProductDropdownSectionLabel>
      <ProductDropdownItem
        role="menuitemcheckbox"
        aria-checked={markers}
        onClick={() => setMarkers(!markers)}
      >
        <Flag size={16} aria-hidden />
        {ru ? 'Показывать маркеры' : 'Show markers'}
        {markers && <Check size={14} className="ml-auto" aria-hidden />}
      </ProductDropdownItem>
      <ProductDropdownSectionLabel>{ru ? 'Проект' : 'Project'}</ProductDropdownSectionLabel>
      <ProductDropdownItem emphasized role="menuitem" onClick={() => setOpened(true)}>
        <Share size={16} aria-hidden />
        {label}
      </ProductDropdownItem>
    </ProductDropdownMenu>
  );
}
export function buildProductDropdownMenuPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'product.ui.dropdown-menu',
      'default',
      <DesignSystemFloatingPreviewFrame minHeight={144}>
        <ItemMenu locale={locale} />
      </DesignSystemFloatingPreviewFrame>
    ),
    designSystemPreview(
      'product.ui.dropdown-menu',
      'commands',
      <DesignSystemFloatingPreviewFrame minHeight={156}>
        <CommandMenu locale={locale} />
      </DesignSystemFloatingPreviewFrame>
    ),
  ];
}
