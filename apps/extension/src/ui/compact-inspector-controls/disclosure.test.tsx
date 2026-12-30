// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { InspectorGroupReset, InspectorDisclosureView } from './disclosure';

it('keeps reset accessible when collapsed and restores focus without opening the section', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const change = vi.fn();
  const reset = vi.fn();
  try {
    act(() =>
      root.render(
        <InspectorDisclosureView
          dataUi="gallery.videoReview.disclosure"
          label="Appearance"
          open={false}
          onOpenChange={change}
          bodyClassName="body"
          actions={
            <InspectorGroupReset label="Reset appearance" disabled={false} onClick={reset} />
          }
        >
          <input />
        </InspectorDisclosureView>
      )
    );
    const button = host.querySelector('button')!;
    expect(button.closest('[hidden], summary')).toBeNull();
    expect(button.title).toBe('Reset appearance');
    expect(button.getAttribute('aria-label')).toBe(button.title);
    expect(button.textContent).toBe('');
    expect(button.getAttribute('data-local-space-activation')).toBe('true');
    button.focus();
    act(() => button.click());
    expect(document.activeElement).toBe(host.querySelector('summary'));
    expect(change).not.toHaveBeenCalled();
    expect(reset).toHaveBeenCalledOnce();
    expect(host.querySelector('details')?.open).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('applies shared disclosure styling by default and delegates expansion to the current owner', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const change = vi.fn();
  try {
    for (const dataUi of ['gallery.videoReview.disclosure', 'video-editor.inspector.disclosure']) {
      act(() =>
        root.render(
          <InspectorDisclosureView
            dataUi={dataUi}
            label="Position"
            open={false}
            onOpenChange={change}
            bodyClassName="existing-workspace-body"
          >
            <input defaultValue="61" />
          </InspectorDisclosureView>
        )
      );
      const details = host.querySelector('details')!;
      expect(details.classList.contains('sniptale-disclosure')).toBe(true);
      expect(details.dataset['variant']).toBe('structural');
      expect(details.dataset['ui']).toBe(dataUi);
      expect(details.querySelector('h4')?.textContent).toBe('Position');
      expect(details.querySelector('.existing-workspace-body input')).not.toBeNull();
      act(() => {
        details.open = true;
        details.dispatchEvent(new Event('toggle'));
      });
      expect(change).toHaveBeenLastCalledWith(true);
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('shows an optional current-value summary while retaining the mounted editor draft', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const change = vi.fn();
  const render = (open: boolean, summary: string) =>
    act(() =>
      root.render(
        <InspectorDisclosureView
          dataUi="test.parameters"
          variant="structural"
          label="Options"
          summary={summary}
          open={open}
          onOpenChange={change}
          bodyClassName="parameters-body"
        >
          <input defaultValue="76" />
        </InspectorDisclosureView>
      )
    );
  try {
    render(false, 'JPEG · 76%');
    const input = host.querySelector('input')!;
    input.value = '82';
    expect(host.querySelector('summary')?.textContent).toContain('JPEG · 76%');
    render(true, 'JPEG · 76%');
    render(false, 'WebP · 82%');
    expect(host.querySelector('summary')?.textContent).toContain('WebP · 82%');
    expect(host.querySelector('input')).toBe(input);
    expect(input.value).toBe('82');
    expect(change).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('exposes opt-in inline summary layout without changing default stacked disclosures', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <InspectorDisclosureView
          dataUi="test.inline-spoiler"
          variant="structural"
          label="Shadow"
          summary="8%"
          summaryLayout="inline"
          open={false}
          onOpenChange={vi.fn()}
          bodyClassName="parameters-body"
        >
          <span>Body</span>
        </InspectorDisclosureView>
      )
    );
    const details = host.querySelector('details')!;
    expect(details.getAttribute('data-summary-layout')).toBe('inline');
    expect(details.querySelector('.sniptale-disclosure-label')?.textContent).toBe('Shadow');
    expect(details.querySelector('.sniptale-disclosure-value')?.textContent).toBe('8%');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
