import { hasExactKeys, isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { appearanceAdapter } from './appearance';
import { audioAdapter } from './audio';
import { cameraAdapter } from './camera';
import type { TemplateAdapter, TemplateSnapshot, TemplateTool } from './contract';
import { graphicsAdapter } from './graphics';
import { overlayAdapter } from './overlay';
import { textAdapter } from './text';

const adapters = {
  text: textAdapter,
  shape: graphicsAdapter,
  graphic: graphicsAdapter,
  audio: audioAdapter,
  'source-style': appearanceAdapter,
  zoom: cameraAdapter,
  spatial: cameraAdapter,
  cursor: overlayAdapter,
  webcam: overlayAdapter,
  captions: overlayAdapter,
  background: appearanceAdapter,
  watermark: overlayAdapter,
} satisfies Record<TemplateTool, TemplateAdapter>;

function isTool(key: unknown): key is TemplateTool {
  return typeof key === 'string' && Object.hasOwn(adapters, key);
}

/** The profile library and session copy enter through the same closed, versioned schema. */
export function parseTemplateSnapshot(value: unknown): TemplateSnapshot | null {
  if (!isPlainRecord(value) || !hasExactKeys(value, ['version', 'tool', 'groups'])) return null;
  const { version, tool, groups } = value;
  if (version !== 1 || !isTool(tool) || !isPlainRecord(groups) || !Object.keys(groups).length)
    return null;
  return adapters[tool].parse({ version, tool, groups });
}

export function templateGroups(snapshot: TemplateSnapshot, keys: readonly string[]) {
  return parseTemplateSnapshot({
    ...snapshot,
    groups: Object.fromEntries(
      Object.entries(snapshot.groups).filter(([key]) => keys.includes(key))
    ),
  });
}

export function templateTargets(
  tools: readonly TemplateTool[],
  ...args: Parameters<TemplateAdapter['targets']>
) {
  const owners = new Set<TemplateAdapter>(tools.map((tool) => adapters[tool]));
  return [...owners]
    .flatMap((owner) => owner.targets(...args))
    .filter((t) => tools.includes(t.tool));
}
