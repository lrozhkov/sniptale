type Metric = 'line-height' | 'letter-spacing';

const CSS_LENGTH_UNITS = new Set([
  'px',
  'cm',
  'mm',
  'q',
  'in',
  'pc',
  'pt',
  'em',
  'rem',
  'ex',
  'rex',
  'cap',
  'rcap',
  'ch',
  'rch',
  'ic',
  'ric',
  'lh',
  'rlh',
  'vw',
  'vh',
  'vi',
  'vb',
  'vmin',
  'vmax',
  'svw',
  'svh',
  'svi',
  'svb',
  'svmin',
  'svmax',
  'lvw',
  'lvh',
  'lvi',
  'lvb',
  'lvmin',
  'lvmax',
  'dvw',
  'dvh',
  'dvi',
  'dvb',
  'dvmin',
  'dvmax',
  'cqw',
  'cqh',
  'cqi',
  'cqb',
  'cqmin',
  'cqmax',
]);

function isAsciiDigit(character: string | undefined): boolean {
  return character !== undefined && character >= '0' && character <= '9';
}

/** Split a signed decimal from its authored unit in one linear pass. */
function parseCssMetric(value: string): { numeric: number; unit: string } | null {
  const text = value.trim();
  let offset = text[0] === '+' || text[0] === '-' ? 1 : 0;
  const start = offset;
  while (isAsciiDigit(text[offset])) offset++;
  let digitCount = offset - start;
  if (text[offset] === '.') {
    offset++;
    const fractionalStart = offset;
    while (isAsciiDigit(text[offset])) offset++;
    digitCount += offset - fractionalStart;
  }
  if (digitCount === 0) return null;
  return { numeric: Number(text.slice(0, offset)), unit: text.slice(offset) };
}

/** Unitless line-height is a multiplier; a numeric letter spacing requires a CSS length. */
export function normalizeTypographyCssMetric(property: Metric, value: string): string {
  const parsed = parseCssMetric(value);
  if (property === 'letter-spacing' && parsed && !parsed.unit && Number.isFinite(parsed.numeric)) {
    return `${parsed.numeric}px`;
  }
  return value;
}

/** Step a CSS metric without converting its authored unit or replacing expressions/keywords. */
export function stepTypographyCssMetric(
  property: Metric,
  value: string,
  direction: -1 | 1
): string | null {
  const normalized =
    property === 'letter-spacing' && value.trim().toLowerCase() === 'normal'
      ? '0px'
      : normalizeTypographyCssMetric(property, value);
  const parsed = parseCssMetric(normalized);
  if (!parsed) return null;
  const { numeric, unit } = parsed;
  if (
    !Number.isFinite(numeric) ||
    (unit && unit !== '%' && !CSS_LENGTH_UNITS.has(unit.toLowerCase())) ||
    (property === 'letter-spacing' && (!unit || unit === '%'))
  )
    return null;
  const step =
    property === 'line-height'
      ? unit === '%'
        ? 5
        : unit.toLowerCase() === 'px'
          ? 1
          : 0.05
      : unit.toLowerCase() === 'px'
        ? 0.1
        : 0.01;
  const next = numeric + direction * step;
  if (property === 'line-height' && next < 0) return null;
  if (!Number.isFinite(next)) return null;
  return `${Number(next.toFixed(8))}${unit}`;
}
