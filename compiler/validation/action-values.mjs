// Shared rules for the values an action supplies — navigation params and
// mutation values both follow them, so authors learn one thing and the two
// checkers cannot drift apart.
//
// A value is a literal unless it names something in scope (`navigationParamValue`
// in compiler/renderer/ir-utils.mjs). `item.field` only names something when the
// action fires from inside a list itemTemplate, which is why these checks need
// to know every place an action can be triggered from.

import { navigationParamValue } from '../renderer/ir-utils.mjs';

// Where each action can be triggered from. `null` means "outside any list"; a
// list state IR means "inside that list's itemTemplate", which is the only place
// an `item.field` value has anything to resolve against.
export function actionTriggerContexts(ir, componentsByName) {
  const contexts = new Map();
  const states = new Map((ir.state ?? []).map(state => [state.name, state]));
  const record = (name, listContext) => {
    if (typeof name !== 'string') return;
    if (!contexts.has(name)) contexts.set(name, []);
    contexts.get(name).push(listContext);
  };

  function walk(node, listContext) {
    if (node.type === 'button' || node.type === 'listRow') record(node.action, listContext);
    if (node.type === 'component') {
      const actionProps = new Set(
        (componentsByName.get(node.name)?.props ?? []).filter(prop => prop.type === 'action').map(prop => prop.name)
      );
      for (const [name, value] of Object.entries(node.props ?? {})) {
        if (actionProps.has(name)) record(value, listContext);
      }
    }

    let nextListContext = listContext;
    if (node.type === 'list' && node.bind) {
      const bound = states.get(node.bind);
      if (bound?.type === 'list') nextListContext = bound;
    }
    for (const child of node.children ?? []) walk(child, listContext);
    for (const child of node.itemTemplate ?? []) walk(child, nextListContext);
  }

  for (const node of ir.body ?? []) walk(node, null);
  return contexts;
}

export function literalTypeProblem(value, type) {
  if (type === 'string') return typeof value === 'string' ? '' : 'expects string';
  if (type === 'bool') return typeof value === 'boolean' ? '' : 'expects bool';
  if (typeof value !== 'number') return `expects ${type}`;
  if (type === 'int' && !Number.isInteger(value)) return 'expects int';
  return '';
}

export function describe(value) {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

// Checks one supplied value against the scalar type it has to satisfy.
// `inScope` maps every readable name on this screen to its type; `triggers` is
// the entry `actionTriggerContexts` produced for this action.
export function scopedValueProblems({ value, type, label, actionName, inScope, triggers }) {
  const problems = [];
  const resolved = navigationParamValue(value, new Set(inScope.keys()));

  if (resolved.kind === 'literal') {
    const mismatch = literalTypeProblem(value, type);
    if (mismatch) problems.push(`${label} ${mismatch} but got ${describe(value)}`);
    return problems;
  }

  if (resolved.kind === 'binding') {
    const actual = inScope.get(resolved.name);
    if (actual !== type) problems.push(`${label} expects ${type} but "${resolved.name}" is ${actual}`);
    return problems;
  }

  // item.field: valid only if every trigger site sits inside a list whose item
  // declares that field. An action nobody triggers cannot be checked at all, so
  // that is reported rather than silently accepted.
  const sites = triggers ?? [];
  if (!sites.length) {
    problems.push(`${label} uses "${value}" but "${actionName}" is never triggered from a list itemTemplate`);
    return problems;
  }
  for (const site of sites) {
    if (!site) {
      problems.push(`${label} uses "${value}" but "${actionName}" is also triggered outside a list itemTemplate`);
      continue;
    }
    const field = (site.item?.fields ?? []).find(entry => entry.name === resolved.field);
    if (!field) {
      problems.push(`${label} references unknown field "${resolved.field}" on list "${site.name}"`);
    } else if (field.type !== type) {
      problems.push(`${label} expects ${type} but "${value}" on list "${site.name}" is ${field.type}`);
    }
  }
  return problems;
}

// Every name a screen can read: its own state plus the read-only params the
// navigation edge handed it.
export function readableScope(ir) {
  return new Map([
    ...(ir.state ?? []).map(state => [state.name, state.type]),
    ...(ir.params ?? []).map(param => [param.name, param.type]),
  ]);
}
