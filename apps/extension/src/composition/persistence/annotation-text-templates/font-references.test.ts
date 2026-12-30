import { afterEach, expect, it, vi } from 'vitest';
import { reviewBuiltinTextTemplates } from '../../../features/video/review/annotation-effects/text-templates';
import { collectTemplateFontReferences } from './font-references';
import { ANNOTATION_TEXT_TEMPLATES_KEY, TOOL_TEMPLATE_KEY_PREFIX } from './storage';

afterEach(() => {
  vi.unstubAllGlobals();
});

function installCatalogs(values: Record<string, unknown>) {
  vi.stubGlobal('chrome', {
    runtime: {},
    storage: {
      local: { get: (_keys: string[], callback: (result: unknown) => void) => callback(values) },
    },
  });
}

function catalog(...templates: unknown[]) {
  return {
    version: 1,
    deletionRevision: null,
    records: templates.map((template) => ({
      id: crypto.randomUUID(),
      revision: crypto.randomUUID(),
      name: 'face-file-' + 'e'.repeat(64),
      template,
    })),
  };
}

it('retains full title templates and sparse title, caption and watermark settings', async () => {
  const full = 'face-file-' + 'a'.repeat(64);
  const title = 'face-file-' + 'b'.repeat(64);
  const caption = 'face-file-' + 'c'.repeat(64);
  const watermark = 'face-file-' + 'd'.repeat(64);
  const base = reviewBuiltinTextTemplates.marker;
  const values = {
    [ANNOTATION_TEXT_TEMPLATES_KEY]: catalog({
      ...base,
      appearance: { ...base.appearance, family: full },
    }),
    [TOOL_TEMPLATE_KEY_PREFIX + 'text']: catalog(
      { version: 1, tool: 'text', groups: { font: { family: title } } },
      { version: 1, tool: 'text', groups: { font: { weight: 500 } } }
    ),
    [TOOL_TEMPLATE_KEY_PREFIX + 'captions']: catalog(
      { version: 1, tool: 'captions', groups: { style: { font: caption } } },
      { version: 1, tool: 'captions', groups: { style: { font: null } } }
    ),
    [TOOL_TEMPLATE_KEY_PREFIX + 'watermark']: catalog({
      version: 1,
      tool: 'watermark',
      groups: { style: { font: watermark } },
    }),
  };
  installCatalogs(values);
  const retained = new Set<string>();
  await collectTemplateFontReferences(retained);
  expect(retained).toEqual(new Set([full, title, caption, watermark]));
  installCatalogs({});
  const next = new Set<string>();
  await collectTemplateFontReferences(next);
  expect(next.size).toBe(0);
});

it('refuses unavailable or unsupported template catalogs', async () => {
  installCatalogs({ [TOOL_TEMPLATE_KEY_PREFIX + 'text']: catalog({ version: 2 }) });
  await expect(collectTemplateFontReferences(new Set())).rejects.toThrow();
  vi.stubGlobal('chrome', {});
  await expect(collectTemplateFontReferences(new Set())).rejects.toThrow();
});
