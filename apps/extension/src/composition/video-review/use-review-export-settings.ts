import { useEffect, useMemo, useState } from 'react';
import type { RenderIntent } from '@sniptale/runtime-contracts/video/render-jobs';
import { projectExportChoice, type reviewExportFacts } from './export-projection';
import { parseSavedRenderPreset, type SavedRenderPreset } from './export-contract';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import {
  supportedReviewVideoCodecs,
  type ReviewMediaIndex,
  type ReviewRenderSettings,
} from '../../workflows/video-review/media-index';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';

export type ReviewPreset = NonNullable<RenderIntent['preset']>;
const initialSettings: ReviewRenderSettings = { frameRate: 0 };
const defaultTargetBytes = 10 * 1024 ** 2;

/** Keep manual constraints separate from defaults selected by the planner. */
function usePresetDraft(enabled: boolean, local: boolean) {
  const [preset, setPreset] = useState<ReviewPreset>('balanced');
  const [drafts, setDrafts] = useState<Partial<Record<ReviewPreset, ReviewRenderSettings>>>({});
  const [targetBytes, setTargetBytes] = useState(defaultTargetBytes);
  const renderSettings = drafts[preset] ?? initialSettings;
  const render = useMemo<RenderIntent | undefined>(
    () => (enabled ? { preset, ...(preset === 'size' ? { targetBytes } : {}) } : undefined),
    [enabled, preset, targetBytes]
  );
  const setRenderSettings = (settings: ReviewRenderSettings) => {
    setDrafts((current) => ({ ...current, [preset]: settings }));
  };
  const library =
    enabled && local
      ? {
          capture: () =>
            parseSavedRenderPreset({ version: 1, ...render, settings: renderSettings }),
          apply: (saved: SavedRenderPreset) => {
            setPreset(saved.preset);
            setDrafts((current) => ({ ...current, [saved.preset]: saved.settings }));
            if (saved.targetBytes !== undefined) setTargetBytes(saved.targetBytes);
          },
        }
      : undefined;
  const modified =
    (preset === 'size' && targetBytes !== defaultTargetBytes) ||
    renderSettings.frameRate !== 0 ||
    renderSettings.codec !== undefined ||
    renderSettings.format !== undefined ||
    renderSettings.quality !== undefined ||
    (renderSettings.resolution !== undefined && renderSettings.resolution !== 'SOURCE') ||
    (!!renderSettings.detailEnhancement && renderSettings.detailEnhancement !== 'off');
  const reset = () => {
    setRenderSettings(initialSettings);
    if (preset === 'size') setTargetBytes(defaultTargetBytes);
  };
  return {
    renderSettings,
    setRenderSettings,
    render,
    presetControls: { preset, setPreset, modified, reset, targetBytes, setTargetBytes, library },
  };
}

/** Session-local settings and latest-profile capability probe; stale probe results never enable export. */
export function useReviewExportSettings(
  source: ReviewMediaIndex | null,
  advanced: QuickEditAdvancedState,
  client?: import('./export-contract').VideoClient,
  facts?: ReturnType<typeof reviewExportFacts>
) {
  const draft = usePresetDraft(advanced.ui.mode === 'advanced', !client);
  const { renderSettings, render } = draft;
  const preferred = useMemo(
    () => (facts && render ? projectExportChoice(facts, renderSettings, render) : null),
    [facts, renderSettings, render]
  );
  const settings = preferred?.renderSettings ?? renderSettings;
  const [probe, setProbe] = useState<{
    source: ReviewMediaIndex | null;
    key: string;
    codecs: NonNullable<ReviewMediaIndex['outputCodecs']>;
  } | null>(null);
  const profile = useMemo(
    () =>
      source
        ? resolveReviewOutputProfile(facts?.index ?? source, facts?.advanced ?? advanced, settings)
        : null,
    [source, advanced, settings, facts]
  );
  const enabled = !!source && !!render && !preferred?.budgetTooSmall;
  const width = profile?.width ?? 0;
  const height = profile?.height ?? 0;
  const bitrate = profile?.bitrate ?? 0;
  const fps = profile?.fps ?? 30;
  const av1Quality = settings.quality ?? 'HIGH';
  const variableOnly = !!profile?.variableOnly;
  const key = JSON.stringify([width, height, bitrate, fps, av1Quality, variableOnly, render]);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const dimensions = {
      width,
      height,
      bitrate,
      fps,
      av1Quality,
      ...(variableOnly ? { variableOnly: true } : {}),
    };
    const probing = client
      ? client.call<NonNullable<ReviewMediaIndex['outputCodecs']>>({
          kind: 'video-query',
          input: { action: 'codecs', settings: renderSettings, render },
        })
      : Promise.all([
          supportedReviewVideoCodecs('mp4', dimensions),
          supportedReviewVideoCodecs('webm', dimensions),
        ]).then(([mp4, webm]) => ({ mp4, webm }));
    void probing
      .then(({ mp4, webm }) => {
        if (current) setProbe({ source, key, codecs: { mp4, webm } });
      })
      .catch(() => {
        if (current) setProbe({ source, key, codecs: { mp4: [], webm: [] } });
      });
    return () => {
      current = false;
    };
  }, [
    source,
    enabled,
    width,
    height,
    bitrate,
    fps,
    av1Quality,
    variableOnly,
    key,
    client,
    renderSettings,
    render,
  ]);
  const index = useMemo(
    () =>
      source && enabled
        ? {
            ...source,
            outputCodecs:
              probe?.source === source && probe.key === key ? probe.codecs : { mp4: [], webm: [] },
          }
        : source,
    [source, enabled, probe, key]
  );
  const checkingCodecs = enabled && !(probe?.source === source && probe.key === key);
  return { index, ...draft, checkingCodecs };
}
