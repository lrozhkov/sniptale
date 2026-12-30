import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'postcss';
import ts from 'typescript';

import { collectRecursiveFiles } from '../../../analysis/repository/recursive-files.mjs';
import {
  createTypeScriptSourceFile,
  getNodeLine,
} from '../../../analysis/source/typescript-ast-helpers.mjs';
import { isThemeRole, readThemeContract, variableNames } from './theme-roles.mjs';

const TOKEN_FILE = 'packages/ui/src/styles/design-tokens.css';
const ROOTS = ['apps/extension/src', 'apps/extension/public', 'apps/editor', 'packages/ui/src'];
const OMIT = new Set([
  'node_modules',
  'dist',
  '__tests__',
  'fixtures',
  '__fixtures__',
  '__mocks__',
]);
const FILL = '--sniptale-color-accent-fill';
const LABEL = '--sniptale-color-text-on-accent';

function sources(root) {
  return ROOTS.flatMap((dir) =>
    collectRecursiveFiles(path.join(root, dir), {
      baseDir: root,
      ignoredSegments: OMIT,
      predicate: (file, entry) =>
        entry.isFile() &&
        file !== TOKEN_FILE &&
        /\.(?:[cm]?[jt]sx?|css|svg|html?)$/u.test(file) &&
        !/\.(?:test|spec|d|fixtures)\.[cm]?[jt]sx?$/u.test(file),
    })
  ).sort();
}

function checkStyle(source, file, check, report) {
  const sheet = parse(source, { from: file });
  const local = new Set();
  sheet.walkDecls(/^--/u, (decl) => {
    local.add(decl.prop);
  });
  sheet.walkDecls((decl) => {
    const line = decl.source.start.line;
    for (const name of variableNames(decl.value)) {
      // The inspector stores its row layout under a local --sniptale-color-* name.
      if (decl.prop.startsWith('grid-') && local.has(name)) continue;
      check(name, line);
    }
    if (decl.prop === FILL || decl.prop === LABEL) report(line, 'local override of ' + decl.prop);
    if (!/^background(?:-color)?$/u.test(decl.prop) || decl.value !== 'var(' + FILL + ')') return;
    const foreground = decl.parent.nodes.findLast(
      (node) => node.type === 'decl' && node.prop === 'color'
    );
    if (foreground?.value !== 'var(' + LABEL + ')') report(line, FILL + ' requires ' + LABEL);
  });
}

function checkScript(source, file, check, read) {
  const tree = createTypeScriptSourceFile(file, source);
  function visit(node) {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (node.text.includes('--')) read(node.text, getNodeLine(tree, node));
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ['getPropertyValue', 'setProperty', 'removeProperty'].includes(node.expression.name.text)
    ) {
      const first = node.arguments[0];
      if (first && ts.isStringLiteralLike(first)) check(first.text, getNodeLine(tree, first));
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

function checkSource(source, file, roles, failures) {
  if (!source.includes('--sniptale-') && !source.includes('--sc-text-')) return;
  const report = (line, message) => failures.add(file + ':' + line + ' ' + message);
  const check = (name, line) => {
    if (isThemeRole(name) && !roles.has(name)) report(line, 'unknown theme role ' + name);
  };
  const read = (value, line) => {
    for (const name of variableNames(value)) check(name, line);
    if (
      value.includes('bg-[var(' + FILL + ')]') &&
      !value.includes('text-[color:var(' + LABEL + ')]')
    ) {
      report(line, FILL + ' requires ' + LABEL);
    }
  };
  if (file.endsWith('.css')) return checkStyle(source, file, check, report);
  if (/\.(?:html?|svg)$/u.test(file)) {
    const markup = source.replace(/<!--[\s\S]*?-->/gu, (comment) =>
      comment.replace(/[^\n]/gu, ' ')
    );
    for (const [index, line] of markup.split('\n').entries()) read(line, index + 1);
    return;
  }
  checkScript(source, file, check, read);
}

export function getThemeSourceFailures(root) {
  const tokens = path.join(root, TOKEN_FILE);
  if (!fs.existsSync(tokens)) return [TOKEN_FILE + ' is missing'];
  const contract = readThemeContract(fs.readFileSync(tokens, 'utf8'), TOKEN_FILE);
  const failures = new Set(contract.failures);
  const files = sources(root);
  if (files.length === 0) failures.add(TOKEN_FILE + ' has no consumer sources');
  for (const file of files)
    checkSource(fs.readFileSync(path.join(root, file), 'utf8'), file, contract.roles, failures);
  return [...failures];
}
