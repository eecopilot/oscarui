// Screen params: the read-only scalars a `push` navigation edge hands to the
// screen it opens, so a detail screen can know which row was tapped.
//
// Everything that can go wrong here is split across two files — the edge lives
// on the source screen, the declaration on the target — which is why these
// checks take the whole screen set instead of a single IR. Renderers assume a
// validated edge: exactly the declared params, in declaration order, each value
// already known to resolve.

import { actionTriggerContexts, readableScope, scopedValueProblems } from './action-values.mjs';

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
  const inScope = readableScope(ir);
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
      for (const problem of scopedValueProblems({
        value,
        type: param.type,
        label: `action "${action.name}" param "${name}"`,
        actionName: action.name,
        inScope,
        triggers: triggers.get(action.name),
      })) add(problem);
    }
  }

  return problems;
}
