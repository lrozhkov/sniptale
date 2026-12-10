import { useCallback, useEffect, useRef } from 'react';
import { refreshManagedAICatalogs } from '../../../../../../../workflows/ai-settings/query';

import type { AiProvidersDataState } from '../data-state';
import { applyLoadedAiProvidersRuntimeData } from './apply-loaded-data';
import { reportAiProvidersLoaderError } from './error-handling';
import { loadAiProvidersRuntimeData } from './runtime-data';

async function reloadAiProvidersRuntimeData(
  props: {
    setChromeAiEnabled: AiProvidersDataState['setChromeAiEnabled'];
    setIsLoading: AiProvidersDataState['setIsLoading'];
    setLoadError?: AiProvidersDataState['setLoadError'];
    setModels: AiProvidersDataState['setModels'];
    setProviders: AiProvidersDataState['setProviders'];
    setSelectionState: AiProvidersDataState['setSelectionState'];
  },
  isCurrent: () => boolean
) {
  props.setIsLoading(true);
  props.setLoadError?.(null);

  try {
    const loaded = await loadAiProvidersRuntimeData();
    if (isCurrent()) applyLoadedAiProvidersRuntimeData(props, loaded);
  } catch (error) {
    if (isCurrent()) {
      const message = reportAiProvidersLoaderError(error);
      props.setLoadError?.(message);
    }
    throw error;
  } finally {
    if (isCurrent()) props.setIsLoading(false);
  }
}

export function useAiProvidersLoader(props: AiProvidersDataState) {
  const {
    setChromeAiEnabled,
    setIsLoading,
    setLoadError,
    setModels,
    setProviders,
    setSelectionState,
  } = props;

  const generation = useRef(0);
  const reloadData = useCallback(async () => {
    const current = ++generation.current;
    await reloadAiProvidersRuntimeData(
      {
        setChromeAiEnabled,
        setIsLoading,
        ...(setLoadError === undefined ? {} : { setLoadError }),
        setModels,
        setProviders,
        setSelectionState,
      },
      () => current === generation.current
    );
  }, [setIsLoading, setLoadError, setModels, setProviders, setChromeAiEnabled, setSelectionState]);

  useEffect(() => {
    let active = true;
    const current = generation.current + 1;
    void reloadData()
      .then(async () => {
        if (!active || current !== generation.current) return;
        await refreshManagedAICatalogs();
        if (active && current === generation.current) await reloadData();
      })
      .catch(() => undefined);
    return () => {
      active = false;
      generation.current += 1;
    };
  }, [reloadData]);

  return { reloadData };
}
