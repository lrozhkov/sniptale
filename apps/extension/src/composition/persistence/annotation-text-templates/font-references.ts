import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { parseTemplateSnapshot } from '../../../features/video/review/templates/registry';
import {
  createBrowserReviewTextTemplateStorage,
  createBrowserToolSnapshotStorage,
} from './storage';

/** Read under the caller's exclusive persistence permit, including settings replacement. */
export async function collectTemplateFontReferences(retained: Set<string>): Promise<void> {
  const retain = (value: unknown) => {
    if (isLibraryFont(value) && value.startsWith('face-file-')) retained.add(value);
  };
  const full = await createBrowserReviewTextTemplateStorage().load();
  for (const { template } of full.records) retain(template.appearance.family);

  for (const tool of ['text', 'captions', 'watermark'] as const) {
    const catalog = await createBrowserToolSnapshotStorage(tool, parseTemplateSnapshot).load();
    for (const { template } of catalog.records) {
      const group = template.groups[tool === 'text' ? 'font' : 'style'];
      if (isPlainRecord(group)) retain(group[tool === 'text' ? 'family' : 'font']);
    }
  }
}
