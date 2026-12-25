export const WORKSPACE_INSPECTOR_MIN_WIDTH = 320;

/** Keep the requested working area available beside a resizable inspector. */
export function workspaceInspectorMaxWidth(frameWidth: number, reservedWidth: number) {
  return Math.max(WORKSPACE_INSPECTOR_MIN_WIDTH, Math.min(800, frameWidth - reservedWidth));
}
