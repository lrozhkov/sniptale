import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { SearchField } from '../../../../ui/compact-inspector-controls/row-controls';
import { translate } from '../../../../platform/i18n';

export function SettingsTransferTreeToolbar(props: {
  query: string;
  matchCount: number;
  expandableCount: number;
  scopeCount: number;
  scopeSelected: boolean;
  expanded: boolean;
  disabled?: boolean;
  onQueryChange: (query: string) => void;
  onToggleExpansion: () => void;
  onToggleScope: () => void;
}) {
  const hasQuery = props.query.trim().length > 0;
  return (
    <div className="flex flex-wrap items-center gap-1.5 pb-2">
      <div className="w-full min-w-0 max-w-[300px]">
        <SearchField
          label={translate('settings.settingsTransfer.searchLabel')}
          placeholder={translate('settings.settingsTransfer.searchPlaceholder')}
          value={props.query}
          disabled={props.disabled ?? false}
          onChange={props.onQueryChange}
        />
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          className="w-auto text-xs"
          disabled={props.disabled || props.expandableCount === 0}
          onClick={props.onToggleExpansion}
        >
          {translate(
            props.expanded
              ? 'settings.settingsTransfer.collapseAll'
              : 'settings.settingsTransfer.expandAll'
          )}
        </ProductActionButton>
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          className="w-auto text-xs"
          disabled={props.disabled || props.scopeCount === 0}
          onClick={props.onToggleScope}
        >
          {translate(resolveScopeActionKey(hasQuery, props.scopeSelected))}
        </ProductActionButton>
      </div>
      {hasQuery ? (
        <span
          role="status"
          className="w-full text-xs leading-4 tabular-nums text-[var(--sniptale-color-text-muted)]"
        >
          {translate('settings.settingsTransfer.foundCount').replace(
            '{count}',
            String(props.matchCount)
          )}
        </span>
      ) : null}
    </div>
  );
}

function resolveScopeActionKey(hasQuery: boolean, selected: boolean) {
  if (hasQuery) {
    return selected
      ? ('settings.settingsTransfer.clearFound' as const)
      : ('settings.settingsTransfer.selectFound' as const);
  }
  return selected
    ? ('settings.settingsTransfer.clearAll' as const)
    : ('settings.settingsTransfer.selectAll' as const);
}
