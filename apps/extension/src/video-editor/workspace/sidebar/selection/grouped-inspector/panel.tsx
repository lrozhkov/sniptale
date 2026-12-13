import './panel.css';
import { InspectorDetails } from '../shared/details';
import { useWorkspacePreference } from '../../../../runtime/controller/workspace-preferences';
import { useInspectorSectionMemory } from './presentation';
import { useEffect, useRef, useState } from 'react';
import {
  MessageSquare,
  Ellipsis,
  Volume2,
  Stamp,
  Keyboard,
  Rotate3D,
  Focus,
  Grid3X3,
  CaseSensitive,
  Shapes,
  Settings2,
  AudioLines,
  Clock3,
  Frame,
  Info,
  Move,
  Paintbrush,
  Scan,
  Sparkles,
  Video,
  Waves,
  Type,
  History,
  SlidersHorizontal,
  Blend,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { WorkspaceInspectorTabs } from '../../../../../ui/workspace-inspector-categories';
import { translate } from '../../../../../platform/i18n';
import { InspectorGroupSection } from './section';
import { useInspectorGroupFocusIntent } from './focus';
import { resolveVisibleInspectorGroups } from './visibility';
import type { InspectorGroupDefinition, InspectorSectionSemantic } from './types';

const SECTION_ICONS: Readonly<Record<InspectorSectionSemantic, LucideIcon>> = {
  actions: Ellipsis,
  'source-audio': Volume2,
  comments: MessageSquare,
  watermark: Stamp,
  perspective: Rotate3D,
  depth: Focus,
  typography: CaseSensitive,
  geometry: Shapes,
  processing: SlidersHorizontal,
  advanced: Settings2,
  info: Info,
  timing: Clock3,
  placement: Move,
  framing: Frame,
  audio: AudioLines,
  canvas: Scan,
  grid: Grid3X3,
  background: Paintbrush,
  appearance: Paintbrush,
  camera: Video,
  animation: Waves,
  tracking: Scan,
  effects: Sparkles,
  content: Type,
  keyboard: Keyboard,
  history: History,
  track: SlidersHorizontal,
  transition: Blend,
};

export function InspectorGroupedPanel<TId extends string>(props: {
  groups: readonly InspectorGroupDefinition<TId>[];
}) {
  const groups = resolveVisibleInspectorGroups(props.groups);
  const parameterGroups = groups.filter(
    (group) => group.semantic !== 'info' && group.semantic !== 'actions' && group.id !== 'actions'
  );
  const [presentation] = useWorkspacePreference('inspectorPresentation');
  const memory = useInspectorSectionMemory();
  const consumeReturn = memory.consumeReturn;
  const defaultId =
    groups.find((group) => group.id === memory.remembered)?.id ??
    groups.find((group) => group.defaultActive && group.semantic !== 'info')?.id ??
    groups.find((group) => group.semantic !== 'info')?.id ??
    groups[0]?.id;
  const surface = useRef<HTMLDivElement>(null);
  const consumedIntent = useRef<string | null>(null);
  const explicitFocusIntent = useInspectorGroupFocusIntent();
  const focusIntent = explicitFocusIntent ?? memory.returnFocusIntent;
  const [request, setRequest] = useState<{ id: TId; token: number }>();
  const requestedGroup = groups.find((group) => group.id === focusIntent?.groupId);

  useEffect(() => {
    if (!focusIntent || !requestedGroup || consumedIntent.current === focusIntent.token) return;
    consumedIntent.current = focusIntent.token;
    if (!explicitFocusIntent) consumeReturn();
    setRequest((previous) => ({ id: requestedGroup.id, token: (previous?.token ?? 0) + 1 }));
    const button = [
      ...(surface.current?.querySelectorAll<HTMLButtonElement>('nav button') ?? []),
    ].find((candidate) => candidate.getAttribute('aria-label') === requestedGroup.label);
    if (presentation === 'all') {
      const section = [
        ...(surface.current?.querySelectorAll<HTMLElement>('[data-section]') ?? []),
      ].find((node) => node.dataset['section'] === requestedGroup.id);
      section?.querySelector('details')?.setAttribute('open', '');
      section?.scrollIntoView({ block: 'nearest' });
      section?.focus({ preventScroll: true });
    } else button?.focus();
  }, [focusIntent, requestedGroup, presentation, explicitFocusIntent, consumeReturn]);

  if (!defaultId) return null;
  if (groups.length === 1) {
    const group = groups[0]!;
    const Icon = group.icon ?? SECTION_ICONS[group.semantic];
    return (
      <div ref={surface} data-ui="video-editor.inspector.sections" data-section={group.id}>
        <h3 data-ui="video-editor.inspector.section-heading" className="flex items-center gap-2">
          <Icon size={16} aria-hidden="true" />
          <span>{group.label}</span>
        </h3>
        <InspectorGroupSection groupId={group.id} meta={group.meta}>
          {group.content}
        </InspectorGroupSection>
      </div>
    );
  }
  if (presentation === 'all')
    return (
      <div
        ref={surface}
        data-ui="video-editor.inspector.sections"
        data-presentation="all"
        data-layout={parameterGroups.length > 1 ? 'two' : 'single'}
        className="video-editor-inspector-all-groups"
      >
        {groups.map((group) => {
          const Icon = group.icon ?? SECTION_ICONS[group.semantic];
          return (
            <section
              key={group.id}
              data-section={group.id}
              tabIndex={-1}
              aria-label={group.label}
              className="py-3 first:pt-0 last:pb-0 focus:outline-none"
            >
              <InspectorDetails
                preferenceId={`section:${group.id}`}
                level="section"
                label={group.label}
                icon={Icon}
                initiallyOpen
              >
                <InspectorGroupSection groupId={group.id} meta={group.meta}>
                  {group.content}
                </InspectorGroupSection>
              </InspectorDetails>
            </section>
          );
        })}
      </div>
    );
  return (
    <div ref={surface} data-ui="video-editor.inspector.sections">
      <WorkspaceInspectorTabs
        dataUi="video-editor.inspector.categories"
        key={memory.family}
        onSectionChange={memory.remember}
        ariaLabel={translate('videoEditor.sidebar.projectInspector')}
        initialSection={defaultId}
        {...(request ? { activeSectionRequest: request } : {})}
        sections={groups.map((group) => ({
          id: group.id,
          label: group.label,
          icon: group.icon ?? SECTION_ICONS[group.semantic],
        }))}
        renderSection={(id) => {
          const group = groups.find((candidate) => candidate.id === id);
          return group ? (
            <div key={id} data-section={id}>
              <InspectorGroupSection groupId={group.id} meta={group.meta}>
                {group.content}
              </InspectorGroupSection>
            </div>
          ) : null;
        }}
      />
    </div>
  );
}
