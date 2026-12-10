import { describe, expect, it } from 'vitest';
import {
  findTokenEndingAt,
  findTokenStartingAt,
  parseFilenameTemplateSegments,
  replaceTemplateRange,
} from './filename-template-segments';

describe('parseFilenameTemplateSegments', () => {
  it('returns an empty array for an empty template', () => {
    expect(parseFilenameTemplateSegments('')).toEqual([]);
  });

  it('splits alternating plain text and all known tokens with exact offsets', () => {
    const template = 'Sniptale_{type}_{date}_{time}_{title}_{index}.png';
    expect(parseFilenameTemplateSegments(template)).toEqual([
      { kind: 'text', value: 'Sniptale_', start: 0, end: 9 },
      { kind: 'token', token: 'type', raw: '{type}', start: 9, end: 15 },
      { kind: 'text', value: '_', start: 15, end: 16 },
      { kind: 'token', token: 'date', raw: '{date}', start: 16, end: 22 },
      { kind: 'text', value: '_', start: 22, end: 23 },
      { kind: 'token', token: 'time', raw: '{time}', start: 23, end: 29 },
      { kind: 'text', value: '_', start: 29, end: 30 },
      { kind: 'token', token: 'title', raw: '{title}', start: 30, end: 37 },
      { kind: 'text', value: '_', start: 37, end: 38 },
      { kind: 'token', token: 'index', raw: '{index}', start: 38, end: 45 },
      { kind: 'text', value: '.png', start: 45, end: 49 },
    ]);
  });

  it('handles adjacent tokens without emitting empty text segments', () => {
    expect(parseFilenameTemplateSegments('{type}{date}')).toEqual([
      { kind: 'token', token: 'type', raw: '{type}', start: 0, end: 6 },
      { kind: 'token', token: 'date', raw: '{date}', start: 6, end: 12 },
    ]);
  });

  it('keeps unknown tokens and malformed braces as plain text without losing characters', () => {
    expect(parseFilenameTemplateSegments('pre_{unknown}_{foo-bar}_post')).toEqual([
      { kind: 'text', value: 'pre_{unknown}_{foo-bar}_post', start: 0, end: 28 },
    ]);

    expect(parseFilenameTemplateSegments('{unclosed_{} {DATE} {{date}}}')).toEqual([
      { kind: 'text', value: '{unclosed_{} {DATE} {', start: 0, end: 21 },
      { kind: 'token', token: 'date', raw: '{date}', start: 21, end: 27 },
      { kind: 'text', value: '}}', start: 27, end: 29 },
    ]);
  });
});

describe('findTokenEndingAt and findTokenStartingAt', () => {
  it('locates tokens at exact boundaries and distinguishes adjacent tokens', () => {
    const segments = parseFilenameTemplateSegments('a_{type}{date}_b');

    expect(findTokenStartingAt(segments, 2)).toEqual({
      kind: 'token',
      token: 'type',
      raw: '{type}',
      start: 2,
      end: 8,
    });
    expect(findTokenEndingAt(segments, 8)).toEqual({
      kind: 'token',
      token: 'type',
      raw: '{type}',
      start: 2,
      end: 8,
    });
    expect(findTokenStartingAt(segments, 8)).toEqual({
      kind: 'token',
      token: 'date',
      raw: '{date}',
      start: 8,
      end: 14,
    });
    expect(findTokenEndingAt(segments, 14)).toEqual({
      kind: 'token',
      token: 'date',
      raw: '{date}',
      start: 8,
      end: 14,
    });

    expect(findTokenStartingAt(segments, 0)).toBeUndefined();
    expect(findTokenStartingAt(segments, 5)).toBeUndefined();
    expect(findTokenEndingAt(segments, 2)).toBeUndefined();
    expect(findTokenEndingAt(segments, 16)).toBeUndefined();
  });
});

describe('replaceTemplateRange', () => {
  it('replaces clamped ranges, strips line breaks, and updates caret position', () => {
    expect(replaceTemplateRange('Sniptale_{type}', 9, 15, '{date}\r\n_v2')).toEqual({
      value: 'Sniptale_{date}_v2',
      caret: 18,
    });

    expect(replaceTemplateRange('abc', -5, -1, 'X')).toEqual({
      value: 'Xabc',
      caret: 1,
    });

    expect(replaceTemplateRange('abc', 10, 2, 'Z')).toEqual({
      value: 'abcZ',
      caret: 4,
    });
  });

  it('truncates plain text to maxLength but rejects partial recognized tokens', () => {
    expect(replaceTemplateRange('ab_cd', 3, 3, '123456', 8)).toEqual({
      value: 'ab_123cd',
      caret: 6,
    });

    expect(replaceTemplateRange('ab_cd', 3, 3, '{title}', 8)).toEqual({
      value: 'ab_cd',
      caret: 3,
    });

    expect(replaceTemplateRange('ab_cd', 3, 3, '{date}', 11)).toEqual({
      value: 'ab_{date}cd',
      caret: 9,
    });
  });
});
