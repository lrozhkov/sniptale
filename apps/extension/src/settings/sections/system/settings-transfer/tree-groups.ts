import type { SettingsTransferTreeNode } from '../../../../contracts/settings-transfer';
import type { TranslationKey } from '../../../../platform/i18n';

export type TransferDisplayTreeNode =
  | {
      kind: 'group';
      id: string;
      parentId: string | null;
      labelKey: TranslationKey;
      children: TransferDisplayTreeNode[];
    }
  | {
      kind: 'transfer';
      id: string;
      parentId: string | null;
      node: SettingsTransferTreeNode;
      children: TransferDisplayTreeNode[];
    };

type TransferNavSectionSpec = {
  id: string;
  labelKey: TranslationKey;
  domainIds: readonly string[];
};

type TransferNavEntrySpec =
  | { kind: 'domain'; domainId: string }
  | { kind: 'section'; section: TransferNavSectionSpec };

type TransferNavGroupSpec = {
  id: string;
  labelKey: TranslationKey;
  entries: readonly TransferNavEntrySpec[];
};

const TRANSFER_NAV_GROUPS: readonly TransferNavGroupSpec[] = [
  {
    id: 'general',
    labelKey: 'settings.navigation.groups.general',
    entries: [{ kind: 'domain', domainId: 'interface.preferences' }],
  },
  {
    id: 'captureSaving',
    labelKey: 'settings.navigation.groups.captureSaving',
    entries: [
      { kind: 'domain', domainId: 'capture.quick-actions' },
      { kind: 'domain', domainId: 'capture.after-capture' },
      { kind: 'domain', domainId: 'capture.viewport-presets' },
      {
        kind: 'section',
        section: {
          id: 'media-quality',
          labelKey: 'settings.navigation.mediaQuality',
          domainIds: ['capture.image', 'capture.pages', 'capture.video'],
        },
      },
      {
        kind: 'section',
        section: {
          id: 'saving',
          labelKey: 'settings.navigation.saving',
          domainIds: ['capture.saving', 'capture.retention'],
        },
      },
    ],
  },
  {
    id: 'stylesTemplates',
    labelKey: 'settings.navigation.groups.stylesTemplates',
    entries: [
      {
        kind: 'section',
        section: {
          id: 'annotations',
          labelKey: 'settings.navigation.annotations',
          domainIds: ['styles.borders', 'styles.callouts', 'styles.numbering', 'styles.tags'],
        },
      },
      {
        kind: 'section',
        section: {
          id: 'video-effects',
          labelKey: 'settings.navigation.videoEffects',
          domainIds: ['styles.video-effects', 'styles.audio-effects'],
        },
      },
      {
        kind: 'section',
        section: {
          id: 'editor-resources',
          labelKey: 'settings.navigation.editorResources',
          domainIds: [
            'styles.tool-presets',
            'styles.palettes',
            'styles.surfaces',
            'styles.gradients',
          ],
        },
      },
    ],
  },
  {
    id: 'ai',
    labelKey: 'settings.navigation.groups.ai',
    entries: [
      {
        kind: 'section',
        section: {
          id: 'ai-connections',
          labelKey: 'settings.navigation.aiConnections',
          domainIds: ['ai.providers', 'ai.models', 'ai.chrome'],
        },
      },
      {
        kind: 'section',
        section: {
          id: 'ai-prompts',
          labelKey: 'settings.navigation.aiPrompts',
          domainIds: ['ai.prompts', 'ai.prompt-templates'],
        },
      },
    ],
  },
  {
    id: 'system',
    labelKey: 'settings.navigation.groups.system',
    entries: [
      { kind: 'domain', domainId: 'system.voice' },
      { kind: 'domain', domainId: 'system.native' },
      { kind: 'domain', domainId: 'access.capture-assets' },
    ],
  },
];

function wrapTransferNode(
  node: SettingsTransferTreeNode,
  parentId: string | null
): TransferDisplayTreeNode {
  return {
    kind: 'transfer',
    id: node.id,
    parentId,
    node,
    children: node.children.map((child) => wrapTransferNode(child, node.id)),
  };
}

export function buildTransferDisplayTree(
  nodes: readonly SettingsTransferTreeNode[]
): TransferDisplayTreeNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const consumed = new Set<string>();
  const result: TransferDisplayTreeNode[] = [];

  for (const group of TRANSFER_NAV_GROUPS) {
    const groupId = `nav-group:${group.id}`;
    const groupChildren: TransferDisplayTreeNode[] = [];
    for (const entry of group.entries) {
      if (entry.kind === 'domain') {
        const found = byId.get(entry.domainId);
        if (!found) continue;
        consumed.add(found.id);
        groupChildren.push(wrapTransferNode(found, groupId));
        continue;
      }
      const sectionId = `nav-section:${entry.section.id}`;
      const sectionChildren: TransferDisplayTreeNode[] = [];
      for (const domainId of entry.section.domainIds) {
        const found = byId.get(domainId);
        if (!found) continue;
        consumed.add(found.id);
        sectionChildren.push(wrapTransferNode(found, sectionId));
      }
      if (sectionChildren.length > 0) {
        groupChildren.push({
          kind: 'group',
          id: sectionId,
          parentId: groupId,
          labelKey: entry.section.labelKey,
          children: sectionChildren,
        });
      }
    }
    if (groupChildren.length > 0) {
      result.push({
        kind: 'group',
        id: groupId,
        parentId: null,
        labelKey: group.labelKey,
        children: groupChildren,
      });
    }
  }

  for (const node of nodes) {
    if (!consumed.has(node.id)) {
      result.push(wrapTransferNode(node, null));
    }
  }
  return result;
}
