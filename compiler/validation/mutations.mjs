// Declarative state mutations: the append/remove/update/set/toggle an action
// performs on the screen's own state, so "add a todo" is visible in the IR
// instead of hidden inside a native `steps` black box.
//
// Two invariants the renderers rely on and therefore must be proven here:
//   * a mutation only ever writes state the screen declares — params are
//     read-only and props belong to components, neither can be a target;
//   * `remove`/`update` rewrite the row that triggered the action, so the
//     action must be reachable only from inside that exact list's itemTemplate.
//     That is the same constraint an `item.field` value carries, checked with
//     the same trigger-site machinery.

import { actionTriggerContexts, readableScope, scopedValueProblems } from './action-values.mjs';

const SCALAR_VERBS = new Set(['set', 'toggle']);
const LIST_VERBS = new Set(['append', 'remove', 'update']);
// The row the action fired from is the target, so there is nothing to aim at
// unless the action lives inside that list.
const ROW_VERBS = new Set(['remove', 'update']);

export function mutationProblems(ir, componentsByName) {
  const mutating = (ir.actions ?? []).some(action => (action.mutations ?? []).length);
  if (!mutating) return [];

  // Components render with `actions: new Map()` on both platforms — their
  // actions are supplied by the parent screen as props — so a mutation here
  // would silently never run.
  if (!ir.screen) {
    return [`mutations: component "${ir.component}" cannot declare mutations because it has no state of its own`];
  }

  const problems = [];
  const inScope = readableScope(ir);
  const states = new Map((ir.state ?? []).map(state => [state.name, state]));
  const paramNames = new Set((ir.params ?? []).map(param => param.name));
  const triggers = actionTriggerContexts(ir, componentsByName);

  for (const [actionIndex, action] of (ir.actions ?? []).entries()) {
    const sites = triggers.get(action.name);
    for (const [index, mutation] of (action.mutations ?? []).entries()) {
      const add = message => problems.push(`actions[${actionIndex}].mutations[${index}]: ${message}`);
      const label = `action "${action.name}" ${mutation.type}`;
      const targetName = SCALAR_VERBS.has(mutation.type) ? mutation.state : mutation.list;
      const target = states.get(targetName);

      if (!target) {
        if (paramNames.has(targetName)) {
          add(`${label} writes to "${targetName}", which is a read-only screen param`);
        } else {
          add(`${label} targets undeclared state "${targetName}"`);
        }
        continue;
      }

      if (SCALAR_VERBS.has(mutation.type) && target.type === 'list') {
        add(`${label} targets list state "${targetName}"; use append/remove/update instead`);
        continue;
      }
      if (LIST_VERBS.has(mutation.type) && target.type !== 'list') {
        add(`${label} targets scalar state "${targetName}"; use set/toggle instead`);
        continue;
      }

      if (mutation.type === 'toggle' && target.type !== 'bool') {
        add(`${label} expects bool state but "${targetName}" is ${target.type}`);
        continue;
      }

      if (mutation.type === 'set') {
        for (const problem of scopedValueProblems({
          value: mutation.value,
          type: target.type,
          label: `${label} "${targetName}"`,
          actionName: action.name,
          inScope,
          triggers: sites,
        })) add(problem);
        continue;
      }

      if (ROW_VERBS.has(mutation.type)) {
        for (const problem of rowTargetProblems(sites, targetName, label, action.name)) add(problem);
      }

      if (mutation.type === 'remove') continue;

      const fields = new Map((target.item?.fields ?? []).map(field => [field.name, field]));
      const values = mutation.values ?? {};
      // A new row has to be complete; an update is a patch, so only `append`
      // demands every declared field.
      if (mutation.type === 'append') {
        for (const name of fields.keys()) {
          if (!Object.hasOwn(values, name)) {
            add(`${label} is missing field "${name}" declared by list "${targetName}"`);
          }
        }
      }

      for (const [name, value] of Object.entries(values)) {
        const field = fields.get(name);
        if (!field) {
          add(`${label} sets unknown field "${name}"; list "${targetName}" does not declare it`);
          continue;
        }
        for (const problem of scopedValueProblems({
          value,
          type: field.type,
          label: `${label} field "${name}"`,
          actionName: action.name,
          inScope,
          triggers: sites,
        })) add(problem);
      }
    }
  }

  return problems;
}

// `remove`/`update` rewrite the triggering row, so every place the action can
// fire from has to be inside the itemTemplate of the very list being mutated —
// a row of some other list would identify the wrong item.
function rowTargetProblems(sites, targetName, label, actionName) {
  if (!sites?.length) {
    return [`${label} rewrites the triggering row but "${actionName}" is never triggered from a list itemTemplate`];
  }
  const problems = [];
  for (const site of sites) {
    if (!site) {
      problems.push(`${label} rewrites the triggering row but "${actionName}" is also triggered outside a list itemTemplate`);
    } else if (site.name !== targetName) {
      problems.push(`${label} rewrites the triggering row but "${actionName}" is triggered from list "${site.name}", not "${targetName}"`);
    }
  }
  return problems;
}
