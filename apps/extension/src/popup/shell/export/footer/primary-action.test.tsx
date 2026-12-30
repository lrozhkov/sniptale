// @vitest-environment jsdom

import en from '../../../../platform/i18n/catalogs/en.json';
import ru from '../../../../platform/i18n/catalogs/ru.json';
import {
  prepareTranslations,
  setLocalePreference,
  type AppLocale,
} from '../../../../platform/i18n';

vi.mock('../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: vi.fn(async (locale: AppLocale) =>
    flatCatalogFixture(locale === 'ru' ? ru : en)
  ),
}));

beforeAll(async () => {
  await prepareTranslations('popup', 'ru');
  await setLocalePreference('ru');
});

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileArchive, FileCode } from 'lucide-react';
import { IrisLibrary } from '../../../../ui/application-icons';

const popupActionButtonMock = vi.hoisted(() => vi.fn());

vi.mock('../../../../ui/popup-shell/action-button', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../ui/popup-shell/action-button')>()),
  PopupActionButton: ({
    dataUi,
    disabled,
    iconClassName,
    icon,
    label,
    onClick,
    tone,
    centered,
  }: {
    dataUi?: string;
    disabled?: boolean;
    iconClassName: string;
    icon: unknown;
    label: string;
    onClick: () => void;
    tone?: string;
    centered?: boolean;
  }) => {
    popupActionButtonMock({
      dataUi,
      disabled,
      iconClassName,
      icon,
      label,
      onClick,
      tone,
      centered,
    });
    return (
      <button type="button" data-ui={dataUi} disabled={disabled} onClick={onClick}>
        {label}
      </button>
    );
  },
}));

import { ExportFooterPrimaryActionButton } from './primary-action';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createProps(
  overrides: Partial<Parameters<typeof ExportFooterPrimaryActionButton>[0]> = {}
) {
  return {
    canExport: true,
    exportTitle: 'Экспортировать',
    isExporting: false,
    isResultReady: false,
    onCancelExport: vi.fn(),
    onResetExportView: vi.fn(),
    onStartExport: vi.fn(),
    ...overrides,
  };
}

async function renderButton(props: ReturnType<typeof createProps>) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<ExportFooterPrimaryActionButton {...props} />);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  popupActionButtonMock.mockReset();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('ExportFooterPrimaryActionButton', () => {
  it('renders the export action when export is idle', async () => {
    await renderButton(createProps());
    expect(popupActionButtonMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ centered: true })
    );

    expect(
      container?.querySelector('[data-ui="popup.export.export-button"]')?.textContent
    ).toContain('Экспортировать');
    expect(popupActionButtonMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        iconClassName: 'text-[var(--sniptale-color-text-primary)]',
      })
    );
  });

  it.each([
    ['save', 'Сохранить в библиотеку', IrisLibrary],
    ['html', 'Скачать HTML', FileCode],
    ['export', 'Скачать ZIP', FileArchive],
  ] as const)(
    'names the %s destination without changing its start handler',
    async (destination, label, icon) => {
      const props = createProps({ destination });
      await renderButton(props);
      const button = container?.querySelector<HTMLButtonElement>(
        '[data-ui="popup.export.export-button"]'
      );
      expect(button?.textContent).toBe(label);
      expect(popupActionButtonMock).toHaveBeenLastCalledWith(expect.objectContaining({ icon }));
      await act(async () => button?.click());
      expect(props.onStartExport).toHaveBeenCalledTimes(1);
      expect(props.onResetExportView).not.toHaveBeenCalled();
      expect(props.onCancelExport).not.toHaveBeenCalled();
    }
  );

  it('renders the cancel action when export is active', async () => {
    const props = createProps({ isExporting: true });

    await renderButton(props);

    const button = container?.querySelector('[data-ui="popup.export.export-button"]');
    expect(button?.textContent).toContain('Остановить сбор');
    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(props.onCancelExport).toHaveBeenCalledTimes(1);
    expect(props.onStartExport).not.toHaveBeenCalled();
    expect(popupActionButtonMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        iconClassName: 'text-current',
        tone: 'danger',
      })
    );
  });
});

describe('ExportFooterPrimaryActionButton active states', () => {
  it('renders the done action when a completed export result is open', async () => {
    const props = createProps({ isResultReady: true });

    await renderButton(props);

    const button = container?.querySelector('[data-ui="popup.export.export-button"]');
    expect(button?.textContent).toContain('Готово');
    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(props.onResetExportView).toHaveBeenCalledTimes(1);
    expect(props.onStartExport).not.toHaveBeenCalled();
    expect(popupActionButtonMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        iconClassName: 'text-[var(--sniptale-color-text-primary)]',
      })
    );
  });
});

function flatCatalogFixture(value: unknown, prefix = ''): Record<string, string> {
  if (typeof value === 'string') return { [prefix]: value };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid authored catalog fixture');
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, child]) =>
      Object.entries(flatCatalogFixture(child, prefix ? `${prefix}.${key}` : key))
    )
  );
}
