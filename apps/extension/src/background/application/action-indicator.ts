import { createLazyDefaultOwner } from '@sniptale/foundation/default-owner';
import { browserAction } from '@sniptale/platform/browser/action';
import { translate } from '../../platform/i18n';

export const actionIconSizes = [16, 19, 20, 24, 28, 32, 36, 38, 40, 48, 56, 64] as const;
export type ActionIcon = Parameters<typeof browserAction.setIcon>[0];
export const idleIcon: ActionIcon = {
  path: Object.fromEntries(actionIconSizes.map((size) => [size, `icons/icon-${size}.png`])),
};

export type ActionCaption = {
  title: string;
  text: string;
  background?: string;
  foreground?: string;
};

type Presentation = ActionCaption & { icon: ActionIcon; fallback?: ActionIcon };
type Writer = Pick<
  typeof browserAction,
  'setIcon' | 'setTitle' | 'setBadgeText' | 'setBadgeTextColor' | 'setBadgeBackgroundColor'
>;

/** Chrome has one global action. Keep only the latest request behind each in-flight write. */
function createWriter<T>(write: (value: T) => Promise<void>) {
  let applied: T | undefined;
  let latest: T | undefined;
  let writing: Promise<void> | undefined;
  async function flush() {
    while (latest !== undefined) {
      const value = latest;
      latest = undefined;
      if (applied === value) continue;
      try {
        await write(value);
        applied = value;
      } catch {
        // A later publication may retry. The recorder and the export job remain independent.
        applied = undefined;
      }
    }
    writing = undefined;
  }
  return (value: T) => {
    latest = value;
    writing ??= Promise.resolve().then(flush);
    return writing;
  };
}

export function createActionIndicator(target: Writer = browserAction) {
  let recording: Presentation | null = null;
  let progress: Presentation | null = null;
  let visible: Presentation | undefined;
  const title = createWriter<string>((value) => target.setTitle({ title: value }));
  const text = createWriter<string>((value) => target.setBadgeText({ text: value }));
  const foreground = createWriter<string>((color) => target.setBadgeTextColor({ color }));
  const background = createWriter<string>((color) => target.setBadgeBackgroundColor({ color }));
  const icon = createWriter<ActionIcon>(async (value) => {
    try {
      await target.setIcon(value);
    } catch (error) {
      const fallback = visible?.icon === value ? visible.fallback : undefined;
      if (!fallback) throw error;
      await target.setIcon(fallback);
    }
  });

  function paint() {
    visible = recording ??
      progress ?? {
        icon: idleIcon,
        text: '',
        title: translate('background.runtime.actionOpenApp'),
      };
    if (visible.background) void background(visible.background);
    if (visible.foreground) void foreground(visible.foreground);
    void text(visible.text);
    void title(visible.title);
    return icon(visible.icon);
  }

  return {
    showRecording(value: Presentation | null) {
      recording = value;
      return paint();
    },
    startExport(label: string) {
      const current = { icon: idleIcon, title: label, text: '' };
      progress = current;
      if (!recording) void paint();
      return {
        update(frame: ActionIcon) {
          if (progress !== current) return;
          current.icon = frame;
          if (!recording) void paint();
        },
        async finish() {
          if (progress !== current) return;
          progress = null;
          if (!recording) await paint();
        },
      };
    },
  };
}

export const actionIndicator = createLazyDefaultOwner(createActionIndicator);
