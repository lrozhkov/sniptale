import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import type { QuickEditTrack } from '../../features/video/review/advanced/types';
import type { TemplateTool } from '../../features/video/review/templates/contract';
import {
  isSourceAppearanceSection,
  type ReviewInspectorNavigation,
  type ReviewInspectorTrackView,
} from './inspector-navigation';
import { prepareTemplateFonts } from './tool-template-commit';
import { ToolTemplateMenu } from './tool-template-menu';
import { ToolTemplatePanel } from './tool-template-panel';
import { resolveTemplateSelection } from './tool-template-selection';
import { useToolTemplates, type TemplateControllerProps } from './use-tool-templates';
import './tool-templates.css';

type Props = Omit<TemplateControllerProps, 'resolved' | 'scope'> & {
  workspace: string;
  effects?: readonly ReviewAnnotationEffectSnapshot[] | undefined;
  shown: ReviewInspectorNavigation['shown'];
  track: QuickEditTrack;
  view: ReviewInspectorTrackView;
  projectView?: ReviewInspectorTrackView | null | undefined;
  projectMenus?: { canvas: HTMLElement | null; watermark: HTMLElement | null };
  styleLane?: boolean;
  sequenceItem: boolean;
};

function trackTool(
  { shown, track, styleLane, basis }: Props,
  section: string | undefined
): TemplateTool | undefined {
  if (shown === 'preview') {
    if (section === 'watermark') return 'watermark';
    if (section === 'canvas') return 'background';
    return;
  }
  if (shown === 'speech') return 'audio';
  if (shown === 'text') return 'captions';
  if (shown !== 'track' && shown !== 'scene') return;
  if (track === 'originalAudio' || track === 'voiceover' || track === 'music') return 'audio';
  if (track === 'text') return 'captions';
  if (track === 'cursorMotion') return 'cursor';
  if (track === 'webcam') return 'webcam';
  if (track === 'source' && shown === 'track' && basis.sequence)
    return styleLane ? 'source-style' : undefined;
  if (track === 'source' && section !== 'track-timing')
    return section === 'watermark'
      ? 'watermark'
      : isSourceAppearanceSection(section)
        ? 'source-style'
        : 'background';
}

export function ReviewToolTemplates(props: Props) {
  const { basis, track, shown, selection, sequenceItem } = props;
  const project = shown === 'preview';
  const view = (project && props.projectView) || props.view;
  const section = useSyncExternalStore(view.subscribe, () =>
    view.read(project ? 'source' : track)
  ).section;
  const [all] = useInspectorDisclosure('show-all', false);
  if (props.ui.mode !== 'advanced' || sequenceItem) return null;
  const menu = (sectionId: string | undefined) => {
    const requested = trackTool(props, sectionId);
    const tool = requested === 'source-style' && !basis.sequence ? 'background' : requested;
    if (shown !== 'selected' && !tool) return null;
    const scope = JSON.stringify([props.workspace, shown, track, selection, tool]);
    return (
      <TemplateTargets
        {...props}
        key={scope}
        scope={scope}
        selection={{ ...selection, trackTool: tool }}
      />
    );
  };
  if (all && project && props.projectView) {
    // Keep template preferences and drawer ownership in the inspector across both presentations.
    const { canvas, watermark } = props.projectMenus ?? {};
    return (
      <>
        {canvas && createPortal(menu('canvas'), canvas)}
        {watermark && createPortal(menu('watermark'), watermark)}
      </>
    );
  }
  return menu(all && shown === 'track' ? undefined : section);
}

function TemplateTargets(props: Props & { scope: string }) {
  // The key changes with the selection. Preview renders keep the same recipients and plan.
  const [selection] = useState(props.selection);
  const { basis, effects } = props;
  // Keep the accepted document as the preview identity, but compare the pending field values.
  const content = props.readCurrentContent?.() ?? basis.advancedContent;
  const resolved = useMemo(
    () => resolveTemplateSelection(selection, { ...basis, advancedContent: content }, effects),
    [selection, basis, content, effects]
  );
  if (!resolved.byTool.size) return null;
  return <TemplateControl {...props} selection={selection} resolved={resolved} />;
}

function TemplateControl(props: TemplateControllerProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const owner = useToolTemplates(props);
  const { draft, plan, snapshot, onPreview, basis, blocked, setError, resolved } = owner;
  const previewing =
    !!draft &&
    !draft.before &&
    !blocked &&
    plan.changes > 0 &&
    !['update', 'delete', 'save'].includes(draft.mode) &&
    draft.tool !== 'audio' &&
    (draft.mode !== 'library' ||
      !draft.option?.record ||
      owner.catalog.records.some(
        (record) =>
          record.id === draft.option?.id && record.revision === draft.option?.record?.revision
      ));
  useEffect(() => {
    if (!previewing || !snapshot || !onPreview) return;
    const controller = new AbortController();
    const { signal } = controller;
    void prepareTemplateFonts(snapshot, signal).then(
      () => {
        if (signal.aborted) return;
        try {
          const projection = snapshot.tool === 'source-style' ? resolved.projection : undefined;
          const sequence = projection?.propose(plan.after);
          if (projection && !sequence) {
            setError('failed');
            return;
          }
          onPreview({
            basis,
            after: plan.after,
            tool: snapshot.tool,
            sequence: sequence ?? undefined,
          });
        } catch {
          setError('failed');
        }
      },
      () => {
        if (!signal.aborted) setError('font');
      }
    );
    return () => {
      controller.abort();
      onPreview(null);
    };
  }, [basis, plan.after, snapshot, previewing, onPreview, resolved.projection, setError]);
  return (
    <>
      <ToolTemplateMenu owner={owner} trigger={trigger} />
      {draft && <ToolTemplatePanel owner={owner} trigger={trigger} />}
    </>
  );
}
