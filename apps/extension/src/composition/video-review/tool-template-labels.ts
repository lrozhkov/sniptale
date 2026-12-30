import type { TemplateTool } from '../../features/video/review/templates/contract';
import type { TemplateOutcome } from '../../features/video/review/templates/plan';
import { translate, type TranslationDictionary } from '../../platform/i18n';

type Labels = TranslationDictionary['toolTemplates'];
export const label = (id: Exclude<keyof Labels, 'tool' | 'title' | 'group' | 'outcome'>) =>
  translate(`toolTemplates.${id}`);
export const toolLabel = (tool: TemplateTool) => translate(`toolTemplates.tool.${tool}`);
export const toolTitle = (tool: TemplateTool) => translate(`toolTemplates.title.${tool}`);
export const outcomeLabel = (outcome: TemplateOutcome) =>
  translate(`toolTemplates.outcome.${outcome}`);

const groups: Record<keyof Labels['group'], true> = {
  font: true,
  paint: true,
  motion: true,
  position: true,
  blend: true,
  stroke: true,
  tempo: true,
  effects: true,
  denoise: true,
  pitch: true,
  bypass: true,
  background: true,
  windowHeader: true,
  sourceFilters: true,
  enter: true,
  exit: true,
  scale: true,
  perspective: true,
  depthOfField: true,
  motionBlur: true,
  follow: true,
  spatialMotion: true,
  cursorComposition: true,
  appearance: true,
  shadow: true,
  style: true,
  layout: true,
  image: true,
};

function knownGroup(id: string): id is keyof typeof groups {
  return Object.hasOwn(groups, id);
}

export const groupLabel = (id: string) =>
  knownGroup(id) ? translate(`toolTemplates.group.${id}`) : id;
export const countLabel = (id: 'items' | 'count' | 'applyCount', count: number, total = 0) =>
  label(id).replace('{count}', String(count)).replace('{total}', String(total));
