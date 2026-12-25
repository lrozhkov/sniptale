import { translate } from '../../../platform/i18n';
import { SearchableSelect } from '../../../ui/compact-inspector-controls/searchable-select';

/** Search the collection metadata already loaded by the current catalog session. */
export function ElementCollectionFilter({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string; prefix?: string }[];
  onChange(value: string): void;
}) {
  return (
    <SearchableSelect
      dataUi="editor.elements.collection"
      labels={{
        label: translate('editor.elements.collectionFilter'),
        searchLabel: translate('editor.elements.searchCollections'),
        emptyLabel: translate('editor.elements.emptySearch'),
      }}
      value={value}
      fallbackLabel={value.replace(/^(local|remote):/u, '')}
      options={options.map(({ value, label, prefix }) => ({
        value,
        label,
        ...(prefix ? { keywords: prefix } : {}),
      }))}
      onChange={onChange}
    />
  );
}
