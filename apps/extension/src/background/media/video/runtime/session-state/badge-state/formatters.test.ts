import { expect, it } from 'vitest';
import { formatBadgeTime, formatLongTime } from './formatters';

it.each([
  [0, '𝟎:𝟎𝟎', '0:00:00'],
  [5.9, '𝟎:𝟎𝟓', '0:00:05'],
  [125, '𝟐:𝟎𝟓', '0:02:05'],
  [599.99, '𝟗:𝟓𝟗', '0:09:59'],
  [600, '𝟏𝟎m', '0:10:00'],
  [901, '𝟏𝟓m', '0:15:01'],
  [3599.8, '𝟓𝟗m', '0:59:59'],
  [3600, '𝟎𝟏h', '1:00:00'],
  [3661, '𝟎𝟏h', '1:01:01'],
  [359999, '𝟗𝟗h', '99:59:59'],
  [360001, '𝟗𝟗h', '100:00:01'],
  [-1, '𝟎:𝟎𝟎', '0:00:00'],
  [NaN, '𝟎:𝟎𝟎', '0:00:00'],
])('formats a four-glyph badge and full tooltip for %s seconds', (seconds, badge, title) => {
  expect(formatBadgeTime(seconds)).toBe(badge);
  expect([...badge]).toHaveLength(seconds < 600 || Number.isNaN(seconds) ? 4 : 3);
  expect(formatLongTime(seconds)).toBe(title);
});
