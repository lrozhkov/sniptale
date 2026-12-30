import { beforeEach, expect, it, vi } from 'vitest';
import { beginActionRecovery } from './recovery';
import { durationCaption } from './duration';
import { translate } from '../../../../../../platform/i18n';

const deps = vi.hoisted(() => ({
  title: vi.fn(),
  lease: vi.fn(),
  restore: vi.fn(),
  locale: 'en' as 'en' | 'ru',
}));
vi.mock('@sniptale/platform/browser/action', () => ({ browserAction: { getTitle: deps.title } }));
vi.mock('../../../recording-control-lease', () => ({
  getActiveVideoRecordingLeaseSnapshot: deps.lease,
}));
vi.mock('./apply-badge-state', () => ({
  recordingBadge: { getOwner: () => ({ beginRecovery: () => deps.restore }) },
}));
vi.mock('../../../../../../platform/i18n', async () => {
  const en = await import('../../../../../../platform/i18n/catalogs/en.json');
  const ru = await import('../../../../../../platform/i18n/catalogs/ru.json');
  return {
    translate: (key: string) => {
      const runtime = (deps.locale === 'ru' ? ru : en).default.background.runtime;
      return (
        Object.entries(runtime).find(([name]) => 'background.runtime.' + name === key)?.[1] ?? key
      );
    },
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  deps.locale = 'en';
  deps.title.mockResolvedValue('Sniptale • Paused 0:01:23');
  deps.lease.mockReturnValue({ phase: 'active' });
});

it('reads the retained global title first, then waits for Russian translations and surface recovery', async () => {
  const ready = Promise.withResolvers<void>();
  const translated = Promise.withResolvers<void>();
  deps.title.mockResolvedValue('Sniptale • Пауза 0:01:23');
  const finish = beginActionRecovery();
  expect(deps.title).toHaveBeenCalledExactlyOnceWith({});
  const result = finish(translated.promise, ready.promise);
  ready.resolve();
  await Promise.resolve();
  expect(deps.restore).not.toHaveBeenCalled();
  deps.locale = 'ru';
  translated.resolve();
  await result;
  expect(deps.restore).toHaveBeenCalledExactlyOnceWith({
    phase: 'paused',
    caption: durationCaption(83, 'paused'),
  });
});

it.each([
  ['recording', 65, false],
  ['paused', 7200, false],
  ['recording', 120, true],
] as const)('restores a valid %s presentation for %s seconds', async (phase, seconds, warning) => {
  const caption = durationCaption(seconds, phase, warning);
  deps.title.mockResolvedValue(caption.title);
  await beginActionRecovery()(Promise.resolve(), Promise.resolve());
  expect(deps.restore).toHaveBeenCalledExactlyOnceWith({ phase, caption });
});

it.each([null, { phase: 'prepared' }, { phase: 'terminal' }])(
  'drops retained text for an inactive lease %s',
  async (lease) => {
    deps.lease.mockReturnValue(lease);
    await beginActionRecovery()(Promise.resolve(), Promise.resolve());
    expect(deps.restore).toHaveBeenCalledExactlyOnceWith(null);
  }
);

it.each(['Collecting', 'Other 0:01:10', 'Sniptale • Recording 0:99:04'])(
  'never forwards an unrecognized title %s',
  async (label) => {
    deps.title.mockResolvedValue(label);
    await beginActionRecovery()(Promise.resolve(), Promise.resolve());
    expect(deps.restore).toHaveBeenCalledExactlyOnceWith({
      phase: 'recording',
      caption: { text: '', title: translate('background.runtime.actionRecordingPrefix') },
    });
  }
);

it('handles a failed title read without inventing a duration', async () => {
  deps.title.mockRejectedValue(new Error('worker unavailable'));
  await beginActionRecovery()(Promise.resolve(), Promise.resolve());
  expect(deps.restore).toHaveBeenCalledWith({
    phase: 'recording',
    caption: expect.objectContaining({ text: '' }),
  });
});

it('drops presentation after failed surface recovery or translation load', async () => {
  await beginActionRecovery()(Promise.resolve(), Promise.reject(new Error('lost surface')));
  await beginActionRecovery()(Promise.reject(new Error('lost translations')), Promise.resolve());
  expect(deps.restore.mock.calls).toEqual([[null], [null]]);
});
