import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { listBuiltInAudioPresets } from '../../features/video/audio/effects/presets';
import {
  REVIEW_TEXT_TEMPLATE_IDS,
  reviewBuiltinTextTemplates,
} from '../../features/video/review/annotation-effects/text-templates';
import { audioSnapshot } from '../../features/video/review/templates/audio';
import type {
  TemplateSnapshot,
  TemplateTarget,
  TemplateTool,
} from '../../features/video/review/templates/contract';
import {
  matchingTemplate,
  planTemplate,
  quickTemplates,
} from '../../features/video/review/templates/plan';
import { templateGroups } from '../../features/video/review/templates/registry';
import { textSnapshot } from '../../features/video/review/templates/text';
import type { QuickEditUiState } from '../../features/video/review/advanced/types';
import type { ReviewDocument } from '../../features/video/review/types';
import { translate, useAppLocale, type AppLocale } from '../../platform/i18n';
import { useToolTemplateCatalog, type SavedToolTemplate } from './tool-template-catalog';
import {
  commitTemplate,
  type TemplateCommands,
  type TemplateCommitResult,
} from './tool-template-commit';
import { label, toolLabel } from './tool-template-labels';
import {
  resolveTemplateSelection,
  type TemplateSelection,
  type ResolvedTemplates,
} from './tool-template-selection';
import type { TemplatePreview } from './tool-template-preview';
import type { ReviewAudioAuditionSource } from './audio-preset-drawer';

export interface TemplateOption {
  id: string;
  name: string;
  snapshot: TemplateSnapshot;
  record?: SavedToolTemplate;
  optional?: readonly string[] | undefined;
}

type TemplateMode = 'library' | 'paste' | 'others' | 'save' | 'quick' | 'update' | 'delete';
interface TemplateDraft {
  mode: TemplateMode;
  tool: TemplateTool;
  option?: TemplateOption | undefined;
  previous?: SavedToolTemplate | undefined;
  library?: Pick<TemplateDraft, 'keys' | 'excluded' | 'before'> | undefined;
  keys: string[];
  excluded: ReadonlySet<string>;
  name: string;
  before: boolean;
}

interface TemplateMemory {
  copy?: TemplateOption;
  choices: Map<string, string>;
  favorites: Map<TemplateTool, Set<string>>;
}

export function createTemplateMemory(): TemplateMemory {
  return { choices: new Map(), favorites: new Map() };
}

export interface TemplateControllerProps {
  memory: TemplateMemory;
  scope: string;
  selection: TemplateSelection;
  resolved: ResolvedTemplates;
  basis: ReviewDocument;
  ui: QuickEditUiState;
  commands: TemplateCommands;
  busy: boolean;
  onPreview?: ((draft: TemplatePreview | null) => void) | undefined;
  onMessage(message: string): void;
  original: ReviewAudioAuditionSource | undefined;
  readCurrentContent?: (() => ReviewDocument['advancedContent']) | undefined;
}

function builtins(tool: TemplateTool | null, locale: AppLocale): TemplateOption[] {
  if (tool === 'text')
    return REVIEW_TEXT_TEMPLATE_IDS.map((id) => ({
      id,
      name: translate(`gallery.videoReview.annotationTextTemplate_${id}`, locale),
      snapshot: textSnapshot(reviewBuiltinTextTemplates[id]),
    }));
  if (tool === 'audio')
    return listBuiltInAudioPresets().map(({ id, preset }) => ({
      id: 'builtin:' + id,
      name: translate(`audioProcessing.presets.${id}`, locale),
      snapshot: audioSnapshot(preset),
    }));
  return [];
}

function capture(target: TemplateTarget): TemplateOption {
  return {
    id: '',
    name: toolLabel(target.tool),
    snapshot: structuredClone(target.snapshot),
    optional: target.optional,
  };
}

function included(option: TemplateOption) {
  return Object.keys(option.snapshot.groups).filter((key) => !option.optional?.includes(key));
}

