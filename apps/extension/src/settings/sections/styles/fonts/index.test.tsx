// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FontsSection } from './index';

const { files, upload, request, update } = vi.hoisted(() => ({
  files: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
  request: vi.fn(),
}));
vi.mock('../../../../workflows/fonts/catalog', () => ({
  availableFiles: files,
  changeFile: update,
  bundledFonts: [],
  systemAccessState: async () => 'prompt',
  requestSystemAccess: request,
}));
vi.mock('../../../../workflows/fonts/import', () => ({ beginFontImport: () => upload }));
vi.mock('../../../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

let root: Root;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  files.mockResolvedValue([]);
  await act(async () => root.render(<FontsSection />));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('displays each result and retries only a refused file without asking about installed fonts', async () => {
  const input = document.querySelector<HTMLInputElement>('[data-ui="font-upload"]')!;
  expect(input.multiple).toBe(true);
  const batch = [new File(['a'], 'one.ttf'), new File(['b'], 'two.woff')];
  Object.defineProperty(input, 'files', { value: batch });
  upload
    .mockResolvedValueOnce('added')
    .mockResolvedValueOnce('failed')
    .mockResolvedValueOnce('added');
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(document.body.textContent).toContain('one.ttf · fonts.added');
  expect(document.body.textContent).toContain('two.woff · fonts.failed');
  await act(async () => {
    document.querySelector<HTMLButtonElement>('.settings-font-result button')!.click();
  });
  expect(upload).toHaveBeenCalledTimes(3);
  expect(upload).toHaveBeenLastCalledWith(batch[1]);
  expect(request).not.toHaveBeenCalled();
});

it('reports denied local access without hiding imports', async () => {
  request.mockResolvedValue('denied');
  await act(async () => {
    document.querySelector<HTMLButtonElement>('.settings-font-access button')!.click();
  });
  expect(request).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain('fonts.denied');
  expect(document.querySelector('[data-ui="font-upload"]')).not.toBeNull();
});

const file = {
  source: 'file',
  family: 'Example',
  style: 'Regular',
  fullName: 'Example Regular',
  id: 'face-file-' + 'b'.repeat(64),
  incarnation: 'first',
  license: '',
  notice: '',
  embedding: true,
};
const action = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
const byText = (text: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text)!;
async function showFile(data: typeof file) {
  files.mockResolvedValue([data]);
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
}

it('requires explicit rights and notice, preserves them on refusal, and supports revocation', async () => {
  await showFile(file);
  await act(async () => action('[data-ui="font-rights"]').click());
  expect(byText('fonts.save').disabled).toBe(true);
  await act(async () => action('[role="radio"][aria-checked="false"]').click());
  expect(byText('fonts.save').disabled).toBe(true);
  const field = document.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      '  License  '
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  update.mockRejectedValueOnce(new Error('refused'));
  await act(async () => byText('fonts.save').click());
  expect(document.querySelector('[role=alert]')?.textContent).toBe('fonts.failed');
  expect(field.value.trim()).toBe('License');
  files.mockResolvedValue([{ ...file, license: 'License' }]);
  await act(async () => byText('fonts.save').click());
  expect(update).toHaveBeenLastCalledWith(file, { license: 'License' });
  expect(action('[data-ui="font-rights"]').textContent).toBe('fonts.portable');
  await act(async () => action('[data-ui="font-rights"]').click());
  await act(async () => action('[role="radio"][aria-checked="false"]').click());
  expect(document.body.textContent).toContain('fonts.removeWarning');
  await act(async () => byText('fonts.revoke').click());
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ license: 'License' }), {
    license: '',
  });
});

it('locks restricted embedding and removes a file only after explicit confirmation', async () => {
  const restricted = { ...file, embedding: false };
  await showFile(restricted);
  expect(action('[data-ui="font-rights"]').disabled).toBe(true);
  await act(async () => action('[title="fonts.remove"]').click());
  expect(update).not.toHaveBeenCalled();
  files.mockResolvedValue([]);
  await act(async () => byText('fonts.remove').click());
  expect(update).toHaveBeenCalledWith(restricted, { retired: true });
  expect(document.querySelector('[data-ui="font-file"]')).toBeNull();
});

it('stops the batch and drops stale retry actions when a reset invalidates the command', async () => {
  const input = document.querySelector<HTMLInputElement>('[data-ui="font-upload"]')!;
  const batch = ['one', 'two', 'three'].map((name) => new File(['a'], name + '.ttf'));
  Object.defineProperty(input, 'files', { value: batch });
  upload.mockResolvedValueOnce('failed').mockResolvedValueOnce('cancelled');
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(upload).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).toContain('fonts.cancelled');
  expect(document.querySelector('.settings-font-result button')).toBeNull();
});
