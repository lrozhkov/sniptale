// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ActionAudioFields } from './fields';
import {
  REVIEW_ACTION_AUDIO_DEFAULT,
  type ReviewActionAudioTarget,
} from '../../features/video/review/advanced/action-audio';
import { translate } from '../../platform/i18n';

vi.mock('../compact-inspector-controls', async (original) => ({
  ...(await original<typeof import('../compact-inspector-controls')>()),
  SelectField: (p: {
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onChange(value: string): void;
  }) => (
    <select
      aria-label={p.label}
      value={p.value}
      onChange={(event) => p.onChange(event.currentTarget.value)}
    >
      <option value="" />
      {p.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
  CompactSelect: (p: {
    'aria-label': string;
    value: string;
    options: { value: string; label: string }[];
    onChange(value: string): void;
  }) => (
    <select
      aria-label={p['aria-label']}
      value={p.value}
      onChange={(event) => p.onChange(event.currentTarget.value)}
    >
      <option value="" />
      {p.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
  NumericRow: (p: {
    label: string;
    value: number | null;
    onPreviewValue(value: number): void;
    onCommitValue(value: number): void;
  }) => (
    <input
      type="number"
      aria-label={p.label}
      value={p.value ?? ''}
      onChange={(event) => {
        const value = event.currentTarget.valueAsNumber;
        p.onPreviewValue(value);
        p.onCommitValue(value);
      }}
    />
  ),
}));

vi.mock('../compact-inspector-controls/control-renderers', () => ({
  CompactSegmentedSelector: (p: {
    ariaLabel: string;
    value: string;
    options: { value: string; label: string; disabled?: boolean }[];
    onChange(value: string): void;
  }) => (
    <select
      aria-label={p.ariaLabel}
      value={p.value}
      onChange={(event) => p.onChange(event.currentTarget.value)}
    >
      <option value="" />
      {p.options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

it('scopes family selectors to typed targets and patches only the edited common field', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const targets: ReviewActionAudioTarget[] = [
    { ref: { kind: 'action', id: 'same' }, family: 'mouse' },
    { ref: { kind: 'signal', id: 'same' }, family: 'typing' },
    { ref: { kind: 'action', id: 'key' }, family: 'keyboard' },
  ];
  const onChange = vi.fn();
  try {
    act(() =>
      root.render(
        <ActionAudioFields targets={targets} settings={[]} busy={false} onChange={onChange} />
      )
    );
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.actionAudioEnabled')}"]`)
    ).toBeNull();
    const selectors = host.querySelectorAll('select');
    expect(selectors).toHaveLength(3);
    expect(host.querySelector('option[value="keyboard-recorded-v2"]')).toBeNull();
    expect(host.querySelector('option[value="typing-recorded-v2"]')).toBeNull();
    expect(host.querySelector('option[value$="paired-v2"]')).toBeNull();
    act(() => {
      selectors[0]!.value = 'mouse-soft-v1';
      selectors[0]!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith([targets[0]], { presetId: 'mouse-soft-v1' });
    act(() => {
      selectors[2]!.value = 'typing-natural-v1';
      selectors[2]!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith([targets[1]], { presetId: 'typing-natural-v1' });
    const volume = host.querySelector<HTMLInputElement>('input[type="number"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(volume, '25');
      volume.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(targets, { volume: 0.25 });
    const reset = host.querySelector('[data-ui="gallery.videoReview.actionAudioReset"]')!;
    act(() => reset.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onChange).toHaveBeenLastCalledWith(targets, null);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('retains an unavailable saved rhythm without offering it for audition or a mixed batch', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const key: ReviewActionAudioTarget = { ref: { kind: 'action', id: 'key' }, family: 'keyboard' };
  const captured: ReviewActionAudioTarget = {
    ref: { kind: 'action', id: 'captured' },
    family: 'keyboard',
    recorded: true,
  };
  const onChange = vi.fn();
  const onAudition = vi.fn();
  const render = (targets: ReviewActionAudioTarget[]) =>
    act(() =>
      root.render(
        <ActionAudioFields
          targets={targets}
          settings={[
            {
              ...REVIEW_ACTION_AUDIO_DEFAULT,
              ref: key.ref,
              enabled: true,
              presetId: 'keyboard-recorded-v2',
            },
          ]}
          busy={false}
          onChange={onChange}
          onAudition={onAudition}
        />
      )
    );
  const rhythm = () =>
    host.querySelector<HTMLOptionElement>('option[value="keyboard-recorded-v2"]');
  try {
    render([key]);
    expect(rhythm()?.selected).toBe(true);
    expect(rhythm()?.disabled).toBe(true);
    expect(host.querySelector('[role="radiogroup"]')).toBeNull();
    const listen = host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.actionAudioListen')}"]`
    )!;
    expect(listen.disabled).toBe(true);
    act(() => listen.click());
    expect(onAudition).not.toHaveBeenCalled();
    render([captured, key]);
    expect(rhythm()).toBeNull();
    expect(host.querySelector('option[value="keyboard-v1"]')).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    render([captured]);
    expect(rhythm()?.disabled).toBe(false);
    const select = host.querySelector('select')!;
    act(() => {
      select.value = 'keyboard-recorded-v2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledExactlyOnceWith([captured], {
      presetId: 'keyboard-recorded-v2',
    });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('paired phases and recorded repeats target their own families and stop audition on selection change', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const mouse: ReviewActionAudioTarget = {
    ref: { kind: 'action', id: 'mouse' },
    family: 'mouse',
    recorded: true,
  };
  const typing: ReviewActionAudioTarget = {
    ref: { kind: 'signal', id: 'typing' },
    family: 'typing',
    recorded: true,
  };
  const targets = [mouse, typing],
    onChange = vi.fn(),
    stop = vi.fn(),
    audition = vi.fn();
  const settings = [
    {
      ...REVIEW_ACTION_AUDIO_DEFAULT,
      ref: mouse.ref,
      enabled: true,
      presetId: 'mouse-classic-paired-v2' as const,
    },
    {
      ...REVIEW_ACTION_AUDIO_DEFAULT,
      ref: typing.ref,
      enabled: true,
      presetId: 'typing-recorded-v2' as const,
    },
  ];
  const selectChoice = (label: Parameters<typeof translate>[0], next: boolean) => {
    const groupLabel = translate(label);
    const group = [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')].find((node) => {
      const labelledBy = node.getAttribute('aria-labelledby');
      const name = labelledBy
        ? labelledBy
            .split(/\s+/)
            .map(
              (id) =>
                node.ownerDocument.getElementById(id)?.textContent ??
                [...host.querySelectorAll('[id]')].find((el) => el.id === id)?.textContent ??
                ''
            )
            .join(' ')
            .trim()
        : (node.getAttribute('aria-label')?.trim() ?? '');
      return name === groupLabel;
    });
    expect(group).toBeDefined();
    const option = (state: 'off' | 'on') => {
      const optionLabel = translate(
        state === 'on' ? 'shared.ui.stateChoice.on' : 'shared.ui.stateChoice.off'
      );
      const radio = [...group!.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
        (node) => node.getAttribute('aria-label') === optionLabel
      );
      expect(radio).toBeDefined();
      return radio!;
    };
    const current = option(next ? 'off' : 'on');
    const target = option(next ? 'on' : 'off');
    expect(current.getAttribute('aria-checked')).toBe('true');
    expect(target.getAttribute('aria-checked')).toBe('false');
    act(() => target.click());
  };
  try {
    act(() =>
      root.render(
        <ActionAudioFields
          targets={targets}
          settings={settings}
          busy={false}
          onChange={onChange}
          onAudition={audition}
          onStopAudition={stop}
        />
      )
    );
    selectChoice('gallery.videoReview.actionAudioDown', false);
    expect(onChange).toHaveBeenLastCalledWith([mouse], { downEnabled: false });
    selectChoice('gallery.videoReview.actionAudioUp', false);
    expect(onChange).toHaveBeenLastCalledWith([mouse], { upEnabled: false });
    selectChoice('gallery.videoReview.actionAudioRepeats', true);
    expect(onChange).toHaveBeenLastCalledWith([typing], { includeRepeats: true });
    for (const [label, field] of [
      ['gallery.videoReview.actionAudioDownGain', 'downGain'],
      ['gallery.videoReview.actionAudioUpGain', 'upGain'],
    ] as const) {
      const input = host.querySelector<HTMLInputElement>(
        `input[aria-label="${translate(label!)}"]`
      )!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          '25'
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(onChange).toHaveBeenLastCalledWith([mouse], { [field!]: 0.25 });
    }
    act(() =>
      root.render(
        <ActionAudioFields
          targets={[]}
          settings={settings}
          busy={false}
          onChange={onChange}
          onStopAudition={stop}
        />
      )
    );
    expect(stop).toHaveBeenCalledOnce();
    expect(host.textContent).toBe('');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('auditions a sounding event and disables silent paired clicks', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onAudition = vi.fn();
  const targets: ReviewActionAudioTarget[] = ['silent', 'audible'].map((id) => ({
    ref: { kind: 'action', id },
    family: 'mouse',
    recorded: true,
  }));
  const render = (upEnabled: boolean) =>
    act(() =>
      root.render(
        <ActionAudioFields
          targets={targets}
          settings={targets.map(({ ref }, index) => ({
            ...REVIEW_ACTION_AUDIO_DEFAULT,
            ref,
            enabled: true,
            volume: index ? 0.3 : 0,
            presetId: 'mouse-soft-paired-v2',
            downEnabled: false,
            upEnabled,
          }))}
          busy={false}
          onChange={vi.fn()}
          onAudition={onAudition}
        />
      )
    );
  const play = () =>
    host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.actionAudioListen')}"]`
    )!;
  try {
    render(true);
    act(() => play().click());
    expect(onAudition).toHaveBeenCalledWith(targets[1], expect.objectContaining({ volume: 0.3 }));
    render(false);
    expect(play().disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps common levels first and restores each gain when its phase is enabled', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const targets: ReviewActionAudioTarget[] = [
    { ref: { kind: 'action', id: 'mouse' }, family: 'mouse', recorded: true },
    { ref: { kind: 'action', id: 'key' }, family: 'keyboard', recorded: true },
  ];
  const onChange = vi.fn();
  const render = (enabled: boolean, downEnabled: boolean, upEnabled: boolean) =>
    act(() =>
      root.render(
        <ActionAudioFields
          targets={targets}
          settings={targets.map(({ ref, family }) => ({
            ...REVIEW_ACTION_AUDIO_DEFAULT,
            ref,
            enabled,
            presetId: family === 'mouse' ? 'mouse-soft-paired-v2' : 'keyboard-recorded-v2',
            downEnabled,
            upEnabled,
            downGain: 0.25,
            upGain: 0.75,
          }))}
          busy={false}
          onChange={onChange}
        />
      )
    );
  const rows = () =>
    [...host.querySelectorAll<HTMLInputElement>('input[type="number"]')].map((input) => [
      input.getAttribute('aria-label'),
      input.value,
    ]);
  const common = [
    [translate('gallery.videoReview.actionAudioVolume'), '35'],
    [translate('gallery.videoReview.actionAudioOffset'), '0'],
  ];
  const down = [translate('gallery.videoReview.actionAudioDownGain'), '25'];
  const up = [translate('gallery.videoReview.actionAudioUpGain'), '75'];
  try {
    render(false, true, true);
    expect(rows()).toEqual(common);
    expect(host.querySelector('[role="radiogroup"]')).toBeNull();
    render(true, false, true);
    expect(rows()).toEqual([...common, up]);
    render(true, true, false);
    expect(rows()).toEqual([...common, down]);
    render(true, true, true);
    expect(rows()).toEqual([...common, down, up]);
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('shows None for a persisted disabled preset and keeps audition beside its selector', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const target: ReviewActionAudioTarget = { ref: { kind: 'action', id: 'mouse' }, family: 'mouse' };
  const audition = vi.fn();
  try {
    act(() =>
      root.render(
        <ActionAudioFields
          targets={[target]}
          settings={[
            {
              ...REVIEW_ACTION_AUDIO_DEFAULT,
              ref: target.ref,
              presetId: 'mouse-soft-v1',
              enabled: false,
            },
          ]}
          busy={false}
          onChange={vi.fn()}
          onAudition={audition}
        />
      )
    );
    const select = host.querySelector('select')!;
    expect(select.value).toBe('none');
    const listen = host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.actionAudioListen')}"]`
    )!;
    expect(listen.disabled).toBe(true);
    expect(
      select.closest('[data-family]')?.querySelector('[data-audio-choice-row]')?.contains(listen)
    ).toBe(true);
    act(() => listen.click());
    expect(audition).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('shows mixed paired phases and keyboard repeats as indeterminate bulk booleans', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host),
    change = vi.fn();
  const targets: ReviewActionAudioTarget[] = [
    { ref: { kind: 'action', id: 'mouse-a' }, family: 'mouse', recorded: true },
    { ref: { kind: 'action', id: 'mouse-b' }, family: 'mouse', recorded: true },
    { ref: { kind: 'action', id: 'key-a' }, family: 'keyboard', recorded: true },
    { ref: { kind: 'action', id: 'key-b' }, family: 'keyboard', recorded: true },
  ];
  try {
    act(() =>
      root.render(
        <ActionAudioFields
          targets={targets}
          busy={false}
          onChange={change}
          settings={targets.map((target, index) => ({
            ...REVIEW_ACTION_AUDIO_DEFAULT,
            ref: target.ref,
            enabled: true,
            presetId:
              target.family === 'mouse' ? 'mouse-classic-paired-v2' : 'keyboard-recorded-v2',
            downEnabled: index % 2 === 0,
            includeRepeats: index % 2 === 0,
          }))}
        />
      )
    );
    const down = host.querySelector<HTMLInputElement>(
      `[aria-label="${translate('gallery.videoReview.actionAudioDown')}"]`
    )!;
    const repeats = host.querySelector<HTMLInputElement>(
      `[aria-label="${translate('gallery.videoReview.actionAudioRepeats')}"]`
    )!;
    expect(down.indeterminate).toBe(true);
    expect(
      host.querySelector(
        `input[aria-label="${translate('gallery.videoReview.actionAudioDownGain')}"]`
      )
    ).not.toBeNull();
    expect(repeats.indeterminate).toBe(true);
    act(() => down.click());
    expect(change).toHaveBeenLastCalledWith(targets.slice(0, 2), { downEnabled: true });
    act(() => repeats.click());
    expect(change).toHaveBeenLastCalledWith(targets.slice(2), { includeRepeats: true });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