export function useToolTemplates(props: TemplateControllerProps) {
  const { resolved, memory, ui, scope } = props;
  const { content, selected, byTool, single, others } = resolved;
  const [branch, setBranch] = useState<TemplateTool | null>(null);
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  const [error, setError] = useState<'stale' | 'font' | 'failed' | 'conflict' | 'write' | null>(
    null
  );
  const [pending, setPending] = useState(false);
  const [revision, refresh] = useState(0);
  const active = useRef(false);
  const running = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const reset = useCallback(() => setBranch(null), []);
  const readTargets = () => {
    const current = props.readCurrentContent?.();
    if (!current || current === resolved.basis.advancedContent) return resolved;
    return resolveTemplateSelection(
      props.selection,
      { ...props.basis, advancedContent: current },
      props.commands.session.getSnapshot().snapshot.workspace.effectSnapshots
    );
  };
  const readSource = () => {
    const source = readTargets().single;
    return source?.tool === single?.tool ? source : undefined;
  };
  const tool = draft?.tool ?? branch ?? (byTool.size === 1 ? [...byTool.keys()][0]! : null);
  const catalog = useToolTemplateCatalog(tool);
  const locale = useAppLocale();
  const options = useMemo<TemplateOption[]>(
    () => [...builtins(tool, locale), ...catalog.records.map((record) => ({ ...record, record }))],
    [catalog.records, tool, locale]
  );
  const enabled = useMemo(
    () => options.filter((item) => !catalog.disabledAudioIds.includes(item.id)),
    [options, catalog.disabledAudioIds]
  );
  const favorites = (tool && memory.favorites.get(tool)) || new Set<string>();
  const choiceKey = JSON.stringify([scope, tool]);
  const chosen = memory.choices.get(choiceKey);
  const matches = useMemo(
    () => (tool ? matchingTemplate(content, byTool.get(tool) ?? [], enabled, chosen) : undefined),
    [tool, byTool, content, enabled, chosen]
  );
  const current = enabled.find((option) => option.id === matches);
  const quick = quickTemplates(enabled, matches, favorites);
  const copy = memory.copy && byTool.has(memory.copy.snapshot.tool) ? memory.copy : undefined;
  const recipients = draft?.mode === 'others' ? others : selected;
  const snapshot = useMemo(
    () => (draft?.option ? templateGroups(draft.option.snapshot, draft.keys) : null),
    [draft?.option, draft?.keys]
  );
  const plan = useMemo(
    () => planTemplate(content, ui, recipients, snapshot, draft?.excluded ?? new Set()),
    [content, ui, recipients, snapshot, draft?.excluded]
  );
  const busy = props.busy || pending || catalog.busy;
  const dismiss = () => {
    setDraft(null);
    setError(null);
    reset();
  };
  const cancel = () => {
    if (busy) return;
    if (!draft?.library || !draft.previous) {
      dismiss();
      return;
    }
    const { library, previous } = draft;
    const option = enabled.find(
      (item) => item.id === previous.id && item.record?.revision === previous.revision
    );
    setDraft({
      mode: 'library',
      tool: draft.tool,
      option,
      keys: option ? library.keys : [],
      excluded: library.excluded,
      before: library.before,
      name: '',
    });
    setError(null);
  };
  const patch = (change: Partial<TemplateDraft>) => {
    setDraft((value) => value && { ...value, ...change });
    setError(null);
  };
  const open = (mode: TemplateMode, source?: TemplateOption, previous?: SavedToolTemplate) => {
    const useSource = mode === 'save' || mode === 'others' || mode === 'update';
    const target = useSource ? readSource() : undefined;
    if (useSource && !target) return;
    const option = target ? capture(target) : source;
    const owner = option?.snapshot.tool ?? tool;
    if (!owner) return;
    const keys =
      option && previous && mode === 'update'
        ? Object.keys(previous.snapshot.groups).filter((key) =>
            Object.hasOwn(option.snapshot.groups, key)
          )
        : option
          ? included(option)
          : [];
    setDraft({
      mode,
      option,
      tool: owner,
      previous,
      library:
        previous && draft?.mode === 'library'
          ? { keys: draft.keys, excluded: draft.excluded, before: draft.before }
          : undefined,
      before: false,
      keys,
      name: previous?.name ?? '',
      excluded: mode === 'others' ? new Set(others.map(({ key }) => key)) : new Set(),
    });
    reset();
    setError(null);
  };
  const submit = async (
    option: TemplateOption,
    value: TemplateSnapshot,
    excluded: ReadonlySet<string>,
    direct: boolean
  ) => {
    if (running.current || busy) return;
    const targets = direct ? readTargets() : resolved;
    const forecast = direct
      ? planTemplate(targets.content, ui, targets.selected, value, excluded)
      : plan;
    const remember = () => {
      if (option.id) memory.choices.set(choiceKey, option.id);
      refresh((n) => n + 1);
    };
    if (direct && !forecast.changes) {
      if (forecast.rows[0]?.outcome === 'same') remember();
      else open('quick', option);
      return;
    }
    running.current = true;
    setPending(true);
    let result: TemplateCommitResult;
    try {
      result = await commitTemplate(
        props.commands,
        {
          basis: targets.basis,
          ui,
          selection: props.selection,
          snapshot: value,
          excluded,
          others: !direct && draft?.mode === 'others',
          forecast,
        },
        () => active.current
      );
    } finally {
      running.current = false;
      if (active.current) setPending(false);
    }
    if (!active.current) return;
    if (result === 'changed' || result === 'same') {
      remember();
      dismiss();
    } else {
      if (direct) open('quick', option);
      setError(result);
    }
  };
  const save = async (asNew = false) => {
    if (busy || running.current || !draft) return;
    const previous = draft.previous;
    const remove = draft.mode === 'delete';
    if (!remove && (!snapshot || !draft.name.trim())) return;
    running.current = true;
    try {
      const name = draft.name.trim();
      const result =
        remove && previous
          ? await catalog.remove(previous)
          : previous && !asNew
            ? await catalog.update(previous, name, snapshot!)
            : await catalog.create(name, snapshot!);
      if (!active.current) return;
      if (result === 'saved') {
        if (previous) open('library');
        else dismiss();
      } else setError(result === 'conflict' ? 'conflict' : 'write');
    } finally {
      running.current = false;
    }
  };
  return {
    ...props,
    busy,
    draft,
    patch,
    catalog,
    options,
    open,
    current,
    quick,
    copy,
    tool,
    branch,
    setBranch,
    reset,
    favorites,
    cancel,
    dismiss,
    error,
    save,
    plan,
    snapshot,
    blocked: !!draft?.option && catalog.disabledAudioIds.includes(draft.option.id),
    setError,
    choose(option: TemplateOption) {
      if (busy) return;
      if (single) void submit(option, option.snapshot, new Set(), true);
      else open('quick', option);
    },
    apply() {
      if (draft?.option && snapshot && plan.changes)
        void submit(draft.option, snapshot, draft.excluded, false);
    },
    duplicate() {
      const source = readSource();
      if (!source) return;
      memory.copy = capture(source);
      refresh(revision + 1);
      props.onMessage(label('copied'));
    },
    favorite(id: string) {
      if (!tool) return;
      const next = new Set(favorites);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      memory.favorites.set(tool, next);
      refresh(revision + 1);
    },
  };
}

export type TemplateController = ReturnType<typeof useToolTemplates>;
