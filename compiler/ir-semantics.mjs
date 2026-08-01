import { actionNavigationProblems, nativeActionProblems } from './validation/actions.mjs';
import { duplicateFieldNames, duplicateNames, reservedFieldNames } from './validation/names.mjs';
import { mutationProblems } from './validation/mutations.mjs';
import { nodeSemanticProblems } from './validation/nodes.mjs';
import { navigationParamProblems, paramDeclarationProblems } from './validation/params.mjs';
import { actionStepProblems } from './validation/steps.mjs';
import { hasToken, themeProblems } from './validation/tokens.mjs';

export { themeProblems };

export function semanticCheck(ir, tokens, screensByName, componentNames, componentsByName, nativeDir) {
  const errors = [];

  errors.push(...duplicateNames(ir.state, 'state'));
  errors.push(...duplicateNames(ir.props, 'prop'));
  errors.push(...duplicateNames(ir.params, 'param'));
  errors.push(...duplicateNames(ir.actions, 'action'));
  errors.push(...actionNavigationProblems(ir, screensByName));
  errors.push(...actionStepProblems(ir));
  errors.push(...paramDeclarationProblems(ir));
  errors.push(...navigationParamProblems(ir, screensByName, componentsByName));
  errors.push(...mutationProblems(ir, componentsByName));


  for (const state of ir.state ?? []) {
    if (state.type === 'list') {
      errors.push(...duplicateFieldNames(state.item?.fields, `state "${state.name}" item`));
      errors.push(...reservedFieldNames(state.item?.fields, `state "${state.name}" item`));
    }
  }

  if (ir.layout?.contentWidth && ir.layout.contentWidth !== 'fill') {
    const token = `content${ir.layout.contentWidth.charAt(0).toUpperCase()}${ir.layout.contentWidth.slice(1)}`;
    if (!hasToken(tokens, 'size', token)) errors.push(`layout contentWidth references missing size token "${token}"`);
  }

  errors.push(...nodeSemanticProblems(ir, tokens, componentsByName));
  errors.push(...nativeActionProblems(ir, nativeDir));
  return errors;
}
