// The native action badge has room for four narrow glyphs.
const digits = [...'𝟎𝟏𝟐𝟑𝟒𝟓𝟔𝟕𝟖𝟗'];

function wholeSeconds(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

const pair = (n: number) => String(n).padStart(2, '0');

export function formatBadgeTime(value: number): string {
  const seconds = wholeSeconds(value);
  let text: string;
  if (seconds < 600) text = Math.floor(seconds / 60) + ':' + pair(seconds % 60);
  else if (seconds < 3600) text = Math.floor(seconds / 60) + 'm';
  else text = pair(Math.min(99, Math.floor(seconds / 3600))) + 'h';
  return text.replace(/\d/g, (digit) => digits[Number(digit)]!);
}

export function formatLongTime(value: number): string {
  const seconds = wholeSeconds(value);
  return [Math.floor(seconds / 3600), pair(Math.floor(seconds / 60) % 60), pair(seconds % 60)].join(
    ':'
  );
}
