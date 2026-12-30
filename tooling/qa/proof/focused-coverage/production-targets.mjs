import fs from 'node:fs';
import path from 'node:path';

import { fromRelativePath } from '../../analysis/repository/shared-paths.mjs';
import { PRODUCT_SOURCE_ROOTS } from '../../policy/quality/quality.config.mjs';
import { isCoverageExcluded, isCoverageTargetFile } from '../coverage/test-coverage/registry.mjs';

const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

const THEME_RESOURCES = new Set([
  'packages/ui/src/styles/design-tokens.css',
  'apps/extension/src/composition/library-preview/video-player.css',
  'apps/extension/src/composition/video-review/structure.css',
  'apps/extension/src/settings/shell/page/interface.css',
  'apps/extension/src/ui/color-selector/picker.css',
  'packages/ui/src/default-colors/constants.ts',
  'apps/extension/public/popup-theme-paint.js',
]);

// These exact inputs have readers but no code coverage target. Never bypass the registry.
export function isThemeResource(file) {
  return THEME_RESOURCES.has(file) && (!isCoverageTargetFile(file) || isCoverageExcluded(file));
}

let productionFileCache = null;

function createMappingViolation(rule, file, message) {
  return { file, message, rule };
}

function collectProductionFiles(dir) {
  const files = [];
  if (!fs.existsSync(fromRelativePath(dir))) {
    return files;
  }

  for (const entry of fs.readdirSync(fromRelativePath(dir), { withFileTypes: true })) {
    const relativePath = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...collectProductionFiles(relativePath));
    } else if (entry.isFile() && /\.(?:ts|tsx|js|jsx|mjs|cjs)$/u.test(entry.name)) {
      files.push(relativePath);
    }
  }

  return files;
}

function getProductionFiles() {
  productionFileCache ??= PRODUCT_SOURCE_ROOTS.flatMap((root) => collectProductionFiles(root));
  return productionFileCache;
}

function hasProductionPrefixMatch(productionPrefix) {
  return getProductionFiles().some(
    (file) =>
      file.startsWith(productionPrefix) &&
      !TEST_FILE_PATTERN.test(file) &&
      isCoverageTargetFile(file) &&
      !isCoverageExcluded(file)
  );
}

function hasAnyProductionPrefixMatch(productionPrefix) {
  return getProductionFiles().some((file) => file.startsWith(productionPrefix));
}

function collectProductionFileViolations(mapping) {
  if (mapping.productionFile == null) return [];
  if (mapping.productionFile != null && !fs.existsSync(fromRelativePath(mapping.productionFile))) {
    if (mapping.allowMissingProductionTarget) {
      return [];
    }
    return [
      createMappingViolation(
        'focused-coverage-owner-mapping-missing-production-file',
        mapping.productionFile,
        'Mapped owner production file does not exist.'
      ),
    ];
  }

  if (mapping.productionFile != null && isCoverageExcluded(mapping.productionFile)) {
    return [
      createMappingViolation(
        'focused-coverage-owner-mapping-excluded-production-file',
        mapping.productionFile,
        'Mapped owner production file is excluded by the coverage registry.'
      ),
    ];
  }

  if (mapping.productionFile != null && !isCoverageTargetFile(mapping.productionFile)) {
    return [
      createMappingViolation(
        'focused-coverage-owner-mapping-non-coverage-production-file',
        mapping.productionFile,
        'Mapped owner production file is not a coverage registry target.'
      ),
    ];
  }

  return [];
}

function collectProductionPrefixViolations(mapping) {
  if (mapping.productionPrefix != null && !hasProductionPrefixMatch(mapping.productionPrefix)) {
    if (
      mapping.allowMissingProductionTarget &&
      !hasAnyProductionPrefixMatch(mapping.productionPrefix)
    ) {
      return [];
    }
    return [
      createMappingViolation(
        'focused-coverage-owner-mapping-empty-production-prefix',
        mapping.productionPrefix,
        'Mapped owner production prefix does not match any non-excluded coverage target.'
      ),
    ];
  }

  return [];
}

function collectProductionDataViolations(mapping) {
  const files = mapping.productionDataFiles;
  if (files == null) return [];
  if (!Array.isArray(files) || files.length === 0 || new Set(files).size !== files.length) {
    return [
      createMappingViolation(
        'focused-coverage-owner-mapping-data-files',
        '<unknown>',
        'Mapped data files must form a nonempty array of unique exact resource paths.'
      ),
    ];
  }
  return files.flatMap((file) => {
    if (
      typeof file !== 'string' ||
      (!file.endsWith('.json') && !isThemeResource(file)) ||
      file.includes('\\') ||
      /[?*[\]{}]/u.test(file) ||
      path.posix.isAbsolute(file) ||
      path.posix.normalize(file) !== file ||
      file.startsWith('../')
    ) {
      return [
        createMappingViolation(
          'focused-coverage-owner-mapping-data-path',
          typeof file === 'string' ? file : '<unknown>',
          'Mapped data requires an exact repository-relative JSON path or a registered theme resource.'
        ),
      ];
    }
    const absolute = fromRelativePath(file);
    return fs.existsSync(absolute) && fs.statSync(absolute).isFile()
      ? []
      : [
          createMappingViolation(
            'focused-coverage-owner-mapping-missing-data-file',
            file,
            'Mapped data file does not exist.'
          ),
        ];
  });
}

export function collectMappingProductionTargetViolations(mapping) {
  return [
    ...collectProductionFileViolations(mapping),
    ...collectProductionPrefixViolations(mapping),
    ...collectProductionDataViolations(mapping),
  ];
}
