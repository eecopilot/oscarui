// Screen params: the read-only scalars a `push` navigation edge hands to the
// screen it opens, so a detail screen can know which row was tapped.
//
// Everything that can go wrong here is split across two files — the edge lives
// on the source screen, the declaration on the target — which is why these
// checks take the whole screen set instead of a single IR. Renderers assume a
// validated edge: exactly the declared params, in declaration order, each value
// already known to resolve.

import { navigationParamValue } from '../renderer/ir-utils.mjs';

// Where each action can be triggered from. `null` means "outside any list"; a
// list state IR means "inside that list's itemTemplate", which is the only place
// an `item.field` param value has anything to resolve against.
function actionTriggerContexts(ir, componentsByName) {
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

function literalTypeProblem(value, type) {
  if (type === 'string') return typeof value === 'string' ? '' : 'expects string';
  if (type === 'bool') return typeof value === 'boolean' ? '' : 'expects bool';
  if (typeof value !== 'number') return `expects ${type}`;
  if (type === 'int' && !Number.isInteger(value)) return 'expects int';
  return '';
}

function describe(value) {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

// A screen's own params are read-only, so they may not shadow state and may not
// land on the entry screen, which no navigation edge ever reaches.
export function paramDeclarationProblems(ir) {
  if (!ir.screen) return [];
  const problems = [];
  const params = ir.params ?? [];
  const stateNames = new Set((ir.state ?? []).map(state => state.name));

  if (params.length && ir.entry) {
    problems.push(`params: entry screen "${ir.screen}" cannot declare params because no navigation edge reaches it`);
  }
  for (const [index, param] of params.entries()) {
    if (stateNames.has(param.name)) {
      problems.push(`params[${index}]: param "${param.name}" collides with state of the same name`);
    }
  }
  return problems;
}

export function navigationParamProblems(ir, screensByName, componentsByName) {
  if (!ir.screen) return [];
  const problems = [];
  const inScope = new Map([
    ...(ir.state ?? []).map(state => [state.name, state.type]),
    ...(ir.params ?? []).map(param => [param.name, param.type]),
  ]);
  const bindings = new Set(inScope.keys());
  const triggers = actionTriggerContexts(ir, componentsByName);

  for (const [index, action] of (ir.actions ?? []).entries()) {
    const add = message => problems.push(`actions[${index}]: ${message}`);
    const navigation = action.navigation;
    if (navigation?.type !== 'push') continue;

    const target = screensByName.get(navigation.screen);
    if (!target) continue; // unknown screen is already reported by actionNavigationProblems
    const declared = target.params ?? [];
    const declaredByName = new Map(declared.map(param => [param.name, param]));
    const passed = navigation.params ?? {};

    for (const param of declared) {
      if (!Object.hasOwn(passed, param.name)) {
        add(`action "${action.name}" is missing param "${param.name}" required by screen "${navigation.screen}"`);
      }
    }

    for (const [name, value] of Object.entries(passed)) {
      const param = declaredByName.get(name);
      if (!param) {
        add(`action "${action.name}" passes unknown param "${name}"; screen "${navigation.screen}" does not declare it`);
        continue;
      }

      const resolved = navigationParamValue(value, bindings);
      const label = `action "${action.name}" param "${name}"`;

      if (resolved.kind === 'literal') {
        const mismatch = literalTypeProblem(value, param.type);
        if (mismatch) add(`${label} ${mismatch} but got ${describe(value)}`);
        continue;
      }

      if (resolved.kind === 'binding') {
        const actual = inScope.get(resolved.name);
        if (actual !== param.type) {
          add(`${label} expects ${param.type} but "${resolved.name}" is ${actual}`);
        }
        continue;
      }

      // item.field: valid only if every trigger site sits inside a list whose
      // item declares that field. An action nobody triggers cannot be checked
      // at all, so that is reported rather than silently accepted.
      const sites = triggers.get(action.name) ?? [];
      if (!sites.length) {
        add(`${label} uses "${value}" but "${action.name}" is never triggered from a list itemTemplate`);
        continue;
      }
      for (const site of sites) {
        if (!site) {
          add(`${label} uses "${value}" but "${action.name}" is also triggered outside a list itemTemplate`);
          continue;
        }
        const field = (site.item?.fields ?? []).find(entry => entry.name === resolved.field);
        if (!field) {
          add(`${label} references unknown field "${resolved.field}" on list "${site.name}"`);
        } else if (field.type !== param.type) {
          add(`${label} expects ${param.type} but "${value}" on list "${site.name}" is ${field.type}`);
        }
      }
    }
  }

  return problems;
}
