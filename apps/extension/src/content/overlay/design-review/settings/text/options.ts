export type TextSelectOption = {
  label: string;
  value: string;
};

const FONT_FAMILY_VALUES = [
  'Arial, sans-serif',
  'Inter, sans-serif',
  '"Sniptale Text", sans-serif',
  '"Sniptale Interface", sans-serif',
  'Georgia, serif',
  'Times New Roman, serif',
  'JetBrains Mono, monospace',
  'system-ui, sans-serif',
];

function normalizeOptionKey(value: string): string {
  return value.trim().toLowerCase();
}

function addCurrentOption(
  options: readonly TextSelectOption[],
  currentValue: string,
  resolveLabel: (value: string) => string = (value) => value
): TextSelectOption[] {
  const trimmedValue = currentValue.trim();

  if (!trimmedValue) {
    return [...options];
  }

  const currentKey = normalizeOptionKey(trimmedValue);
  if (options.some((option) => normalizeOptionKey(option.value) === currentKey)) {
    // CompactSelect identifies the selected entry by exact value, not display label.
    return options.map((option) =>
      normalizeOptionKey(option.value) === currentKey ? { ...option, value: currentValue } : option
    );
  }

  return [{ value: currentValue, label: resolveLabel(trimmedValue) }, ...options];
}

export function getFontFamilyOptions(currentValue: string): TextSelectOption[] {
  const fontOptions = FONT_FAMILY_VALUES.map((value) => ({
    label: getPrimaryFontFamilyName(value),
    value,
  }));
  return addCurrentOption(fontOptions, currentValue, getPrimaryFontFamilyName);
}

function getPrimaryFontFamilyName(value: string): string {
  const trimmed = value.trim();
  const quotedFamily = trimmed.match(/^(?:"([^"]+)"|'([^']+)')(?=\s*(?:,|$))/u);
  const unquotedFamily =
    quotedFamily?.[1] ?? quotedFamily?.[2] ?? trimmed.split(',')[0]?.trim() ?? trimmed;
  return unquotedFamily.toLowerCase() === 'system-ui' ? 'System UI' : unquotedFamily;
}
