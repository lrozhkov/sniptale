type CssShadowMode = 'enabled' | 'none' | 'unsupported';

export type CssBoxShadow = {
  blur: string;
  color: string;
  spread: string;
  x: string;
  y: string;
};

const DEFAULT_SHADOW: CssBoxShadow = {
  blur: '18px',
  color: 'rgba(0, 0, 0, 0.2)',
  spread: '0px',
  x: '0px',
  y: '8px',
};

function normalizeLength(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) {
    return fallback;
  }

  return trimmed.endsWith('px') ? trimmed : `${trimmed}px`;
}

/** Computed CSS serializes colors first; commas within color functions are not layers. */
function tokenizeShadow(value: string): string[] | null {
  const tokens: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const character = value[i]!;
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (depth < 0 || (depth === 0 && character === ',')) return null;
    if (depth === 0 && character.trim() === '') {
      if (i > start) tokens.push(value.slice(start, i));
      start = i + 1;
    }
  }
  if (depth !== 0) return null;
  if (value.length > start) tokens.push(value.slice(start));
  return tokens;
}

function isLengthToken(token: string): boolean {
  const number = token.endsWith('px') ? token.slice(0, -2) : token;
  return number !== '' && Number.isFinite(Number(number));
}

function isColorToken(token: string): boolean {
  if (token.toLowerCase() === 'inset') return false;
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
    return CSS.supports('color', token);
  }
  const name = token.split('(', 1)[0]?.toLowerCase();
  if (token.endsWith(')')) {
    return ['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color'].includes(
      name ?? ''
    );
  }
  return /^#[0-9a-f]{3,8}$/iu.test(token) || /^[a-z]+$/iu.test(token);
}

export function createDefaultBoxShadow(): CssBoxShadow {
  return { ...DEFAULT_SHADOW };
}

function isNoneShadowValue(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === '' || normalized === 'none';
}

export function parseCssBoxShadow(value: string): CssBoxShadow | null {
  const tokens = tokenizeShadow(value);
  if (!tokens) return null;
  const lengths: string[] = [];
  let color: string | undefined;
  for (const token of tokens) {
    if (isLengthToken(token)) lengths.push(token);
    else if (!color && isColorToken(token)) color = token;
    else return null;
  }
  if (lengths.length < 2 || lengths.length > 4 || !color) return null;

  return {
    x: normalizeLength(lengths[0], '0px'),
    y: normalizeLength(lengths[1], '0px'),
    blur: normalizeLength(lengths[2], '0px'),
    spread: normalizeLength(lengths[3], '0px'),
    color,
  };
}

export function serializeCssBoxShadow(shadow: CssBoxShadow): string {
  return [shadow.x, shadow.y, shadow.blur, shadow.spread, shadow.color].join(' ');
}

export function resolveCssBoxShadow(value: string): {
  mode: CssShadowMode;
  shadow: CssBoxShadow;
} {
  if (isNoneShadowValue(value)) {
    return { mode: 'none', shadow: createDefaultBoxShadow() };
  }

  const parsed = parseCssBoxShadow(value);
  return parsed
    ? { mode: 'enabled', shadow: parsed }
    : { mode: 'unsupported', shadow: createDefaultBoxShadow() };
}
