// Native steps: an action's summary of what its hand-written implementation
// does. Steps drive no codegen — both renderers emit a bare `actions.<name>()`
// and neither runtime interpreter reads them — so nothing but validation keeps
// the summary honest. The verbs themselves are a closed enum in the schema
// (`stepVerb`), which catches typos; what the schema cannot see is whether the
// summary contradicts the rest of the action.
//
// The rule: writing `steps` is optional, but a summary that exists must be
// complete and correctly ordered. `navigate` means the IR navigation edge and
// only that — native code that hands off to the system browser is `open_url` —
// so the step and the edge appear together or not at all, and because the edge
// always runs after the native call, `navigate` is always the last step.

export function actionStepProblems(ir) {
  const problems = [];

  for (const [index, action] of (ir.actions ?? []).entries()) {
    const steps = action.steps;
    if (!steps) continue; // no summary is not a false summary
    const add = message => problems.push(`actions[${index}]: ${message}`);

    const seen = new Set();
    for (const step of steps) {
      if (seen.has(step)) add(`action "${action.name}" repeats step "${step}"`);
      seen.add(step);
    }

    if (!seen.has('navigate')) {
      if (action.navigation) {
        add(`action "${action.name}" has a ${action.navigation.type} navigation edge but its steps do not list "navigate"`);
      }
      continue;
    }

    if (!action.navigation) {
      add(`action "${action.name}" declares a "navigate" step but has no navigation edge; add one, or use "open_url" if the native code leaves the app`);
      continue;
    }
    if (steps[steps.length - 1] !== 'navigate') {
      add(`action "${action.name}" runs its navigation edge last, so "navigate" must be the last step`);
    }
  }

  return problems;
}
