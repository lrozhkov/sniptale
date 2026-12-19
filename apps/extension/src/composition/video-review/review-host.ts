import { createContext, type ComponentType } from 'react';
import type { ReviewAgent } from './review-agent';
import type { LoadedReview } from './use-session';
import type { ReviewAudioAsset } from './review-resources';
import type { useReviewExport } from './use-export';

/** Only the mounted editor can report whether commands may interrupt a local edit. */
export type BindReviewAgent = (
  session: LoadedReview['session'],
  available: () => boolean,
  current: () => {
    resource: LoadedReview;
    exporter: Pick<
      ReturnType<typeof useReviewExport>,
      'index' | 'renderSettings' | 'checkingCodecs'
    >;
    audioAssets: ReadonlyMap<string, ReviewAudioAsset>;
  },
  agent: ReviewAgent
) => () => void;

export type OpenMontage = (
  source: Pick<
    LoadedReview['snapshot']['workspace'],
    'aggregateId' | 'revision' | 'createdAt' | 'sourceAssetId'
  > & { original?: NonNullable<LoadedReview['original']> }
) => Promise<void>;

/** Actions supplied by the containing page, independent of the selected project. */
export const ReviewHostContext = createContext<{
  openResult?(mediaId: string): Promise<void>;
  openMontage?: OpenMontage;
  SettingsButton?: ComponentType<{ className?: string }>;
  openDeliveryLog?(): void;
  bindAgent?: BindReviewAgent;
  managed?: boolean;
}>({});
