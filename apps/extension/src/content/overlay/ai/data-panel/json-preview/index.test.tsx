// @vitest-environment jsdom

import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { bodyMock } = vi.hoisted(() => ({
  bodyMock: vi.fn((_props: unknown) => <div data-testid="body" />),
}));

vi.mock('./body', () => ({
  JsonPreviewBody: (props: unknown) => {
    bodyMock(props);
    return <div data-testid="body" />;
  },
}));

import { JsonPreview } from '.';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createProps() {
  return {
    copied: false,
    copyFormattedJson: vi.fn(),
    formattedJSON: '{"ok":true}',
    isLoading: false,
    jsonPreviewRef: { current: null },
    setShowDataPreview: vi.fn(),
    showDataPreview: true,
  };
}

async function renderNode(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(node);
  });
}

beforeAll(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  bodyMock.mockClear();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
});

describe('JsonPreview', () => {
  it('renders an inspector disclosure with copy action and body when open with data', async () => {
    const props = createProps();

    await renderNode(<JsonPreview {...props} />);

    const details = container?.querySelector<HTMLDetailsElement>(
      '[data-ui="ai-modal.json-disclosure"]'
    );
    expect(details?.open).toBe(true);
    expect(bodyMock).toHaveBeenCalledWith({
      formattedJSON: props.formattedJSON,
      jsonPreviewRef: props.jsonPreviewRef,
    });

    const copyButton = container?.querySelector<HTMLButtonElement>('.sniptale-copy-btn');
    expect(copyButton).not.toBeNull();
    act(() => copyButton?.click());
    expect(props.copyFormattedJson).toHaveBeenCalledTimes(1);
  });

  it('keeps the disclosure closed and skips body rendering when preview is hidden or empty', async () => {
    const props = createProps();
    props.showDataPreview = false;
    props.formattedJSON = '';

    await renderNode(<JsonPreview {...props} />);

    const details = container?.querySelector<HTMLDetailsElement>(
      '[data-ui="ai-modal.json-disclosure"]'
    );
    expect(details?.open).toBe(false);
    expect(bodyMock).not.toHaveBeenCalled();

    act(() => {
      if (!details) return;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(props.setShowDataPreview).toHaveBeenCalledWith(true);
  });
});
