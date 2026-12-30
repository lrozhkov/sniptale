import { beginFontPublication } from '../../composition/persistence/font-library/store';
import { inspectFont } from '../../features/fonts/metadata';
import { FONT_FILE_LIMIT, type FontMetadata } from '../../features/fonts/types';

export function beginFontImport() {
  const command = beginFontPublication();
  return async (file: File, assertCurrent?: () => void) => {
    if (!command.current()) return 'cancelled' as const;
    if (file.size > FONT_FILE_LIMIT) return 'tooLarge' as const;
    const suffix = file.name.split('.').at(-1)?.toLowerCase();
    let bytes: ArrayBuffer;
    let metadata: FontMetadata;
    try {
      bytes = await file.arrayBuffer();
      metadata = await inspectFont(bytes);
      if (metadata.format !== suffix) return 'invalid' as const;
    } catch {
      return 'invalid' as const;
    }
    assertCurrent?.();
    try {
      return await command.publish(bytes, metadata);
    } catch {
      return command.current() ? ('failed' as const) : ('cancelled' as const);
    }
  };
}
