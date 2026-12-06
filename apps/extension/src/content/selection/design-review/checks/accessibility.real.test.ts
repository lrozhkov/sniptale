// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { runAccessibilityChecks } from './accessibility';

afterEach(() => document.body.replaceChildren());

it('uses the real pinned engine for a selected subtree and page-wide document metadata', async () => {
  const section = document.createElement('section');
  const button = document.createElement('button');
  const outside = document.createElement('button');
  section.append(button);
  document.body.append(section, outside);
  const selected = await runAccessibilityChecks(
    section,
    'selected',
    'en',
    new AbortController().signal
  );
  expect(selected.status).toBe('complete');
  expect(selected.engineVersion).toBe('4.14.1');
  expect(
    selected.groups
      .find((group) => group.ruleId === 'button-name')
      ?.occurrences.map((item) => item.target)
  ).toEqual([button]);
  expect(selected.groups.some((group) => group.ruleId === 'document-title')).toBe(false);
  const page = await runAccessibilityChecks(
    document.documentElement,
    'page',
    'en',
    new AbortController().signal
  );
  expect(page.status).toBe('complete');
  expect(
    page.groups
      .find((group) => group.ruleId === 'button-name')
      ?.occurrences.map((item) => item.target)
  ).toEqual([button, outside]);
  const titleFinding = page.groups.find((group) => group.ruleId === 'document-title')
    ?.occurrences[0];
  expect(titleFinding?.target).toBe(document.documentElement);
  expect(titleFinding?.actionable).toBe(false);
  expect(page.nonActionableCount).toBeGreaterThan(0);
  const selectedHtml = await runAccessibilityChecks(
    document.documentElement,
    'selected',
    'en',
    new AbortController().signal
  );
  expect(selectedHtml.status).toBe('complete');
  expect(
    selectedHtml.groups.some((group) => ['document-title', 'html-has-lang'].includes(group.ruleId))
  ).toBe(false);
});
