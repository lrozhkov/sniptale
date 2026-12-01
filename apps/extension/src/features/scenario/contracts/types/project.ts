import type { GuideImageBlock } from '@sniptale/runtime-contracts/scenario/types/guide';
import type {
  ScenarioCaptureSourceKind,
  ScenarioCaptureSurface,
} from '@sniptale/runtime-contracts/scenario/types/base';
import type {
  ScenarioCaptureMetadata,
  ScenarioPageDescriptor,
  ScenarioPoint,
  ScenarioTargetDescriptor,
} from '@sniptale/runtime-contracts/scenario/types/geometry';

export interface ScenarioProjectSummary {
  purpose?: 'step-template' | undefined;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  tags?: string[];
  lifecycle?: import('../../../../contracts/settings/library-lifecycle').LibraryLifecycle;
  workspaceRevision?: number;
  availability: 'available' | 'unsupported' | 'invalid';
}

/** Library metadata that can precede committed document validation. */
export type ScenarioCatalogueSummary = Omit<ScenarioProjectSummary, 'availability'> & {
  availability: ScenarioProjectSummary['availability'] | 'pending';
};

export interface ScenarioRecentStep {
  id: string;
  metadata?: {
    captureMetadata: ScenarioCaptureMetadata;
    captureSurface: ScenarioCaptureSurface;
    cursorPoint: ScenarioPoint | null;
    interactionPoint: ScenarioPoint | null;
    page: ScenarioPageDescriptor;
    sourceKind: ScenarioCaptureSourceKind;
    target: ScenarioTargetDescriptor | null;
  };
  /** Document item index used as the drag/drop destination. */
  position: number;
  /** Resolved display label; null hides numbering without changing document position. */
  numberLabel: string | null;
  previewDataUrl: string;
  title: string;
}

/** Read-only library projection; image bytes are acquired by the visible preview owner. */
export interface ScenarioPreviewStep {
  id: string;
  title: string;
  position: number;
  numberLabel: string | null;
  images: Pick<
    GuideImageBlock,
    'id' | 'assetId' | 'alt' | 'caption' | 'captionAlignment' | 'frame' | 'fit' | 'contentTransform'
  >[];
}
