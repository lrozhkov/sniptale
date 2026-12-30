import { parse } from 'postcss';

const ROLE =
  /^(?:--sniptale-(?:(?:color|shadow|palette)-[\w-]+|surface-elevated|border-subtle|text-primary)|--sc-text-secondary)$/u;
const INPUT = '--sniptale-palette-';

export function isThemeRole(name) {
  return ROLE.test(name);
}

// A fallback can hide a typo. Keep both the outer reference and any nested var().
export function variableNames(source) {
  return [...source.matchAll(/\bvar\(\s*(--[\w-]+)\s*[,)]/gu)].map((match) => match[1]);
}

function definitionsBySelector(css) {
  const definitions = new Map();
  css.walkRules((rule) => {
    for (const selector of rule.selectors) {
      const key = selector.replace(/\[data-theme=(['"]?)(light|dark)\1\]/gu, '[data-theme=$2]');
      const values = definitions.get(key) ?? new Map();
      for (const node of rule.nodes) {
        if (node.type === 'decl' && node.prop.startsWith('--')) values.set(node.prop, node.value);
      }
      definitions.set(key, values);
    }
  });
  return definitions;
}

// Nested surfaces inherit palette inputs. They must recompute the aliases for their own mode.
function valuesFor(definitions, selector) {
  const values = new Map();
  const parent = selector.startsWith(':host(') ? ':host' : ':root';
  for (const [name, value] of definitions.get(parent) ?? []) {
    if (name.startsWith(INPUT)) values.set(name, value);
  }
  for (const [name, value] of definitions.get(selector) ?? []) values.set(name, value);
  return values;
}

function checkGraph(values, roles, report) {
  const done = new Set();
  const visiting = new Set();
  function visit(name) {
    if (done.has(name)) return;
    if (visiting.has(name)) {
      report('cyclic theme role ' + name);
      return;
    }
    const value = values.get(name);
    if (!value) {
      report('missing theme role ' + name);
      return;
    }
    visiting.add(name);
    for (const dependency of variableNames(value)) visit(dependency);
    visiting.delete(name);
    done.add(name);
  }
  for (const name of roles) visit(name);
}

export function readThemeContract(source, file) {
  const css = parse(source, { from: file });
  const definitions = definitionsBySelector(css);
  const roles = new Set();
  const failures = new Set();
  css.walkDecls((decl) => {
    if (isThemeRole(decl.prop)) roles.add(decl.prop);
  });
  if (roles.size === 0) failures.add(file + ' has no shared theme roles');
  const selectors = [':root'];
  for (const mode of ['dark', 'light']) {
    const attribute = '[data-theme=' + mode + ']';
    selectors.push(attribute, ':host(' + attribute + ')', '.sniptale-theme-' + mode);
  }
  for (const selector of selectors) {
    const values = valuesFor(definitions, selector);
    checkGraph(values, roles, (error) => failures.add(file + ' ' + selector + ' ' + error));
  }
  css.walkDecls((decl) => {
    for (const name of variableNames(decl.value)) {
      if (isThemeRole(name) && !roles.has(name)) {
        failures.add(file + ':' + decl.source.start.line + ' unknown theme role ' + name);
      }
    }
  });
  return { roles, failures: [...failures] };
}
